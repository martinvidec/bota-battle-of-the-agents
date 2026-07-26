/**
 * The deterministic state machine for "Der Basar" (FA-01, NFA-02).
 *
 * Two pure roles, kept separate:
 *
 *  - `propose*` decides: given a *proposed* action it returns the canonical
 *    event (`chat_sent` / `transfer_executed`) or an `action_rejected` event.
 *    The orchestrator uses this to validate agent actions.
 *  - `applyEvent` applies a canonical event to state. It handles every
 *    `MatchEvent` variant, so replaying a log reconstructs a match (NFA-05).
 *
 * Invariant: chat never changes resources — only transfers do, and transfers
 * are unilateral and immediate. The engine never interprets chat content; it
 * only checks limits.
 */
import type { MatchEvent, MatchSetup, MatchState, PlayerState, Resources } from './types.js';
import { emptyResources, RESOURCE_TYPES } from './types.js';

/** A truly empty state, before any event has been applied. */
export function emptyState(): MatchState {
  return {
    config: null,
    market: null,
    players: [],
    phase: 'chat',
    cycle: 0,
    chatCount: {},
    transferCount: {},
    result: null,
  };
}

/** The events that establish the starting position of a match. */
export function setupEvents(setup: MatchSetup): MatchEvent[] {
  return [
    { type: 'match_created', config: setup.config, players: setup.players.map((p) => p.agentId), market: setup.market },
    ...setup.players.map(
      (p): MatchEvent => ({ type: 'hand_dealt', agentId: p.agentId, resources: p.resources, goal: p.goal }),
    ),
  ];
}

/** Build the ready match state (post-deal, before phase 1) from a setup. */
export function initMatch(setup: MatchSetup): MatchState {
  return setupEvents(setup).reduce(applyEvent, emptyState());
}

/**
 * Apply a canonical event to state, returning a new state. Pure and exhaustive.
 * `action_rejected` and `agent_defaulted` are recorded but change no resources
 * (a defaulted agent simply passes).
 */
export function applyEvent(state: MatchState, event: MatchEvent): MatchState {
  switch (event.type) {
    case 'match_created':
      return {
        ...state,
        config: event.config,
        market: event.market,
        players: event.players.map((agentId) => ({
          agentId,
          resources: emptyResources(),
          goal: { requires: {}, bonus: 0 },
          forfeited: false,
        })),
      };

    case 'hand_dealt':
      return {
        ...state,
        players: state.players.map((p) =>
          p.agentId === event.agentId ? { ...p, resources: { ...event.resources }, goal: event.goal } : p,
        ),
      };

    case 'phase_started': {
      // A new phase resets each agent's per-phase action budget.
      const chatCount: Record<string, number> = {};
      const transferCount: Record<string, number> = {};
      for (const p of state.players) {
        chatCount[p.agentId] = 0;
        transferCount[p.agentId] = 0;
      }
      return { ...state, phase: event.phase, cycle: event.cycle, chatCount, transferCount };
    }

    case 'chat_sent':
      // Chat has NO effect on resources — only the per-phase counter moves.
      return { ...state, chatCount: bump(state.chatCount, event.from) };

    case 'transfer_executed':
      return {
        ...state,
        players: state.players.map((p) => {
          if (p.agentId === event.from) return { ...p, resources: subtract(p.resources, event.resources) };
          if (p.agentId === event.to) return { ...p, resources: add(p.resources, event.resources) };
          return p;
        }),
        transferCount: bump(state.transferCount, event.from),
      };

    case 'action_rejected':
      return state;

    case 'agent_defaulted':
      // A timeout is a pass (no state change). A disconnect or repeated
      // violation forfeits the player — recorded as state so it replays.
      if (event.cause === 'timeout') return state;
      return {
        ...state,
        players: state.players.map((p) => (p.agentId === event.agentId ? { ...p, forfeited: true } : p)),
      };

    case 'match_finished':
      return { ...state, phase: 'finished', result: event.result };

    default: {
      const exhaustive: never = event;
      return exhaustive;
    }
  }
}

/** Validate a proposed chat message; returns `chat_sent` or `action_rejected`. */
export function proposeChat(state: MatchState, from: string, to: string, text: string): MatchEvent {
  const reject = (reason: string): MatchEvent => ({ type: 'action_rejected', agentId: from, reason });
  const sender = requirePlayer(state, from);

  if (state.phase !== 'chat') return reject('not in chat phase');
  if (!sender) return reject('unknown sender');
  if (sender.forfeited) return reject('sender forfeited');
  if (to !== 'all') {
    if (to === from) return reject('cannot address yourself');
    if (!requirePlayer(state, to)) return reject('unknown recipient');
  }
  if (state.config && text.length > state.config.maxChatLength) return reject('message too long');
  if (limitReached(state.chatCount, from, state.config?.chatMessagesPerPhase)) return reject('chat limit reached');

  return { type: 'chat_sent', from, to, text };
}

/** Validate a proposed transfer; returns `transfer_executed` or `action_rejected`. */
export function proposeTransfer(
  state: MatchState,
  from: string,
  to: string,
  resources: Partial<Resources>,
): MatchEvent {
  const reject = (reason: string): MatchEvent => ({ type: 'action_rejected', agentId: from, reason });
  const sender = requirePlayer(state, from);

  if (state.phase !== 'transfer') return reject('not in transfer phase');
  if (!sender) return reject('unknown sender');
  if (sender.forfeited) return reject('sender forfeited');
  if (to === from) return reject('cannot transfer to yourself');
  if (!requirePlayer(state, to)) return reject('unknown recipient');
  if (limitReached(state.transferCount, from, state.config?.transfersPerPhase)) return reject('transfer limit reached');

  let anyPositive = false;
  for (const type of RESOURCE_TYPES) {
    const amount = resources[type] ?? 0;
    if (!Number.isInteger(amount) || amount < 0) return reject('invalid transfer amount');
    if (amount > 0) {
      anyPositive = true;
      if (sender.resources[type] < amount) return reject('insufficient resources');
    }
  }
  if (!anyPositive) return reject('empty transfer');

  return { type: 'transfer_executed', from, to, resources };
}

function requirePlayer(state: MatchState, id: string): PlayerState | undefined {
  return state.players.find((p) => p.agentId === id);
}

function limitReached(counter: Record<string, number>, id: string, limit: number | undefined): boolean {
  if (limit === undefined) return false;
  return (counter[id] ?? 0) >= limit;
}

function bump(counter: Record<string, number>, id: string): Record<string, number> {
  return { ...counter, [id]: (counter[id] ?? 0) + 1 };
}

function subtract(base: Resources, delta: Partial<Resources>): Resources {
  const out = { ...base };
  for (const type of RESOURCE_TYPES) out[type] -= delta[type] ?? 0;
  return out;
}

function add(base: Resources, delta: Partial<Resources>): Resources {
  const out = { ...base };
  for (const type of RESOURCE_TYPES) out[type] += delta[type] ?? 0;
  return out;
}
