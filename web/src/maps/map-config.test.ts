// Config, own-data read and loop-count helpers (T-MP-63, T-MP-64, T-MP-78, T-MP-90, SD-MP-2 to
// SD-MP-4). The helpers are written for this unit and tested by their own corpus.

import { describe, expect, it } from 'vitest';
import { createRng } from '../sim-core/index';
import { NAV_CONFIG } from '../navigation/index';
import { COLLISION_CONFIG } from '../world-collision/index';
import {
  MAP_LIMITS,
  MAP_NAV,
  MAP_REQUIREMENTS,
  boxContains,
  buildCount,
  floorCovers,
  footprintContains,
  isBounded,
  isLabel,
  listHasTag,
  readOwn,
  sampleCount,
  supportUnder,
  tagsContaining,
} from './map-config';
import type { SolidView } from './map-config';
import { MAP_IDS } from './map-types';
import type { SolidTag } from './map-types';

const solidView = (tag: SolidTag | null, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): SolidView => ({
  ok: true,
  box: { min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } },
  tag,
  material: 'sand-ground',
});

describe('readOwn', () => {
  it('reads own data properties and nothing else', () => {
    const own = { a: 1 };
    expect(readOwn(own, 'a')).toBe(1);
    expect(readOwn(own, 'b')).toBeUndefined();
    expect(readOwn(Object.create({ a: 1 }), 'a')).toBeUndefined();
    expect(readOwn('text', 'length')).toBeUndefined();
    expect(readOwn(null, 'a')).toBeUndefined();
    expect(readOwn(undefined, 'a')).toBeUndefined();
    expect(readOwn(5, 'a')).toBeUndefined();
  });

  it('never calls an accessor and refuses a getter', () => {
    let calls = 0;
    const o = {
      get a(): number {
        calls += 1;
        return 1;
      },
    };
    expect(readOwn(o, 'a')).toBeUndefined();
    expect(calls).toBe(0);
    const t = {};
    Object.defineProperty(t, 'x', {
      get() {
        throw new Error('no');
      },
    });
    expect(readOwn(t, 'x')).toBeUndefined();
  });

  it('reads length only from a real array, in one step even for a huge sparse array', () => {
    const sparse: unknown[] = [];
    sparse.length = 4_000_000_000;
    expect(readOwn(sparse, 'length')).toBe(4_000_000_000);
    expect(readOwn({ length: 3 }, 'length')).toBeUndefined();
    expect(readOwn([5, 6], '1')).toBe(6);
    expect(readOwn([5, 6], '2')).toBeUndefined();
  });

  it('reads a proxy by its descriptor, never by its get trap, and a revoked proxy as undefined', () => {
    let gets = 0;
    const target = { v: 1 };
    const proxy = new Proxy(target, {
      get() {
        gets += 1;
        return 99;
      },
    });
    expect(readOwn(proxy, 'v')).toBe(1);
    expect(gets).toBe(0);
    const revocable = Proxy.revocable({ v: 1 }, {});
    revocable.revoke();
    expect(readOwn(revocable.proxy, 'v')).toBeUndefined();
    expect(readOwn(revocable.proxy, 'length')).toBeUndefined();
  });
});

describe('isBounded', () => {
  it('is the accept form: NaN, infinities and non-numbers fail', () => {
    expect(isBounded(0, 10)).toBe(true);
    expect(isBounded(10, 10)).toBe(true);
    expect(isBounded(-10, 10)).toBe(true);
    expect(isBounded(10.000001, 10)).toBe(false);
    for (const v of [Number.NaN, Infinity, -Infinity, '5', null, undefined, true, {}, [], 5n, new Number(5)]) {
      expect(isBounded(v, 10)).toBe(false);
    }
  });
});

describe('T-MP-64 and T-MP-90: the label gate', () => {
  it('accepts a to z first, then a to z, 0 to 9 and hyphen, up to 32 characters', () => {
    for (const ok of ['a', 'x1', 'bot-01', 'west-corridor', 'a'.repeat(32), 'z-9']) expect(isLabel(ok)).toBe(true);
  });

  it('rejects every other class', () => {
    const bad: unknown[] = [
      '',
      'a'.repeat(33),
      '0a',
      '-a',
      'A',
      'aB',
      'a_b',
      'a b',
      'a.b',
      '__proto__',
      'a\u0000',
      'a\ud800',
      'caf\u00e9',
      'a\u202e',
      7,
      null,
      undefined,
      {},
      [],
      Symbol('a'),
    ];
    for (const v of bad) expect(isLabel(v)).toBe(false);
  });

  it('a 5,000,000-character string is rejected after one length test', () => {
    expect(isLabel('a'.repeat(5_000_000))).toBe(false);
  }, 2000);
});

describe('T-MP-63: sampleCount', () => {
  it('gives 0 for NaN, infinities, a negative extent and a step at or below zero', () => {
    for (const bad of [Number.NaN, Infinity, -Infinity, -1]) {
      expect(sampleCount(bad, 2)).toBe(0);
      expect(sampleCount(10, bad)).toBe(0);
    }
    expect(sampleCount(10, 0)).toBe(0);
    expect(sampleCount(10, -2)).toBe(0);
    expect(sampleCount('10' as unknown as number, 2)).toBe(0);
  });

  it('gives 1 sample for a zero extent and counts both ends of an exact multiple', () => {
    expect(sampleCount(0, 2)).toBe(1);
    expect(sampleCount(2, 2)).toBe(2);
    expect(sampleCount(63, 2)).toBe(32);
    expect(sampleCount(0.3, 0.1)).toBe(4);
    expect(sampleCount(1.99999, 2)).toBe(1);
  });

  it('is an integer in [0, 512], monotone in the extent, for seeded and extreme inputs', () => {
    const rng = createRng(63);
    let previous = 0;
    for (let i = 0; i < 2000; i += 1) {
      const e = i * 0.37;
      const n = sampleCount(e, 1);
      expect(Number.isInteger(n) && n >= 0 && n <= 512).toBe(true);
      expect(n).toBeGreaterThanOrEqual(previous);
      previous = n;
    }
    for (let i = 0; i < 20000; i += 1) {
      const e = (rng.next() - 0.3) * 1e6;
      const s = (rng.next() - 0.1) * 10;
      const n = sampleCount(e, s);
      expect(Number.isInteger(n) && n >= 0 && n <= 512).toBe(true);
    }
    expect(sampleCount(1e308, 1e-300)).toBe(512);
    expect(sampleCount(1e308, 1)).toBe(512);
  });
});

describe('buildCount', () => {
  it('is an integer in [0, cap] for every input', () => {
    expect(buildCount(5, 240)).toBe(5);
    expect(buildCount(5.9, 240)).toBe(5);
    expect(buildCount(1e9, 240)).toBe(240);
    expect(buildCount(Infinity, 240)).toBe(240);
    for (const v of [Number.NaN, -Infinity, -1, 0, 0.5, '5', null, undefined, {}]) expect(buildCount(v, 240)).toBe(0);
  });
});

describe('T-MP-78: limit consistency', () => {
  it('the unit limits sit inside the limits of the lower units', () => {
    expect(MAP_LIMITS.MAX_SOLIDS).toBeLessThanOrEqual(COLLISION_CONFIG.MAX_SOLIDS);
    expect(MAP_LIMITS.MAX_NODE_LIST).toBeLessThanOrEqual(NAV_CONFIG.MAX_NODES);
    expect(MAP_LIMITS.MAX_MAP_COORDINATE + 10).toBeLessThanOrEqual(COLLISION_CONFIG.MAX_COORDINATE);
    expect(MAP_LIMITS.MAX_SHIPPED_PAIRS).toBeLessThanOrEqual(NAV_CONFIG.MAX_CANDIDATE_PAIRS);
    expect(MAP_LIMITS.MAX_NODES).toBeLessThanOrEqual(MAP_LIMITS.MAX_NODE_LIST);
    expect(MAP_LIMITS.MAX_BUILDER_ITEMS).toBe(MAP_LIMITS.MAX_SOLIDS);
  });

  it('agent, step height and sight heights are the lower units values, not copies', () => {
    expect(MAP_NAV.AGENT).toBe(NAV_CONFIG.DEFAULT_AGENT);
    expect(MAP_NAV.STEP_HEIGHT).toBe(COLLISION_CONFIG.STEP_HEIGHT);
    expect(MAP_NAV.HIDE_SAMPLE_HEIGHTS).toBe(NAV_CONFIG.HIDE_SAMPLE_HEIGHTS);
  });

  it('the requirements table names both maps with their required landmark kinds', () => {
    expect(MAP_REQUIREMENTS.map((r) => r.id)).toEqual([...MAP_IDS]);
    expect(MAP_REQUIREMENTS[0]?.kinds).toEqual(['corridor', 'courtyard', 'elevated']);
    expect(MAP_REQUIREMENTS[1]?.kinds).toEqual(['corridor', 'elevated']);
    expect(Object.isFrozen(MAP_LIMITS)).toBe(true);
  });

  it('the spawn and node counts of RD-17 and OB-WN-6 are the specified values', () => {
    expect(MAP_LIMITS.MIN_PLAYER_SPAWNS).toBe(2);
    expect(MAP_LIMITS.MIN_BOT_SPAWNS).toBe(20);
    expect(MAP_LIMITS.MIN_SPAWN_SPACING).toBe(2.0);
    expect([MAP_LIMITS.MIN_NODES, MAP_LIMITS.MAX_NODES]).toEqual([60, 120]);
    expect(MAP_LIMITS.CORRIDOR_MAX_WIDTH).toBe(3.0);
  });
});

describe('geometry and tag helpers', () => {
  const solids: SolidView[] = [
    solidView('floor', -10, -1, -10, 10, 0, 10),
    solidView('terrain', 0, 0, 0, 2, 0.3, 2),
    solidView('wall', 5, 0, 5, 6, 3, 6),
    solidView(null, 7, 0, 7, 8, 1, 8),
  ];

  it('boxContains and footprintContains are inclusive', () => {
    const b = { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } };
    expect(boxContains(b, 1, 1, 1)).toBe(true);
    expect(boxContains(b, 1.0001, 1, 1)).toBe(false);
    expect(footprintContains(b, 0, 1)).toBe(true);
    expect(footprintContains(b, 0, 1.1)).toBe(false);
  });

  it('tagsContaining lists the tags of every solid at a point, and none for an unknown tag', () => {
    expect(tagsContaining(solids, 1, 0, 1)).toEqual(['floor', 'terrain']);
    expect(listHasTag(tagsContaining(solids, 5.5, 1, 5.5), 'wall')).toBe(true);
    expect(tagsContaining(solids, 7.5, 0.5, 7.5)).toEqual([]);
    expect(listHasTag([], 'wall')).toBe(false);
  });

  it('floorCovers needs a floor with its top at y = 0, supportUnder needs a walkable top near y', () => {
    expect(floorCovers(solids, 0, 0)).toBe(true);
    expect(floorCovers(solids, 11, 0)).toBe(false);
    expect(floorCovers([solidView('floor', -1, -1, -1, 1, 0.5, 1)], 0, 0)).toBe(false);
    expect(supportUnder(solids, 1, 1, 0.3, 0.05)).toBe(true);
    expect(supportUnder(solids, 1, 1, 0.5, 0.05)).toBe(false);
    expect(supportUnder(solids, 5.5, 5.5, 3, 0.05)).toBe(false);
  });
});
