import { describe, expect, it } from 'vitest';
import {
  CLIENT_MESSAGE_TYPES,
  ERROR_CODES,
  PROTOCOL_VERSION,
  SERVER_MESSAGE_TYPES,
  type ClientMessage,
  type ServerMessage,
} from '../src/index';

/** One example of every message, so the discriminated unions stay exhaustive. */
const clientMessages: ClientMessage[] = [
  { v: 0, type: 'register', seq: 1, payload: { name: 'bot', token: 't' } },
  { v: 0, type: 'join_queue', seq: 2, payload: {} },
  { v: 0, type: 'chat', seq: 3, payload: { matchId: 'm', to: 'all', text: 'hi' } },
  { v: 0, type: 'transfer', seq: 4, payload: { matchId: 'm', to: 'b', resources: { ORE: 1 } } },
];

const serverMessages: ServerMessage[] = [
  { v: 0, type: 'registered', seq: 1, payload: { agentId: 'a' } },
  {
    v: 0,
    type: 'match_start',
    seq: 2,
    payload: {
      matchId: 'm',
      you: 'a',
      players: ['a', 'b'],
      market: { ORE: 1, WOOD: 1, GRAIN: 1, CLOTH: 1 },
      resources: { ORE: 8, WOOD: 0, GRAIN: 0, CLOTH: 0 },
      goal: { requires: { ORE: 3 }, bonus: 12 },
      config: {
        players: 5,
        cycles: 3,
        chatMessagesPerPhase: 3,
        maxChatLength: 500,
        transfersPerPhase: 3,
        chatDeadlineMs: 60_000,
        transferDeadlineMs: 30_000,
        stake: 10,
      },
    },
  },
  { v: 0, type: 'phase_start', seq: 3, payload: { matchId: 'm', phase: 'chat', cycle: 1, deadline: '2026-01-01T00:00:00Z' } },
  { v: 0, type: 'chat_received', seq: 4, payload: { matchId: 'm', from: 'b', scope: 'broadcast', text: 'hi' } },
  { v: 0, type: 'state_update', seq: 5, payload: { matchId: 'm', resources: { ORE: 8, WOOD: 0, GRAIN: 0, CLOTH: 0 }, transfersIn: [] } },
  { v: 0, type: 'phase_end', seq: 6, payload: { matchId: 'm', phase: 'chat', cycle: 1 } },
  { v: 0, type: 'match_result', seq: 7, payload: { matchId: 'm', result: { scores: [], winner: [], marginToWinner: {}, potPayout: {} } } },
  { v: 0, type: 'error', seq: 8, payload: { code: 'BAD_PHASE', message: 'not in chat phase', seq: 3 } },
];

describe('protocol v0', () => {
  it('stamps every message with v = PROTOCOL_VERSION (0)', () => {
    for (const m of [...clientMessages, ...serverMessages]) {
      expect(m.v).toBe(PROTOCOL_VERSION);
      expect(PROTOCOL_VERSION).toBe(0);
    }
  });

  it('covers exactly the documented client and server message types', () => {
    expect(new Set(clientMessages.map((m) => m.type))).toEqual(new Set(CLIENT_MESSAGE_TYPES));
    expect(new Set(serverMessages.map((m) => m.type))).toEqual(new Set(SERVER_MESSAGE_TYPES));
  });

  it('withholds the seed from the match_start config (visibility rule)', () => {
    const start = serverMessages.find((m) => m.type === 'match_start')!;
    expect('seed' in start.payload).toBe(false);
  });

  it('exposes the documented error codes', () => {
    expect(ERROR_CODES).toContain('LIMIT_EXCEEDED');
    expect(ERROR_CODES).toContain('BAD_PHASE');
  });
});
