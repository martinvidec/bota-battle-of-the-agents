/**
 * Bot runner CLI (issues #9, #11).
 *
 *   npm run bot -- --strategy fair-trader --url ws://localhost:8080 --name alice --seed 1
 *   npm run bot -- --strategy llm --model claude-haiku-4-5-20251001 --budget 40000
 *
 * Connects a single agent (a deterministic script bot, or the Haiku-backed LLM
 * agent) to a gateway and plays until the match result arrives. The `llm`
 * strategy needs ANTHROPIC_API_KEY.
 */
import { fileURLToPath } from 'node:url';
import type { MatchResultPayload } from '@bota/core';
import { AgentClient } from '@bota/sdk';
import { BOT_STRATEGIES, createBot, isBotStrategy, type BotStrategy } from './bots/index.js';
import { LlmAgent } from './llm/agent.js';

export interface RunBotOptions {
  url: string;
  name: string;
  token?: string;
  /** A deterministic script strategy, or 'llm' for the Haiku agent. */
  strategy: BotStrategy | 'llm';
  seed?: number;
  /** LLM only: model id and per-match token budget. */
  model?: string;
  tokenBudget?: number;
}

/** Connect an agent, play one match, and resolve with the result. */
export async function runBot(options: RunBotOptions): Promise<MatchResultPayload> {
  const client = new AgentClient({ url: options.url, name: options.name, token: options.token ?? 'bot' });
  if (options.strategy === 'llm') {
    new LlmAgent(client, {
      seed: options.seed,
      model: options.model,
      tokenBudget: options.tokenBudget,
      onCost: (cost) =>
        console.log(`  Kosten: ${cost.inputTokens} in / ${cost.outputTokens} out Tokens (~$${cost.estimatedUsd.toFixed(4)})`),
      onError: (error) => console.error('  LLM-Entscheidung verworfen:', error),
    });
  } else {
    createBot(options.strategy, client, { seed: options.seed });
  }

  const result = new Promise<MatchResultPayload>((resolve) => client.on('match_result', resolve));
  await client.join();
  const payload = await result;
  client.close();
  return payload;
}

function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key?.startsWith('--') && value !== undefined) args[key.slice(2)] = value;
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const strategy = args['strategy'] ?? 'random';
  if (strategy !== 'llm' && !isBotStrategy(strategy)) {
    console.error(`unknown strategy: ${strategy}. Choose one of: ${BOT_STRATEGIES.join(', ')}, llm`);
    process.exitCode = 1;
    return;
  }
  const result = await runBot({
    url: args['url'] ?? 'ws://localhost:8080',
    name: args['name'] ?? strategy,
    token: args['token'],
    strategy,
    seed: args['seed'] ? Number(args['seed']) : undefined,
    model: args['model'],
    tokenBudget: args['budget'] ? Number(args['budget']) : undefined,
  });
  console.log(`Match beendet. Sieger: ${result.result.winner.join(', ') || '—'}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
