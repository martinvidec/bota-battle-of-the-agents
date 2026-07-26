/**
 * CLI for the server (issue #7).
 *
 *   npm run match                 run a demo match, writing matches/<id>.{jsonl,md}
 *   npm run transcript <file>     render a Markdown transcript from a JSONL log
 *
 * `runDemoMatch` wires the real path — gateway ← WebSocket → bots, orchestrator,
 * JSONL log, transcript — so `npm run match` produces both artifacts end to end.
 *
 * The inline bots here are a minimal demo driver so the command works today.
 * Proper strategies arrive with the SDK (#8) and the script bots (#9); the
 * server package must not depend on @bota/agents, so they cannot live here.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeConfig, RESOURCE_TYPES, type MatchResult, type Resources } from '@bota/core';
import { WebSocket } from 'ws';
import { JsonlFileSink } from './eventlog.js';
import { startGateway } from './gateway.js';
import { Orchestrator, sessionParticipant } from './orchestrator.js';
import type { Session } from './session.js';
import { renderTranscript, readEventLog, writeTranscriptFromFile } from './transcript.js';

export interface DemoOptions {
  players?: number;
  cycles?: number;
  seed?: number;
  chatDeadlineMs?: number;
  transferDeadlineMs?: number;
  stake?: number;
  dir?: string;
  port?: number;
}

export interface DemoArtifacts {
  jsonlPath: string;
  mdPath: string;
  result: MatchResult;
}

/** Run one demo match end to end and write both artifacts. Resolves when done. */
export async function runDemoMatch(options: DemoOptions = {}): Promise<DemoArtifacts> {
  const players = options.players ?? 4;
  const config = makeConfig(options.seed ?? Date.now(), {
    players,
    cycles: options.cycles ?? 3,
    chatDeadlineMs: options.chatDeadlineMs ?? 1_000,
    transferDeadlineMs: options.transferDeadlineMs ?? 700,
    stake: options.stake ?? 10,
  });
  const dir = options.dir ?? 'matches';
  const matchId = `match-${config.seed}`;

  const orchestratorFor = new Map<Session, Orchestrator>();
  let resolveDone!: (artifacts: DemoArtifacts) => void;
  const done = new Promise<DemoArtifacts>((resolve) => (resolveDone = resolve));

  const gateway = await startGateway({
    port: options.port ?? 0,
    playersPerMatch: players,
    onMatchReady: (sessions) => {
      const participants = sessions.map(sessionParticipant);
      const sink = new JsonlFileSink(matchId, dir);
      const orchestrator = new Orchestrator(matchId, participants, config, sink);
      for (const session of sessions) orchestratorFor.set(session, orchestrator);

      void orchestrator.run().then((result) => {
        const mdPath = sink.path.replace(/\.jsonl$/, '.md');
        writeFileSync(mdPath, renderTranscript(readEventLog(sink.path), { matchId }));
        resolveDone({ jsonlPath: sink.path, mdPath, result });
      });
    },
    onAction: (session, message) => {
      const orchestrator = orchestratorFor.get(session);
      if (orchestrator && session.agentId) orchestrator.submitAction(session.agentId, message);
    },
  });

  const bots = Array.from({ length: players }, (_, i) => spawnDemoBot(gateway.port, i));

  const artifacts = await done;
  for (const bot of bots) bot.close();
  await gateway.close();
  return artifacts;
}

const DEMO_LINES = [
  'Wer tauscht ORE gegen CLOTH?',
  'Ich brauche dringend GRAIN.',
  'Biete WOOD zum besten Preis.',
  'Lass uns handeln — faire Quote.',
  'Ich halte, was ich verspreche.',
  'Letzte Chance auf einen Deal.',
];

/** A minimal demo bot: registers, queues, chats once per chat phase, and passes a card on. */
function spawnDemoBot(port: number, index: number): { close: () => void } {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  let seq = 0;
  let me = '';
  let others: string[] = [];
  let resources: Resources = { ORE: 0, WOOD: 0, GRAIN: 0, CLOTH: 0 };

  const send = (type: string, payload: unknown) => socket.send(JSON.stringify({ v: 0, type, seq: ++seq, payload }));

  socket.on('open', () => send('register', { name: `bot${index}`, token: 'demo' }));
  socket.on('error', () => {});
  socket.on('message', (data) => {
    const message = JSON.parse(data.toString());
    switch (message.type) {
      case 'registered':
        send('join_queue', {});
        break;
      case 'match_start':
        me = message.payload.you;
        others = (message.payload.players as string[]).filter((p) => p !== me);
        resources = { ...message.payload.resources };
        break;
      case 'state_update':
        resources = { ...message.payload.resources };
        break;
      case 'phase_start': {
        const { matchId, phase } = message.payload;
        if (phase === 'chat') {
          send('chat', { matchId, to: 'all', text: DEMO_LINES[(index + seq) % DEMO_LINES.length] });
        } else if (phase === 'transfer') {
          const owned = RESOURCE_TYPES.find((t) => resources[t] > 0);
          const recipient = others[index % Math.max(others.length, 1)];
          if (owned && recipient) send('transfer', { matchId, to: recipient, resources: { [owned]: 1 } });
        }
        break;
      }
      default:
        break;
    }
  });

  return { close: () => socket.close() };
}

async function main(): Promise<void> {
  const [command, argument] = process.argv.slice(2);

  if (command === 'transcript') {
    if (!argument) {
      console.error('usage: npm run transcript <file.jsonl>');
      process.exitCode = 1;
      return;
    }
    const out = writeTranscriptFromFile(argument);
    console.log(`Transcript geschrieben: ${out}`);
    return;
  }

  const artifacts = await runDemoMatch();
  console.log(`Match beendet. Sieger: ${artifacts.result.winner.join(', ') || '—'}`);
  console.log(`  Log:        ${artifacts.jsonlPath}`);
  console.log(`  Transcript: ${artifacts.mdPath}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
