import { describe, expect, it } from 'vitest';
import type { ErrorPayload, ServerMessage } from '@bota/core';
import { AgentClient, type ClientTransport } from '../src/index';

/** A fake transport that captures sent frames and lets the test drive incoming messages. */
class FakeTransport implements ClientTransport {
  readonly sent: string[] = [];
  private openH?: () => void;
  private msgH?: (data: string) => void;
  private closeH?: () => void;
  private errH?: (error: unknown) => void;

  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closeH?.();
  }
  onOpen(handler: () => void): void {
    this.openH = handler;
  }
  onMessage(handler: (data: string) => void): void {
    this.msgH = handler;
  }
  onClose(handler: () => void): void {
    this.closeH = handler;
  }
  onError(handler: (error: unknown) => void): void {
    this.errH = handler;
  }

  fireOpen(): void {
    this.openH?.();
  }
  fireError(error: unknown): void {
    this.errH?.(error);
  }
  drop(): void {
    this.closeH?.();
  }
  deliver(message: ServerMessage): void {
    this.msgH?.(JSON.stringify(message));
  }
  frame(i: number): any {
    return JSON.parse(this.sent[i]!);
  }
  last(): any {
    return JSON.parse(this.sent.at(-1)!);
  }
}

function makeClient() {
  const transport = new FakeTransport();
  const client = new AgentClient({ url: 'ws://x', name: 'bot', token: 't', transportFactory: () => transport });
  return { client, transport };
}

const registered: ServerMessage = { v: 0, type: 'registered', seq: 1, payload: { agentId: 'bot#1' } };

const matchStart: ServerMessage = {
  v: 0,
  type: 'match_start',
  seq: 2,
  payload: {
    matchId: 'm',
    you: 'bot#1',
    players: ['bot#1', 'rival'],
    market: { ORE: 2, WOOD: 1, GRAIN: 3, CLOTH: 4 },
    resources: { ORE: 3, WOOD: 2, GRAIN: 1, CLOTH: 2 },
    goal: { requires: { ORE: 3, CLOTH: 2 }, bonus: 12 },
    config: {
      players: 2,
      cycles: 3,
      chatMessagesPerPhase: 3,
      maxChatLength: 500,
      transfersPerPhase: 3,
      chatDeadlineMs: 60_000,
      transferDeadlineMs: 30_000,
      stake: 10,
    },
  },
};

describe('AgentClient — connection and registration', () => {
  it('connects, registers and joins the queue with a few calls', async () => {
    const { client, transport } = makeClient();
    const connectP = client.connect();
    transport.fireOpen();
    await connectP;

    const regP = client.register();
    expect(transport.frame(0)).toMatchObject({ v: 0, type: 'register', seq: 1, payload: { name: 'bot', token: 't' } });

    transport.deliver(registered);
    expect(await regP).toBe('bot#1');
    expect(client.agentId).toBe('bot#1');

    client.joinQueue();
    expect(transport.last()).toMatchObject({ type: 'join_queue', seq: 2, payload: {} });
  });

  it('join() drives connect + register + queue', async () => {
    const { client, transport } = makeClient();
    const joinP = client.join();
    transport.fireOpen();
    await Promise.resolve();
    transport.deliver(registered);
    expect(await joinP).toBe('bot#1');
    expect(transport.last()).toMatchObject({ type: 'join_queue' });
  });

  it('rejects register on an error response', async () => {
    const { client, transport } = makeClient();
    const connectP = client.connect();
    transport.fireOpen();
    await connectP;
    const regP = client.register();
    transport.deliver({ v: 0, type: 'error', seq: 1, payload: { code: 'UNAUTHENTICATED', message: 'no' } });
    await expect(regP).rejects.toThrow(/UNAUTHENTICATED/);
  });
});

describe('AgentClient — outgoing actions', () => {
  it('stamps v and a monotonic seq, using the tracked matchId', () => {
    const { client, transport } = makeClient();
    transport.deliver(matchStart);
    const s1 = client.chat('all', 'hi');
    const s2 = client.transfer('rival', { ORE: 1 });
    expect(transport.frame(0)).toMatchObject({ v: 0, type: 'chat', seq: 1, payload: { matchId: 'm', to: 'all', text: 'hi' } });
    expect(transport.frame(1)).toMatchObject({ v: 0, type: 'transfer', seq: 2, payload: { matchId: 'm', to: 'rival', resources: { ORE: 1 } } });
    expect([s1, s2]).toEqual([1, 2]);
  });

  it('throws when acting before a match has started', () => {
    const { client } = makeClient();
    expect(() => client.chat('all', 'hi')).toThrow(/not in a match/);
  });
});

describe('AgentClient — last-known state', () => {
  it('tracks resources, goal, players, market and config (no seed) from match_start', () => {
    const { client, transport } = makeClient();
    transport.deliver(matchStart);
    expect(client.matchId).toBe('m');
    expect(client.players).toEqual(['bot#1', 'rival']);
    expect(client.resources).toEqual({ ORE: 3, WOOD: 2, GRAIN: 1, CLOTH: 2 });
    expect(client.goal).toEqual({ requires: { ORE: 3, CLOTH: 2 }, bonus: 12 });
    expect('seed' in client.config!).toBe(false);
  });

  it('updates phase/cycle and resources from phase_start and state_update', () => {
    const { client, transport } = makeClient();
    transport.deliver(matchStart);
    transport.deliver({ v: 0, type: 'phase_start', seq: 3, payload: { matchId: 'm', phase: 'transfer', cycle: 2, deadline: '2026-01-01T00:00:00Z' } });
    expect(client.phase).toBe('transfer');
    expect(client.cycle).toBe(2);
    transport.deliver({ v: 0, type: 'state_update', seq: 4, payload: { matchId: 'm', resources: { ORE: 5, WOOD: 2, GRAIN: 1, CLOTH: 0 }, transfersIn: [{ from: 'rival', resources: { ORE: 2 } }] } });
    expect(client.resources).toEqual({ ORE: 5, WOOD: 2, GRAIN: 1, CLOTH: 0 });
  });
});

describe('AgentClient — events and lifecycle', () => {
  it('delivers typed events and marks the match finished on the result', () => {
    const { client, transport } = makeClient();
    const chats: string[] = [];
    let finished = false;
    client.on('chat_received', (p) => chats.push(p.text));
    client.on('match_result', () => (finished = true));

    transport.deliver({ v: 0, type: 'chat_received', seq: 1, payload: { matchId: 'm', from: 'rival', scope: 'broadcast', text: 'deal?' } });
    transport.deliver({ v: 0, type: 'match_result', seq: 2, payload: { matchId: 'm', result: { scores: [], winner: [], marginToWinner: {}, potPayout: {} } } });

    expect(chats).toEqual(['deal?']);
    expect(finished).toBe(true);
    expect(client.phase).toBe('finished');
  });

  it('surfaces server error responses as events', () => {
    const { client, transport } = makeClient();
    const errors: ErrorPayload[] = [];
    client.on('error', (e) => errors.push(e));
    transport.deliver({ v: 0, type: 'error', seq: 1, payload: { code: 'LIMIT_EXCEEDED', message: 'too many', seq: 9 } });
    expect(errors).toEqual([{ code: 'LIMIT_EXCEEDED', message: 'too many', seq: 9 }]);
  });

  it('signals a disconnect as a close event', () => {
    const { client, transport } = makeClient();
    const reasons: string[] = [];
    client.on('close', (r) => reasons.push(r));
    transport.fireOpen();
    expect(client.connected).toBe(true);
    transport.drop();
    expect(reasons).toHaveLength(1);
    expect(client.connected).toBe(false);
  });
});
