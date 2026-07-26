/**
 * Typed events for {@link AgentClient} and a tiny dependency-free emitter.
 *
 * Incoming server messages are delivered as typed events (one per protocol
 * message), plus connection lifecycle events `open` and `close`.
 */
import type {
  ChatReceivedPayload,
  ErrorPayload,
  MatchResultPayload,
  MatchStartPayload,
  PhaseEndPayload,
  PhaseStartPayload,
  StateUpdatePayload,
} from '@bota/core';

export interface AgentClientEvents {
  open: () => void;
  registered: (agentId: string) => void;
  match_start: (payload: MatchStartPayload) => void;
  phase_start: (payload: PhaseStartPayload) => void;
  chat_received: (payload: ChatReceivedPayload) => void;
  state_update: (payload: StateUpdatePayload) => void;
  phase_end: (payload: PhaseEndPayload) => void;
  match_result: (payload: MatchResultPayload) => void;
  /** A server `error` response; surfaced rather than swallowed. */
  error: (payload: ErrorPayload) => void;
  /** The connection went away. */
  close: (reason: string) => void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Listener = (...args: any[]) => void;

/** Minimal typed event emitter — no Node or DOM dependency. */
export class TypedEmitter<E extends Record<keyof E, Listener>> {
  private readonly listeners = new Map<keyof E, Set<Listener>>();

  on<K extends keyof E>(event: K, handler: E[K]): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler);
    return () => this.off(event, handler);
  }

  once<K extends keyof E>(event: K, handler: E[K]): () => void {
    const wrapper = ((...args: Parameters<E[K]>) => {
      this.off(event, wrapper as E[K]);
      handler(...args);
    }) as E[K];
    return this.on(event, wrapper);
  }

  off<K extends keyof E>(event: K, handler: E[K]): void {
    this.listeners.get(event)?.delete(handler);
  }

  emit<K extends keyof E>(event: K, ...args: Parameters<E[K]>): void {
    for (const handler of this.listeners.get(event) ?? []) handler(...args);
  }
}
