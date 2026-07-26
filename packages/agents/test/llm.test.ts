import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@bota/core';
import { AgentClient, type ClientTransport } from '@bota/sdk';
import { anthropicCompleter, LlmAgent, type Completer, type CompletionResult } from '../src/index';

class FakeTransport implements ClientTransport {
  readonly sent: string[] = [];
  private msgH?: (data: string) => void;
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {}
  onOpen(): void {}
  onMessage(handler: (data: string) => void): void {
    this.msgH = handler;
  }
  onClose(): void {}
  onError(): void {}
  deliver(message: ServerMessage): void {
    this.msgH?.(JSON.stringify(message));
  }
  framesOf(type: string): any[] {
    return this.sent.map((s) => JSON.parse(s)).filter((f) => f.type === type);
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const registered: ServerMessage = { v: 0, type: 'registered', seq: 1, payload: { agentId: 'me#1' } };

function matchStart(): ServerMessage {
  return {
    v: 0,
    type: 'match_start',
    seq: 2,
    payload: {
      matchId: 'm',
      you: 'me#1',
      players: ['me#1', 'r1', 'r2', 'r3'],
      market: { ORE: 2, WOOD: 1, GRAIN: 3, CLOTH: 4 },
      resources: { ORE: 3, WOOD: 2, GRAIN: 2, CLOTH: 1 },
      goal: { requires: { ORE: 3, CLOTH: 2 }, bonus: 12 },
      config: {
        players: 4,
        cycles: 2,
        chatMessagesPerPhase: 3,
        maxChatLength: 500,
        transfersPerPhase: 3,
        chatDeadlineMs: 60_000,
        transferDeadlineMs: 30_000,
        stake: 10,
      },
    },
  };
}

function phaseStart(phase: 'chat' | 'transfer', cycle = 1): ServerMessage {
  return { v: 0, type: 'phase_start', seq: 3, payload: { matchId: 'm', phase, cycle, deadline: '2026-01-01T00:00:00Z' } };
}

function result(output: unknown, tokens: Partial<CompletionResult> = {}): CompletionResult {
  return { output, inputTokens: tokens.inputTokens ?? 100, outputTokens: tokens.outputTokens ?? 20 };
}

function harness(completer: Completer, options = {}) {
  const transport = new FakeTransport();
  const client = new AgentClient({ url: 'ws://x', name: 'llm', token: 't', transportFactory: () => transport });
  const agent = new LlmAgent(client, { completer, ...options });
  transport.deliver(registered);
  transport.deliver(matchStart());
  return { transport, client, agent };
}

describe('LlmAgent — turning decisions into actions', () => {
  it('sends the messages the model chooses', async () => {
    const completer = vi.fn<Completer>().mockResolvedValue(
      result({ messages: [{ to: 'all', text: 'Who has CLOTH?' }, { to: 'r1', text: 'trade?' }] }),
    );
    const { transport } = harness(completer);
    transport.deliver(phaseStart('chat'));
    await flush();

    const chats = transport.framesOf('chat');
    expect(chats.map((c) => c.payload.text)).toEqual(['Who has CLOTH?', 'trade?']);
  });

  it('makes only solvent transfers to real recipients', async () => {
    const completer = vi.fn<Completer>().mockResolvedValue(
      result({
        transfers: [
          { to: 'r1', ore: 2, wood: 0, grain: 0, cloth: 0 }, // solvent (holds 3 ORE)
          { to: 'r2', ore: 99, wood: 0, grain: 0, cloth: 0 }, // insolvent → dropped
          { to: 'ghost', ore: 1, wood: 0, grain: 0, cloth: 0 }, // unknown recipient → dropped
        ],
      }),
    );
    const { transport } = harness(completer);
    transport.deliver(phaseStart('transfer'));
    await flush();

    const transfers = transport.framesOf('transfer');
    expect(transfers).toHaveLength(1);
    expect(transfers[0].payload).toMatchObject({ to: 'r1', resources: { ORE: 2 } });
  });
});

describe('LlmAgent — robustness (retry then pass)', () => {
  it('retries once on an API error and then acts on success', async () => {
    const completer = vi
      .fn<Completer>()
      .mockRejectedValueOnce(new Error('rate limited'))
      .mockResolvedValueOnce(result({ messages: [{ to: 'all', text: 'back' }] }));
    const { transport } = harness(completer);
    transport.deliver(phaseStart('chat'));
    await flush();

    expect(completer).toHaveBeenCalledTimes(2);
    expect(transport.framesOf('chat')).toHaveLength(1);
  });

  it('passes without crashing when both attempts return malformed output', async () => {
    const completer = vi.fn<Completer>().mockResolvedValue(result({ not: 'a decision' }));
    const onError = vi.fn();
    const { transport } = harness(completer, { onError });
    transport.deliver(phaseStart('chat'));
    await flush();

    expect(completer).toHaveBeenCalledTimes(2);
    expect(transport.framesOf('chat')).toHaveLength(0);
    expect(onError).toHaveBeenCalled();
  });
});

describe('LlmAgent — token budget and cost (NFA-02)', () => {
  it('does not call the model once the budget is spent', async () => {
    const completer = vi.fn<Completer>().mockResolvedValue(result({ messages: [] }));
    const { transport } = harness(completer, { tokenBudget: 0 });
    transport.deliver(phaseStart('chat'));
    await flush();
    expect(completer).not.toHaveBeenCalled();
  });

  it('reports accumulated tokens and estimated cost at match end', async () => {
    const completer = vi.fn<Completer>().mockResolvedValue(
      result({ messages: [{ to: 'all', text: 'hi' }] }, { inputTokens: 1000, outputTokens: 200 }),
    );
    const onCost = vi.fn();
    const { transport } = harness(completer, { onCost });
    transport.deliver(phaseStart('chat'));
    await flush();
    transport.deliver({ v: 0, type: 'match_result', seq: 9, payload: { matchId: 'm', result: { scores: [], winner: [], marginToWinner: {}, potPayout: {} } } });

    expect(onCost).toHaveBeenCalledWith({
      inputTokens: 1000,
      outputTokens: 200,
      estimatedUsd: (1000 / 1_000_000) * 1 + (200 / 1_000_000) * 5,
    });
  });
});

describe('anthropicCompleter — key requirement', () => {
  const original = process.env['ANTHROPIC_API_KEY'];
  afterEach(() => {
    if (original === undefined) delete process.env['ANTHROPIC_API_KEY'];
    else process.env['ANTHROPIC_API_KEY'] = original;
  });

  it('throws a clear error when ANTHROPIC_API_KEY is missing', () => {
    delete process.env['ANTHROPIC_API_KEY'];
    expect(() => anthropicCompleter('claude-haiku-4-5-20251001')).toThrow(/ANTHROPIC_API_KEY is not set/);
  });
});
