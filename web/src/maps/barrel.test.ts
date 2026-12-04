// The barrel at run time (T-MP-52, rule BR-MP-G4). The names in its source are pinned by
// public-surface.test.ts, which reads the file with the compiler API.

import { describe, expect, it } from 'vitest';
import * as barrel from './index';

const VALUE_NAMES: readonly string[] = [
  'MAP_IDS',
  'MATERIAL_IDS',
  'SOLID_TAGS',
  'VIOLATION_CODES',
  'MAP_CATALOG',
  'mapCount',
  'getMap',
  'isMapId',
  'buildWorld',
  'buildMapNavGraph',
  'buildMapRuntime',
  'validateMap',
  'MapUnavailableError',
];

describe('T-MP-52: the barrel at run time', () => {
  it('exports exactly the 13 values of the contract', () => {
    expect(VALUE_NAMES.length).toBe(13);
    expect(Object.keys(barrel).sort()).toEqual([...VALUE_NAMES].sort());
  });

  it('the closed id sets have the sizes of the contract and are frozen', () => {
    expect(barrel.MAP_IDS.length).toBe(2);
    expect(barrel.MATERIAL_IDS.length).toBe(15);
    expect(barrel.SOLID_TAGS.length).toBe(9);
    expect(barrel.VIOLATION_CODES.length).toBe(44);
    for (const list of [barrel.MAP_IDS, barrel.MATERIAL_IDS, barrel.SOLID_TAGS, barrel.VIOLATION_CODES]) {
      expect(Object.isFrozen(list)).toBe(true);
    }
  });

  it('keeps out the data files, the builders, the limits and the test seam', () => {
    const names = Object.keys(barrel);
    for (const hidden of ['DESERT_COMPOUND', 'INDUSTRIAL_WAREHOUSE_SHIPPED', 'MAP_LIMITS', 'MAP_NAV', 'runValidation', 'solid']) {
      expect(names).not.toContain(hidden);
    }
  });

  it('serves a map through the barrel end to end', () => {
    const def = barrel.getMap('desert-compound');
    expect(barrel.validateMap(def).violations).toEqual([]);
    expect(barrel.mapCount()).toBe(1);
  }, 30000);
});
