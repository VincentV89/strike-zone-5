// Tests of the config table and the shared helper block (T-WN-60 to T-WN-64, T-WN-61 for `at`).
// Every value is read from COLLISION_CONFIG, never retyped, except the table that pins the design.

import { describe, expect, it } from 'vitest';
import { InvariantError } from '../sim-core/index';
import { COLLISION_CONFIG, at, fail, failAt, isBounded, readOwn } from './collision-config';

describe('COLLISION_CONFIG', () => {
  it('holds the design values (domain-entities section 7 and the NFR amendments)', () => {
    const expected: Record<string, number> = {
      STEP_HEIGHT: 0.4,
      CONTACT_EPS: 1e-6,
      GROUND_PROBE: 0.02,
      SUBSTEP_RADIUS_FRACTION: 0.5,
      MAX_SUBSTEPS: 16,
      MAX_SLIDE_ITERATIONS: 4,
      MAX_DEPEN_ITERATIONS: 8,
      MIN_SOLID_EXTENT: 0.1,
      MAX_SOLIDS: 4096,
      SLAB_EPS: 1e-9,
      LOS_END_EPS: 1e-6,
      SWEEP_SAMPLE_RADIUS_FRACTION: 0.5,
      MAX_SWEEP_SAMPLES: 2048,
      SWEEP_BISECTIONS: 24,
      KINEMATIC_FALL_SPEED: 10,
      MIN_CAPSULE_RADIUS: 0.05,
      MAX_COORDINATE: 100000,
    };
    const actual = COLLISION_CONFIG as unknown as Record<string, number>;
    for (const name of Object.getOwnPropertyNames(expected)) {
      expect(actual[name], name).toBe(expected[name]);
    }
    expect(Object.getOwnPropertyNames(actual).length).toBe(Object.getOwnPropertyNames(expected).length);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(COLLISION_CONFIG)).toBe(true);
  });

  it('keeps the largest game step below the sub-step cap (BR-WN-M3)', () => {
    const sprintStep = 7.5 / 60;
    expect(sprintStep).toBeLessThan(COLLISION_CONFIG.SUBSTEP_RADIUS_FRACTION * 0.35);
  });

  it('keeps the overflow margin: the coordinate limit squared stays finite', () => {
    const m = COLLISION_CONFIG.MAX_COORDINATE;
    expect(Number.isFinite(3 * (2 * m) * (2 * m))).toBe(true);
  });
});

describe('isBounded (T-WN-63)', () => {
  it('accepts numbers inside the limit and exactly at it', () => {
    const limit = COLLISION_CONFIG.MAX_COORDINATE;
    for (const n of [0, -0, 1, -1, 0.5, limit, -limit]) expect(isBounded(n, limit), String(n)).toBe(true);
  });

  it('rejects NaN, infinities and the next double beyond the limit', () => {
    const limit = COLLISION_CONFIG.MAX_COORDINATE;
    const beyond = limit + limit * Number.EPSILON * 2;
    for (const n of [NaN, Infinity, -Infinity, beyond, -beyond]) expect(isBounded(n, limit), String(n)).toBe(false);
  });

  it('rejects every value that is not a number type (coercible values included)', () => {
    const limit = COLLISION_CONFIG.MAX_COORDINATE;
    const withValueOf = { valueOf: () => 5 };
    const rejected: unknown[] = ['5', '', null, undefined, true, false, 1n, Object(5), withValueOf, [], {}];
    for (const v of rejected) expect(isBounded(v, limit)).toBe(false);
    expect(rejected.length).toBe(11);
  });
});

describe('readOwn (T-WN-64)', () => {
  it('reads an own data property', () => {
    expect(readOwn({ a: 2 }, 'a')).toBe(2);
  });

  it('does not read inherited, accessor, revoked-proxy or throwing-trap properties', () => {
    const inherited = Object.create({ a: 1 }) as object;
    const accessor = Object.defineProperty({}, 'a', { get: () => 1, enumerable: true });
    const revoked = Proxy.revocable({ a: 1 }, {});
    revoked.revoke();
    const trap = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('trap');
        },
      },
    );
    for (const source of [inherited, accessor, revoked.proxy, trap]) {
      expect(readOwn(source, 'a')).toBeUndefined();
    }
  });

  it('reads nothing from a non-object', () => {
    for (const source of [null, undefined, 5, 'abc', true]) expect(readOwn(source, 'length')).toBeUndefined();
  });

  it('gives undefined for the names of inherited rules on a plain object', () => {
    const plain = {};
    for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
      expect(readOwn(plain, key), key).toBeUndefined();
    }
  });

  it('reads length only from a real array', () => {
    expect(readOwn([1, 2, 3], 'length')).toBe(3);
    expect(readOwn({ length: 3 }, 'length')).toBeUndefined();
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    expect(readOwn(revoked.proxy, 'length')).toBeUndefined();
  });

  it('reads undefined at a hole of a sparse array', () => {
    const sparse: number[] = [];
    sparse[2] = 7;
    expect(readOwn(sparse, '0')).toBeUndefined();
    expect(readOwn(sparse, '2')).toBe(7);
  });
});

describe('fail and failAt', () => {
  it('throw InvariantError with the message', () => {
    expect(() => fail('x: y')).toThrow(InvariantError);
    expect(() => fail('x: y')).toThrow('x: y');
  });

  it('append the integer only for an integer from 0 to 1,000,000,000', () => {
    const message = (n: unknown): string => {
      try {
        failAt('m', n as number);
      } catch (e) {
        return (e as Error).message;
      }
      return '';
    };
    expect(message(17)).toBe('m: 17');
    expect(message(0)).toBe('m: 0');
    expect(message(1_000_000_000)).toBe('m: 1000000000');
    for (const n of [-1, 1.5, NaN, Infinity, 1_000_000_001, '5', null]) expect(message(n), String(n)).toBe('m');
  });
});

describe('at (T-WN-61)', () => {
  it('returns an element and throws for a missing one with a constant message', () => {
    expect(at([4, 5], 1)).toBe(5);
    expect(() => at([4, 5], 2)).toThrow('internal: index out of range');
    expect(() => at([], 0)).toThrow(InvariantError);
    expect(() => at(new Float64Array(2), 5)).toThrow(InvariantError);
  });
});
