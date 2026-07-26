import { describe, expect, it } from 'vitest';
import {
  applyEvent,
  emptyResources,
  emptyState,
  initMatch,
  makeConfig,
  proposeChat,
  proposeTransfer,
  setupMatch,
  type MatchEvent,
  type MatchState,
} from '../src/index';

/** A small fixed match: 4 players, hands set so transfers are predictable. */
function fixture(): MatchState {
  const setup = setupMatch(makeConfig(2024, { players: 4 }), ['a', 'b', 'c', 'd']);
  return initMatch(setup);
}

/** Force a phase with fresh per-phase counters. */
function inPhase(state: MatchState, phase: 'chat' | 'transfer', cycle = 1): MatchState {
  return applyEvent(state, { type: 'phase_started', phase, cycle, deadline: '' });
}

describe('applyEvent — construction and purity', () => {
  it('builds players and market from match_created + hand_dealt', () => {
    const state = fixture();
    expect(state.players.map((p) => p.agentId)).toEqual(['a', 'b', 'c', 'd']);
    expect(state.market).not.toBeNull();
    for (const p of state.players) {
      const total = Object.values(p.resources).reduce((s, n) => s + n, 0);
      expect(total).toBe(8);
    }
  });

  it('does not mutate the input state', () => {
    const state = inPhase(fixture(), 'chat');
    const snapshot = JSON.stringify(state);
    applyEvent(state, { type: 'chat_sent', from: 'a', to: 'all', text: 'hi' });
    expect(JSON.stringify(state)).toBe(snapshot);
  });

  it('forfeits a player on disconnect/violation but not on timeout', () => {
    const base = inPhase(fixture(), 'chat');
    const timeout = applyEvent(base, { type: 'agent_defaulted', agentId: 'a', phase: 'chat', cause: 'timeout' });
    expect(timeout.players.find((p) => p.agentId === 'a')!.forfeited).toBe(false);

    const dropped = applyEvent(base, { type: 'agent_defaulted', agentId: 'a', phase: 'chat', cause: 'disconnect' });
    expect(dropped.players.find((p) => p.agentId === 'a')!.forfeited).toBe(true);

    const violated = applyEvent(base, { type: 'agent_defaulted', agentId: 'b', phase: 'chat', cause: 'violation' });
    expect(violated.players.find((p) => p.agentId === 'b')!.forfeited).toBe(true);
  });

  it('handles every MatchEvent variant without throwing', () => {
    let s = emptyState();
    const events: MatchEvent[] = [
      { type: 'match_created', config: makeConfig(1, { players: 4 }), players: ['a', 'b', 'c', 'd'], market: { ORE: 1, WOOD: 1, GRAIN: 1, CLOTH: 1 } },
      { type: 'hand_dealt', agentId: 'a', resources: { ORE: 8, WOOD: 0, GRAIN: 0, CLOTH: 0 }, goal: { requires: {}, bonus: 0 } },
      { type: 'phase_started', phase: 'chat', cycle: 1, deadline: '' },
      { type: 'chat_sent', from: 'a', to: 'all', text: 'hello' },
      { type: 'action_rejected', agentId: 'b', reason: 'test' },
      { type: 'agent_defaulted', agentId: 'c', phase: 'chat', cause: 'timeout' },
      { type: 'phase_started', phase: 'transfer', cycle: 1, deadline: '' },
      { type: 'transfer_executed', from: 'a', to: 'b', resources: { ORE: 3 } },
      { type: 'match_finished', result: { scores: [], winner: [], marginToWinner: {}, potPayout: {} } },
    ];
    for (const e of events) s = applyEvent(s, e);
    expect(s.phase).toBe('finished');
    expect(s.result).not.toBeNull();
  });
});

describe('applyEvent — transfers change resources, chat does not', () => {
  it('moves resources unilaterally on transfer_executed', () => {
    const before = inPhase(fixture(), 'transfer');
    const a0 = before.players.find((p) => p.agentId === 'a')!.resources.ORE;
    const b0 = before.players.find((p) => p.agentId === 'b')!.resources.ORE;
    // Give 'a' enough ORE deterministically first.
    const seeded = applyEvent(before, { type: 'transfer_executed', from: 'a', to: 'b', resources: { ORE: Math.min(a0, 1) } });
    const a1 = seeded.players.find((p) => p.agentId === 'a')!.resources.ORE;
    const b1 = seeded.players.find((p) => p.agentId === 'b')!.resources.ORE;
    expect(a1).toBe(a0 - Math.min(a0, 1));
    expect(b1).toBe(b0 + Math.min(a0, 1));
  });

  it('leaves resources untouched on chat_sent', () => {
    const state = inPhase(fixture(), 'chat');
    const next = applyEvent(state, { type: 'chat_sent', from: 'a', to: 'all', text: 'trust me' });
    expect(next.players).toEqual(state.players);
    expect(next.chatCount['a']).toBe(1);
  });
});

describe('proposeChat — limits and phase binding', () => {
  it('rejects chat outside the chat phase', () => {
    const state = inPhase(fixture(), 'transfer');
    expect(proposeChat(state, 'a', 'all', 'hi').type).toBe('action_rejected');
  });

  it('accepts a valid broadcast', () => {
    const state = inPhase(fixture(), 'chat');
    expect(proposeChat(state, 'a', 'all', 'hi').type).toBe('chat_sent');
  });

  it('rejects an over-long message', () => {
    const state = inPhase(fixture(), 'chat');
    const long = 'x'.repeat(501);
    expect(proposeChat(state, 'a', 'all', long)).toMatchObject({ type: 'action_rejected', reason: 'message too long' });
  });

  it('rejects once the per-phase chat limit is reached', () => {
    let state = inPhase(fixture(), 'chat');
    for (let i = 0; i < 3; i++) {
      const e = proposeChat(state, 'a', 'all', 'hi');
      expect(e.type).toBe('chat_sent');
      state = applyEvent(state, e);
    }
    expect(proposeChat(state, 'a', 'all', 'hi')).toMatchObject({ type: 'action_rejected', reason: 'chat limit reached' });
  });

  it('rejects unknown recipient and self-DM', () => {
    const state = inPhase(fixture(), 'chat');
    expect(proposeChat(state, 'a', 'zzz', 'hi').type).toBe('action_rejected');
    expect(proposeChat(state, 'a', 'a', 'hi').type).toBe('action_rejected');
  });
});

describe('proposeTransfer — limits, phase binding and solvency', () => {
  it('rejects transfer outside the transfer phase', () => {
    const state = inPhase(fixture(), 'chat');
    expect(proposeTransfer(state, 'a', 'b', { ORE: 1 }).type).toBe('action_rejected');
  });

  it('rejects transferring more than the sender holds', () => {
    const state = inPhase(fixture(), 'transfer');
    expect(proposeTransfer(state, 'a', 'b', { ORE: 999 })).toMatchObject({
      type: 'action_rejected',
      reason: 'insufficient resources',
    });
  });

  it('rejects an empty transfer, self-transfer and unknown recipient', () => {
    const state = inPhase(fixture(), 'transfer');
    expect(proposeTransfer(state, 'a', 'b', {}).type).toBe('action_rejected');
    expect(proposeTransfer(state, 'a', 'a', { ORE: 1 }).type).toBe('action_rejected');
    expect(proposeTransfer(state, 'a', 'zzz', { ORE: 1 }).type).toBe('action_rejected');
  });

  it('rejects negative or fractional amounts', () => {
    const state = inPhase(fixture(), 'transfer');
    expect(proposeTransfer(state, 'a', 'b', { ORE: -1 }).type).toBe('action_rejected');
    expect(proposeTransfer(state, 'a', 'b', { ORE: 1.5 }).type).toBe('action_rejected');
  });

  it('accepts a solvent transfer and enforces the per-phase transfer limit', () => {
    let state = inPhase(fixture(), 'transfer');
    // 'a' holds a full hand of 8 cards; give single cards it definitely owns.
    const owned = Object.entries(state.players.find((p) => p.agentId === 'a')!.resources)
      .filter(([, n]) => n > 0)
      .map(([t]) => t);
    let made = 0;
    for (const t of owned) {
      if (made >= 3) break;
      const e = proposeTransfer(state, 'a', 'b', { [t]: 1 });
      expect(e.type).toBe('transfer_executed');
      state = applyEvent(state, e);
      made++;
    }
    // 4th transfer must be rejected by the limit (transfersPerPhase = 3).
    const anyOwned = state.players.find((p) => p.agentId === 'a')!;
    const t = Object.entries(anyOwned.resources).find(([, n]) => n > 0)?.[0];
    if (t) {
      expect(proposeTransfer(state, 'a', 'b', { [t]: 1 })).toMatchObject({
        type: 'action_rejected',
        reason: 'transfer limit reached',
      });
    }
  });
});
