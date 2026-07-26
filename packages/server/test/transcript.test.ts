import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyEvent, emptyState, makeConfig, scoreMatch, type MatchEvent } from '@bota/core';
import { readEventLog, renderTranscript, writeTranscriptFromFile } from '../src/index';

/** A hand-built, consistent log: 4 players, one broadcast, one DM, one transfer, one timeout. */
function sampleEvents(): MatchEvent[] {
  const base: MatchEvent[] = [
    { type: 'match_created', config: makeConfig(1, { players: 4 }), players: ['a', 'b', 'c', 'd'], market: { ORE: 2, WOOD: 1, GRAIN: 3, CLOTH: 4 } },
    { type: 'hand_dealt', agentId: 'a', resources: { ORE: 3, WOOD: 2, GRAIN: 1, CLOTH: 2 }, goal: { requires: { ORE: 3, CLOTH: 2 }, bonus: 12 } },
    { type: 'hand_dealt', agentId: 'b', resources: { ORE: 2, WOOD: 2, GRAIN: 2, CLOTH: 2 }, goal: { requires: { GRAIN: 4 }, bonus: 10 } },
    { type: 'hand_dealt', agentId: 'c', resources: { ORE: 2, WOOD: 3, GRAIN: 1, CLOTH: 2 }, goal: { requires: { WOOD: 3 }, bonus: 11 } },
    { type: 'hand_dealt', agentId: 'd', resources: { ORE: 1, WOOD: 1, GRAIN: 4, CLOTH: 2 }, goal: { requires: { GRAIN: 5 }, bonus: 15 } },
    { type: 'phase_started', phase: 'chat', cycle: 1, deadline: '2026-01-01T00:00:00Z' },
    { type: 'chat_sent', from: 'a', to: 'all', text: 'Wer hat CLOTH?' },
    { type: 'chat_sent', from: 'b', to: 'a', text: 'Ich, gegen 2 ORE.' },
    { type: 'phase_started', phase: 'transfer', cycle: 1, deadline: '2026-01-01T00:00:30Z' },
    { type: 'transfer_executed', from: 'a', to: 'b', resources: { ORE: 2 } },
    { type: 'transfer_executed', from: 'b', to: 'a', resources: { CLOTH: 2 } },
    { type: 'agent_defaulted', agentId: 'c', phase: 'transfer', cause: 'timeout' },
  ];
  const pre = base.reduce(applyEvent, emptyState());
  const result = scoreMatch(pre);
  return [...base, { type: 'match_finished', result }];
}

describe('renderTranscript — chronology', () => {
  const md = renderTranscript(sampleEvents(), { matchId: 'demo' });

  it('titles the match and lists the public setup', () => {
    expect(md).toContain('# Match demo');
    expect(md).toContain('**Spieler:** a, b, c, d');
    expect(md).toContain('GRAIN 3');
  });

  it('renders broadcasts, DMs and transfers with their labels', () => {
    expect(md).toContain('🗣️ **a** (broadcast): Wer hat CLOTH?');
    expect(md).toContain('✉️ **b → a** (DM): Ich, gegen 2 ORE.');
    expect(md).toContain('📦 **a → b**: 2 ORE');
  });

  it('shows passes and phase headings', () => {
    expect(md).toContain('⏳ **c** passte (Timeout)');
    expect(md).toContain('### Zyklus 1 — Chat');
    expect(md).toContain('### Zyklus 1 — Transfer');
  });
});

describe('renderTranscript — result and near-miss (FA-08)', () => {
  const md = renderTranscript(sampleEvents(), { matchId: 'demo' });

  it('shows the scoring table with goal, margin and missing', () => {
    expect(md).toContain('## Ergebnis');
    expect(md).toContain('| Agent | Ziel erfüllt | Bonus | Marktwert | Gesamt | Fehlte | Abstand zum Sieger |');
    expect(md).toMatch(/\| a \| [✓✗] \|/);
    expect(md).toContain('### Ziele & Endbestände');
  });
});

describe('renderTranscript — visibility (secrets only after the match)', () => {
  const md = renderTranscript(sampleEvents(), { matchId: 'demo' });

  it('keeps goals and final holdings out of the chronological body', () => {
    const body = md.slice(md.indexOf('## Verlauf'), md.indexOf('## Ergebnis'));
    expect(body).not.toContain('Bonus');
    expect(body).not.toContain('Endbestand');
    // The reveal comes after the chronology.
    expect(md.indexOf('### Ziele & Endbestände')).toBeGreaterThan(md.indexOf('## Ergebnis'));
  });
});

describe('writeTranscriptFromFile — from a JSONL log alone', () => {
  it('reads a .jsonl and writes a matching .md', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bota-'));
    try {
      const jsonlPath = join(dir, 'm-99.jsonl');
      writeFileSync(jsonlPath, sampleEvents().map((e) => JSON.stringify(e)).join('\n'));

      const outPath = writeTranscriptFromFile(jsonlPath);
      expect(outPath).toBe(join(dir, 'm-99.md'));

      const md = readFileSync(outPath, 'utf8');
      expect(md).toContain('# Match m-99');
      expect(md).toBe(renderTranscript(readEventLog(jsonlPath), { matchId: 'm-99' }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
