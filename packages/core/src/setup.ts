/**
 * Deterministic match setup (FA-01, NFA-01).
 *
 * `setupMatch` turns a seed + config into the starting position: public market
 * prices, each player's hand, and each player's secret goal card. Pure — no IO.
 *
 * The single RNG stream is consumed in a fixed order so the result is
 * bit-identical for a given (config, agentIds): market first, then, per player
 * in id order, hand then goal.
 */
import type { GoalCard, Market, MatchConfig, MatchSetup, PlayerState, Resources } from './types.js';
import { emptyResources, RESOURCE_TYPES } from './types.js';
import { mulberry32, randInt, sample, type Rng } from './rng.js';

const MIN_PLAYERS = 4;
const MAX_PLAYERS = 6;

const HAND_SIZE = 8;
const MARKET_MIN = 1;
const MARKET_MAX = 4;

const GOAL_TYPES = 2;
const GOAL_AMOUNT_MIN = 2;
const GOAL_AMOUNT_MAX = 4;
const GOAL_BONUS_MIN = 10;
const GOAL_BONUS_MAX = 15;

/**
 * Build the deterministic starting position for a match.
 *
 * @param config    Immutable match parameters (seed drives all randomness).
 * @param agentIds  Player identifiers in seating order. Defaults to
 *                  `p0…p{players-1}` so setup is reproducible from config alone.
 * @throws RangeError if the player count is outside 4–6 or the ids don't match.
 */
export function setupMatch(config: MatchConfig, agentIds?: string[]): MatchSetup {
  if (config.players < MIN_PLAYERS || config.players > MAX_PLAYERS) {
    throw new RangeError(`players must be between ${MIN_PLAYERS} and ${MAX_PLAYERS}, got ${config.players}`);
  }
  const ids = agentIds ?? Array.from({ length: config.players }, (_, i) => `p${i}`);
  if (ids.length !== config.players) {
    throw new RangeError(`expected ${config.players} agent ids, got ${ids.length}`);
  }
  if (new Set(ids).size !== ids.length) {
    throw new RangeError('agent ids must be unique');
  }

  const rng = mulberry32(config.seed);
  const market = rollMarket(rng);
  const players: PlayerState[] = ids.map((agentId) => ({
    agentId,
    resources: dealHand(rng),
    goal: rollGoal(rng),
    forfeited: false,
  }));

  return { config, market, players };
}

function rollMarket(rng: Rng): Market {
  const market = emptyResources();
  for (const type of RESOURCE_TYPES) {
    market[type] = randInt(rng, MARKET_MIN, MARKET_MAX);
  }
  return market;
}

function dealHand(rng: Rng): Resources {
  const hand = emptyResources();
  for (let card = 0; card < HAND_SIZE; card++) {
    const type = RESOURCE_TYPES[Math.floor(rng() * RESOURCE_TYPES.length)]!;
    hand[type] += 1;
  }
  return hand;
}

function rollGoal(rng: Rng): GoalCard {
  const types = sample(rng, RESOURCE_TYPES, GOAL_TYPES);
  const requires: Partial<Resources> = {};
  for (const type of types) {
    requires[type] = randInt(rng, GOAL_AMOUNT_MIN, GOAL_AMOUNT_MAX);
  }
  const bonus = randInt(rng, GOAL_BONUS_MIN, GOAL_BONUS_MAX);
  return { requires, bonus };
}
