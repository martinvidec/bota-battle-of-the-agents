import { describe, expect, it } from 'vitest';
import type { Resources, ServerMessage } from '@bota/core';
import { AgentClient, type ClientTransport } from '@bota/sdk';
import { createBot, type BotStrategy } from '../src/index';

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
  frames(): any[] {
    return this.sent.map((s) => JSON.parse(s));
  }
  framesOf(type: string): any[] {
    return this.frames().filter((f) => f.type === type);
  }
}

interface StartOverrides {
  you?: string;
  players?: string[];
  resources?: Resources;
  cycles?: number;
  chatMessagesPerPhase?: number;
  maxChatLength?: number;
  transfersPerPhase?: number;
}

function registered(agentId: string): ServerMessage {
  return { v: 0, type: 'registered', seq: 1, payload: { agentId } };
}

function matchStart(o: StartOverrides = {}): ServerMessage {
  return {
    v: 0,
    type: 'match_start',
    seq: 2,
    payload: {
      matchId: 'm',
      you: o.you ?? 'me#1',
      players: o.players ?? ['me#1', 'r1', 'r2', 'r3'],
      market: { ORE: 2, WOOD: 1, GRAIN: 3, CLOTH: 4 },
      resources: o.resources ?? { ORE: 3, WOOD: 2, GRAIN: 2, CLOTH: 1 },
      goal: { requires: { ORE: 3, CLOTH: 2 }, bonus: 12 },
      config: {
        players: 4,
        cycles: o.cycles ?? 2,
        chatMessagesPerPhase: o.chatMessagesPerPhase ?? 3,
        maxChatLength: o.maxChatLength ?? 500,
        transfersPerPhase: o.transfersPerPhase ?? 3,
        chatDeadlineMs: 60_000,
        transferDeadlineMs: 30_000,
        stake: 10,
      },
    },
  };
}

function phaseStart(phase: 'chat' | 'transfer', cycle: number): ServerMessage {
  return { v: 0, type: 'phase_start', seq: 3, payload: { matchId: 'm', phase, cycle, deadline: '2026-01-01T00:00:00Z' } };
}

function stateUpdate(resources: Resources, transfersIn: { from: string; resources: Partial<Resources> }[]): ServerMessage {
  return { v: 0, type: 'state_update', seq: 4, payload: { matchId: 'm', resources, transfersIn } };
}

function harness(strategy: BotStrategy, seed: number, start: StartOverrides = {}) {
  const transport = new FakeTransport();
  const client = new AgentClient({ url: 'ws://x', name: 'bot', token: 't', transportFactory: () => transport });
  createBot(strategy, client, { seed });
  transport.deliver(registered(start.you ?? 'me#1'));
  transport.deliver(matchStart(start));
  return { transport, client };
}

describe('script bots — determinism (same seed ⇒ same play)', () => {
  function scripted(strategy: BotStrategy, seed: number): string[] {
    const { transport } = harness(strategy, seed);
    transport.deliver(phaseStart('chat', 1));
    transport.deliver(phaseStart('transfer', 1));
    transport.deliver(stateUpdate({ ORE: 3, WOOD: 2, GRAIN: 2, CLOTH: 1 }, [{ from: 'r1', resources: { ORE: 1 } }]));
    transport.deliver(phaseStart('chat', 2));
    transport.deliver(phaseStart('transfer', 2));
    return transport.sent;
  }

  it.each<BotStrategy>(['random', 'fair-trader', 'betrayer'])('%s plays identically for the same seed', (strategy) => {
    expect(scripted(strategy, 7)).toEqual(scripted(strategy, 7));
  });

  it('random plays differently for different seeds', () => {
    expect(scripted('random', 1)).not.toEqual(scripted('random', 2));
  });
});

describe('script bots — reciprocity', () => {
  it('fair-trader reciprocates a received transfer', () => {
    const { transport } = harness('fair-trader', 1, { cycles: 2, resources: { ORE: 3, WOOD: 2, GRAIN: 2, CLOTH: 1 } });
    transport.deliver(stateUpdate({ ORE: 3, WOOD: 2, GRAIN: 2, CLOTH: 1 }, [{ from: 'r1', resources: { ORE: 2 } }]));
    transport.deliver(phaseStart('transfer', 1));

    const backToR1 = transport.framesOf('transfer').filter((f) => f.payload.to === 'r1' && (f.payload.resources.ORE ?? 0) > 0);
    expect(backToR1.length).toBeGreaterThan(0);
  });

  it('betrayer reciprocates early but withholds in the final cycle', () => {
    // cycles = 2: cycle 1 is not the last → repays.
    const early = harness('betrayer', 1, { cycles: 2, resources: { ORE: 3, WOOD: 2, GRAIN: 2, CLOTH: 1 } });
    early.transport.deliver(stateUpdate({ ORE: 3, WOOD: 2, GRAIN: 2, CLOTH: 1 }, [{ from: 'r1', resources: { ORE: 2 } }]));
    early.transport.deliver(phaseStart('transfer', 1));
    expect(early.transport.framesOf('transfer').some((f) => f.payload.to === 'r1')).toBe(true);

    // last cycle → keeps everything, no repayment.
    const last = harness('betrayer', 1, { cycles: 1, resources: { ORE: 3, WOOD: 2, GRAIN: 2, CLOTH: 1 } });
    last.transport.deliver(stateUpdate({ ORE: 3, WOOD: 2, GRAIN: 2, CLOTH: 1 }, [{ from: 'r1', resources: { ORE: 2 } }]));
    last.transport.deliver(phaseStart('transfer', 1));
    expect(last.transport.framesOf('transfer')).toHaveLength(0);
  });
});

describe('script bots — respect limits (no action_rejected)', () => {
  it('never exceeds per-phase message or transfer counts', () => {
    const { transport } = harness('random', 3, { chatMessagesPerPhase: 3, transfersPerPhase: 3 });
    for (let cycle = 1; cycle <= 3; cycle++) {
      const before = { chat: transport.framesOf('chat').length, transfer: transport.framesOf('transfer').length };
      transport.deliver(phaseStart('chat', cycle));
      transport.deliver(phaseStart('transfer', cycle));
      transport.deliver(stateUpdate({ ORE: 3, WOOD: 2, GRAIN: 2, CLOTH: 1 }, []));
      expect(transport.framesOf('chat').length - before.chat).toBeLessThanOrEqual(3);
      expect(transport.framesOf('transfer').length - before.transfer).toBeLessThanOrEqual(3);
    }
  });

  it('never transfers more of a resource than it holds', () => {
    const { transport } = harness('random', 5, { resources: { ORE: 1, WOOD: 0, GRAIN: 0, CLOTH: 0 } });
    transport.deliver(stateUpdate({ ORE: 1, WOOD: 0, GRAIN: 0, CLOTH: 0 }, []));
    transport.deliver(phaseStart('transfer', 1));
    for (const frame of transport.framesOf('transfer')) {
      for (const [, amount] of Object.entries(frame.payload.resources)) {
        expect(amount as number).toBeLessThanOrEqual(1);
      }
    }
  });

  it('clips chat to the maximum length', () => {
    const { transport, client } = harness('fair-trader', 1, { maxChatLength: 10 });
    transport.deliver(phaseStart('chat', 1));
    for (const frame of transport.framesOf('chat')) {
      expect(frame.payload.text.length).toBeLessThanOrEqual(10);
    }
    expect(client.config?.maxChatLength).toBe(10);
  });
});
