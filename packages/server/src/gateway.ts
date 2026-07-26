/**
 * WebSocket gateway (FA-02, NFA-04).
 *
 * Accepts agent connections, authenticates `register`, runs the matchmaking
 * queue, and routes messages. Untrusted frames are validated before anything
 * else touches them; invalid frames get an `error` and go no further.
 *
 * Match orchestration itself lands in issue #6 — this gateway exposes an
 * `onMatchReady` hook (fired by the queue) and an optional `onAction` hook for
 * in-match chat/transfer routing. Until a match wires those up, chat/transfer
 * are answered with `NOT_IN_MATCH`.
 */
import { DEFAULT_CONFIG, type ClientMessage } from '@bota/core';
import { WebSocketServer, type WebSocket } from 'ws';
import { MatchQueue } from './queue.js';
import { Session } from './session.js';
import { validateClientFrame } from './validate.js';

/** Decide whether a registration is allowed; return the assigned agent id, or null to reject. */
export type Authenticator = (name: string, token: string) => string | null;

export interface GatewayOptions {
  /** TCP port to bind; 0 picks an ephemeral port (useful in tests). Default 8080. */
  port?: number;
  /** Players required before a match is triggered. Default {@link DEFAULT_CONFIG.players}. */
  playersPerMatch?: number;
  /** Registration policy. Default accepts any non-empty name+token, assigning `name#n`. */
  authenticate?: Authenticator;
  /** Called by the queue once enough players are waiting. */
  onMatchReady?: (sessions: Session[]) => void;
  /** Called for chat/transfer from a session already in a match (wired by the orchestrator). */
  onAction?: (session: Session, message: ClientMessage) => void;
}

export interface Gateway {
  readonly port: number;
  readonly sessions: ReadonlySet<Session>;
  readonly queue: MatchQueue;
  close(): Promise<void>;
}

/** Start the gateway and resolve once it is listening. */
export function startGateway(options: GatewayOptions = {}): Promise<Gateway> {
  const port = options.port ?? 8080;
  const playersPerMatch = options.playersPerMatch ?? DEFAULT_CONFIG.players;
  const authenticate = options.authenticate ?? defaultAuthenticator();
  const onMatchReady = options.onMatchReady ?? (() => {});

  const sessions = new Set<Session>();
  const queue = new MatchQueue(playersPerMatch, (group) => {
    for (const s of group) s.status = 'in_match';
    onMatchReady(group);
  });

  const wss = new WebSocketServer({ port });

  wss.on('connection', (socket: WebSocket) => {
    const session = new Session({
      send: (data) => socket.send(data),
      close: () => socket.close(),
    });
    sessions.add(session);

    socket.on('message', (data) => handleFrame(session, data.toString(), { authenticate, queue, onAction: options.onAction }));
    socket.on('close', () => {
      session.markDropped();
      queue.remove(session);
      sessions.delete(session);
    });
    socket.on('error', () => {
      // A socket error is followed by 'close'; nothing extra to do here.
    });
  });

  return new Promise((resolve, reject) => {
    wss.on('error', reject);
    wss.on('listening', () => {
      const address = wss.address();
      const boundPort = typeof address === 'object' && address ? address.port : port;
      resolve({
        port: boundPort,
        sessions,
        queue,
        close: () =>
          new Promise<void>((res) => {
            for (const s of sessions) s.close('gateway shutdown');
            wss.close(() => res());
          }),
      });
    });
  });
}

interface HandlerDeps {
  authenticate: Authenticator;
  queue: MatchQueue;
  onAction?: (session: Session, message: ClientMessage) => void;
}

function handleFrame(session: Session, frame: string, deps: HandlerDeps): void {
  const result = validateClientFrame(frame);
  if (!result.ok) {
    session.send({ type: 'error', payload: result.error });
    return;
  }
  routeMessage(session, result.message, deps);
}

function routeMessage(session: Session, message: ClientMessage, deps: HandlerDeps): void {
  const reject = (code: Parameters<typeof errorPayload>[0], reason: string) =>
    session.send({ type: 'error', payload: errorPayload(code, reason, message.seq) });

  switch (message.type) {
    case 'register': {
      if (session.status !== 'connected') return reject('BAD_MESSAGE', 'already registered');
      const agentId = deps.authenticate(message.payload.name, message.payload.token);
      if (!agentId) return reject('UNAUTHENTICATED', 'registration rejected');
      session.register(agentId, message.payload.name);
      session.send({ type: 'registered', payload: { agentId } });
      return;
    }
    case 'join_queue': {
      if (session.status === 'connected') return reject('UNAUTHENTICATED', 'register before joining the queue');
      if (session.status === 'in_match') return reject('BAD_MESSAGE', 'already in a match');
      deps.queue.enqueue(session);
      return;
    }
    case 'chat':
    case 'transfer': {
      if (session.status === 'connected') return reject('UNAUTHENTICATED', 'register before acting');
      if (session.status !== 'in_match') return reject('NOT_IN_MATCH', 'no active match for this action');
      deps.onAction?.(session, message);
      return;
    }
  }
}

function errorPayload(
  code: 'BAD_MESSAGE' | 'UNAUTHENTICATED' | 'NOT_IN_MATCH',
  message: string,
  seq: number,
): { code: 'BAD_MESSAGE' | 'UNAUTHENTICATED' | 'NOT_IN_MATCH'; message: string; seq: number } {
  return { code, message, seq };
}

function defaultAuthenticator(): Authenticator {
  let n = 0;
  return (name, token) => (name.length > 0 && token.length > 0 ? `${name}#${++n}` : null);
}
