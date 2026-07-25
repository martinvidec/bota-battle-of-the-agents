/**
 * Core data model for the game "Der Basar" (spec §2.2).
 *
 * These types are the shared vocabulary between engine, server, sdk and agents.
 * They contain no behaviour and no IO.
 */

export type ResourceType = 'ORE' | 'WOOD' | 'GRAIN' | 'CLOTH';

/** Canonical resource order — iterate this so seeded draws stay deterministic. */
export const RESOURCE_TYPES: readonly ResourceType[] = ['ORE', 'WOOD', 'GRAIN', 'CLOTH'];

/** A count of each resource type (a player's hand). */
export type Resources = Record<ResourceType, number>;

/** Public per-resource prices for a match (1–4 each). Same shape as {@link Resources} but semantically prices, not counts. */
export type Market = Record<ResourceType, number>;

/** A player's secret objective: hold at least `requires` at scoring time to earn `bonus`. */
export interface GoalCard {
  requires: Partial<Resources>;
  bonus: number;
}

/** Immutable parameters of a single match. */
export interface MatchConfig {
  seed: number;
  /** Number of players, 4–6 (default 5). */
  players: number;
  /** Negotiation cycles (chat + transfer phase each), default 3. */
  cycles: number;
  /** Max chat messages per agent per chat phase. */
  chatMessagesPerPhase: number;
  /** Max characters per chat message. */
  maxChatLength: number;
  /** Max transfers per agent per transfer phase. */
  transfersPerPhase: number;
  /** Chat phase deadline in ms. */
  chatDeadlineMs: number;
  /** Transfer phase deadline in ms. */
  transferDeadlineMs: number;
  /** Chips each player stakes into the pot. */
  stake: number;
}

/** Per-player mutable state during a match. */
export interface PlayerState {
  agentId: string;
  resources: Resources;
  /** Secret — only ever revealed to the owning player until the match ends. */
  goal: GoalCard;
  forfeited: boolean;
}

export type MatchPhase = 'chat' | 'transfer' | 'finished';

/** Result of scoring one player (spec §2.2). */
export interface PlayerScore {
  agentId: string;
  total: number;
  goalMet: boolean;
  goalBonus: number;
  marketValue: number;
  /** Near-miss (FA-08): what was still missing from the goal at scoring time. */
  missing: Partial<Resources>;
}

/** Final match outcome, including the explicit near-miss margins (FA-08). */
export interface MatchResult {
  scores: PlayerScore[];
  /** One or more winners; the pot is split on a tie. */
  winner: string[];
  marginToWinner: Record<string, number>;
  potPayout: Record<string, number>;
}

/**
 * The append-only event log. Applying these in order reconstructs a match
 * (NFA-01/NFA-05). Timestamps on `phase_started` are set by the orchestrator.
 */
export type MatchEvent =
  | { type: 'match_created'; config: MatchConfig; players: string[]; market: Market }
  | { type: 'hand_dealt'; agentId: string; resources: Resources; goal: GoalCard }
  | { type: 'phase_started'; phase: MatchPhase; cycle: number; deadline: string }
  | { type: 'chat_sent'; from: string; to: string | 'all'; text: string }
  | { type: 'transfer_executed'; from: string; to: string; resources: Partial<Resources> }
  | { type: 'action_rejected'; agentId: string; reason: string }
  | { type: 'agent_defaulted'; agentId: string; phase: MatchPhase; cause: 'timeout' | 'disconnect' | 'violation' }
  | { type: 'match_finished'; result: MatchResult };

/** Deterministic starting position produced by {@link setupMatch}. */
export interface MatchSetup {
  config: MatchConfig;
  market: Market;
  players: PlayerState[];
}

/**
 * Derived current state of a match, rebuilt by folding the event log
 * (see `applyEvent`). `config`/`market` are null only in the empty state
 * before `match_created` has been applied.
 */
export interface MatchState {
  config: MatchConfig | null;
  market: Market | null;
  players: PlayerState[];
  phase: MatchPhase;
  /** 1‑based negotiation cycle; 0 before the first phase starts. */
  cycle: number;
  /** Chat messages sent this phase, per agent (reset each `phase_started`). */
  chatCount: Record<string, number>;
  /** Transfers made this phase, per agent (reset each `phase_started`). */
  transferCount: Record<string, number>;
  result: MatchResult | null;
}

/** A fresh zeroed resource record. */
export function emptyResources(): Resources {
  return { ORE: 0, WOOD: 0, GRAIN: 0, CLOTH: 0 };
}

/** Default match parameters (everything except the seed). */
export const DEFAULT_CONFIG: Omit<MatchConfig, 'seed'> = {
  players: 5,
  cycles: 3,
  chatMessagesPerPhase: 3,
  maxChatLength: 500,
  transfersPerPhase: 3,
  chatDeadlineMs: 60_000,
  transferDeadlineMs: 30_000,
  stake: 10,
};

/** Build a {@link MatchConfig} from a seed, overriding any defaults. */
export function makeConfig(seed: number, overrides: Partial<Omit<MatchConfig, 'seed'>> = {}): MatchConfig {
  return { seed, ...DEFAULT_CONFIG, ...overrides };
}
