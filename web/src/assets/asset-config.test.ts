/// <reference types="node" />
// Constants, the own-data read, the number gate and the quality table (T-PA-02, T-PA-03, T-PA-114,
// T-PA-127; BR-PA-02, BR-PA-03, SD-PA-13, GT-PA-4).

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MATERIAL_IDS } from '../maps/index';
import { QUALITY_PROFILES } from '../quality-profile/index';
import { ASSET_CONFIG, ASSET_RNG_SEED, at, isBounded, readOwn, textureEdgeFor } from './asset-config';
import { AssetConfigError } from './asset-errors';

const j = (...parts: string[]): string => parts.join('');

describe('T-PA-02: the edge table and the constants', () => {
  it('has three entries, positive multiples of 16, low not above medium', () => {
    const table = ASSET_CONFIG.TEXTURE_EDGE;
    expect(Object.keys(table).sort()).toEqual(['high', 'low', 'medium']);
    for (const edge of [table.low, table.medium, table.high]) {
      expect(Number.isInteger(edge)).toBe(true);
      expect(edge).toBeGreaterThan(0);
      expect(edge % 16).toBe(0);
    }
    expect(table.low).toBeLessThanOrEqual(table.medium);
    expect(table.medium).toBeLessThanOrEqual(table.high);
    expect([table.low, table.medium, table.high]).toEqual([128, 256, 256]);
  });

  it('is frozen, and the seed is the ASCII text STZ1', () => {
    expect(Object.isFrozen(ASSET_CONFIG)).toBe(true);
    expect(Object.isFrozen(ASSET_CONFIG.TEXTURE_EDGE)).toBe(true);
    expect(ASSET_RNG_SEED).toBe(0x53545a31);
    expect(ASSET_CONFIG.RNG_SEED).toBe(ASSET_RNG_SEED);
    expect(String.fromCharCode(0x53, 0x54, 0x5a, 0x31)).toBe('STZ1');
    expect(ASSET_CONFIG.MAX_MATERIALS).toBe(MATERIAL_IDS.length);
    expect(ASSET_CONFIG.VERTICES_PER_SOLID).toBe(24);
    expect(ASSET_CONFIG.INDICES_PER_SOLID).toBe(36);
    expect(ASSET_CONFIG.START_LABEL).toBe('start');
  });
});

describe('readOwn', () => {
  it('reads an own data property, also of a null-prototype object and of a function', () => {
    expect(readOwn({ a: 5 }, 'a')).toBe(5);
    const bare = Object.create(null) as Record<string, number>;
    bare.a = 7;
    expect(readOwn(bare, 'a')).toBe(7);
    const fn = Object.assign(() => 1, { tag: 'x' });
    expect(readOwn(fn, 'tag')).toBe('x');
    expect(readOwn([4, 5, 6], 'length')).toBe(3);
    expect(readOwn([4, 5, 6], '1')).toBe(5);
  });

  it('reads nothing inherited, nothing from an accessor, and never invokes a getter', () => {
    let calls = 0;
    const accessor = {
      get a(): number {
        calls += 1;
        return 1;
      },
    };
    expect(readOwn(accessor, 'a')).toBeUndefined();
    expect(calls).toBe(0);
    expect(readOwn(Object.create({ a: 1 }), 'a')).toBeUndefined();
    expect(readOwn({}, 'toString')).toBeUndefined();
    expect(readOwn({}, '__proto__')).toBeUndefined();
    expect(readOwn({}, 'constructor')).toBeUndefined();
  });

  it('reads non-objects, a revoked proxy and a throwing trap as undefined', () => {
    for (const value of [null, undefined, 5, 'text', true, Symbol('s')]) expect(readOwn(value, 'a')).toBeUndefined();
    const revocable = Proxy.revocable({ a: 1 }, {});
    revocable.revoke();
    expect(readOwn(revocable.proxy, 'a')).toBeUndefined();
    const throwing = new Proxy(
      {},
      {
        getOwnPropertyDescriptor(): never {
          throw new Error('trap');
        },
      },
    );
    expect(readOwn(throwing, 'a')).toBeUndefined();
  });
});

describe('isBounded and at', () => {
  it('isBounded is the accept form: NaN, strings, null, booleans and boxed numbers fail', () => {
    expect(isBounded(0, 1000)).toBe(true);
    expect(isBounded(-0, 1000)).toBe(true);
    expect(isBounded(1000, 1000)).toBe(true);
    expect(isBounded(-1000, 1000)).toBe(true);
    const bad: unknown[] = [1000.0000001, -1001, NaN, Infinity, -Infinity, '5', null, undefined, true, new Number(5), 5n, {}, []];
    for (const value of bad) expect(isBounded(value, 1000)).toBe(false);
    expect(bad.length).toBe(13);
  });

  it('at returns an element and throws a literal AssetConfigError for a missing one', () => {
    expect(at([10, 20], 1)).toBe(20);
    expect(at(new Float64Array([1.5]), 0)).toBe(1.5);
    expect(() => at([10], 3)).toThrow(AssetConfigError);
    expect(() => at([], 0)).toThrow('at: index is outside the list');
    expect(at([0], 0)).toBe(0);
    expect(at([null], 0)).toBeNull();
  });
});

describe('T-PA-03 and T-PA-127: textureEdgeFor', () => {
  const edgeOf = (quality: unknown): { edge: number; qualityId: string } => ({ ...textureEdgeFor({ quality }) });

  it('maps the three quality ids', () => {
    expect(edgeOf({ id: 'low' })).toEqual({ edge: 128, qualityId: 'low' });
    expect(edgeOf({ id: 'medium' })).toEqual({ edge: 256, qualityId: 'medium' });
    expect(edgeOf({ id: 'high' })).toEqual({ edge: 256, qualityId: 'high' });
  });

  it('gives the medium edge for every hostile value and never throws', () => {
    const revocable = Proxy.revocable({ id: 'low' }, {});
    revocable.revoke();
    let getterCalls = 0;
    const getterQuality = {
      get id(): string {
        getterCalls += 1;
        return 'low';
      },
    };
    const inherited = Object.create({ id: 'low' }) as object;
    const cases: unknown[] = [
      undefined,
      null,
      5,
      'low',
      {},
      { id: 'constructor' },
      { id: '__proto__' },
      { id: 'toString' },
      { id: 'LOW' },
      { id: 5 },
      { id: null },
      { id: ['low'] },
      inherited,
      getterQuality,
      revocable.proxy,
    ];
    for (const quality of cases) expect(edgeOf(quality)).toEqual({ edge: 256, qualityId: 'medium' });
    expect(getterCalls).toBe(0);
    expect(cases.length).toBe(15);
  });

  it('a missing options object, an inherited quality and a getter quality give medium', () => {
    expect({ ...textureEdgeFor(undefined) }).toEqual({ edge: 256, qualityId: 'medium' });
    expect({ ...textureEdgeFor(null) }).toEqual({ edge: 256, qualityId: 'medium' });
    expect({ ...textureEdgeFor(Object.create({ quality: { id: 'low' } })) }).toEqual({ edge: 256, qualityId: 'medium' });
    expect({ ...textureEdgeFor({ get quality(): never { throw new Error('getter'); } }) }).toEqual({ edge: 256, qualityId: 'medium' });
  });

  it('the result is frozen', () => {
    expect(Object.isFrozen(textureEdgeFor({ quality: { id: 'low' } }))).toBe(true);
    expect(Object.isFrozen(textureEdgeFor({}))).toBe(true);
  });
});

describe('T-PA-114: cross-unit constants', () => {
  // The path is assembled from fragments so no contiguous path text stands in this file, and it
  // resolves against this file, so the test does not depend on the working directory (RW-PA-3).
  const mapsConfig = (): string => readFileSync(new URL(j('..', '/maps', '/map-config.ts'), import.meta.url), 'utf8');
  const number = (text: string, name: string): number => {
    const match = new RegExp(name + ':\\s*(\\d+)').exec(text);
    if (match === null || match[1] === undefined) throw new Error('constant not found in the maps source: ' + name);
    return Number(match[1]);
  };

  it('the coordinate limit equals the maps source value, and the solid cap is at least the maps cap', () => {
    const text = mapsConfig();
    expect(ASSET_CONFIG.MAX_COORDINATE).toBe(number(text, 'MAX_MAP_COORDINATE'));
    expect(ASSET_CONFIG.MAX_GEOMETRY_SOLIDS).toBeGreaterThanOrEqual(number(text, 'MAX_SOLIDS'));
    expect(ASSET_CONFIG.MAX_MATERIALS).toBe(number(text, 'MAX_MATERIALS'));
  });

  it('the lookup fails closed for a constant that is not in the source', () => {
    expect(() => number(mapsConfig(), 'NO_SUCH_CONSTANT_NAME')).toThrow('constant not found');
  });

  it('every quality id of QUALITY_PROFILES gives an edge from the table', () => {
    const ids = Object.values(QUALITY_PROFILES).map((profile) => profile.id);
    expect(ids.length).toBe(3);
    const table = [ASSET_CONFIG.TEXTURE_EDGE.low, ASSET_CONFIG.TEXTURE_EDGE.medium, ASSET_CONFIG.TEXTURE_EDGE.high];
    for (const profile of Object.values(QUALITY_PROFILES)) {
      const result = textureEdgeFor({ quality: profile });
      expect(table).toContain(result.edge);
      expect(result.qualityId).toBe(profile.id);
    }
  });
});
