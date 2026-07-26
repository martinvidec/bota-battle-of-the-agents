import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startGateway, type Gateway, type Session } from '../src/index';

/** A tiny buffering WebSocket client for driving the gateway in tests. */
class TestClient {
  private readonly socket: WebSocket;
  private readonly buffer: any[] = [];
  private readonly waiters: ((m: any) => void)[] = [];
  private seq = 0;
  readonly ready: Promise<void>;

  constructor(port: number) {
    this.socket = new WebSocket(`ws://127.0.0.1:${port}`);
    this.ready = new Promise((resolve, reject) => {
      this.socket.on('open', () => resolve());
      this.socket.on('error', reject);
    });
    this.socket.on('message', (data) => {
      const message = JSON.parse(data.toString());
      const waiter = this.waiters.shift();
      if (waiter) waiter(message);
      else this.buffer.push(message);
    });
  }

  /** Send a framed client message with an auto-incremented seq. */
  send(type: string, payload: unknown): number {
    const seq = ++this.seq;
    this.socket.send(JSON.stringify({ v: 0, type, seq, payload }));
    return seq;
  }

  /** Send a raw (possibly malformed) frame verbatim. */
  sendRaw(frame: string): void {
    this.socket.send(frame);
  }

  next(): Promise<any> {
    const buffered = this.buffer.shift();
    if (buffered) return Promise.resolve(buffered);
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  close(): void {
    this.socket.close();
  }
}

function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() - start > timeoutMs) return reject(new Error('waitFor timed out'));
      setTimeout(tick, 5);
    };
    tick();
  });
}

let gateway: Gateway | null = null;
const clients: TestClient[] = [];

afterEach(async () => {
  for (const c of clients) c.close();
  clients.length = 0;
  if (gateway) {
    await gateway.close();
    gateway = null;
  }
});

async function client(): Promise<TestClient> {
  const c = new TestClient(gateway!.port);
  await c.ready;
  clients.push(c);
  return c;
}

describe('gateway — registration', () => {
  it('starts on an ephemeral port and registers a valid agent', async () => {
    gateway = await startGateway({ port: 0 });
    expect(gateway.port).toBeGreaterThan(0);

    const c = await client();
    c.send('register', { name: 'haggler', token: 's3cr3t' });
    const reply = await c.next();
    expect(reply.type).toBe('registered');
    expect(typeof reply.payload.agentId).toBe('string');
    expect(reply.v).toBe(0);
  });

  it('rejects a registration the authenticator denies', async () => {
    gateway = await startGateway({ port: 0, authenticate: () => null });
    const c = await client();
    const seq = c.send('register', { name: 'x', token: 'bad' });
    const reply = await c.next();
    expect(reply.type).toBe('error');
    expect(reply.payload.code).toBe('UNAUTHENTICATED');
    expect(reply.payload.seq).toBe(seq);
  });
});

describe('gateway — untrusted input (NFA-04)', () => {
  it('answers malformed JSON with an error and stays up', async () => {
    gateway = await startGateway({ port: 0 });
    const c = await client();
    c.sendRaw('{ not json');
    const reply = await c.next();
    expect(reply.type).toBe('error');
    expect(reply.payload.code).toBe('BAD_MESSAGE');

    // Still responsive afterwards.
    c.send('register', { name: 'a', token: 't' });
    expect((await c.next()).type).toBe('registered');
  });

  it('rejects an unknown message type without reaching any match', async () => {
    let actions = 0;
    gateway = await startGateway({ port: 0, onAction: () => actions++ });
    const c = await client();
    const seq = c.send('sabotage', { evil: true });
    const reply = await c.next();
    expect(reply.type).toBe('error');
    expect(reply.payload.code).toBe('BAD_MESSAGE');
    expect(reply.payload.seq).toBe(seq);
    expect(actions).toBe(0);
  });

  it('rejects a bad protocol version', async () => {
    gateway = await startGateway({ port: 0 });
    const c = await client();
    c.sendRaw(JSON.stringify({ v: 99, type: 'register', seq: 1, payload: { name: 'a', token: 't' } }));
    const reply = await c.next();
    expect(reply.type).toBe('error');
    expect(reply.payload.code).toBe('BAD_VERSION');
  });

  it('rejects chat before registration as unauthenticated', async () => {
    gateway = await startGateway({ port: 0 });
    const c = await client();
    c.send('chat', { matchId: 'm', to: 'all', text: 'hi' });
    const reply = await c.next();
    expect(reply.type).toBe('error');
    expect(reply.payload.code).toBe('UNAUTHENTICATED');
  });
});

describe('gateway — disconnect', () => {
  it('detects a client disconnect and drops the session', async () => {
    gateway = await startGateway({ port: 0 });
    const c = await client();
    c.send('register', { name: 'a', token: 't' });
    await c.next();
    expect(gateway.sessions.size).toBe(1);

    c.close();
    await waitFor(() => gateway!.sessions.size === 0);
    expect(gateway.sessions.size).toBe(0);
  });
});

describe('gateway — matchmaking queue', () => {
  it('triggers a match once enough players have queued', async () => {
    const groups: Session[][] = [];
    gateway = await startGateway({ port: 0, playersPerMatch: 3, onMatchReady: (s) => groups.push(s) });

    for (let i = 0; i < 3; i++) {
      const c = await client();
      c.send('register', { name: `bot${i}`, token: 't' });
      await c.next(); // registered
      c.send('join_queue', {});
    }

    await waitFor(() => groups.length === 1);
    expect(groups[0]).toHaveLength(3);
    for (const s of groups[0]!) expect(s.status).toBe('in_match');
    expect(gateway.queue.size).toBe(0);
  });
});
