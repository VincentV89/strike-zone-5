// Tests of bot-config.ts (T-BA-1 to T-BA-9, T-BA-113, T-BA-157): the difficulty table, the tick
// table, the cosine literals, the draw wrappers and the readers.

import { describe, expect, it } from 'vitest';
import { InvariantError, createRng, secondsToTicks } from '../sim-core/index';
import type { Rng } from '../sim-core/index';
import { DIFFICULTIES } from '../match-setup/index';
import { COLLISION_CONFIG } from '../world-collision/index';
import { COMBAT_CONFIG } from '../combat/index';
import {
  BOT_CONFIG,
  BOT_LIMITS,
  DIFFICULTY_PARAMS,
  DIFFICULTY_TICKS,
  at,
  cappedLength,
  fail,
  failAt,
  gaussianOrZero,
  isBoundedNumber,
  isId,
  isKnownDifficulty,
  isPositiveUpTo,
  paramsFor,
  pickIndex,
  readIndexed,
  readProp,
  rollBelow,
  ticksOf,
} from './bot-config';
import { BOT_STATES } from './bot-types';

// A scripted Rng: each method returns the next scripted value, whatever its type.
function scripted(values: readonly unknown[]): Rng {
  let i = 0;
  const take = (): never => {
    const v = values[i % values.length];
    i += 1;
    return v as never;
  };
  return { next: take, nextInt: take, nextGaussian: take, fork: () => scripted(values) };
}

describe('difficulty table (BR-BA-01 to BR-BA-04, BR-BA-73)', () => {
  it('T-BA-1 holds the nine parameters of the table for easy, normal and hard', () => {
    expect(DIFFICULTY_PARAMS.easy).toEqual({
      reactionSec: 0.9, aimErrorDeg: 6.0, trackingLagSec: 0.4, burstShots: 3, burstPauseSec: 1.5,
      repositionSec: 8, coverProbability: 0.3, flankProbability: 0.05, retreatBelow: 0.5,
    });
    expect(DIFFICULTY_PARAMS.normal.reactionSec).toBe(0.5);
    expect(DIFFICULTY_PARAMS.hard.burstShots).toBe(8);
    expect(Object.isFrozen(DIFFICULTY_PARAMS)).toBe(true);
    expect(Object.isFrozen(DIFFICULTY_PARAMS.easy)).toBe(true);
  });

  it('T-BA-2 orders every parameter strictly easy, normal, hard in the stated direction', () => {
    const e = DIFFICULTY_PARAMS.easy;
    const n = DIFFICULTY_PARAMS.normal;
    const h = DIFFICULTY_PARAMS.hard;
    for (const key of ['reactionSec', 'aimErrorDeg', 'trackingLagSec', 'burstPauseSec', 'repositionSec', 'retreatBelow'] as const) {
      expect(e[key] > n[key] && n[key] > h[key], key).toBe(true);
    }
    for (const key of ['burstShots', 'coverProbability', 'flankProbability'] as const) {
      expect(e[key] < n[key] && n[key] < h[key], key).toBe(true);
    }
  });

  it('T-BA-3 the tick table is secondsToTicks of the seconds and stays strictly ordered', () => {
    for (const id of DIFFICULTIES) {
      const p = DIFFICULTY_PARAMS[id];
      expect(DIFFICULTY_TICKS[id]).toEqual({
        reactionTicks: secondsToTicks(p.reactionSec),
        trackingLagTicks: secondsToTicks(p.trackingLagSec),
        burstPauseTicks: secondsToTicks(p.burstPauseSec),
        repositionTicks: secondsToTicks(p.repositionSec),
      });
    }
    expect(DIFFICULTY_TICKS.easy.reactionTicks).toBe(54);
    expect(DIFFICULTY_TICKS.normal.trackingLagTicks).toBe(12);
    expect(DIFFICULTY_TICKS.hard.repositionTicks).toBe(120);
    for (const key of ['reactionTicks', 'trackingLagTicks', 'burstPauseTicks', 'repositionTicks'] as const) {
      expect(DIFFICULTY_TICKS.easy[key] > DIFFICULTY_TICKS.normal[key]).toBe(true);
      expect(DIFFICULTY_TICKS.normal[key] > DIFFICULTY_TICKS.hard[key]).toBe(true);
    }
  });

  it('T-BA-4 health, speeds and weapon do not depend on difficulty (one BOT_CONFIG)', () => {
    expect(BOT_CONFIG.health).toBe(100);
    expect(BOT_CONFIG.armor).toBe(0);
    expect(BOT_CONFIG.patrolSpeed).toBe(2.5);
    expect(BOT_CONFIG.pursuitSpeed).toBe(4.5);
    expect(Object.keys(DIFFICULTY_PARAMS.easy).sort()).toEqual(Object.keys(DIFFICULTY_PARAMS.hard).sort());
    expect(Object.keys(DIFFICULTY_PARAMS.easy).some((k) => /health|speed|damage/i.test(k))).toBe(false);
  });

  it('T-BA-8 and T-BA-113 DIFFICULTY_PARAMS has exactly the keys of DIFFICULTIES and the state list is closed', () => {
    expect(Object.keys(DIFFICULTY_PARAMS).sort()).toEqual([...DIFFICULTIES].sort());
    expect(Object.keys(DIFFICULTY_TICKS).sort()).toEqual([...DIFFICULTIES].sort());
    expect([...BOT_STATES]).toEqual(['Patrol', 'Investigate', 'Engage', 'TakeCover', 'Flank', 'Retreat', 'Dead']);
    expect(Object.isFrozen(BOT_STATES)).toBe(true);
  });

  it('T-BA-9 the cosine literals equal Math.cos of 55 and 20 degrees', () => {
    expect(Math.abs(BOT_CONFIG.cosHalfFov - Math.cos((55 * Math.PI) / 180))).toBeLessThan(1e-15);
    expect(Math.abs(BOT_CONFIG.cosFireArc - Math.cos((20 * Math.PI) / 180))).toBeLessThan(1e-15);
    expect(BOT_CONFIG.fovDeg / 2).toBe(55);
  });

  it('keeps the limits tied to the lower units and the config tables frozen', () => {
    expect(BOT_LIMITS.maxActorCoordinate).toBe(COLLISION_CONFIG.MAX_COORDINATE / 2);
    expect(BOT_LIMITS.maxExtent).toBe(COMBAT_CONFIG.MAX_VOLUME_EXTENT);
    expect(BOT_LIMITS.maxIdLength).toBe(COMBAT_CONFIG.MAX_ID_LENGTH);
    expect(Object.isFrozen(BOT_CONFIG)).toBe(true);
    expect(Object.isFrozen(BOT_CONFIG.cover)).toBe(true);
    expect(Object.isFrozen(BOT_LIMITS)).toBe(true);
  });

  it('looks a difficulty up by === only (an inherited name is not a difficulty)', () => {
    for (const id of DIFFICULTIES) {
      expect(isKnownDifficulty(id)).toBe(true);
      expect(paramsFor(id)).toBe(DIFFICULTY_PARAMS[id]);
      expect(ticksOf(id)).toBe(DIFFICULTY_TICKS[id]);
    }
    for (const bad of ['constructor', '__proto__', 'toString', 'EASY', '', null, undefined, 1, {}]) {
      expect(isKnownDifficulty(bad)).toBe(false);
    }
  });
});

describe('draw wrappers (SDD-BA-5, AM-SDD-BA-4, T-BA-157)', () => {
  const hostile: unknown[] = [NaN, Infinity, -Infinity, 1n, Symbol('x'), '0.5', null, undefined, {}, [], true];

  it('rollBelow is true only for a number draw below p', () => {
    expect(rollBelow(scripted([0.2]), 0.3)).toBe(true);
    expect(rollBelow(scripted([0.3]), 0.3)).toBe(false);
    expect(rollBelow(scripted([0.9]), 0.3)).toBe(false);
    for (const bad of hostile) expect(rollBelow(scripted([bad]), 2)).toBe(false);
  });

  it('pickIndex returns an integer in [0, n) and 0 for anything else', () => {
    expect(pickIndex(scripted([2]), 5)).toBe(2);
    expect(pickIndex(scripted([5]), 5)).toBe(0);
    expect(pickIndex(scripted([-1]), 5)).toBe(0);
    expect(pickIndex(scripted([1.5]), 5)).toBe(0);
    for (const bad of hostile) expect(pickIndex(scripted([bad]), 5)).toBe(0);
  });

  it('gaussianOrZero keeps a number in [-6, 6], maps -0 to +0 and rejects the rest', () => {
    expect(gaussianOrZero(scripted([1.25]))).toBe(1.25);
    expect(gaussianOrZero(scripted([5.9999999]))).toBe(5.9999999);
    expect(gaussianOrZero(scripted([6.0000001]))).toBe(0);
    expect(Object.is(gaussianOrZero(scripted([-0])), 0)).toBe(true);
    for (const bad of hostile) expect(gaussianOrZero(scripted([bad]))).toBe(0);
  });

  it('each wrapper makes exactly one call of its Rng method', () => {
    let calls = 0;
    const rng: Rng = { next: () => ((calls += 1), 0.1), nextInt: () => ((calls += 1), 0), nextGaussian: () => ((calls += 1), 0), fork: () => rng };
    rollBelow(rng, 1);
    pickIndex(rng, 3);
    gaussianOrZero(rng);
    expect(calls).toBe(3);
  });

  it('consumes the same stream as the raw calls for a real Rng', () => {
    const a = createRng(7);
    const b = createRng(7);
    expect(gaussianOrZero(a)).toBe(b.nextGaussian());
    expect(pickIndex(a, 10)).toBe(b.nextInt(10));
    expect(rollBelow(a, 2)).toBe(b.next() < 2);
  });
});

describe('readers and the helper block', () => {
  it('readProp reads a plain property and gives undefined for a throwing getter or a primitive', () => {
    const hostile = {
      get boom(): number {
        throw new Error('x');
      },
      ok: 4,
    };
    expect(readProp(hostile, 'ok')).toBe(4);
    expect(readProp(hostile, 'boom')).toBeUndefined();
    expect(readProp(5, 'x')).toBeUndefined();
    expect(readProp(null, 'x')).toBeUndefined();
    expect(readProp({ length: 3 }, 'length')).toBeUndefined();
    expect(readProp([1, 2], 'length')).toBe(2);
  });

  it('readIndexed and cappedLength read a real array and cap the length', () => {
    const list = [10, 20, 30];
    expect(readIndexed(list, 1)).toBe(20);
    expect(readIndexed(list, 7)).toBeUndefined();
    expect(readIndexed({ 0: 'a' }, 0)).toBe('a');
    expect(cappedLength(list, 2)).toBe(2);
    expect(cappedLength(list, 64)).toBe(3);
    expect(cappedLength({ length: 5 }, 64)).toBe(0);
    const sparse: unknown[] = [];
    sparse.length = 4_000_000_000;
    expect(cappedLength(sparse, 64)).toBe(64);
    expect(cappedLength(Object.assign([], { length: 0 }), 64)).toBe(0);
    expect(cappedLength(undefined, 64)).toBe(0);
  });

  it('isBoundedNumber, isPositiveUpTo and isId use the accept form', () => {
    expect(isBoundedNumber(5, 10)).toBe(true);
    for (const bad of [NaN, Infinity, 11, '5', null]) expect(isBoundedNumber(bad, 10)).toBe(false);
    expect(isPositiveUpTo(1, 2)).toBe(true);
    for (const bad of [0, -1, NaN, 3, '1']) expect(isPositiveUpTo(bad, 2)).toBe(false);
    expect(isId('bot-1')).toBe(true);
    for (const bad of ['', 'x'.repeat(65), 5, null]) expect(isId(bad)).toBe(false);
    expect(isId('x'.repeat(64))).toBe(true);
  });

  it('fail and failAt throw InvariantError, failAt appends a plain integer only', () => {
    expect(() => fail('a message')).toThrow(InvariantError);
    expect(() => failAt('too many', 17)).toThrow('too many: 17');
    expect(() => failAt('too many', 1.5)).toThrow(/^too many$/);
    expect(() => failAt('too many', -1)).toThrow(/^too many$/);
    expect(at([1, 2], 1)).toBe(2);
    expect(() => at([1, 2], 2)).toThrow(InvariantError);
  });
});
