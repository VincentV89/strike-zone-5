import { describe, expect, it } from 'vitest';
import {
  BOT_COUNTS,
  CATALOG_SCAN_LIMIT,
  DEFAULT_MAP_ID,
  DEFAULT_SESSION_CONFIG,
  DIFFICULTIES,
  isBotCount,
  isDifficulty,
  resolveSessionConfig,
} from './session-config';
import type { MapCatalogEntryLike, ResolvedSessionConfig } from './session-config';

// The catalog shape published by maps in component-methods, copied here so no unit is imported.
// This is what T-MS-11 and T-MS-12 check at compile time (they need tsc to mean anything).
type MapId = 'desert-compound' | 'industrial-warehouse';
interface MapCatalogEntry {
  readonly id: MapId;
  readonly displayName: string;
  readonly availability:
    | { readonly available: true }
    | { readonly available: false; readonly reason: 'Not in this build' };
}

const MAP_ONE: MapCatalogEntry = {
  id: 'desert-compound',
  displayName: 'Desert Compound',
  availability: { available: true },
};
const MAP_TWO_AVAILABLE: MapCatalogEntry = {
  id: 'industrial-warehouse',
  displayName: 'Industrial Warehouse',
  availability: { available: true },
};
const MAP_TWO_MISSING: MapCatalogEntry = {
  id: 'industrial-warehouse',
  displayName: 'Industrial Warehouse',
  availability: { available: false, reason: 'Not in this build' },
};
const BOTH_MAPS: readonly MapCatalogEntry[] = [MAP_ONE, MAP_TWO_AVAILABLE];
const ONE_MAP: readonly MapCatalogEntry[] = [MAP_ONE, MAP_TWO_MISSING];

const DEFAULTS = { mapId: 'desert-compound', botCount: 5, difficulty: 'normal' };

describe('constants and guards (BR-MS-01 to BR-MS-04, BR-MS-10)', () => {
  it('T-MS-01 lists the bot counts and difficulties in order', () => {
    expect(BOT_COUNTS).toEqual([1, 2, 3, 5, 8, 10, 15, 20]);
    expect(DIFFICULTIES).toEqual(['easy', 'normal', 'hard']);
    expect(Object.isFrozen(BOT_COUNTS)).toBe(true);
    expect(Object.isFrozen(DIFFICULTIES)).toBe(true);
  });

  it('T-MS-02 has a frozen default of desert-compound, 5 bots, normal', () => {
    expect(DEFAULT_MAP_ID).toBe('desert-compound');
    expect(DEFAULT_SESSION_CONFIG).toEqual(DEFAULTS);
    expect(Object.isFrozen(DEFAULT_SESSION_CONFIG)).toBe(true);
  });

  it('T-MS-03 accepts a bot count only when it is a number equal to a member', () => {
    for (const count of BOT_COUNTS) expect(isBotCount(count)).toBe(true);
    const bad: unknown[] = [4, 0, -1, 25, '5', null, undefined, Number.NaN, 5.5, -0, Infinity, [5], {}];
    for (const value of bad) expect(isBotCount(value), String(value)).toBe(false);
  });

  it('T-MS-04 accepts a difficulty only by exact, case-sensitive equality', () => {
    for (const value of DIFFICULTIES) expect(isDifficulty(value)).toBe(true);
    for (const value of ['Hard', 'insane', '', ' easy', 'easy ', undefined, null, 1]) {
      expect(isDifficulty(value)).toBe(false);
    }
  });

  it('T-ND-17 rejects inherited property names in every guard', () => {
    for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
      expect(isDifficulty(name)).toBe(false);
      expect(isBotCount(name)).toBe(false);
      const { rejected } = resolveSessionConfig({ difficulty: name, mapId: name }, BOTH_MAPS);
      expect(rejected).toEqual(['map', 'difficulty']);
    }
  });

  it('T-MS-10 gives the same verdicts as resolveSessionConfig', () => {
    const samples: unknown[] = [1, 3, 4, 20, 21, '5', 'easy', 'hard', 'Hard', null];
    for (const value of samples) {
      const resolved = resolveSessionConfig({ botCount: value, difficulty: value }, BOTH_MAPS);
      expect(resolved.rejected.includes('botCount')).toBe(!isBotCount(value));
      expect(resolved.rejected.includes('difficulty')).toBe(!isDifficulty(value));
    }
  });
});

describe('resolveSessionConfig decision table (BR-MS-05 to BR-MS-07, FD-SC-9)', () => {
  const table: readonly {
    readonly raw: unknown;
    readonly catalog: readonly MapCatalogEntry[];
    readonly config: { mapId: string; botCount: number; difficulty: string };
    readonly rejected: readonly string[];
  }[] = [
    { raw: undefined, catalog: ONE_MAP, config: DEFAULTS, rejected: [] },
    { raw: {}, catalog: ONE_MAP, config: DEFAULTS, rejected: [] },
    { raw: { botCount: 10 }, catalog: ONE_MAP, config: { ...DEFAULTS, botCount: 10 }, rejected: [] },
    { raw: { botCount: 4 }, catalog: ONE_MAP, config: DEFAULTS, rejected: ['botCount'] },
    { raw: { botCount: '5' }, catalog: ONE_MAP, config: DEFAULTS, rejected: ['botCount'] },
    { raw: { botCount: null }, catalog: ONE_MAP, config: DEFAULTS, rejected: ['botCount'] },
    { raw: { botCount: undefined }, catalog: ONE_MAP, config: DEFAULTS, rejected: [] },
    { raw: { difficulty: 'Hard' }, catalog: ONE_MAP, config: DEFAULTS, rejected: ['difficulty'] },
    {
      raw: { mapId: 'industrial-warehouse', difficulty: 'hard' },
      catalog: BOTH_MAPS,
      config: { mapId: 'industrial-warehouse', botCount: 5, difficulty: 'hard' },
      rejected: [],
    },
    {
      raw: { mapId: 'industrial-warehouse', difficulty: 'hard' },
      catalog: ONE_MAP,
      config: { ...DEFAULTS, difficulty: 'hard' },
      rejected: ['map'],
    },
    {
      raw: { mapId: 'x', botCount: 25, difficulty: 'insane' },
      catalog: ONE_MAP,
      config: DEFAULTS,
      rejected: ['map', 'botCount', 'difficulty'],
    },
  ];

  it('T-MS-05 and T-MS-06 resolve every row of the decision table', () => {
    for (const row of table) {
      const resolved = resolveSessionConfig(row.raw, row.catalog);
      expect(resolved.config, JSON.stringify(row.raw)).toEqual(row.config);
      expect(resolved.rejected, JSON.stringify(row.raw)).toEqual(row.rejected);
    }
  });

  it('BS-9 falls back to desert-compound and lists map when map two is not shipped', () => {
    const resolved = resolveSessionConfig({ mapId: 'industrial-warehouse' }, ONE_MAP);
    expect(resolved.config.mapId).toBe('desert-compound');
    expect(resolved.rejected).toEqual(['map']);
  });

  it('T-MS-06 lists the rejected fields in the fixed order and each once', () => {
    const resolved = resolveSessionConfig({ difficulty: 'x', botCount: 'x', mapId: 'x' }, ONE_MAP);
    expect(resolved.rejected).toEqual(['map', 'botCount', 'difficulty']);
  });

  it('T-MS-13 rejects all three fields for a raw value that is not a plain object', () => {
    for (const raw of [null, 'x', 42, [], new Date(0), () => 1, true]) {
      const resolved = resolveSessionConfig(raw, BOTH_MAPS);
      expect(resolved.config).toEqual(DEFAULTS);
      expect(resolved.rejected).toEqual(['map', 'botCount', 'difficulty']);
    }
  });

  it('T-MS-07 picks the default map, else the first available, else desert-compound', () => {
    expect(resolveSessionConfig(undefined, BOTH_MAPS).config.mapId).toBe('desert-compound');
    expect(resolveSessionConfig(undefined, [MAP_TWO_AVAILABLE]).config.mapId).toBe(
      'industrial-warehouse',
    );
    expect(resolveSessionConfig(undefined, [MAP_TWO_MISSING]).config.mapId).toBe('desert-compound');
    expect(resolveSessionConfig(undefined, []).config.mapId).toBe('desert-compound');
    const none = resolveSessionConfig({ mapId: 'desert-compound' }, []);
    expect(none.config.mapId).toBe('desert-compound');
    expect(none.rejected).toEqual(['map']);
  });

  it('T-MS-08 returns frozen results and never mutates the catalog', () => {
    const catalog = [{ ...MAP_ONE }, { ...MAP_TWO_AVAILABLE }];
    const before = JSON.stringify(catalog);
    const resolved = resolveSessionConfig({ botCount: 8 }, catalog);
    expect(Object.isFrozen(resolved)).toBe(true);
    expect(Object.isFrozen(resolved.config)).toBe(true);
    expect(Object.isFrozen(resolved.rejected)).toBe(true);
    expect(JSON.stringify(catalog)).toBe(before);
  });

  it('T-MS-09 remembers nothing between calls', () => {
    resolveSessionConfig({ botCount: 20, difficulty: 'hard' }, BOTH_MAPS);
    expect(resolveSessionConfig(undefined, BOTH_MAPS).config).toEqual(DEFAULTS);
  });

  it('T-MS-13 never calls a getter and treats an accessor field as absent', () => {
    let calls = 0;
    const raw = {
      get botCount(): number {
        calls += 1;
        return 10;
      },
      difficulty: 'hard',
    };
    const resolved = resolveSessionConfig(raw, BOTH_MAPS);
    expect(calls).toBe(0);
    expect(resolved.config).toEqual({ ...DEFAULTS, difficulty: 'hard' });
  });

  it('T-MS-13 ignores an own __proto__ key and reads a null-prototype object', () => {
    const parsed: unknown = JSON.parse('{"__proto__":{"botCount":20},"difficulty":"easy"}');
    expect(resolveSessionConfig(parsed, BOTH_MAPS).config).toEqual({ ...DEFAULTS, difficulty: 'easy' });
    const bare = Object.create(null) as Record<string, unknown>;
    bare.botCount = 15;
    expect(resolveSessionConfig(bare, BOTH_MAPS).config.botCount).toBe(15);
  });

  it('T-ND-05 returns the defaults for a revoked Proxy and a Proxy with throwing traps', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const hostile = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw new Error('trap');
        },
        getOwnPropertyDescriptor() {
          throw new Error('trap');
        },
      },
    );
    for (const raw of [revoked.proxy, hostile]) {
      expect(resolveSessionConfig(raw, BOTH_MAPS).config).toEqual(DEFAULTS);
    }
  });

  it('T-ND-05 treats a plain object whose property reads throw as having no fields', () => {
    const throwing = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('trap');
        },
      },
    );
    const resolved = resolveSessionConfig(throwing, BOTH_MAPS);
    expect(resolved.config).toEqual(DEFAULTS);
    expect(resolved.rejected).toEqual([]);
  });

  it('T-ND-06 reads each of the three fields exactly once', () => {
    const counts = new Map<string, number>();
    const counting = new Proxy(
      { mapId: 'industrial-warehouse', botCount: 10, difficulty: 'hard' },
      {
        getOwnPropertyDescriptor(target, name) {
          counts.set(String(name), (counts.get(String(name)) ?? 0) + 1);
          return Reflect.getOwnPropertyDescriptor(target, name);
        },
      },
    );
    const resolved = resolveSessionConfig(counting, BOTH_MAPS);
    expect(resolved.config).toEqual({ mapId: 'industrial-warehouse', botCount: 10, difficulty: 'hard' });
    for (const name of ['mapId', 'botCount', 'difficulty']) expect(counts.get(name)).toBe(1);
  });
});

describe('catalog handling (BR-MS-05, BR-MS-13)', () => {
  it('T-MS-14 treats a malformed entry as unavailable and never throws', () => {
    class Entry {
      id = 'industrial-warehouse';
      availability = { available: true };
    }
    const malformed: unknown[] = [
      { id: 'industrial-warehouse' },
      { id: 'industrial-warehouse', availability: null },
      { id: 'industrial-warehouse', availability: true },
      { id: 'industrial-warehouse', availability: { available: 'yes' } },
      { id: 'industrial-warehouse', availability: { available: 1 } },
      { id: 'industrial-warehouse', availability: {} },
      { id: 7, availability: { available: true } },
      { availability: { available: true } },
      new Entry(),
      null,
      undefined,
      'industrial-warehouse',
      42,
      [],
    ];
    for (const entry of malformed) {
      const catalog = [MAP_ONE, entry] as unknown as readonly MapCatalogEntryLike[];
      const resolved = resolveSessionConfig({ mapId: 'industrial-warehouse' }, catalog);
      expect(resolved.config.mapId, JSON.stringify(entry)).toBe('desert-compound');
      expect(resolved.rejected).toEqual(['map']);
    }
  });

  it('T-MS-14 treats a revoked Proxy catalog and a throwing entry read as unavailable', () => {
    const revoked = Proxy.revocable([MAP_ONE], {});
    revoked.revoke();
    const none = resolveSessionConfig({ mapId: 'desert-compound' }, revoked.proxy);
    expect(none.rejected).toEqual(['map']);
    const faulty = new Proxy([MAP_ONE, MAP_TWO_AVAILABLE], {
      get(target, name, receiver) {
        if (name === '0') throw new Error('trap');
        return Reflect.get(target, name, receiver);
      },
    });
    // Entry 0 cannot be read, so only map two is available and it becomes the default map.
    const resolved = resolveSessionConfig({ mapId: 'desert-compound' }, faulty);
    expect(resolved.config.mapId).toBe('industrial-warehouse');
    expect(resolved.rejected).toEqual(['map']);
    expect(resolveSessionConfig({ mapId: 'industrial-warehouse' }, faulty).rejected).toEqual([]);
  });

  it('T-MS-14 treats a catalog that is not an array as empty', () => {
    for (const catalog of [null, undefined, {}, 'x', 5, { length: 2, 0: MAP_ONE }]) {
      const resolved = resolveSessionConfig({ mapId: 'desert-compound' }, catalog as never);
      expect(resolved.config.mapId).toBe('desert-compound');
      expect(resolved.rejected).toEqual(['map']);
    }
  });

  it('T-MS-14 ignores an accessor id or availability', () => {
    const accessorId = {
      get id(): string {
        throw new Error('getter must not run');
      },
      availability: { available: true },
    };
    const accessorAvailability = {
      id: 'industrial-warehouse',
      get availability(): never {
        throw new Error('getter must not run');
      },
    };
    const catalog = [MAP_ONE, accessorId, accessorAvailability] as never;
    const resolved = resolveSessionConfig({ mapId: 'industrial-warehouse' }, catalog);
    expect(resolved.rejected).toEqual(['map']);
  });

  it('T-MS-11 accepts a catalog typed exactly as the maps contract declares, without a cast', () => {
    const resolved = resolveSessionConfig({ mapId: 'industrial-warehouse' }, BOTH_MAPS);
    const id: MapId = resolved.config.mapId; // compile-time: needs tsc to mean anything
    expect(id).toBe('industrial-warehouse');
  });

  it('T-MS-12 the default map id is assignable to the catalog id type', () => {
    const id: MapId = DEFAULT_MAP_ID; // compile-time: needs tsc to mean anything
    expect(id).toBe('desert-compound');
    const config: { readonly mapId: MapId } = DEFAULT_SESSION_CONFIG;
    expect(config.mapId).toBe('desert-compound');
  });

  it('T-ND-19 reads at most CATALOG_SCAN_LIMIT entries of an array-like with a huge length', () => {
    let reads = 0;
    const huge = new Proxy([MAP_ONE, MAP_TWO_AVAILABLE], {
      get(target, name, receiver) {
        if (name === 'length') return 2 ** 32 - 1;
        if (typeof name === 'string' && /^\d+$/.test(name)) reads += 1;
        return Reflect.get(target, name, receiver);
      },
    });
    const resolved = resolveSessionConfig({ mapId: 'industrial-warehouse' }, huge);
    expect(resolved.config.mapId).toBe('industrial-warehouse');
    expect(reads).toBe(CATALOG_SCAN_LIMIT);
  });

  it('T-ND-19 still resolves a 1,000 entry catalog and ignores entries past the limit', () => {
    const filler = (n: number): MapCatalogEntryLike => ({
      id: `map-${n}`,
      availability: { available: n % 2 === 0 },
    });
    const thousand = Array.from({ length: 1000 }, (_, n) => filler(n));
    expect(resolveSessionConfig({ mapId: 'map-998' }, thousand).config.mapId).toBe('map-998');
    expect(resolveSessionConfig({ mapId: 'map-999' }, thousand).rejected).toEqual(['map']);
    const long = Array.from({ length: CATALOG_SCAN_LIMIT + 50 }, (_, n) => filler(n));
    const late = `map-${CATALOG_SCAN_LIMIT + 2}`;
    expect(resolveSessionConfig({ mapId: late }, long).rejected).toEqual(['map']);
  });
});

describe('judged value is the returned value (AM-SDD-SC-1, T-NFR-SC-01)', () => {
  it('T-NFR-SC-01 never returns a second read of id: a Proxy entry cannot smuggle an object', () => {
    let idReads = 0;
    const target = { id: 'a', availability: { available: true } };
    const hostile = new Proxy(target, {
      get(t, key, receiver) {
        if (key === 'id') {
          idReads += 1;
          return { not: 'a string' };
        }
        return Reflect.get(t, key, receiver);
      },
    });
    const result = resolveSessionConfig(undefined, [hostile] as readonly MapCatalogEntryLike[]);
    expect(typeof result.config.mapId).toBe('string');
    expect(result.config.mapId).toBe('a');
    expect(idReads, 'the get trap for id is never hit').toBe(0);
  });

  it('T-NFR-SC-01 an accessor id and a non-string id give no available entry', () => {
    let getterCalls = 0;
    const accessor = {
      get id(): string {
        getterCalls += 1;
        return 'x';
      },
      availability: { available: true },
    };
    const available = { available: true };
    const badIds: unknown[] = [
      accessor,
      { id: 5, availability: available },
      { id: {}, availability: available },
    ];
    let evaluated = 0;
    for (const entry of badIds) {
      const catalog = [entry] as readonly MapCatalogEntryLike[];
      const result = resolveSessionConfig({ mapId: 'x' }, catalog);
      expect(result.config.mapId).toBe(DEFAULT_MAP_ID);
      expect(result.rejected).toEqual(['map']);
      evaluated += 1;
    }
    expect(evaluated).toBe(3);
    expect(getterCalls).toBe(0);
  });

  it('T-NFR-SC-06 gives the same result with a polluted Object.prototype', () => {
    const clean = resolveSessionConfig({ botCount: 8 }, BOTH_MAPS);
    const polluted = Object.prototype as unknown as Record<string, unknown>;
    const keys = ['mapId', 'botCount', 'difficulty', 'value', 'get', 'found', 'available', 'id'];
    let during: ResolvedSessionConfig<MapId> | undefined;
    let setCount = 0;
    try {
      for (const key of keys) {
        polluted[key] = key === 'botCount' ? 20 : 'hard';
        setCount += 1;
      }
      during = resolveSessionConfig({ botCount: 8 }, BOTH_MAPS);
    } finally {
      for (const key of keys) delete polluted[key];
    }
    expect(setCount, 'the keys were set during the call').toBe(keys.length);
    expect(during).toEqual(clean);
    expect(during?.config.botCount).toBe(8);
    expect(during?.config.difficulty).toBe('normal');
  });
});
