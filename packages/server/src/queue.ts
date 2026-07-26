/**
 * Matchmaking queue. Pure FIFO logic over {@link Session}s, independent of any
 * socket: once `playersPerMatch` registered sessions are waiting, it removes
 * that many (oldest first) and invokes `onMatchReady`.
 */
import type { Session } from './session.js';

export class MatchQueue {
  private readonly waiting: Session[] = [];

  constructor(
    private readonly playersPerMatch: number,
    private readonly onMatchReady: (sessions: Session[]) => void,
  ) {}

  get size(): number {
    return this.waiting.length;
  }

  /** Add a session and trigger a match if enough players are waiting. */
  enqueue(session: Session): void {
    if (this.waiting.includes(session)) return;
    this.waiting.push(session);
    if (this.waiting.length >= this.playersPerMatch) {
      const group = this.waiting.splice(0, this.playersPerMatch);
      this.onMatchReady(group);
    }
  }

  /** Remove a session (e.g. on disconnect). */
  remove(session: Session): void {
    const index = this.waiting.indexOf(session);
    if (index !== -1) this.waiting.splice(index, 1);
  }
}
