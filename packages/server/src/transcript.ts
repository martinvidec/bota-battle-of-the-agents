/**
 * Markdown transcript writer (FA-07, FA-08).
 *
 * Turns a match event log into a readable "drama" transcript: the chronological
 * negotiation (broadcasts, DMs, transfers, passes) followed by the final
 * scoring with the near-miss reveal.
 *
 * `renderTranscript` is pure — it only reads events, so it can be run on any
 * `.jsonl` log with no server involved. Secret information (goals, final hands)
 * is never rendered in the chronological body; `hand_dealt` events are simply
 * not shown there and appear only in the result section, once all cards are on
 * the table.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { applyEvent, emptyState, RESOURCE_TYPES, type MatchEvent, type MatchState, type Resources } from '@bota/core';

export interface TranscriptOptions {
  matchId?: string;
}

/** Render an event log as a Markdown transcript. */
export function renderTranscript(events: MatchEvent[], opts: TranscriptOptions = {}): string {
  const state = events.reduce(applyEvent, emptyState());
  const lines: string[] = [];

  lines.push(opts.matchId ? `# Match ${opts.matchId}` : '# Match Transcript', '');

  if (state.config && state.market) {
    lines.push('## Aufstellung', '');
    lines.push(`- **Spieler:** ${state.players.map((p) => p.agentId).join(', ')}`);
    lines.push(`- **Marktpreise:** ${RESOURCE_TYPES.map((t) => `${t} ${state.market![t]}`).join(', ')}`);
    lines.push(`- **Zyklen:** ${state.config.cycles} · **Einsatz:** ${state.config.stake} Chips/Spieler`, '');
  }

  lines.push('## Verlauf', '');
  let sawPhase = false;
  for (const event of events) {
    switch (event.type) {
      case 'phase_started': {
        const label = event.phase === 'chat' ? 'Chat' : event.phase === 'transfer' ? 'Transfer' : event.phase;
        lines.push('', `### Zyklus ${event.cycle} — ${label}`, '');
        sawPhase = true;
        break;
      }
      case 'chat_sent':
        lines.push(
          event.to === 'all'
            ? `- 🗣️ **${event.from}** (broadcast): ${event.text}`
            : `- ✉️ **${event.from} → ${event.to}** (DM): ${event.text}`,
        );
        break;
      case 'transfer_executed':
        lines.push(`- 📦 **${event.from} → ${event.to}**: ${formatResources(event.resources)}`);
        break;
      case 'action_rejected':
        lines.push(`- ⚠️ **${event.agentId}**: Aktion abgelehnt (${event.reason})`);
        break;
      case 'agent_defaulted':
        lines.push(`- ⏳ **${event.agentId}** ${defaultCause(event.cause)}`);
        break;
      default:
        break;
    }
  }
  if (!sawPhase) lines.push('_(keine Phasen aufgezeichnet)_');

  if (state.result) {
    lines.push('', '## Ergebnis', '');
    renderReveal(lines, state);
  }

  return `${lines.join('\n')}\n`;
}

/** Read a JSONL event log from disk. */
export function readEventLog(jsonlPath: string): MatchEvent[] {
  const text = readFileSync(jsonlPath, 'utf8').trim();
  if (!text) return [];
  return text.split('\n').map((line) => JSON.parse(line) as MatchEvent);
}

/** Render a transcript from a JSONL log file and write it next to it (or to `outPath`). */
export function writeTranscriptFromFile(jsonlPath: string, outPath?: string): string {
  const events = readEventLog(jsonlPath);
  const matchId = basename(jsonlPath).replace(/\.jsonl$/, '');
  const target = outPath ?? jsonlPath.replace(/\.jsonl$/, '.md');
  writeFileSync(target, renderTranscript(events, { matchId }));
  return target;
}

function renderReveal(lines: string[], state: MatchState): void {
  const result = state.result!;
  lines.push(`**Sieger:** ${result.winner.join(', ') || '—'}`);
  const payout = Object.entries(result.potPayout)
    .map(([id, chips]) => `${id}: ${chips}`)
    .join(', ');
  lines.push(`**Auszahlung:** ${payout || '—'}`, '');

  lines.push('| Agent | Ziel erfüllt | Bonus | Marktwert | Gesamt | Fehlte | Abstand zum Sieger |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const score of result.scores) {
    lines.push(
      `| ${score.agentId} | ${score.goalMet ? '✓' : '✗'} | ${score.goalBonus} | ${score.marketValue} | ${score.total} | ${formatResources(score.missing)} | ${result.marginToWinner[score.agentId] ?? 0} |`,
    );
  }

  lines.push('', '### Ziele & Endbestände', '');
  for (const player of state.players) {
    lines.push(
      `- **${player.agentId}** — Ziel ${formatResources(player.goal.requires)} (Bonus ${player.goal.bonus}); Endbestand ${formatResources(player.resources)}`,
    );
  }
}

function formatResources(resources: Partial<Resources>): string {
  const parts = RESOURCE_TYPES.filter((t) => (resources[t] ?? 0) > 0).map((t) => `${resources[t]} ${t}`);
  return parts.length > 0 ? parts.join(', ') : '—';
}

function defaultCause(cause: 'timeout' | 'disconnect' | 'violation'): string {
  if (cause === 'timeout') return 'passte (Timeout)';
  if (cause === 'disconnect') return 'ausgeschieden (Verbindung getrennt)';
  return 'ausgeschieden (Verstoß)';
}
