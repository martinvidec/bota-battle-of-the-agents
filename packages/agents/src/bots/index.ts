/**
 * The deterministic script-bot registry (FA-05): a name → strategy factory used
 * by the CLI (`--strategy`) and by tests.
 */
import type { AgentClient } from '@bota/sdk';
import { ScriptBot, type BotOptions } from './base.js';
import { RandomBot } from './random.js';
import { FairTrader } from './fair-trader.js';
import { Betrayer } from './betrayer.js';

export { ScriptBot, RandomBot, FairTrader, Betrayer };
export type { BotOptions };

export const BOT_STRATEGIES = ['random', 'fair-trader', 'betrayer'] as const;
export type BotStrategy = (typeof BOT_STRATEGIES)[number];

export function isBotStrategy(value: string): value is BotStrategy {
  return (BOT_STRATEGIES as readonly string[]).includes(value);
}

/** Create a bot of the named strategy, attached to `client`. */
export function createBot(strategy: BotStrategy, client: AgentClient, options?: BotOptions): ScriptBot {
  switch (strategy) {
    case 'random':
      return new RandomBot(client, options);
    case 'fair-trader':
      return new FairTrader(client, options);
    case 'betrayer':
      return new Betrayer(client, options);
  }
}
