// Catalog, getMap and mapCount (T-MP-1 to T-MP-7, T-MP-9, T-MP-65, T-MP-76, T-MP-89).
// Pass 1: Desert Compound is available, Industrial Warehouse is registered as unavailable
// ("Not in this build") and has no data file.

import { describe, expect, it } from 'vitest';
import { DESERT_COMPOUND } from './desert-compound';
import { MapUnavailableError } from './map-errors';
import { MAP_IDS, isMapId } from './map-types';
import type { MapCatalogEntry, MapId } from './map-types';
import { INDUSTRIAL_WAREHOUSE_SHIPPED, MAP_CATALOG, getMap, mapCount } from './catalog';
import { validateMap } from './validate';

/** The structural entry type that match-setup reads (BR-MP-C8). */
interface EntryLike {
  readonly id: string;
  readonly availability: { readonly available: boolean };
}

// Names that an inherited lookup or a coercion would turn into a value.
const HOSTILE: readonly unknown[] = [
  '__proto__',
  'constructor',
  'toString',
  'hasOwnProperty',
  'valueOf',
  '',
  'desert-compound ',
  ' desert-compound',
  'Desert-Compound',
  7,
  null,
  undefined,
  true,
  [],
  {},
  Symbol('x'),
];

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('T-MP-1: the catalog', () => {
  it('has two entries in the fixed order and is deep-frozen', () => {
    expect(MAP_CATALOG.map((e) => e.id)).toEqual(['desert-compound', 'industrial-warehouse']);
    expect(MAP_CATALOG.map((e) => e.displayName)).toEqual(['Desert Compound', 'Industrial Warehouse']);
    expect(Object.isFrozen(MAP_CATALOG)).toBe(true);
    for (const entry of MAP_CATALOG) {
      expect(Object.isFrozen(entry)).toBe(true);
      expect(Object.isFrozen(entry.availability)).toBe(true);
    }
    expect(MAP_CATALOG.map((e) => e.id)).toEqual([...MAP_IDS]);
  });
});

describe('T-MP-2 and T-MP-3: availability', () => {
  it('Desert Compound is available as a constant, with no flag in its entry', () => {
    expect(MAP_CATALOG[0]?.availability).toEqual({ available: true });
  });

  it('every availability is one of two shapes and the reason is exactly "Not in this build"', () => {
    let evaluated = 0;
    for (const entry of MAP_CATALOG) {
      const a = entry.availability;
      evaluated += 1;
      if (a.available) expect(Object.keys(a)).toEqual(['available']);
      else {
        expect(Object.keys(a).sort()).toEqual(['available', 'reason']);
        expect(a.reason).toBe('Not in this build');
      }
    }
    expect(evaluated).toBe(2);
  });

  it('pass 1: Industrial Warehouse is the one that is cut', () => {
    expect(INDUSTRIAL_WAREHOUSE_SHIPPED).toBe(false);
    expect(MAP_CATALOG[1]?.availability).toEqual({ available: false, reason: 'Not in this build' });
  });
});

describe('T-MP-4: getMap on an available id', () => {
  it('returns a deep-frozen definition with the id and name of its entry, the same object twice', () => {
    let evaluated = 0;
    for (const entry of MAP_CATALOG) {
      if (!entry.availability.available) continue;
      const def = getMap(entry.id);
      evaluated += 1;
      expect(def.id).toBe(entry.id);
      expect(def.displayName).toBe(entry.displayName);
      expect(getMap(entry.id)).toBe(def);
      expect(Object.isFrozen(def)).toBe(true);
      expect(Object.isFrozen(def.solids)).toBe(true);
      expect(Object.isFrozen(def.bounds.min)).toBe(true);
    }
    expect(evaluated).toBeGreaterThanOrEqual(1);
    expect(getMap('desert-compound')).toBe(DESERT_COMPOUND);
  });
});

describe('T-MP-5 and T-MP-76: unavailable entries', () => {
  it('getMap throws not-in-this-build for an unavailable entry', () => {
    let evaluated = 0;
    for (const entry of MAP_CATALOG) {
      if (entry.availability.available) continue;
      evaluated += 1;
      const error = thrown(() => getMap(entry.id));
      expect(error).toBeInstanceOf(MapUnavailableError);
      expect((error as MapUnavailableError).reason).toBe('not-in-this-build');
      expect((error as MapUnavailableError).mapId).toBe(entry.id);
    }
    expect(evaluated).toBe(1);
  });

  it('an entry is available exactly when getMap returns its definition', () => {
    for (const entry of MAP_CATALOG) {
      const error = thrown(() => getMap(entry.id));
      expect(error === undefined).toBe(entry.availability.available);
    }
  });
});

describe('T-MP-6 and T-MP-65: hostile ids', () => {
  it('every hostile value throws unknown-id with a fixed message that holds no argument', () => {
    let evaluated = 0;
    for (const value of HOSTILE) {
      const error = thrown(() => getMap(value as MapId));
      evaluated += 1;
      expect(error).toBeInstanceOf(MapUnavailableError);
      const e = error as MapUnavailableError;
      expect(e.reason).toBe('unknown-id');
      expect(e.mapId).toBeNull();
      expect(e.message).toBe('map id is not known');
    }
    expect(evaluated).toBe(HOSTILE.length);
  });

  it('an object whose toString and valueOf count calls is never coerced', () => {
    let calls = 0;
    const spy = {
      toString: () => {
        calls += 1;
        return 'desert-compound';
      },
      valueOf: () => {
        calls += 1;
        return 'desert-compound';
      },
    };
    expect(thrown(() => getMap(spy as unknown as MapId))).toBeInstanceOf(MapUnavailableError);
    expect(isMapId(spy)).toBe(false);
    expect(calls).toBe(0);
  });

  it('isMapId is true for the two literals only', () => {
    expect(isMapId('desert-compound')).toBe(true);
    expect(isMapId('industrial-warehouse')).toBe(true);
    for (const value of HOSTILE) expect(isMapId(value)).toBe(false);
  });
});

describe('T-MP-7: mapCount', () => {
  it('equals the number of available entries', () => {
    expect(mapCount()).toBe(MAP_CATALOG.filter((e) => e.availability.available).length);
    expect(mapCount()).toBe(1);
  });
});

describe('T-MP-9: the structural entry type', () => {
  it('every entry is assignable to the shape that match-setup reads', () => {
    const entries: readonly EntryLike[] = MAP_CATALOG;
    const typed: readonly MapCatalogEntry[] = MAP_CATALOG;
    expect(entries.length).toBe(typed.length);
  });
});

describe('T-MP-8: shipping guard (amended, BR-MP-M9)', () => {
  it('every available entry has an empty validator report, getMap returns its own id, and the evaluated count equals mapCount()', () => {
    let evaluated = 0;
    for (const entry of MAP_CATALOG) {
      if (!entry.availability.available) continue;
      const def = getMap(entry.id);
      expect(def.id).toBe(entry.id);
      const report = validateMap(def);
      evaluated += 1;
      expect(report.violations).toEqual([]);
      expect(report.stats.skipped).toEqual([]);
    }
    expect(evaluated).toBeGreaterThanOrEqual(1);
    expect(evaluated).toBe(mapCount());
  }, 60000);
});

describe('T-MPN-1: the shipped definitions are frozen all the way down (SEC-MPN-04)', () => {
  it('walks every object of every available definition once, counts them, and finds each frozen', () => {
    const seen = new Set<object>();
    const unfrozen: string[] = [];
    const walk = (value: unknown, path: string): void => {
      if (typeof value !== 'object' || value === null || seen.has(value)) return;
      seen.add(value);
      if (!Object.isFrozen(value)) unfrozen.push(path);
      for (const key of Object.keys(value)) walk((value as Record<string, unknown>)[key], path + '.' + key);
    };
    let definitions = 0;
    for (const entry of MAP_CATALOG) {
      if (!entry.availability.available) continue;
      walk(getMap(entry.id), entry.id);
      definitions += 1;
    }
    expect(definitions).toBe(mapCount());
    // Desert Compound alone holds 641 distinct objects (measured at the requirements stage).
    expect(seen.size).toBeGreaterThanOrEqual(600);
    expect(unfrozen).toEqual([]);
  });

  it('the walk can fail: an unfrozen nested object is found by the same walk', () => {
    const inner = { x: 1 };
    const root = Object.freeze({ inner: Object.freeze({ deeper: inner }) });
    const found: string[] = [];
    const seen = new Set<object>();
    const walk = (value: unknown, path: string): void => {
      if (typeof value !== 'object' || value === null || seen.has(value)) return;
      seen.add(value);
      if (!Object.isFrozen(value)) found.push(path);
      for (const key of Object.keys(value)) walk((value as Record<string, unknown>)[key], path + '.' + key);
    };
    walk(root, 'root');
    expect(found).toEqual(['root.inner.deeper']);
  });
});

describe('T-MPN-3: nine hostile ids never reach a message or a property key (SEC-MPN-03)', () => {
  const NINE: readonly unknown[] = [
    '__proto__',
    'constructor',
    'toString',
    null,
    undefined,
    {},
    Symbol('hostile'),
    'desert-compound ',
    10n,
  ];

  it('each gives unknown-id, the fixed message, a null map id, and is not a map id', () => {
    let evaluated = 0;
    for (const value of NINE) {
      const error = thrown(() => getMap(value as MapId));
      evaluated += 1;
      expect(error).toBeInstanceOf(MapUnavailableError);
      const e = error as MapUnavailableError;
      expect(e.reason).toBe('unknown-id');
      expect(e.mapId).toBeNull();
      expect(e.message).toBe('map id is not known');
      expect(isMapId(value)).toBe(false);
    }
    expect(evaluated).toBe(9);
  });
});

describe('T-MP-89: player-visible text', () => {
  it('every display name and reason is ASCII of at most 40 characters', () => {
    let evaluated = 0;
    for (const entry of MAP_CATALOG) {
      const texts = [entry.displayName];
      if (!entry.availability.available) texts.push(entry.availability.reason);
      for (const text of texts) {
        evaluated += 1;
        expect(text.length).toBeLessThanOrEqual(40);
        expect(/^[\x20-\x7e]+$/.test(text)).toBe(true);
      }
    }
    expect(evaluated).toBeGreaterThanOrEqual(3);
  });
});

describe('MapUnavailableError', () => {
  it('carries a reason and a map id and one of two literal messages', () => {
    const a = new MapUnavailableError('not-in-this-build', 'industrial-warehouse');
    const b = new MapUnavailableError('unknown-id', null);
    expect(a.name).toBe('MapUnavailableError');
    expect(a.message).toBe('map is not in this build');
    expect(b.message).toBe('map id is not known');
    expect(a instanceof Error).toBe(true);
  });
});
