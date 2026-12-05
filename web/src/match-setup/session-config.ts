// Match setup: bot counts, difficulties, and resolution of a raw selection to a valid
// SessionConfig (BR-MS-01 to BR-MS-13, FD-SC-1, FD-SC-2, FD-SC-9, FD-SC-16, SDD-SC-14).
//
// The module imports nothing. The map catalog is read through the structural type
// MapCatalogEntryLike, so a real maps entry is assignable without importing maps. The generic
// parameter I lets config.mapId carry the catalog's id type (a MapId when called with MAP_CATALOG).
// resolveSessionConfig is total: no input, including a hostile catalog, makes it throw.

export const BOT_COUNTS = Object.freeze([1, 2, 3, 5, 8, 10, 15, 20] as const);
export const DIFFICULTIES = Object.freeze(['easy', 'normal', 'hard'] as const);

export type BotCount = (typeof BOT_COUNTS)[number];
export type Difficulty = (typeof DIFFICULTIES)[number];

export const DEFAULT_MAP_ID = 'desert-compound';

/** A catalog entry is read for `id` and `availability.available` only. */
export interface MapCatalogEntryLike<I extends string = string> {
  readonly id: I;
  readonly availability: { readonly available: boolean };
}

export interface SessionConfig<M extends string = string> {
  readonly mapId: M;
  readonly botCount: BotCount;
  readonly difficulty: Difficulty;
}

export const DEFAULT_SESSION_CONFIG: SessionConfig<'desert-compound'> = Object.freeze({
  mapId: DEFAULT_MAP_ID,
  botCount: 5,
  difficulty: 'normal',
} as const);

/** The label for the map field in `rejected` is `map`, as in component-methods. */
export type SessionField = 'map' | 'botCount' | 'difficulty';

export interface ResolvedSessionConfig<I extends string = string> {
  readonly config: SessionConfig<I>;
  readonly rejected: readonly SessionField[];
}

/** At most this many catalog entries are read, so a faulty array-like cannot hang the boot. */
export const CATALOG_SCAN_LIMIT = 1024;

type OwnRead = { readonly found: true; readonly value: unknown } | { readonly found: false };
const NOT_FOUND: OwnRead = Object.freeze({ found: false } as const);

// Private copy. A text-identical copy lives in settings/settings-normalize.ts (FD-SC-16, BS-13).
function isPlainObject(v: unknown): boolean {
  try {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
  } catch {
    return false; // throwing Proxy trap or revoked Proxy
  }
}

// Private copy. Text-identical copies live in settings-normalize.ts and frame-telemetry.ts (BS-13).
function readOwnData(source: unknown, key: string): OwnRead {
  try {
    const d = Object.getOwnPropertyDescriptor(source, key);
    // An accessor has no 'value' key: its getter is never called.
    if (d === undefined || !Object.hasOwn(d, 'value')) return NOT_FOUND;
    return Object.freeze({ found: true, value: d.value } as const);
  } catch {
    return NOT_FOUND; // treated as invalid, not as an exception
  }
}

/** Strict guard: a number equal to a member. NaN, -0, '5' and 5.5 are all rejected. */
export function isBotCount(value: unknown): value is BotCount {
  if (typeof value !== 'number') return false;
  for (const count of BOT_COUNTS) {
    if (count === value) return true;
  }
  return false;
}

/** Strict, case-sensitive guard. A comparison, never a table lookup (SDD-SC-3). */
export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

function isArray(value: unknown): boolean {
  try {
    return Array.isArray(value);
  } catch {
    return false;
  }
}

/**
 * Type predicate for a judged catalog id (AM-SDD-SC-1). It cannot prove membership in I at run
 * time, no code can; it states that the judged value is a string that came out of the catalog
 * through an own data descriptor. A predicate is not an `as` expression, so BS-05 allows it.
 */
function isCatalogId<I extends string>(value: unknown): value is I {
  return typeof value === 'string';
}

/**
 * The id of the entry at `index` when it is a plain object that is available, else null. The
 * value returned is the value that was judged (the descriptor value), never a second read of
 * `entry.id` (AM-SDD-SC-1, SEC-SC-18): a Proxy entry cannot pass one value and return another.
 */
function availableIdAt<I extends string>(
  catalog: readonly MapCatalogEntryLike<I>[],
  index: number,
): I | null {
  try {
    const entry = catalog[index];
    if (entry === undefined || !isPlainObject(entry)) return null;
    const id = readOwnData(entry, 'id');
    const availability = readOwnData(entry, 'availability');
    if (!id.found || !availability.found) return null;
    const judged: unknown = id.value;
    if (!isCatalogId<I>(judged)) return null;
    if (!isPlainObject(availability.value)) return null;
    const flag = readOwnData(availability.value, 'available');
    if (!flag.found || flag.value !== true) return null;
    return judged;
  } catch {
    return null;
  }
}

function collectAvailableIds<I extends string>(catalog: readonly MapCatalogEntryLike<I>[]): I[] {
  const ids: I[] = [];
  let count = 0;
  try {
    if (!isArray(catalog)) return ids;
    count = Math.min(catalog.length, CATALOG_SCAN_LIMIT);
  } catch {
    return ids;
  }
  for (let index = 0; index < count; index += 1) {
    const id = availableIdAt(catalog, index);
    if (id !== null) ids.push(id);
  }
  return ids;
}

function pickDefaultMap<I extends string>(available: readonly I[]): I {
  for (const id of available) {
    if (id === DEFAULT_MAP_ID) return id;
  }
  const first = available[0];
  if (first !== undefined) return first;
  return DEFAULT_MAP_ID as I;
}

function findId<I extends string>(available: readonly I[], value: unknown): I | null {
  for (const id of available) {
    if (id === value) return id;
  }
  return null;
}

/**
 * Resolve a raw selection (from the Match Setup panel or a test) to a valid SessionConfig. A
 * rejected field takes its default and is listed in the fixed order map, botCount, difficulty.
 * An absent field (no own data property, or `undefined`) takes its default without being listed.
 */
export function resolveSessionConfig<I extends string>(
  raw: unknown,
  catalog: readonly MapCatalogEntryLike<I>[],
): ResolvedSessionConfig<I> {
  const available = collectAvailableIds(catalog);
  const defaultMap = pickDefaultMap(available);
  const rejected: SessionField[] = [];
  let mapId: I = defaultMap;
  let botCount: BotCount = DEFAULT_SESSION_CONFIG.botCount;
  let difficulty: Difficulty = DEFAULT_SESSION_CONFIG.difficulty;

  if (raw !== undefined && !isPlainObject(raw)) {
    rejected.push('map', 'botCount', 'difficulty');
  } else if (raw !== undefined) {
    const mapRead = readOwnData(raw, 'mapId');
    const botRead = readOwnData(raw, 'botCount');
    const difficultyRead = readOwnData(raw, 'difficulty');
    if (mapRead.found && mapRead.value !== undefined) {
      const match = findId(available, mapRead.value);
      if (match === null) rejected.push('map');
      else mapId = match;
    }
    if (botRead.found && botRead.value !== undefined) {
      if (isBotCount(botRead.value)) botCount = botRead.value;
      else rejected.push('botCount');
    }
    if (difficultyRead.found && difficultyRead.value !== undefined) {
      if (isDifficulty(difficultyRead.value)) difficulty = difficultyRead.value;
      else rejected.push('difficulty');
    }
  }

  return Object.freeze({
    config: Object.freeze({ mapId, botCount, difficulty }),
    rejected: Object.freeze(rejected),
  });
}
