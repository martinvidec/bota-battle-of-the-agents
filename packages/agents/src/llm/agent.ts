/**
 * LLM reference agent (FA-06, NFA-02).
 *
 * A bot whose per-phase decisions come from a Claude model (Haiku 4.5 by
 * default). It reuses {@link ScriptBot}'s SDK wiring and self-limiting
 * `say`/`give` helpers, so a hallucinated over-transfer or over-long message is
 * silently dropped rather than rejected by the server.
 *
 * The model is reached through an injected {@link Completer} (default: the
 * Anthropic SDK). This keeps the agent testable without an API key and lets the
 * key requirement surface only when a real match runs.
 *
 * Robustness (per the issue): an API error or a malformed decision triggers one
 * retry and then a default "pass" — never a crash. A per-match token budget is
 * enforced, and token usage plus estimated cost is reported at match end.
 */
import Anthropic from '@anthropic-ai/sdk';
import { RESOURCE_TYPES, type ChatReceivedPayload, type Resources } from '@bota/core';
import type { AgentClient } from '@bota/sdk';
import { ScriptBot, type BotOptions } from '../bots/base.js';
import {
  CHAT_TOOL,
  SYSTEM_PROMPT,
  TRANSFER_TOOL,
  chatUserPrompt,
  parseChatDecision,
  parseTransferDecision,
  transferUserPrompt,
  type AgentView,
} from './prompt.js';

/** A single decision request to the model. */
export interface CompletionRequest {
  system: string;
  user: string;
  tool: { name: string; description: string; schema: Record<string, unknown> };
}

export interface CompletionResult {
  /** The model's tool input (an unvalidated object). */
  output: unknown;
  inputTokens: number;
  outputTokens: number;
}

/** Turns a request into a model decision. Injected so the agent is testable without an API key. */
export type Completer = (request: CompletionRequest) => Promise<CompletionResult>;

export interface CostReport {
  inputTokens: number;
  outputTokens: number;
  /** Estimated USD at Haiku 4.5 prices ($1/1M in, $5/1M out). */
  estimatedUsd: number;
}

export const DEFAULT_LLM_MODEL = 'claude-haiku-4-5-20251001';
const DEFAULT_TOKEN_BUDGET = 40_000;
const HISTORY_LIMIT = 12;

export interface LlmAgentOptions extends BotOptions {
  /** Claude model id. Default: Haiku 4.5. */
  model?: string;
  /** Per-match token budget; once spent, the agent passes. */
  tokenBudget?: number;
  /** Model backend. Default: the Anthropic SDK (needs ANTHROPIC_API_KEY). */
  completer?: Completer;
  /** Called at match end with token usage and estimated cost. */
  onCost?: (report: CostReport) => void;
  /** Called when a decision is dropped after a retry (for logging). */
  onError?: (error: unknown) => void;
}

export class LlmAgent extends ScriptBot {
  private readonly completer: Completer;
  private readonly tokenBudget: number;
  private readonly onCost: ((report: CostReport) => void) | undefined;
  private readonly onError: ((error: unknown) => void) | undefined;

  private inputTokens = 0;
  private outputTokens = 0;
  private readonly chatLog: string[] = [];
  private readonly receivedLog: string[] = [];

  constructor(client: AgentClient, options: LlmAgentOptions = {}) {
    super(client, options);
    this.completer = options.completer ?? anthropicCompleter(options.model ?? DEFAULT_LLM_MODEL);
    this.tokenBudget = options.tokenBudget ?? DEFAULT_TOKEN_BUDGET;
    this.onCost = options.onCost;
    this.onError = options.onError;

    client.on('match_start', () => {
      this.inputTokens = 0;
      this.outputTokens = 0;
      this.chatLog.length = 0;
      this.receivedLog.length = 0;
    });
    client.on('match_result', () => this.onCost?.(this.costReport()));
  }

  protected override onChat(payload: ChatReceivedPayload): void {
    const scope = payload.scope === 'dm' ? ' (dm)' : '';
    this.remember(this.chatLog, `${payload.from}${scope}: ${payload.text}`);
  }

  protected override onReceive(from: string, resources: Partial<Resources>): void {
    const parts = RESOURCE_TYPES.filter((t) => (resources[t] ?? 0) > 0).map((t) => `${resources[t]} ${t}`);
    this.remember(this.receivedLog, `from ${from}: ${parts.join(', ') || 'nothing'}`);
  }

  protected playChat(): void {
    void this.runChat();
  }

  protected playTransfer(): void {
    void this.runTransfer();
  }

  private async runChat(): Promise<void> {
    if (this.overBudget()) return;
    const decision = await this.decide(
      { system: SYSTEM_PROMPT, user: chatUserPrompt(this.view()), tool: CHAT_TOOL },
      parseChatDecision,
    );
    if (!decision) return;
    for (const message of decision.messages) {
      if (message.to === 'all' || this.others().includes(message.to)) this.say(message.to, message.text);
    }
  }

  private async runTransfer(): Promise<void> {
    if (this.overBudget()) return;
    const decision = await this.decide(
      { system: SYSTEM_PROMPT, user: transferUserPrompt(this.view()), tool: TRANSFER_TOOL },
      parseTransferDecision,
    );
    if (!decision) return;
    for (const transfer of decision.transfers) {
      if (this.others().includes(transfer.to)) this.give(transfer.to, transfer.resources);
    }
  }

  /** Call the model, retrying once on API error or malformed output; then default to null (pass). */
  private async decide<T>(request: CompletionRequest, validate: (output: unknown) => T | null): Promise<T | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      let output: unknown;
      try {
        const result = await this.completer(request);
        this.inputTokens += result.inputTokens;
        this.outputTokens += result.outputTokens;
        output = result.output;
      } catch (error) {
        if (attempt === 1) this.onError?.(error);
        continue;
      }
      const parsed = validate(output);
      if (parsed !== null) return parsed;
      if (attempt === 1) this.onError?.(new Error('model returned a malformed decision'));
    }
    return null;
  }

  private view(): AgentView {
    return {
      you: this.client.agentId ?? 'you',
      players: this.client.players,
      market: this.client.market!,
      resources: this.client.resources!,
      goal: this.client.goal!,
      config: this.client.config!,
      cycle: this.client.cycle,
      chatLog: [...this.chatLog],
      receivedLog: [...this.receivedLog],
    };
  }

  private overBudget(): boolean {
    return this.inputTokens + this.outputTokens >= this.tokenBudget;
  }

  private costReport(): CostReport {
    return {
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      estimatedUsd: (this.inputTokens / 1_000_000) * 1 + (this.outputTokens / 1_000_000) * 5,
    };
  }

  private remember(log: string[], line: string): void {
    log.push(line);
    if (log.length > HISTORY_LIMIT) log.splice(0, log.length - HISTORY_LIMIT);
  }
}

/** Default {@link Completer}: forces a tool call on the Anthropic Messages API and returns its input. */
export function anthropicCompleter(model: string): Completer {
  if (!process.env['ANTHROPIC_API_KEY']) {
    throw new Error(
      'ANTHROPIC_API_KEY is not set — the LLM agent needs an Anthropic API key. ' +
        'Copy .env.example to .env and set it, or export ANTHROPIC_API_KEY.',
    );
  }
  const client = new Anthropic();
  return async (request) => {
    const response = await client.messages.create({
      model,
      max_tokens: 1024,
      system: request.system,
      messages: [{ role: 'user', content: request.user }],
      tools: [
        {
          name: request.tool.name,
          description: request.tool.description,
          input_schema: request.tool.schema as Anthropic.Tool['input_schema'],
        },
      ],
      tool_choice: { type: 'tool', name: request.tool.name },
    });
    const block = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    if (!block) throw new Error('model did not return a tool_use decision');
    return { output: block.input, inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens };
  };
}
