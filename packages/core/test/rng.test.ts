import { describe, expect, it } from 'vitest';
import { mulberry32, randInt, sample } from '../src/index';

describe('mulberry32', () => {
  it('is deterministic for a given seed', () => {
    const a = mulberry32(1);
    const b = mulberry32(1);
    const seqA = Array.from({ length: 10 }, () => a());
    const seqB = Array.from({ length: 10 }, () => b());
    expect(seqA).toEqual(seqB);
  });

  it('produces floats in [0, 1)', () => {
    const rng = mulberry32(99);
    for (let i = 0; i < 1000; i++) {
      const x = rng();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('diverges for different seeds', () => {
    expect(mulberry32(1)()).not.toBe(mulberry32(2)());
  });
});

describe('randInt', () => {
  it('stays within the inclusive bounds and hits both ends', () => {
    const rng = mulberry32(5);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const x = randInt(rng, 1, 4);
      expect(x).toBeGreaterThanOrEqual(1);
      expect(x).toBeLessThanOrEqual(4);
      seen.add(x);
    }
    expect(seen).toEqual(new Set([1, 2, 3, 4]));
  });
});

describe('sample', () => {
  it('picks k distinct elements', () => {
    const rng = mulberry32(3);
    const picked = sample(rng, ['a', 'b', 'c', 'd'] as const, 2);
    expect(picked).toHaveLength(2);
    expect(new Set(picked).size).toBe(2);
  });

  it('never returns more than the pool size', () => {
    const rng = mulberry32(3);
    expect(sample(rng, ['a', 'b'] as const, 5)).toHaveLength(2);
  });
});
