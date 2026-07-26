/**
 * Bot runner CLI (issue #9).
 *
 *   npm run bot -- --strategy fair-trader --url ws://localhost:8080 --name alice --seed 1
 *
 * Connects a single script bot of the chosen strategy to a gateway and plays
 * until the match result arrives.
 */
import { fileURLToPath } from 'node:url';
import type { MatchResultPayload } from '@bota/core';
import { AgentClient } from '@bota/sdk';
import { BOT_STRATEGIES, createBot, isBotStrategy, type BotStrategy } from './bots/index.js';

export interface RunBotOptions {
  url: string;
  name: string;
  token?: string;
  strategy: BotStrategy;
  seed?: number;
}

/** Connect a bot, play one match, and resolve with the result. */
export async function runBot(options: RunBotOptions): Promise<MatchResultPayload> {
  const client = new AgentClient({ url: options.url, name: options.name, token: options.token ?? 'bot' });
  createBot(options.strategy, client, { seed: options.seed });

  const result = new Promise<MatchResultPayload>((resolve) => client.on('match_result', resolve));
  await client.join();
  const payload = await result;
  client.close();
  return payload;
}

function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key?.startsWith('--') && value !== undefined) args[key.slice(2)] = value;
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const strategy = args['strategy'] ?? 'random';
  if (!isBotStrategy(strategy)) {
    console.error(`unknown strategy: ${strategy}. Choose one of: ${BOT_STRATEGIES.join(', ')}`);
    process.exitCode = 1;
    return;
  }
  const result = await runBot({
    url: args['url'] ?? 'ws://localhost:8080',
    name: args['name'] ?? strategy,
    token: args['token'],
    strategy,
    seed: args['seed'] ? Number(args['seed']) : undefined,
  });
  console.log(`Match beendet. Sieger: ${result.result.winner.join(', ') || '—'}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
