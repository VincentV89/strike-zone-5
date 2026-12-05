// Tests of director-config.ts: the helper block, the readers, the draw wrapper and the config
// table (T-BD-10, T-BD-121, T-BD-133; rules BR-BD-06, BR-BD-07, BR-BD-15; SDD-BD-1, SDD-BD-4,
// SDD-BD-5; gates GT-BD-2, GT-BD-3, GT-BD-4).

import { describe, expect, it } from 'vitest';
import { InvariantError, TICK_RATE, createRng, secondsToTicks } from '../sim-core/index';
import type { Rng } from '../sim-core/index';
import { COLLISION_CONFIG } from '../world-collision/index';
import { COMBAT_CONFIG } from '../combat/index';
import { DIFFICULTY_PARAMS, createBot } from '../bot-ai/index';
import { QUALITY_PROFILES } from '../quality-profile/index';
import {
  DIRECTOR_CONFIG,
  at,
  fail,
  failAt,
  isBoundedNumber,
  isRosterId,
  limitLength,
  pickIndex,
  readIndexed,
  readProp,
} from './director-config';

// A scripted Rng: nextInt returns the next scripted value, whatever it is.
function scripted(values: readonly unknown[]): Rng {
  let i = 0;
  const rng: Rng = {
    next: () => 0,
    nextInt: () => {
      const v = values[i];
      i += 1;
      return v as number;
    },
    nextGaussian: () => 0,
    fork: () => rng,
  };
  return rng;
}

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

describe('fail, failAt and at (T-BD-133)', () => {
  it('fail throws an InvariantError with the literal message', () => {
    const e = thrown(() => fail('a: b'));
    expect(e).toBeInstanceOf(InvariantError);
    expect((e as Error).message).toBe('a: b');
  });

  it('failAt appends an integer from 0 to 1e9 and nothing else', () => {
    const message = (n: number): string => (thrown(() => failAt('m', n)) as Error).message;
    expect(message(0)).toBe('m: 0');
    expect(message(5)).toBe('m: 5');
    expect(message(1_000_000_000)).toBe('m: 1000000000');
    for (const bad of [1_000_000_001, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(message(bad)).toBe('m');
    }
  });

  it('at returns an element and throws the internal message for a hole or an undefined value', () => {
    expect(at([7, 8], 1)).toBe(8);
    for (const index of [2, -1, 1.5]) {
      const e = thrown(() => at([7, 8], index));
      expect(e).toBeInstanceOf(InvariantError);
      expect((e as Error).message).toBe('internal: index out of range');
    }
    expect((thrown(() => at([undefined], 0)) as Error).message).toBe('internal: index out of range');
  });
});

describe('readProp (SEC-BD-01)', () => {
  it('reads own and inherited properties, including a prototype getter', () => {
    class P {
      get g(): number {
        return 4;
      }
    }
    expect(readProp({ a: 1 }, 'a')).toBe(1);
    expect(readProp(new P(), 'g')).toBe(4);
    expect(readProp(Object.create({ inherited: 2 }), 'inherited')).toBe(2);
    expect(readProp({ a: 1 }, 'missing')).toBeUndefined();
  });

  it('gives undefined for a primitive, null, undefined, a throwing getter and a revoked proxy', () => {
    const hostile = {
      get boom(): number {
        throw new Error('no');
      },
    };
    for (const source of [1, 'text', true, null, undefined, 5n]) expect(readProp(source, 'a')).toBeUndefined();
    expect(readProp(hostile, 'boom')).toBeUndefined();
    const revoked = Proxy.revocable({ a: 1 }, {});
    expect(readProp(revoked.proxy, 'a')).toBe(1);
    revoked.revoke();
    expect(readProp(revoked.proxy, 'a')).toBeUndefined();
    expect(readProp(revoked.proxy, 'length')).toBeUndefined();
  });

  it('reads length only from a real array', () => {
    expect(readProp([1, 2, 3], 'length')).toBe(3);
    expect(readProp({ length: 3 }, 'length')).toBeUndefined();
    expect(readProp('abc', 'length')).toBeUndefined();
    expect(readProp(new Proxy([], { get: (_t, k) => (k === 'length' ? 1e9 : undefined) }), 'length')).toBe(1e9);
  });
});

describe('isBoundedNumber', () => {
  it('accepts a number inside the limit and nothing else', () => {
    expect(isBoundedNumber(0, 5)).toBe(true);
    expect(isBoundedNumber(5, 5)).toBe(true);
    expect(isBoundedNumber(-5, 5)).toBe(true);
    for (const bad of [5.0000001, -5.0000001, Number.NaN, Infinity, -Infinity, '3', null, undefined, true, Object(3)]) {
      expect(isBoundedNumber(bad, 5), String(bad)).toBe(false);
    }
  });
});

describe('readIndexed and limitLength (SDD-BD-4, SDD-BD-5)', () => {
  it('reads element i inside the try', () => {
    expect(readIndexed(['a', 'b'], 1)).toBe('b');
    expect(readIndexed(['a'], 5)).toBeUndefined();
    expect(readIndexed(null, 0)).toBeUndefined();
    const hostile = [1];
    Object.defineProperty(hostile, 1, {
      get() {
        throw new Error('no');
      },
    });
    expect(readIndexed(hostile, 1)).toBeUndefined();
    // A proxy answers each index through its trap, once per call.
    let reads = 0;
    const counting = new Proxy([], {
      get: (_t, k) => {
        reads += 1;
        return k === 'length' ? 3 : 'x' + String(k);
      },
    });
    expect(readIndexed(counting, 2)).toBe('x2');
    expect(reads).toBe(1);
  });

  it('limitLength maps one already-read length to 0 .. cap and reads nothing', () => {
    const cases: ReadonlyArray<readonly [unknown, number]> = [
      [0, 0], [-1, 0], [1, 1], [24, 24], [64, 64], [65, 64], [4_000_000_000, 64], [1e308, 0],
      [Number.MAX_SAFE_INTEGER, 64], [Number.MAX_SAFE_INTEGER + 1, 0], [1.5, 0], [Number.NaN, 0],
      [Infinity, 0], ['5', 0], [null, 0], [undefined, 0], [true, 0], [Object(3), 0], [5n, 0],
    ];
    for (const [input, expected] of cases) expect(limitLength(input, 64), String(input)).toBe(expected);
    expect(cases.length).toBe(19);
  });
});

describe('pickIndex (SEC-BD-08, T-BD-103)', () => {
  it('returns an integer in [0, n) and 0 for anything else', () => {
    expect(pickIndex(scripted([2]), 5)).toBe(2);
    expect(pickIndex(scripted([0]), 5)).toBe(0);
    expect(pickIndex(scripted([4]), 5)).toBe(4);
    const bad: readonly unknown[] = [5, -1, 1.5, Number.NaN, Infinity, '3', 3n, undefined, null, {}, true];
    for (const value of bad) expect(pickIndex(scripted([value]), 5), String(value)).toBe(0);
    expect(bad.length).toBe(11);
  });

  it('makes exactly one draw per call, from nextInt, with the argument n', () => {
    const args: number[] = [];
    const rng = createRng(3);
    const spy: Rng = {
      next: () => rng.next(),
      nextInt: (n) => {
        args.push(n);
        return rng.nextInt(n);
      },
      nextGaussian: () => rng.nextGaussian(),
      fork: (label) => rng.fork(label),
    };
    pickIndex(spy, 7);
    pickIndex(spy, 3);
    expect(args).toEqual([7, 3]);
  });

  it('lets an exception of the port through unchanged', () => {
    const boom = new Error('port');
    const rng: Rng = { ...scripted([]), nextInt: () => { throw boom; } };
    expect(thrown(() => pickIndex(rng, 3))).toBe(boom);
  });
});

describe('isRosterId', () => {
  it('accepts a string of 1 to 64 units', () => {
    expect(isRosterId('bot-01')).toBe(true);
    expect(isRosterId('a')).toBe(true);
    expect(isRosterId('x'.repeat(64))).toBe(true);
    for (const bad of ['', 'x'.repeat(65), 1, null, undefined, {}, ['a'], Symbol('s'), Object('a')]) {
      expect(isRosterId(bad)).toBe(false);
    }
  });
});

describe('DIRECTOR_CONFIG (T-BD-10)', () => {
  it('is frozen and holds the judgement values of the design', () => {
    expect(Object.isFrozen(DIRECTOR_CONFIG)).toBe(true);
    expect(DIRECTOR_CONFIG.maxRoster).toBe(64);
    expect(DIRECTOR_CONFIG.maxSpawnCandidates).toBe(64);
    expect(DIRECTOR_CONFIG.spawnStandoffM).toBe(10);
    expect(DIRECTOR_CONFIG.maxPerceivePeriodTicks).toBe(15);
    expect(DIRECTOR_CONFIG.minReplanPeriodTicks).toBe(20);
    expect(DIRECTOR_CONFIG.maxReplanPeriodTicks).toBe(60);
    expect(DIRECTOR_CONFIG.spawnStreamLabel).toBe('bot-spawns');
    expect(DIRECTOR_CONFIG.botStreamPrefix).toBe('bot:');
    expect(DIRECTOR_CONFIG.idPrefix).toBe('bot-');
    expect(DIRECTOR_CONFIG.idDigits).toBe(2);
    expect(DIRECTOR_CONFIG.maxTick).toBe(1_000_000_000);
  });

  it('uses the RD-17 spacing literal', () => {
    expect(DIRECTOR_CONFIG.minSpawnSpacingM).toBe(2.0);
  });

  it('copies of lower-unit numbers agree with their owners', () => {
    expect(DIRECTOR_CONFIG.maxActorCoordinate).toBe(COLLISION_CONFIG.MAX_COORDINATE / 2);
    expect(DIRECTOR_CONFIG.maxIdLength).toBe(COMBAT_CONFIG.MAX_ID_LENGTH);
  });

  it('the usable-position limit agrees with the createBot gate on both sides of the boundary', () => {
    const limit = DIRECTOR_CONFIG.maxActorCoordinate;
    const make = (x: number): unknown =>
      createBot({
        id: 'bot-01',
        spawn: { pos: { x, y: 0, z: 0 }, facing: { x: 0, y: 0, z: 1 } },
        difficulty: 'normal',
        rng: createRng(1),
      });
    let evaluated = 0;
    for (const x of [limit - 0.1, limit, -limit]) {
      expect(isBoundedNumber(x, limit)).toBe(true);
      expect(make(x)).toBeDefined();
      evaluated += 1;
    }
    for (const x of [limit + 0.1, -limit - 0.1]) {
      expect(isBoundedNumber(x, limit)).toBe(false);
      expect(thrown(() => make(x))).toBeInstanceOf(InvariantError);
      evaluated += 1;
    }
    expect(evaluated).toBe(5);
  });
});

describe('the perception cap keeps the difficulty ordering (T-BDD-12, SI-8, AM-DSN-BD-10)', () => {
  const ticks = (sec: number): number => secondsToTicks(sec);
  const cap = DIRECTOR_CONFIG.maxPerceivePeriodTicks;

  it('a bot waits at most cap - 1 ticks for its first perception, and Hard still beats Normal and Normal beats Easy', () => {
    const hard = ticks(DIFFICULTY_PARAMS.hard.reactionSec);
    const normal = ticks(DIFFICULTY_PARAMS.normal.reactionSec);
    const easy = ticks(DIFFICULTY_PARAMS.easy.reactionSec);
    // Worst Hard first shot is reaction + (cap - 1); it must be earlier than the best Normal one.
    expect(hard + cap - 1).toBeLessThan(normal);
    expect(normal + cap - 1).toBeLessThan(easy);
    // The cap is exactly the largest value that keeps the first inequality: one more breaks it.
    expect(hard + (cap + 1) - 1).not.toBeLessThan(normal);
    expect([hard, normal, easy]).toEqual([15, 30, 54]);
    expect(TICK_RATE).toBe(60);
  });

  it('the Low perception rate is at least 4 Hz, which is a period of 15 ticks, the cap', () => {
    expect(QUALITY_PROFILES.low.aiPerceptionHz).toBeGreaterThanOrEqual(4);
    expect(Math.round(TICK_RATE / 4)).toBe(cap);
    let evaluated = 0;
    for (const profile of [QUALITY_PROFILES.low, QUALITY_PROFILES.medium, QUALITY_PROFILES.high]) {
      expect(Math.round(TICK_RATE / profile.aiPerceptionHz)).toBeLessThanOrEqual(cap);
      evaluated += 1;
    }
    expect(evaluated).toBe(3);
  });
});
