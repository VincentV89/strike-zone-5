// Tunable numbers, own-data and loop-count helpers, tag helpers and the validator view types of the
// maps unit (decision dec-per-feature-config-modules; design SDD-MP-2, SDD-MP-3, SDD-MP-11;
// amendments AM-NFR-MP-1, 2, 4, 6, 7).
//
// Every tunable number of the unit lives in MAP_LIMITS and MAP_NAV and tests import it. Values that
// are marked provisional in domain-entities-maps section 7 are judgement values that no run has
// checked. Nothing here throws. The one try of this file is inside readOwn.
//
// The lower units keep their own helper block and this unit does not copy it (SEC-MP-02 allows only
// barrel imports): readOwn, isBounded, isLabel, sampleCount and buildCount are written for this
// unit and are tested by their own corpus.

import type { Aabb, Vec3 } from '../sim-core/index';
import { NAV_CONFIG } from '../navigation/index';
import type { NavGraph } from '../navigation/index';
import { COLLISION_CONFIG } from '../world-collision/index';
import type { CollisionWorld } from '../world-collision/index';
import type {
  LandmarkKind,
  MapId,
  MaterialId,
  SolidTag,
  ViolationCode,
} from './map-types';

export const MAP_LIMITS = Object.freeze({
  /** RD-17. */
  MIN_PLAYER_SPAWNS: 2,
  /** RD-17. */
  MIN_BOT_SPAWNS: 20,
  /** RD-17 (m). Squared distance must be at least this value squared, with no tolerance. */
  MIN_SPAWN_SPACING: 2.0,
  /** OB-WN-6. Provisional range. */
  MIN_NODES: 60,
  MAX_NODES: 120,
  /** Provisional (story-bot-patrol needs 3). */
  MIN_REGIONS: 5,
  /** Provisional. At most COLLISION_CONFIG.MAX_SOLIDS. */
  MAX_SOLIDS: 240,
  /** story-map-desert-compound. */
  MIN_COVER_SOLIDS: 10,
  /** Box height above the 1.65 m sample height (FD-MP-4). Provisional. */
  COVER_MIN_HEIGHT: 1.8,
  COVER_MIN_EXTENT: 0.5,
  COVER_SUPPORT_TOL: 0.05,
  FLOOR_TOP_Y: 0,
  FLOOR_SAMPLE_STEP: 2.0,
  FLOOR_SAMPLE_INSET: 0.5,
  BOUNDARY_PROBE_HEIGHTS: Object.freeze([0.5, 1.5, 2.5] as const),
  BOUNDARY_SAMPLE_STEP: 2.0,
  BOUNDARY_INSET: 0.2,
  /** The world minimum is 0.1. Provisional. */
  BOUNDARY_MIN_THICKNESS: 0.4,
  ROOF_CELL: 1.0,
  INDOOR_MIN_ROOF_RATIO: 0.8,
  OUTDOOR_MAX_ROOF_RATIO: 0.35,
  TERRAIN_MIN_TOP: 0.3,
  TERRAIN_MAX_TOP: 1.2,
  ELEVATED_MIN_LEVEL: 2.0,
  ELEVATED_MIN_CELLS: 6,
  ELEVATED_CELL: 1.0,
  ELEVATED_NODE_TOL: 0.02,
  /** story-map-desert-compound ("narrower than 3 m"). Exclusive. */
  CORRIDOR_MAX_WIDTH: 3.0,
  CORRIDOR_MIN_WIDTH: 1.0,
  CORRIDOR_MIN_LENGTH: 6.0,
  CORRIDOR_STATION_STEP: 1.0,
  CORRIDOR_STATION_INSET: 0.5,
  CORRIDOR_PROBE_HEIGHTS: Object.freeze([0.5, 1.0, 1.7] as const),
  CORRIDOR_PROBE_RANGE: 3.0,
  CORRIDOR_MIN_NODES: 2,
  COURTYARD_MIN_SIDE: 8,
  COURTYARD_ENCLOSURE_DIST: 22,
  COURTYARD_MIN_ENCLOSED_SIDES: 3,
  COURTYARD_PROBE_HEIGHT: 1.7,
  COURTYARD_MIN_NODES: 4,
  FACING_TOLERANCE: 1e-6,
  MAX_VIOLATIONS_PER_CODE: 25,
  /** 44 codes times 25. */
  MAX_TOTAL_VIOLATIONS: 1100,
  /** Arbitrary constant. The only random source of the unit is createRng(VALIDATION_SEED). */
  VALIDATION_SEED: 0x4d415053,
  LABEL_MAX_LENGTH: 32,
  DISPLAY_NAME_MAX_LENGTH: 40,
  // Hard caps checked before any loop (AM-NFR-MP-1, AM-NFR-MP-2, AM-NFR-MP-7). Judgement values.
  MAX_PLAYER_SPAWNS: 8,
  MAX_BOT_SPAWNS: 32,
  MAX_NODE_LIST: 240,
  MAX_LANDMARKS: 16,
  MAX_MATERIALS: 15,
  MAX_MAP_COORDINATE: 1000,
  MAX_BOUNDS_EXTENT_XZ: 200,
  MAX_BOUNDS_EXTENT_Y: 64,
  MAX_SAMPLES_PER_AXIS: 512,
  MAX_SHIPPED_PAIRS: 800,
  /** Items one builder call returns (equal to MAX_SOLIDS). */
  MAX_BUILDER_ITEMS: 240,
  MAX_SUN_COLOR: 16777215,
} as const);

/** Navigation inputs of the unit. Agent, step height and sight heights are read, not copied. */
export const MAP_NAV = Object.freeze({
  /** Provisional. Scratch cost at 9, 12 and 15 m was 265, 434 and 694 ms. */
  MAX_LINK_DIST: 10,
  AGENT: NAV_CONFIG.DEFAULT_AGENT,
  STEP_HEIGHT: COLLISION_CONFIG.STEP_HEIGHT,
  HIDE_SAMPLE_HEIGHTS: NAV_CONFIG.HIDE_SAMPLE_HEIGHTS,
} as const);

/** Required landmark kinds per map. Differences in content are tested, not encoded here. */
export const MAP_REQUIREMENTS = Object.freeze([
  Object.freeze({
    id: 'desert-compound' as MapId,
    kinds: Object.freeze(['corridor', 'courtyard', 'elevated'] as readonly LandmarkKind[]),
  }),
  Object.freeze({
    id: 'industrial-warehouse' as MapId,
    kinds: Object.freeze(['corridor', 'elevated'] as readonly LandmarkKind[]),
  }),
]);

// ---------------------------------------------------------------------------------------------
// Own-data and loop-count helpers.
// ---------------------------------------------------------------------------------------------

/**
 * Own data property of an object, or undefined. Never throws. Accessors are refused. For 'length'
 * the source must be a real array, so a lookalike object reads as undefined.
 */
export function readOwn(source: unknown, key: string): unknown {
  try {
    if (typeof source !== 'object' || source === null) return undefined;
    if (key === 'length' && !Array.isArray(source)) return undefined;
    const d = Object.getOwnPropertyDescriptor(source, key);
    return d !== undefined && d.get === undefined && d.set === undefined ? d.value : undefined;
  } catch {
    return undefined;
  }
}

/** Accept form. NaN, Infinity, strings, null, booleans and boxed numbers are all false. */
export function isBounded(n: unknown, limit: number): boolean {
  return typeof n === 'number' && n >= -limit && n <= limit;
}

/**
 * A label: 1 to 32 characters, first a to z, others a to z, 0 to 9 or hyphen. The length is read
 * before any character loop, so a huge string costs one comparison. No regular expression.
 */
export function isLabel(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const length = value.length;
  if (length < 1 || length > MAP_LIMITS.LABEL_MAX_LENGTH) return false;
  for (let i = 0; i < length; i += 1) {
    const c = value.charCodeAt(i);
    const lower = c >= 97 && c <= 122;
    if (i === 0) {
      if (!lower) return false;
    } else if (!(lower || (c >= 48 && c <= 57) || c === 45)) {
      return false;
    }
  }
  return true;
}

/**
 * Number of samples of a grid over `extent` at `step`: an integer in [0, 512] for every input.
 * NaN, infinities, a negative extent and a step at or below zero give 0. Monotone in the extent.
 * A small epsilon keeps the last sample when extent / step is a whole number that rounds down
 * (0.3 / 0.1 is 2.9999999999999996).
 */
export function sampleCount(extent: number, step: number): number {
  if (typeof extent !== 'number' || typeof step !== 'number') return 0;
  if (!(Number.isFinite(extent) && Number.isFinite(step) && extent >= 0 && step > 0)) return 0;
  const q = Math.floor(extent / step + 1e-9);
  if (!(q < MAP_LIMITS.MAX_SAMPLES_PER_AXIS - 1)) return MAP_LIMITS.MAX_SAMPLES_PER_AXIS;
  return q + 1;
}

/** A repeat count for a builder: an integer in [0, cap] for every input. */
export function buildCount(n: unknown, cap: number): number {
  if (typeof n !== 'number' || !(n >= 1)) return 0;
  return n >= cap ? cap : Math.floor(n);
}

// ---------------------------------------------------------------------------------------------
// The view of a definition. G1 reads the caller's object once and builds it. G2 to G6 read it only.
// ---------------------------------------------------------------------------------------------

export interface SolidView {
  /** The box passed the shape gate. */
  readonly ok: boolean;
  readonly box: Aabb;
  /** null when the tag is not in the closed set. */
  readonly tag: SolidTag | null;
  /** null when the material is not in the closed set. */
  readonly material: MaterialId | null;
}

export interface SpawnView {
  readonly ok: boolean;
  readonly id: string;
  readonly pos: Vec3;
  readonly facing: Vec3;
}

export interface NodeView {
  readonly ok: boolean;
  readonly id: number;
  readonly pos: Vec3;
  readonly region: string;
}

export interface LandmarkView {
  readonly ok: boolean;
  /** null when the kind is not in the closed set. */
  readonly kind: LandmarkKind | null;
  readonly id: string;
  readonly box: Aabb;
  /** 'x' or 'z' for a corridor, null otherwise. */
  readonly axis: 'x' | 'z' | null;
  /** The level of an elevated landmark, 0 otherwise. */
  readonly level: number;
}

export interface ViewCounts {
  readonly solids: number;
  readonly playerSpawns: number;
  readonly botSpawns: number;
  readonly nodes: number;
}

export interface MapView {
  /** The definition was an object (not null, not an array). */
  readonly isObject: boolean;
  readonly mapId: MapId | null;
  readonly bounds: Aabb;
  readonly solids: readonly SolidView[];
  readonly playerSpawns: readonly SpawnView[];
  readonly botSpawns: readonly SpawnView[];
  readonly nodes: readonly NodeView[];
  readonly landmarks: readonly LandmarkView[];
  readonly counts: ViewCounts;
}

/** What a step reports to. A step names a code and an optional integer index, never a message. */
export interface Accumulator {
  add(code: ViolationCode, index?: number): void;
  /** True when the code was reported at least once, listed or dropped. */
  has(code: ViolationCode): boolean;
}

export interface GraphBuildOutcome {
  readonly ok: boolean;
  readonly graph: NavGraph | null;
}

export interface ValidationStats {
  candidatePairs: number | null;
  links: number | null;
  regions: number | null;
  coverSolids: number | null;
}

/** The only object a step from G2 to G6 receives. It holds no reference to the caller's definition. */
export interface ValidationContext {
  readonly view: MapView;
  readonly acc: Accumulator;
  readonly stats: ValidationStats;
  /** Set by G2. */
  world: CollisionWorld | null;
  /** Set by G5. */
  graph: NavGraph | null;
  /** Builds the graph for the view through the injected dependency, inside a try. */
  build(): GraphBuildOutcome;
}

/** Shared placeholders. Validator files hold no top-level call, so the frozen values live here. */
export const ZERO_POINT: Vec3 = Object.freeze({ x: 0, y: 0, z: 0 });
export const UNIT_BOX: Aabb = Object.freeze({
  min: ZERO_POINT,
  max: Object.freeze({ x: 1, y: 1, z: 1 }),
});
export const EMPTY_VIEW: MapView = Object.freeze({
  isObject: false,
  mapId: null,
  bounds: UNIT_BOX,
  solids: Object.freeze([]),
  playerSpawns: Object.freeze([]),
  botSpawns: Object.freeze([]),
  nodes: Object.freeze([]),
  landmarks: Object.freeze([]),
  counts: Object.freeze({ solids: 0, playerSpawns: 0, botSpawns: 0, nodes: 0 }),
});

// ---------------------------------------------------------------------------------------------
// Geometry and tag helpers over view data. Tag questions are answered by containment on the
// solids, never from the solidIndex of a ray hit (FD-MP-22, ST-MP-15).
// ---------------------------------------------------------------------------------------------

export function boxContains(box: Aabb, x: number, y: number, z: number): boolean {
  return (
    x >= box.min.x &&
    x <= box.max.x &&
    y >= box.min.y &&
    y <= box.max.y &&
    z >= box.min.z &&
    z <= box.max.z
  );
}

export function footprintContains(box: Aabb, x: number, z: number): boolean {
  return x >= box.min.x && x <= box.max.x && z >= box.min.z && z <= box.max.z;
}

/** The solid has this tag. One of the three places that read a tag (with tagOf and tagsContaining). */
export function hasTag(solid: SolidView, tag: SolidTag): boolean {
  return solid.tag === tag;
}

/** The tag of the solid, or null when it is not in the closed set. A reader for the validator files. */
export function tagOf(solid: SolidView): SolidTag | null {
  return solid.tag;
}

/** Tags of every solid that contains the point (inclusive). Solids with an unknown tag add none. */
export function tagsContaining(
  solids: readonly SolidView[],
  x: number,
  y: number,
  z: number,
): readonly SolidTag[] {
  const out: SolidTag[] = [];
  for (const solid of solids) {
    if (solid.tag !== null && boxContains(solid.box, x, y, z)) out.push(solid.tag);
  }
  return out;
}

export function listHasTag(tags: readonly SolidTag[], tag: SolidTag): boolean {
  for (const t of tags) {
    if (t === tag) return true;
  }
  return false;
}

/** Some floor solid whose top is y = 0 has this (x, z) in its footprint. */
export function floorCovers(solids: readonly SolidView[], x: number, z: number): boolean {
  for (const solid of solids) {
    if (!hasTag(solid, 'floor')) continue;
    if (Math.abs(solid.box.max.y - MAP_LIMITS.FLOOR_TOP_Y) > COLLISION_CONFIG.CONTACT_EPS) continue;
    if (footprintContains(solid.box, x, z)) return true;
  }
  return false;
}

/** A solid tagged floor, terrain, stairs or platform stands under (x, z) with its top within tol of y. */
export function supportUnder(
  solids: readonly SolidView[],
  x: number,
  z: number,
  y: number,
  tol: number,
): boolean {
  for (const solid of solids) {
    const walkable =
      hasTag(solid, 'floor') ||
      hasTag(solid, 'terrain') ||
      hasTag(solid, 'stairs') ||
      hasTag(solid, 'platform');
    if (!walkable) continue;
    if (Math.abs(solid.box.max.y - y) > tol) continue;
    if (footprintContains(solid.box, x, z)) return true;
  }
  return false;
}
