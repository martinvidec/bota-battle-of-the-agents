/**
 * The append-only match event log (FA-07, NFA-05).
 *
 * Every {@link MatchEvent} the orchestrator applies is also written here, one
 * JSON object per line. Folding a log back through core's `applyEvent`
 * reconstructs the match, so the log is the single source of truth for replay
 * and for the transcript (issue #7).
 *
 * The sink is an interface so the orchestrator stays filesystem-free and
 * unit-testable ({@link MemoryEventSink}); production writes JSONL to
 * `matches/<matchId>.jsonl` ({@link JsonlFileSink}).
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { MatchEvent } from '@bota/core';

export interface EventSink {
  write(event: MatchEvent): void;
  close(): Promise<void>;
}

/** Collects events in memory. */
export class MemoryEventSink implements EventSink {
  readonly events: MatchEvent[] = [];

  write(event: MatchEvent): void {
    this.events.push(event);
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}

/** Appends events as JSONL to `<dir>/<matchId>.jsonl`. */
export class JsonlFileSink implements EventSink {
  readonly path: string;

  constructor(matchId: string, dir = 'matches') {
    this.path = join(dir, `${matchId}.jsonl`);
    mkdirSync(dirname(this.path), { recursive: true });
  }

  write(event: MatchEvent): void {
    appendFileSync(this.path, `${JSON.stringify(event)}\n`);
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}
