// Tests of the helpers and values of match-stats (BR-RE-57, BR-RE-64; T-RE-57, T-RE-137, T-RE-144;
// SDD-RE-5, SDD-RE-20; AM-SDD-RE-7, AM-SDD-RE-11).

import { describe, expect, it } from 'vitest';
import { InvariantError } from '../sim-core/index';
import {
  STATS_CONFIG,
  addDamage,
  at,
  bump,
  computeAccuracy,
  fail,
  failAt,
  isBoundedNumber,
  isCounter,
  readIndexed,
  readProp,
} from './round-stats';

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

// The hostile corpus of the project rule: every kind of value that is not a good number.
class WithGetter {
  get value(): number {
    return 5;
  }
}

function hostileValues(): readonly unknown[] {
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  return [
    undefined,
    null,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    'x',
    '1',
    true,
    5n,
    {},
    [],
    new Number(3),
    new WithGetter(),
    revoked.proxy,
    () => 1,
  ];
}

describe('match-stats computeAccuracy (BR-RE-57, T-RE-57)', () => {
  it('4 hits of 10 shots is exactly 40, no shots is 0, all hits is 100', () => {
    expect(computeAccuracy(4, 10)).toBe(40);
    expect(computeAccuracy(0, 0)).toBe(0);
    expect(computeAccuracy(0, 10)).toBe(0);
    expect(computeAccuracy(3, 3)).toBe(100);
    expect(computeAccuracy(1, 3)).toBeCloseTo(33.3333333, 5);
  });

  it('is 0 for hits above shots, negative or fractional counts and hostile values', () => {
    expect(computeAccuracy(4, 3)).toBe(0);
    expect(computeAccuracy(-1, 3)).toBe(0);
    expect(computeAccuracy(1.5, 3)).toBe(0);
    expect(computeAccuracy(1, 2.5)).toBe(0);
    expect(computeAccuracy(MAX_SAFE + 1, MAX_SAFE + 2)).toBe(0);
    let probed = 0;
    for (const bad of hostileValues()) {
      expect(computeAccuracy(bad, 10)).toBe(0);
      expect(computeAccuracy(1, bad)).toBe(0);
      probed += 2;
    }
    expect(probed).toBe(hostileValues().length * 2);
  });

  it('stays within 0 to 100 for every shots count 1 to 300 and hits 0 to shots', () => {
    let cases = 0;
    for (let shots = 1; shots <= 300; shots++) {
      for (let hits = 0; hits <= shots; hits++) {
        const a = computeAccuracy(hits, shots);
        expect(a >= 0 && a <= 100).toBe(true);
        cases += 1;
      }
    }
    expect(cases).toBe(45_450);
  });
});

describe('match-stats counters and damage sums (SD-RE-4, T-RE-137, T-RE-144)', () => {
  it('isCounter accepts only safe integers from 0', () => {
    for (const ok of [0, 1, 5, MAX_SAFE]) expect(isCounter(ok)).toBe(true);
    for (const no of [-1, 1.5, MAX_SAFE + 1, 2 ** 53, -0.5, ...hostileValues()]) {
      expect(isCounter(no)).toBe(false);
    }
  });

  it('bump adds 1 and saturates at 9,007,199,254,740,991', () => {
    expect(bump(0)).toBe(1);
    expect(bump(41)).toBe(42);
    expect(bump(MAX_SAFE - 1)).toBe(MAX_SAFE);
    expect(bump(MAX_SAFE)).toBe(MAX_SAFE);
    expect(bump(MAX_SAFE + 1000)).toBe(MAX_SAFE);
    expect(bump(9_007_199_254_740_991)).toBe(9_007_199_254_740_991);
  });

  it('addDamage adds and caps at Number.MAX_VALUE', () => {
    expect(addDamage(0, 22)).toBe(22);
    expect(addDamage(22, 0.5)).toBe(22.5);
    expect(addDamage(Number.MAX_VALUE, 1)).toBe(Number.MAX_VALUE);
    expect(addDamage(Number.MAX_VALUE, 1_000_000)).toBe(Number.MAX_VALUE);
    expect(addDamage(Number.MAX_VALUE, Number.MAX_VALUE)).toBe(Number.MAX_VALUE);
    let sum = 0;
    for (let i = 0; i < 1000; i++) sum = addDamage(sum, 4096 * STATS_CONFIG.MAX_EVENT_DAMAGE);
    expect(Number.isFinite(sum)).toBe(true);
  });

  it('STATS_CONFIG is frozen and holds the three values', () => {
    expect(Object.isFrozen(STATS_CONFIG)).toBe(true);
    expect(STATS_CONFIG.PLAYER_ID).toBe('player');
    expect(STATS_CONFIG.MAX_EVENTS_PER_CALL).toBe(4096);
    expect(STATS_CONFIG.MAX_EVENT_DAMAGE).toBe(1_000_000);
  });
});

describe('match-stats helper block (the sixth text copy)', () => {
  it('fail throws InvariantError with the message; failAt adds a bounded integer only', () => {
    expect(() => fail('stats: boom')).toThrow(InvariantError);
    expect(() => fail('stats: boom')).toThrow('stats: boom');
    expect(() => failAt('stats: boom', 7)).toThrow('stats: boom: 7');
    expect(() => failAt('stats: boom', -1)).toThrow(/^stats: boom$/);
    expect(() => failAt('stats: boom', 1.5)).toThrow(/^stats: boom$/);
    expect(() => failAt('stats: boom', 2_000_000_000)).toThrow(/^stats: boom$/);
  });

  it('at returns an element and throws the literal for a missing one', () => {
    expect(at([10, 20], 1)).toBe(20);
    expect(() => at([], 0)).toThrow('internal: index out of range');
    expect(() => at([1], 3)).toThrow(InvariantError);
  });

  it('readProp reads data and never throws', () => {
    expect(readProp({ a: 1 }, 'a')).toBe(1);
    expect(readProp(undefined, 'a')).toBeUndefined();
    expect(readProp(null, 'a')).toBeUndefined();
    expect(readProp(5, 'a')).toBeUndefined();
    expect(readProp([1, 2, 3], 'length')).toBe(3);
    expect(readProp({ length: 3 }, 'length')).toBeUndefined();
    const throwing = {
      get a(): number {
        throw new Error('no');
      },
    };
    expect(readProp(throwing, 'a')).toBeUndefined();
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(readProp(revoked.proxy, 'a')).toBeUndefined();
    expect(readProp(new WithGetter(), 'value')).toBe(5);
  });

  it('isBoundedNumber is an accept form', () => {
    expect(isBoundedNumber(5, 10)).toBe(true);
    expect(isBoundedNumber(-10, 10)).toBe(true);
    expect(isBoundedNumber(11, 10)).toBe(false);
    expect(isBoundedNumber(Number.NaN, 10)).toBe(false);
    expect(isBoundedNumber('5', 10)).toBe(false);
  });

  it('readIndexed reads one element and caps nothing itself', () => {
    expect(readIndexed(['a', 'b'], 1)).toBe('b');
    expect(readIndexed(['a'], 4)).toBeUndefined();
    expect(readIndexed(undefined, 0)).toBeUndefined();
    const proxy = new Proxy([], {
      get(target, key, receiver) {
        return key === 'length' ? 1e9 : Reflect.get(target, key, receiver);
      },
    });
    expect(readProp(proxy, 'length')).toBe(1e9);
    expect(readIndexed(proxy, 0)).toBeUndefined();
  });
});
