// NAV_CONFIG and the copy of the shared helper block in nav-config.ts (T-WN-60 to T-WN-64). The
// text equality of the two copies is checked by purity.test.ts (SCAN-WN-9).

import { describe, expect, it } from 'vitest';
import { InvariantError } from '../sim-core/index';
import { NAV_CONFIG, at, fail, failAt, isBounded, readOwn } from './nav-config';

describe('NAV_CONFIG', () => {
  it('holds the design values (domain-entities section 7 and AM-NFR-WN-4)', () => {
    expect(NAV_CONFIG.MAX_NODES).toBe(1024);
    expect(NAV_CONFIG.MAX_CANDIDATE_PAIRS).toBe(4096);
    expect(NAV_CONFIG.DEFAULT_MAX_LINK_DIST).toBe(15);
    expect(NAV_CONFIG.TRACE_STEP_RADIUS_FRACTION).toBe(0.5);
    expect(NAV_CONFIG.MAX_TRACE_STEPS).toBe(4096);
    expect(NAV_CONFIG.NEAREST_NODE_TRIES).toBe(6);
    expect(NAV_CONFIG.ENDPOINT_DROP_MAX).toBe(2);
    expect(NAV_CONFIG.HIDE_SAMPLE_HEIGHTS).toEqual([0.9, 1.65]);
    expect(NAV_CONFIG.FLANK_MAX_SHARED_FRACTION).toBe(0.5);
    expect(NAV_CONFIG.FLANK_MAX_DETOUR).toBe(2.5);
    expect(NAV_CONFIG.FLANK_POOL_SIZE).toBe(5);
    expect(NAV_CONFIG.FLANK_PENALTY_FACTORS).toEqual([0.25, 0.5, 1, 2, 4, 16, 1000000]);
    expect(NAV_CONFIG.FLANK_ENUM_EXPANSIONS).toBe(2048);
    expect(NAV_CONFIG.MAX_AVOID).toBe(16);
    expect(NAV_CONFIG.DEFAULT_AGENT).toEqual({ radius: 0.35, height: 1.8 });
    expect(Object.getOwnPropertyNames(NAV_CONFIG).length).toBe(15);
  });

  it('is deeply frozen', () => {
    expect(Object.isFrozen(NAV_CONFIG)).toBe(true);
    expect(Object.isFrozen(NAV_CONFIG.HIDE_SAMPLE_HEIGHTS)).toBe(true);
    expect(Object.isFrozen(NAV_CONFIG.FLANK_PENALTY_FACTORS)).toBe(true);
    expect(Object.isFrozen(NAV_CONFIG.DEFAULT_AGENT)).toBe(true);
  });

  it('keeps the enumeration budget above the 1,957 partial routes of a complete graph of 7 nodes', () => {
    let routes = 0;
    let term = 1;
    for (let k = 0; k <= 6; k += 1) {
      routes += term;
      term *= 6 - k;
    }
    expect(routes).toBe(1957);
    expect(NAV_CONFIG.FLANK_ENUM_EXPANSIONS).toBeGreaterThan(routes);
  });

  it('keeps the node cap and the pair cap consistent with the fixtures of the tests', () => {
    const grid32 = 32 * 32;
    expect(grid32).toBe(NAV_CONFIG.MAX_NODES);
    expect(33 * 33).toBeGreaterThan(NAV_CONFIG.MAX_NODES);
  });
});

describe('helper block copy in nav-config (T-WN-62 to T-WN-64)', () => {
  it('isBounded accepts numbers within the limit only', () => {
    expect(isBounded(5, 5)).toBe(true);
    expect(isBounded(-5, 5)).toBe(true);
    for (const bad of [NaN, Infinity, -Infinity, 5.000001, '5', null, true, '', 1n, Object(1)]) {
      expect(isBounded(bad, 5), String(bad)).toBe(false);
    }
  });

  it('readOwn reads own data only, and length only from a real array', () => {
    expect(readOwn({ a: 1 }, 'a')).toBe(1);
    expect(readOwn(Object.create({ a: 1 }), 'a')).toBeUndefined();
    expect(readOwn(Object.defineProperty({}, 'a', { get: () => 1 }), 'a')).toBeUndefined();
    expect(readOwn([1, 2], 'length')).toBe(2);
    expect(readOwn({ length: 2 }, 'length')).toBeUndefined();
    expect(readOwn(null, 'a')).toBeUndefined();
    for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
      expect(readOwn({}, key), key).toBeUndefined();
    }
  });

  it('fail, failAt and at throw InvariantError with literal messages', () => {
    expect(() => fail('a: b')).toThrow(InvariantError);
    expect(() => failAt('a: b', 7)).toThrow('a: b: 7');
    expect(() => failAt('a: b', -1)).toThrow(/^a: b$/);
    expect(() => failAt('a: b', 1.5)).toThrow(/^a: b$/);
    expect(at([3], 0)).toBe(3);
    expect(() => at([3], 1)).toThrow('internal: index out of range');
  });
});
