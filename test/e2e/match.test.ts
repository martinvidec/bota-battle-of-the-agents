/**
 * End-to-end test for the walking skeleton (issue #10, spec §4).
 *
 * Five script bots connect to a live gateway over real WebSocket connections and
 * play a full match. Covers:
 *  - a complete lifecycle through to `match_result`, with JSONL + Markdown artifacts;
 *  - determinism: two runs with the same seeds produce the same result and the same
 *    (canonicalized) event log;
 *  - a timeout: a silent participant is defaulted while the match still completes.
 *
 * Runs without ANTHROPIC_API_KEY and is part of `npm test`.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeConfig, type MatchEvent, type MatchResult } from '@bota/core';
import { AgentClient } from '@bota/sdk';
import {
  JsonlFileSink,
  MemoryEventSink,
  Orchestrator,
  readEventLog,
  sessionParticipant,
  startGateway,
  writeTranscriptFromFile,
  type EventSink,
  type Gateway,
  type Session,
} from '@bota/server';
import { createBot, type BotStrategy } from '@bota/agents';

let dir: string | null = null;
const openClients: AgentClient[] = [];
const openGateways: Gateway[] = [];

afterEach(async () => {
  for (const c of openClients) c.close();
  openClients.length = 0;
  for (const g of openGateways) await g.close();
  openGateways.length = 0;
  if (dir) {
    rmSync(dir, { recursive: true, force: true });
    dir = null;
  }
});

interface Seat {
  strategy: BotStrategy | 'silent';
  seed: number;
}

interface RunResult {
  result: MatchResult;
  events: MatchEvent[];
  jsonlPath: string | null;
  mdPath: string | null;
}

/** Host one match: gateway + orchestrator + connected bots. Resolves when scored. */
async function runMatch(seats: Seat[], seed: number, matchId: string, sink: EventSink): Promise<RunResult> {
  const config = makeConfig(seed, { players: seats.length, cycles: 2, chatDeadlineMs: 200, transferDeadlineMs: 200 });
  const orchestratorFor = new Map<Session, Orchestrator>();
  let resolveResult!: (result: MatchResult) => void;
  const finished = new Promise<MatchResult>((resolve) => (resolveResult = resolve));

  const gateway = await startGateway({
    port: 0,
    playersPerMatch: seats.length,
    onMatchReady: (sessions) => {
      const orchestrator = new Orchestrator(matchId, sessions.map(sessionParticipant), config, sink);
      for (const session of sessions) orchestratorFor.set(session, orchestrator);
      void orchestrator.run().then(resolveResult);
    },
    onAction: (session, message) => {
      const orchestrator = orchestratorFor.get(session);
      if (orchestrator && session.agentId) orchestrator.submitAction(session.agentId, message);
    },
  });
  openGateways.push(gateway);

  const url = `ws://127.0.0.1:${gateway.port}`;
  const clients = seats.map((seat, i) => {
    const client = new AgentClient({ url, name: `${seat.strategy}-${i}`, token: 't' });
    if (seat.strategy !== 'silent') createBot(seat.strategy, client, { seed: seat.seed });
    openClients.push(client);
    return client;
  });
  await Promise.all(clients.map((c) => c.join()));

  const result = await finished;

  const jsonlPath = sink instanceof JsonlFileSink ? sink.path : null;
  const mdPath = jsonlPath ? writeTranscriptFromFile(jsonlPath) : null;
  const events = jsonlPath ? readEventLog(jsonlPath) : (sink as MemoryEventSink).events;
  return { result, events, jsonlPath, mdPath };
}

/** Strip timestamps and normalize intra-phase ordering so runs compare as multisets. */
function canonical(events: MatchEvent[]): string {
  const stripped = events.map((e) => (e.type === 'phase_started' ? { ...e, deadline: '' } : e));
  const sorted = [...stripped].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  return JSON.stringify(sorted);
}

const FIVE: Seat[] = [
  { strategy: 'random', seed: 1 },
  { strategy: 'fair-trader', seed: 2 },
  { strategy: 'betrayer', seed: 3 },
  { strategy: 'random', seed: 4 },
  { strategy: 'fair-trader', seed: 5 },
];

describe('e2e — full match with 5 bots', () => {
  it('plays through to a result and writes both artifacts', async () => {
    dir = mkdtempSync(join(tmpdir(), 'bota-e2e-'));
    const { result, events, jsonlPath, mdPath } = await runMatch(FIVE, 42, 'e2e-artifacts', new JsonlFileSink('e2e-artifacts', dir));

    expect(result.scores).toHaveLength(5);
    expect(result.winner.length).toBeGreaterThanOrEqual(1);

    // JSONL is complete: created → dealt ×5 → finished.
    expect(events[0]!.type).toBe('match_created');
    expect(events.filter((e) => e.type === 'hand_dealt')).toHaveLength(5);
    expect(events.at(-1)!.type).toBe('match_finished');

    // Both artifacts exist and the transcript is complete.
    expect(existsSync(jsonlPath!)).toBe(true);
    expect(existsSync(mdPath!)).toBe(true);
    const md = readFileSync(mdPath!, 'utf8');
    expect(md).toContain('## Ergebnis');
    expect(md).toContain('### Ziele & Endbestände');
  }, 30_000);
});

describe('e2e — determinism (NFA-01, whole stack)', () => {
  it('two runs with the same seeds produce the same result and event log', async () => {
    const a = await runMatch(FIVE, 777, 'e2e-det-a', new MemoryEventSink());
    const b = await runMatch(FIVE, 777, 'e2e-det-b', new MemoryEventSink());

    expect(a.result).toEqual(b.result);
    expect(canonical(a.events)).toBe(canonical(b.events));
  }, 30_000);
});

describe('e2e — timeout robustness (NFA-03)', () => {
  it('defaults a silent participant and still scores the match', async () => {
    const seats: Seat[] = [
      { strategy: 'random', seed: 1 },
      { strategy: 'fair-trader', seed: 2 },
      { strategy: 'betrayer', seed: 3 },
      { strategy: 'random', seed: 4 },
      { strategy: 'silent', seed: 5 },
    ];
    const { result, events } = await runMatch(seats, 99, 'e2e-timeout', new MemoryEventSink());

    const silentId = `silent-4#`;
    const defaults = events.filter(
      (e) => e.type === 'agent_defaulted' && e.cause === 'timeout' && e.agentId.startsWith(silentId),
    );
    expect(defaults.length).toBeGreaterThan(0);
    expect(result.scores).toHaveLength(5);
    expect(result.scores.some((s) => s.agentId.startsWith(silentId))).toBe(true);
  }, 30_000);
});
