// Constants, the one own-data read helper and the quality-to-edge table of the assets unit
// (domain-entities section 5, BR-PA-02, BR-PA-03, SDD-PA-14, GT-PA-4).
//
// Every number that a test compares lives here or in texture-recipes.ts and audio-recipes.ts. The
// values are judgement values, unmeasured in a browser. Changing RNG_SEED changes the look of every
// texture and is a contract change.

import { fail } from './asset-errors';

/** The random port of the unit. sim-core's Rng is assignable to it (no import: D-PA-2). */
export interface AssetRng {
  next(): number;
  /** Must be a pure function of the parent stream key and the label (SDD-PA-13). */
  fork(label: string): AssetRng;
}

export type QualityId = 'low' | 'medium' | 'high';

/** ASCII STZ1. Recommended seed for game-runtime (OB-PA-5). */
export const ASSET_RNG_SEED = 0x53545a31;

export const ASSET_CONFIG = Object.freeze({
  TEXTURE_EDGE: Object.freeze({ low: 128, medium: 256, high: 256 } as const),
  /** Metres covered by one texture tile. World-space UVs are position / TILE_METRES. */
  TILE_METRES: 2,
  /** Copy of the maps limit MAX_MAP_COORDINATE (not exported by maps). T-PA-114 compares them. */
  MAX_COORDINATE: 1000,
  MAX_GEOMETRY_SOLIDS: 1024,
  MAX_MATERIALS: 15,
  VERTICES_PER_SOLID: 24,
  INDICES_PER_SOLID: 36,
  MIN_TEXTURE_EDGE: 16,
  MAX_TEXTURE_EDGE: 512,
  TEXTURE_EDGE_STEP: 16,
  MAX_SOUND_DURATION_S: 2,
  MAX_AUDIO_LAYERS: 8,
  MAX_AUDIO_RECIPES: 64,
  MIN_TONAL_HZ: 20,
  MAX_TONAL_HZ: 20000,
  RNG_SEED: ASSET_RNG_SEED,
  START_LABEL: 'start',
} as const);

/**
 * The value of an own data property, or undefined. Never throws and never invokes a getter.
 * Inherited values, accessors, revoked proxies and throwing traps all read as undefined. This is
 * the only place that calls getOwnPropertyDescriptor (ST-PA-17).
 */
export function readOwn(source: unknown, key: string): unknown {
  if ((typeof source !== 'object' && typeof source !== 'function') || source === null) return undefined;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    if (descriptor === undefined) return undefined;
    if (descriptor.get !== undefined || descriptor.set !== undefined) return undefined;
    return descriptor.value;
  } catch {
    return undefined;
  }
}

/** Accept form: a number within [-limit, limit]. NaN, strings, null, booleans and boxed numbers fail. */
export function isBounded(n: unknown, limit: number): n is number {
  return typeof n === 'number' && n >= -limit && n <= limit;
}

/** Element of an array-like at a counted index. An absent element is a defect of the caller. */
export function at<T>(items: ArrayLike<T>, index: number): T {
  const item = items[index];
  if (item === undefined) fail('at: index is outside the list');
  return item;
}

export interface TextureEdge {
  readonly edge: number;
  readonly qualityId: QualityId;
}

/**
 * Texture edge for the quality of an options object. Reads `quality` and `quality.id` as own data
 * (a getter is never invoked), then a strict switch. Anything that is not exactly 'low' or 'high'
 * gives the medium edge, including inherited names such as 'constructor'. Never throws.
 */
export function textureEdgeFor(options: unknown): TextureEdge {
  const id = readOwn(readOwn(options, 'quality'), 'id');
  switch (id) {
    case 'low':
      return Object.freeze({ edge: ASSET_CONFIG.TEXTURE_EDGE.low, qualityId: 'low' } as const);
    case 'high':
      return Object.freeze({ edge: ASSET_CONFIG.TEXTURE_EDGE.high, qualityId: 'high' } as const);
    default:
      return Object.freeze({ edge: ASSET_CONFIG.TEXTURE_EDGE.medium, qualityId: 'medium' } as const);
  }
}
