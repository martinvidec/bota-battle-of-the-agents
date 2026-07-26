import { describe, expect, it } from 'vitest';
import {
  makeConfig,
  scoreMatch,
  scorePlayer,
  type GoalCard,
  type Market,
  type MatchState,
  type PlayerState,
  type Resources,
} from '../src/index';

const FLAT_MARKET: Market = { ORE: 1, WOOD: 1, GRAIN: 1, CLOTH: 1 };

function player(agentId: string, resources: Partial<Resources>, goal: GoalCard, forfeited = false): PlayerState {
  return {
    agentId,
    resources: { ORE: 0, WOOD: 0, GRAIN: 0, CLOTH: 0, ...resources },
    goal,
    forfeited,
  };
}

function stateWith(players: PlayerState[], market: Market = FLAT_MARKET, stake = 10): MatchState {
  return {
    config: makeConfig(0, { players: players.length, stake }),
    market,
    players,
    phase: 'finished',
    cycle: 3,
    chatCount: {},
    transferCount: {},
    result: null,
  };
}

describe('scorePlayer', () => {
  it('adds the bonus when the goal is met and reports no missing', () => {
    const p = player('a', { ORE: 3, CLOTH: 2 }, { requires: { ORE: 3, CLOTH: 2 }, bonus: 12 });
    const s = scorePlayer(p, FLAT_MARKET);
    expect(s.goalMet).toBe(true);
    expect(s.goalBonus).toBe(12);
    expect(s.marketValue).toBe(5); // 3 + 2 at price 1
    expect(s.total).toBe(17);
    expect(s.missing).toEqual({});
  });

  it('withholds the bonus and reports the shortfall when the goal is missed (FA-08)', () => {
    const p = player('a', { ORE: 1, CLOTH: 2 }, { requires: { ORE: 3, CLOTH: 2 }, bonus: 12 });
    const s = scorePlayer(p, FLAT_MARKET);
    expect(s.goalMet).toBe(false);
    expect(s.goalBonus).toBe(0);
    expect(s.missing).toEqual({ ORE: 2 });
    expect(s.total).toBe(3); // market value only
  });

  it('uses market prices for the resource value', () => {
    const p = player('a', { ORE: 2, WOOD: 1 }, { requires: {}, bonus: 0 });
    const s = scorePlayer(p, { ORE: 4, WOOD: 3, GRAIN: 1, CLOTH: 1 });
    expect(s.marketValue).toBe(2 * 4 + 1 * 3);
  });
});

describe('scoreMatch — winner and pot', () => {
  it('gives the whole pot to a single winner', () => {
    const state = stateWith([
      player('a', { ORE: 5 }, { requires: {}, bonus: 0 }), // total 5
      player('b', { ORE: 2 }, { requires: {}, bonus: 0 }), // total 2
      player('c', { ORE: 1 }, { requires: {}, bonus: 0 }), // total 1
      player('d', { ORE: 0 }, { requires: {}, bonus: 0 }), // total 0
    ]);
    const result = scoreMatch(state);
    expect(result.winner).toEqual(['a']);
    expect(result.potPayout).toEqual({ a: 40 }); // 4 players × stake 10
    expect(result.marginToWinner['c']).toBe(4); // 5 - 1
    expect(result.marginToWinner['a']).toBe(0);
  });

  it('splits the pot evenly on a tie', () => {
    const goal: GoalCard = { requires: {}, bonus: 0 };
    const state = stateWith([
      player('a', { ORE: 5 }, goal),
      player('b', { ORE: 5 }, goal),
      player('c', { ORE: 1 }, goal),
      player('d', { ORE: 0 }, goal),
    ]);
    const result = scoreMatch(state);
    expect(new Set(result.winner)).toEqual(new Set(['a', 'b']));
    expect(result.potPayout).toEqual({ a: 20, b: 20 });
  });

  it('conserves the pot when a tie does not divide evenly', () => {
    const goal: GoalCard = { requires: {}, bonus: 0 };
    // 3-way tie, pot = 3 players × stake 10 = 30 → 10 each, no remainder;
    // use stake 10 with 4 players and a 3-way tie: pot 40 / 3 = 13,13,14.
    const state = stateWith([
      player('a', { ORE: 5 }, goal),
      player('b', { ORE: 5 }, goal),
      player('c', { ORE: 5 }, goal),
      player('d', { ORE: 0 }, goal),
    ]);
    const result = scoreMatch(state);
    expect(new Set(result.winner)).toEqual(new Set(['a', 'b', 'c']));
    const paid = Object.values(result.potPayout).reduce((s, n) => s + n, 0);
    expect(paid).toBe(40); // exactly conserved
    expect(Object.values(result.potPayout).sort()).toEqual([13, 13, 14]);
  });

  it('excludes a forfeited player from winning even with the highest total', () => {
    const goal: GoalCard = { requires: {}, bonus: 0 };
    const state = stateWith([
      player('a', { ORE: 9 }, goal, true), // highest total but forfeited
      player('b', { ORE: 5 }, goal),
      player('c', { ORE: 1 }, goal),
      player('d', { ORE: 0 }, goal),
    ]);
    const result = scoreMatch(state);
    expect(result.winner).toEqual(['b']);
    expect(result.potPayout).toEqual({ b: 40 });
  });
});
