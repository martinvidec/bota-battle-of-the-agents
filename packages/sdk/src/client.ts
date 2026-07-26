/**
 * @bota/sdk — agent client for wire protocol v0 (FA-04).
 *
 * Wraps the protocol so an agent (ours or a third party's) can connect,
 * register, join the queue, and act with a few calls. Incoming messages arrive
 * as typed events; outgoing actions are stamped with `v` and a monotonic `seq`
 * automatically. The client tracks its own last-known state (resources, goal,
 * phase, …) so agents need not bookkeep, and surfaces server `error` responses
 * instead of swallowing them.
 *
 * The transport is injectable (default: a Node `ws` socket) so the SDK stays
 * testable without real sockets and portable beyond Node.
 */
import {
  PROTOCOL_VERSION,
  type GoalCard,
  type Market,
  type MatchPhase,
  type PublicMatchConfig,
  type Resources,
  type ServerMessage,
} from '@bota/core';
import { WebSocket } from 'ws';
import { TypedEmitter, type AgentClientEvents } from './events.js';

/** Bidirectional string transport the client drives. */
export interface ClientTransport {
  send(data: string): void;
  close(): void;
  onOpen(handler: () => void): void;
  onMessage(handler: (data: string) => void): void;
  onClose(handler: () => void): void;
  onError(handler: (error: unknown) => void): void;
}

export interface AgentClientOptions {
  url: string;
  name: string;
  token: string;
  /** Override the transport (default: Node `ws`). */
  transportFactory?: (url: string) => ClientTransport;
}

interface KnownState {
  matchId: string | null;
  players: string[];
  market: Market | null;
  resources: Resources | null;
  goal: GoalCard | null;
  config: PublicMatchConfig | null;
  phase: MatchPhase | null;
  cycle: number;
}

export class AgentClient extends TypedEmitter<AgentClientEvents> {
  private readonly transport: ClientTransport;
  private seq = 0;
  private _agentId: string | null = null;
  private _connected = false;
  private readonly state: KnownState = {
    matchId: null,
    players: [],
    market: null,
    resources: null,
    goal: null,
    config: null,
    phase: null,
    cycle: 0,
  };

  constructor(private readonly options: AgentClientOptions) {
    super();
    const factory = options.transportFactory ?? wsTransport;
    this.transport = factory(options.url);
    this.transport.onOpen(() => {
      this._connected = true;
      this.emit('open');
    });
    this.transport.onMessage((data) => this.handleMessage(data));
    this.transport.onClose(() => {
      this._connected = false;
      this.emit('close', 'connection closed');
    });
    this.transport.onError(() => {
      // Errors are followed by a close; surfaced there.
    });
  }

  // --- connection lifecycle --------------------------------------------------

  /** Resolve once the socket is open. */
  connect(): Promise<void> {
    if (this._connected) return Promise.resolve();
    return new Promise((resolve) => this.once('open', () => resolve()));
  }

  /** Send `register` and resolve with the assigned agent id (rejects on error). */
  register(): Promise<string> {
    return new Promise((resolve, reject) => {
      const offOk = this.once('registered', (agentId) => {
        offErr();
        resolve(agentId);
      });
      const offErr = this.once('error', (payload) => {
        offOk();
        reject(new Error(`registration failed: ${payload.code} ${payload.message}`));
      });
      this.send('register', { name: this.options.name, token: this.options.token });
    });
  }

  /** Join the matchmaking queue. */
  joinQueue(): void {
    this.send('join_queue', {});
  }

  /** Convenience: connect, register and join the queue. Resolves with the agent id. */
  async join(): Promise<string> {
    await this.connect();
    const agentId = await this.register();
    this.joinQueue();
    return agentId;
  }

  /** Close the connection. */
  close(): void {
    this.transport.close();
  }

  // --- actions ---------------------------------------------------------------

  /** Send a chat message (to `'all'` or a player id). Returns the seq used. */
  chat(to: string, text: string): number {
    return this.send('chat', { matchId: this.requireMatchId(), to, text });
  }

  /** Transfer resources to another player. Returns the seq used. */
  transfer(to: string, resources: Partial<Resources>): number {
    return this.send('transfer', { matchId: this.requireMatchId(), to, resources });
  }

  // --- last-known state ------------------------------------------------------

  get agentId(): string | null {
    return this._agentId;
  }
  get connected(): boolean {
    return this._connected;
  }
  get matchId(): string | null {
    return this.state.matchId;
  }
  get players(): string[] {
    return this.state.players;
  }
  get market(): Market | null {
    return this.state.market;
  }
  get resources(): Resources | null {
    return this.state.resources;
  }
  get goal(): GoalCard | null {
    return this.state.goal;
  }
  get config(): PublicMatchConfig | null {
    return this.state.config;
  }
  get phase(): MatchPhase | null {
    return this.state.phase;
  }
  get cycle(): number {
    return this.state.cycle;
  }

  // --- internals -------------------------------------------------------------

  private send(type: string, payload: unknown): number {
    const seq = ++this.seq;
    this.transport.send(JSON.stringify({ v: PROTOCOL_VERSION, type, seq, payload }));
    return seq;
  }

  private requireMatchId(): string {
    if (!this.state.matchId) throw new Error('not in a match');
    return this.state.matchId;
  }

  private handleMessage(data: string): void {
    let message: ServerMessage;
    try {
      message = JSON.parse(data) as ServerMessage;
    } catch {
      return;
    }

    switch (message.type) {
      case 'registered':
        this._agentId = message.payload.agentId;
        this.emit('registered', message.payload.agentId);
        break;
      case 'match_start':
        this.state.matchId = message.payload.matchId;
        this.state.players = message.payload.players;
        this.state.market = message.payload.market;
        this.state.resources = { ...message.payload.resources };
        this.state.goal = message.payload.goal;
        this.state.config = message.payload.config;
        this.emit('match_start', message.payload);
        break;
      case 'phase_start':
        this.state.phase = message.payload.phase;
        this.state.cycle = message.payload.cycle;
        this.emit('phase_start', message.payload);
        break;
      case 'chat_received':
        this.emit('chat_received', message.payload);
        break;
      case 'state_update':
        this.state.resources = { ...message.payload.resources };
        this.emit('state_update', message.payload);
        break;
      case 'phase_end':
        this.emit('phase_end', message.payload);
        break;
      case 'match_result':
        this.state.phase = 'finished';
        this.emit('match_result', message.payload);
        break;
      case 'error':
        this.emit('error', message.payload);
        break;
    }
  }
}

/** Default transport: a Node `ws` socket. */
export function wsTransport(url: string): ClientTransport {
  const socket = new WebSocket(url);
  return {
    send: (data) => socket.send(data),
    close: () => socket.close(),
    onOpen: (handler) => socket.on('open', handler),
    onMessage: (handler) => socket.on('message', (data) => handler(data.toString())),
    onClose: (handler) => socket.on('close', () => handler()),
    onError: (handler) => socket.on('error', (error) => handler(error)),
  };
}
