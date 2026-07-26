import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyEvent, emptyState, makeConfig, scoreMatch, type MatchEvent, type Resources } from '@bota/core';
import {
  JsonlFileSink,
  MemoryEventSink,
  Orchestrator,
  type MatchParticipant,
  type ServerMessageDraft,
} from '../src/index';

const RESOURCE_TYPES: (keyof Resources)[] = ['ORE', 'WOOD', 'GRAIN', 'CLOTH'];

/** A scripted participant that records everything it receives and can act on phase_start. */
class Bot implements MatchParticipant {
  readonly received: ServerMessageDraft[] = [];
  connected = true;
  orch!: Orchestrator;
  resources: Resources = { ORE: 0, WOOD: 0, GRAIN: 0, CLOTH: 0 };
  private seq = 0;

  constructor(
    readonly agentId: string,
    private readonly onPhase?: (self: Bot, phase: 'chat' | 'transfer', cycle: number) => void,
  ) {}

  send(message: ServerMessageDraft): void {
    this.received.push(message);
    if (message.type === 'match_start') this.resources = { ...message.payload.resources };
    if (message.type === 'state_update') this.resources = { ...message.payload.resources };
    if (message.type === 'phase_start' && this.onPhase) {
      this.onPhase(this, message.payload.phase as 'chat' | 'transfer', message.payload.cycle);
    }
  }

  chat(to: string, text: string): void {
    this.orch.submitAction(this.agentId, { v: 0, type: 'chat', seq: ++this.seq, payload: { matchId: 'm', to, text } });
  }

  transfer(to: string, resources: Partial<Resources>): void {
    this.orch.submitAction(this.agentId, { v: 0, type: 'transfer', seq: ++this.seq, payload: { matchId: 'm', to, resources } });
  }

  ownedResource(): keyof Resources | null {
    return RESOURCE_TYPES.find((t) => this.resources[t] > 0) ?? null;
  }
}

function config(overrides = {}) {
  return makeConfig(7, { players: 4, cycles: 3, chatDeadlineMs: 60_000, transferDeadlineMs: 30_000, ...overrides });
}

async function run(bots: Bot[], cfg = config(), sink = new MemoryEventSink()) {
  const orch = new Orchestrator('m', bots, cfg, sink);
  for (const b of bots) b.orch = orch;
  const promise = orch.run();
  await vi.runAllTimersAsync();
  const result = await promise;
  return { orch, result, sink };
}

const count = (events: MatchEvent[], type: MatchEvent['type']) => events.filter((e) => e.type === type).length;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('orchestrator — full lifecycle and replay', () => {
  it('runs setup, all cycles, scoring and announces the result to everyone', async () => {
    const trade = (self: Bot, phase: 'chat' | 'transfer') => {
      if (phase === 'chat') self.chat('all', 'offer');
      else {
        const owned = self.ownedResource();
        if (owned) self.transfer(nextId(self.agentId), { [owned]: 1 });
      }
    };
    const ids = ['a', 'b', 'c', 'd'];
    const nextId = (id: string) => ids[(ids.indexOf(id) + 1) % ids.length]!;
    const bots = ids.map((id) => new Bot(id, trade));

    const { result, sink } = await run(bots);

    expect(result.scores).toHaveLength(4);
    for (const b of bots) expect(b.received.some((m) => m.type === 'match_result')).toBe(true);

    // Expected structure of the log.
    expect(count(sink.events, 'match_created')).toBe(1);
    expect(count(sink.events, 'hand_dealt')).toBe(4);
    expect(count(sink.events, 'phase_started')).toBe(2 * 3);
    expect(count(sink.events, 'match_finished')).toBe(1);
    expect(sink.events.at(-1)!.type).toBe('match_finished');
  });

  it('is fully replayable from the event log (NFA-05)', async () => {
    const bots = ['a', 'b', 'c', 'd'].map(
      (id) => new Bot(id, (self, phase) => phase === 'chat' && self.chat('all', 'hi')),
    );
    const { result, sink } = await run(bots);

    const folded = sink.events.reduce(applyEvent, emptyState());
    expect(folded.phase).toBe('finished');
    expect(folded.result).toEqual(result);

    // Scoring the pre-final state reproduces the same result.
    const pre = sink.events.slice(0, -1).reduce(applyEvent, emptyState());
    expect(scoreMatch(pre)).toEqual(result);
  });
});

describe('orchestrator — visibility rules', () => {
  it('sends each agent only its own goal and withholds the seed', async () => {
    const bots = ['a', 'b', 'c', 'd'].map((id) => new Bot(id));
    await run(bots);
    for (const b of bots) {
      const starts = b.received.filter((m) => m.type === 'match_start');
      expect(starts).toHaveLength(1);
      expect(starts[0]!.payload.you).toBe(b.agentId);
      expect('seed' in starts[0]!.payload.config).toBe(false);
    }
  });

  it('delivers a DM only to sender and recipient', async () => {
    const bots = ['a', 'b', 'c', 'd'].map(
      (id) => new Bot(id, (self, phase, cycle) => phase === 'chat' && cycle === 1 && self.agentId === 'a' && self.chat('b', 'secret')),
    );
    await run(bots);
    const gotSecret = (id: string) =>
      bots.find((b) => b.agentId === id)!.received.some((m) => m.type === 'chat_received' && m.payload.text === 'secret');
    expect(gotSecret('a')).toBe(true);
    expect(gotSecret('b')).toBe(true);
    expect(gotSecret('c')).toBe(false);
    expect(gotSecret('d')).toBe(false);
  });
});

describe('orchestrator — robustness (NFA-03)', () => {
  it('defaults an idle player each phase without forfeiting and still scores them', async () => {
    const bots = ['a', 'b', 'c', 'd'].map(
      (id) => new Bot(id, id === 'c' ? undefined : (self, phase) => phase === 'chat' && self.chat('all', 'hi')),
    );
    const { result, sink } = await run(bots, config({ cycles: 2 }));

    const idleDefaults = sink.events.filter((e) => e.type === 'agent_defaulted' && e.agentId === 'c' && e.cause === 'timeout');
    expect(idleDefaults.length).toBeGreaterThan(0);
    expect(result.scores.some((s) => s.agentId === 'c')).toBe(true);
    const folded = sink.events.reduce(applyEvent, emptyState());
    expect(folded.players.find((p) => p.agentId === 'c')!.forfeited).toBe(false);
  });

  it('forfeits a disconnected player exactly once and excludes it from winning', async () => {
    const bots = ['a', 'b', 'c', 'd'].map(
      (id) => new Bot(id, (self, phase) => phase === 'chat' && self.chat('all', 'hi')),
    );
    bots.find((b) => b.agentId === 'd')!.connected = false;

    const { result, sink } = await run(bots);

    const disconnects = sink.events.filter((e) => e.type === 'agent_defaulted' && e.agentId === 'd' && e.cause === 'disconnect');
    expect(disconnects).toHaveLength(1);
    expect(result.winner).not.toContain('d');
    const folded = sink.events.reduce(applyEvent, emptyState());
    expect(folded.players.find((p) => p.agentId === 'd')!.forfeited).toBe(true);
  });
});

describe('orchestrator — deadlines and stray actions', () => {
  it('rejects an action for the wrong phase', async () => {
    const bots = ['a', 'b', 'c', 'd'].map(
      (id) => new Bot(id, id === 'a' ? (self, phase) => phase === 'chat' && self.transfer('b', { ORE: 1 }) : undefined),
    );
    const { sink } = await run(bots);

    const a = bots[0]!;
    expect(a.received.some((m) => m.type === 'error' && m.payload.code === 'BAD_PHASE')).toBe(true);
    // No transfer happened during a chat phase.
    const transfersInChat = sink.events.filter((e) => e.type === 'transfer_executed');
    expect(transfersInChat).toHaveLength(0);
  });

  it('discards actions submitted after the match has finished', async () => {
    const bots = ['a', 'b', 'c', 'd'].map((id) => new Bot(id));
    const { orch, sink } = await run(bots);
    const before = sink.events.length;
    orch.submitAction('a', { v: 0, type: 'chat', seq: 99, payload: { matchId: 'm', to: 'all', text: 'too late' } });
    expect(sink.events.length).toBe(before);
  });
});

describe('orchestrator — configuration and file log', () => {
  it('honours a custom cycle count', async () => {
    const bots = ['a', 'b', 'c', 'd'].map((id) => new Bot(id));
    const { sink } = await run(bots, config({ cycles: 1 }));
    expect(count(sink.events, 'phase_started')).toBe(2);
  });

  it('writes every event to matches/<matchId>.jsonl and replays from it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bota-'));
    try {
      const sink = new JsonlFileSink('m-file', dir);
      const bots = ['a', 'b', 'c', 'd'].map(
        (id) => new Bot(id, (self, phase) => phase === 'chat' && self.chat('all', 'hi')),
      );
      const { result } = await run(bots, config({ cycles: 2 }), sink);

      const lines = readFileSync(sink.path, 'utf8').trim().split('\n');
      const events = lines.map((l) => JSON.parse(l) as MatchEvent);
      const folded = events.reduce(applyEvent, emptyState());
      expect(folded.result).toEqual(result);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
