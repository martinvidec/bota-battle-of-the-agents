/**
 * BotA wire protocol v0 (FA-02, NFA-07).
 *
 * JSON-over-WebSocket messages exchanged between the server and agents. Every
 * message shares the {@link Envelope} shape `{ v, type, seq, payload }`. These
 * types are the single source of truth for the protocol; `docs/PROTOCOL.md`
 * documents the same contract in prose so a third party can build an agent
 * without reading server code.
 *
 * This is the *public* wire format and is deliberately distinct from the
 * server-internal {@link MatchEvent} log. In particular it never carries the
 * match seed or another player's hand or goal (see visibility rules in
 * docs/PROTOCOL.md) — the seed alone would let an agent reconstruct every
 * secret via deterministic setup.
 */
import type { GoalCard, Market, MatchConfig, MatchPhase, MatchResult, Resources } from './types.js';

/** The protocol version carried in every envelope's `v` field. */
export const PROTOCOL_VERSION = 0 as const;

/** Common envelope for every protocol message. */
export interface Envelope<T extends string, P> {
  v: typeof PROTOCOL_VERSION;
  /** Discriminates the message; see {@link ClientMessage} / {@link ServerMessage}. */
  type: T;
  /** Monotonic per-sender sequence number, starting at 1. Errors echo the offending client `seq`. */
  seq: number;
  payload: P;
}

/**
 * Match parameters visible to agents — the full {@link MatchConfig} minus the
 * seed. The seed is withheld because setup is deterministic from seed + player
 * ids, so revealing it would expose every player's secret goal and hand.
 */
export type PublicMatchConfig = Omit<MatchConfig, 'seed'>;

/** One incoming transfer observed since the previous state update. */
export interface TransferReceipt {
  from: string;
  resources: Partial<Resources>;
}

export type ChatScope = 'broadcast' | 'dm';

// --- Client → Server payloads ------------------------------------------------

export interface RegisterPayload {
  name: string;
  token: string;
}

export type JoinQueuePayload = Record<string, never>;

export interface ChatPayload {
  matchId: string;
  /** A player id, or `'all'` to broadcast. */
  to: string | 'all';
  text: string;
}

export interface TransferPayload {
  matchId: string;
  to: string;
  resources: Partial<Resources>;
}

// --- Server → Client payloads ------------------------------------------------

export interface RegisteredPayload {
  agentId: string;
}

export interface MatchStartPayload {
  matchId: string;
  /** The receiving agent's own id. */
  you: string;
  /** All player ids in seating order. */
  players: string[];
  /** Public resource prices. */
  market: Market;
  /** The receiving agent's own starting hand (never another player's). */
  resources: Resources;
  /** The receiving agent's own secret goal (never another player's). */
  goal: GoalCard;
  /** Match parameters without the seed. */
  config: PublicMatchConfig;
}

export interface PhaseStartPayload {
  matchId: string;
  phase: MatchPhase;
  cycle: number;
  /** ISO‑8601 deadline after which pending actions for this phase are dropped. */
  deadline: string;
}

export interface ChatReceivedPayload {
  matchId: string;
  from: string;
  scope: ChatScope;
  text: string;
}

export interface StateUpdatePayload {
  matchId: string;
  /** The receiving agent's own current hand. */
  resources: Resources;
  /** Transfers received since the previous update. */
  transfersIn: TransferReceipt[];
}

export interface PhaseEndPayload {
  matchId: string;
  phase: MatchPhase;
  cycle: number;
}

export interface MatchResultPayload {
  matchId: string;
  result: MatchResult;
}

/** Machine-readable failure codes (see docs/PROTOCOL.md). */
export type ErrorCode =
  | 'BAD_VERSION'
  | 'BAD_MESSAGE'
  | 'UNAUTHENTICATED'
  | 'NOT_IN_MATCH'
  | 'BAD_PHASE'
  | 'LIMIT_EXCEEDED'
  | 'INVALID_ACTION';

export const ERROR_CODES: readonly ErrorCode[] = [
  'BAD_VERSION',
  'BAD_MESSAGE',
  'UNAUTHENTICATED',
  'NOT_IN_MATCH',
  'BAD_PHASE',
  'LIMIT_EXCEEDED',
  'INVALID_ACTION',
];

export interface ErrorPayload {
  code: ErrorCode;
  message: string;
  /** The `seq` of the client message that caused the error, if any. */
  seq?: number;
}

// --- Message unions ----------------------------------------------------------

export type Register = Envelope<'register', RegisterPayload>;
export type JoinQueue = Envelope<'join_queue', JoinQueuePayload>;
export type Chat = Envelope<'chat', ChatPayload>;
export type Transfer = Envelope<'transfer', TransferPayload>;

export type Registered = Envelope<'registered', RegisteredPayload>;
export type MatchStart = Envelope<'match_start', MatchStartPayload>;
export type PhaseStart = Envelope<'phase_start', PhaseStartPayload>;
export type ChatReceived = Envelope<'chat_received', ChatReceivedPayload>;
export type StateUpdate = Envelope<'state_update', StateUpdatePayload>;
export type PhaseEnd = Envelope<'phase_end', PhaseEndPayload>;
export type MatchResultMessage = Envelope<'match_result', MatchResultPayload>;
export type ErrorMessage = Envelope<'error', ErrorPayload>;

export type ClientMessage = Register | JoinQueue | Chat | Transfer;
export type ServerMessage =
  | Registered
  | MatchStart
  | PhaseStart
  | ChatReceived
  | StateUpdate
  | PhaseEnd
  | MatchResultMessage
  | ErrorMessage;
export type ProtocolMessage = ClientMessage | ServerMessage;

export const CLIENT_MESSAGE_TYPES: readonly ClientMessage['type'][] = ['register', 'join_queue', 'chat', 'transfer'];
export const SERVER_MESSAGE_TYPES: readonly ServerMessage['type'][] = [
  'registered',
  'match_start',
  'phase_start',
  'chat_received',
  'state_update',
  'phase_end',
  'match_result',
  'error',
];
