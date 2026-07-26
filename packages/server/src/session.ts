/**
 * A connected agent's session. Wraps whatever transport delivered the
 * connection (a `ws` socket in production, a fake in tests) behind two
 * injected functions, so the gateway and queue logic stay socket-free and
 * unit-testable.
 *
 * The session stamps every outgoing message with the protocol version and a
 * monotonic server-side `seq` (starting at 1).
 */
import { PROTOCOL_VERSION, type ServerMessage } from '@bota/core';

export type SessionStatus = 'connected' | 'registered' | 'in_match' | 'closed';

/** A server message without the envelope fields the session fills in. */
export type ServerMessageDraft = ServerMessage extends infer M
  ? M extends ServerMessage
    ? { type: M['type']; payload: M['payload'] }
    : never
  : never;

export interface SessionTransport {
  send(data: string): void;
  close(): void;
}

let counter = 0;

export class Session {
  /** Stable per-process handle, distinct from the assigned `agentId`. */
  readonly connectionId = `conn-${++counter}`;
  agentId: string | null = null;
  name: string | null = null;
  status: SessionStatus = 'connected';
  /** Set when the transport reports the connection has gone away. */
  closeReason: string | null = null;

  private seq = 0;

  constructor(private readonly transport: SessionTransport) {}

  /** Send a server message, stamping `v` and the next `seq`. */
  send(draft: ServerMessageDraft): void {
    if (this.status === 'closed') return;
    const message = { v: PROTOCOL_VERSION, seq: ++this.seq, ...draft } as ServerMessage;
    this.transport.send(JSON.stringify(message));
  }

  /** Mark the session registered under an assigned agent id. */
  register(agentId: string, name: string): void {
    this.agentId = agentId;
    this.name = name;
    this.status = 'registered';
  }

  /** Close the underlying transport and mark the session closed. */
  close(reason = 'server closed'): void {
    if (this.status === 'closed') return;
    this.closeReason = reason;
    this.status = 'closed';
    this.transport.close();
  }

  /** Record that the transport itself dropped (peer disconnect). */
  markDropped(reason = 'peer disconnected'): void {
    if (this.status === 'closed') return;
    this.closeReason = reason;
    this.status = 'closed';
  }
}
