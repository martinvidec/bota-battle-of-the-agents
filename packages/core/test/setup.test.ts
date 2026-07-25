import { describe, expect, it } from 'vitest';
import { makeConfig, RESOURCE_TYPES, setupMatch, type ResourceType } from '../src/index';

describe('setupMatch — determinism (NFA-01)', () => {
  it('produces a bit-identical starting position for the same seed and config', () => {
    const config = makeConfig(12345);
    const a = setupMatch(config);
    const b = setupMatch(config);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('respects explicitly provided agent ids and is deterministic across them', () => {
    const config = makeConfig(42);
    const ids = ['alice', 'bob', 'carol', 'dave', 'erin'];
    const a = setupMatch(config, ids);
    const b = setupMatch(config, ids);
    expect(a.players.map((p) => p.agentId)).toEqual(ids);
    expect(a).toEqual(b);
  });

  it('produces different distributions for different seeds', () => {
    const a = setupMatch(makeConfig(1));
    const b = setupMatch(makeConfig(2));
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(b));
  });
});

describe('setupMatch — player count (default 5, range 4–6)', () => {
  it('defaults to 5 players', () => {
    expect(setupMatch(makeConfig(7)).players).toHaveLength(5);
  });

  it.each([4, 5, 6])('supports %i players', (players) => {
    const setup = setupMatch(makeConfig(7, { players }));
    expect(setup.players).toHaveLength(players);
  });

  it.each([3, 7])('rejects %i players', (players) => {
    expect(() => setupMatch(makeConfig(7, { players }))).toThrow(RangeError);
  });

  it('rejects an agent-id list that does not match the player count', () => {
    expect(() => setupMatch(makeConfig(7, { players: 5 }), ['a', 'b'])).toThrow(RangeError);
  });

  it('rejects duplicate agent ids', () => {
    const ids = ['a', 'a', 'b', 'c', 'd'];
    expect(() => setupMatch(makeConfig(7, { players: 5 }), ids)).toThrow(RangeError);
  });
});

describe('setupMatch — starting position invariants', () => {
  const setup = setupMatch(makeConfig(999));

  it('prices every resource type in the market within 1–4', () => {
    for (const type of RESOURCE_TYPES) {
      expect(setup.market[type]).toBeGreaterThanOrEqual(1);
      expect(setup.market[type]).toBeLessThanOrEqual(4);
    }
  });

  it('deals every player exactly 8 cards, no player forfeited', () => {
    for (const player of setup.players) {
      const total = RESOURCE_TYPES.reduce((sum, t) => sum + player.resources[t], 0);
      expect(total).toBe(8);
      expect(player.forfeited).toBe(false);
    }
  });

  it('gives every player a goal of 2 distinct types (amounts 2–4) and bonus 10–15', () => {
    for (const player of setup.players) {
      const entries = Object.entries(player.goal.requires) as [ResourceType, number][];
      expect(entries).toHaveLength(2);
      for (const [type, amount] of entries) {
        expect(RESOURCE_TYPES).toContain(type);
        expect(amount).toBeGreaterThanOrEqual(2);
        expect(amount).toBeLessThanOrEqual(4);
      }
      expect(player.goal.bonus).toBeGreaterThanOrEqual(10);
      expect(player.goal.bonus).toBeLessThanOrEqual(15);
    }
  });
});
