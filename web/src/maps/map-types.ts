// Types and closed vocabularies of the maps unit (domain-entities-maps sections 2, 7.4, 7.5;
// amendments of security-design-maps section 8).
//
// The arrays below are the only runtime code of this file. They are the closed id sets that every
// gate checks by strict equality. Nothing here reads a received value except isMapId, which
// compares with === and never calls a method of its argument.

import type { Aabb, Vec3 } from '../sim-core/index';
import type { NavGraph, NavNode } from '../navigation/index';
import type { CollisionWorld } from '../world-collision/index';

export const MAP_IDS = Object.freeze(['desert-compound', 'industrial-warehouse'] as const);
export type MapId = (typeof MAP_IDS)[number];

export const MATERIAL_IDS = Object.freeze([
  'sand-ground',
  'adobe-wall',
  'adobe-roof',
  'compound-wall',
  'crate-wood',
  'metal-sheet',
  'stone-trim',
  'dune-sand',
  'concrete-floor',
  'concrete-wall',
  'steel-beam',
  'container-green',
  'container-orange',
  'rust-plate',
  'grating',
] as const);
export type MaterialId = (typeof MATERIAL_IDS)[number];

export const SOLID_TAGS = Object.freeze([
  'floor',
  'boundary',
  'wall',
  'roof',
  'stairs',
  'platform',
  'terrain',
  'cover',
  'prop',
] as const);
export type SolidTag = (typeof SOLID_TAGS)[number];

export interface SolidDef {
  readonly box: Aabb;
  readonly materialId: MaterialId;
  readonly tag: SolidTag;
}

/** pos is a feet centre. facing is a horizontal unit vector (y = 0). */
export interface SpawnPoint {
  readonly id: string;
  readonly pos: Vec3;
  readonly facing: Vec3;
}

export interface FogDef {
  readonly color: number;
  readonly near: number;
  readonly far: number;
}

export interface LightingDef {
  /** Unit vector, the direction the light travels. */
  readonly sunDirection: Vec3;
  readonly sunIntensity: number;
  readonly sunColor: number;
  readonly ambientIntensity: number;
  readonly skyColor: number;
  readonly groundColor: number;
  readonly backgroundColor: number;
  readonly fog: FogDef;
}

export type MapLandmark =
  | { readonly kind: 'corridor'; readonly id: string; readonly box: Aabb; readonly axis: 'x' | 'z' }
  | { readonly kind: 'courtyard'; readonly id: string; readonly box: Aabb }
  | { readonly kind: 'elevated'; readonly id: string; readonly box: Aabb; readonly level: number };
export type LandmarkKind = MapLandmark['kind'];

export interface MapDefinition {
  readonly id: MapId;
  readonly displayName: string;
  readonly solids: readonly SolidDef[];
  readonly bounds: Aabb;
  readonly playerSpawns: readonly SpawnPoint[];
  readonly botSpawns: readonly SpawnPoint[];
  readonly navNodes: readonly NavNode[];
  /** Optional for consumers' fixtures. A map in MAP_REQUIREMENTS must supply it (violation landmark-missing). */
  readonly landmarks?: readonly MapLandmark[];
  readonly lighting: LightingDef;
  readonly materials: readonly MaterialId[];
}

/** World and graph from one call. The graph was built from exactly this world object. */
export interface MapRuntime {
  readonly def: MapDefinition;
  readonly world: CollisionWorld;
  readonly graph: NavGraph;
}

export type MapAvailability =
  | { readonly available: true }
  | { readonly available: false; readonly reason: 'Not in this build' };

export interface MapCatalogEntry {
  readonly id: MapId;
  readonly displayName: string;
  readonly availability: MapAvailability;
}

export type MapUnavailableReason = 'not-in-this-build' | 'unknown-id';

export const VIOLATION_CODES = Object.freeze([
  // G1 data (12)
  'def-shape',
  'id-unknown',
  'bounds-invalid',
  'solid-budget',
  'solid-invalid',
  'solid-tag-unknown',
  'material-unknown',
  'materials-mismatch',
  'lighting-invalid',
  'spawn-invalid',
  'spawn-id-duplicate',
  'node-invalid',
  // G2 world (7)
  'solid-outside-bounds',
  'solid-straddles-bounds',
  'floor-missing',
  'boundary-gap',
  'boundary-thin',
  'cover-mistag',
  'cover-count',
  // G3 spawns (7)
  'player-spawn-count',
  'bot-spawn-count',
  'spawn-facing-invalid',
  'spawn-blocked',
  'spawn-unsupported',
  'spawn-too-close',
  'spawn-sees-player',
  // G4 nodes (5)
  'node-blocked',
  'node-unsupported',
  'node-count',
  'region-count',
  'pair-budget',
  // G5 graph (4)
  'nav-build-failed',
  'nav-fragmented',
  'spawn-no-node',
  'spawn-disconnected',
  // G6 features (8)
  'landmark-missing',
  'landmark-duplicate-id',
  'landmark-corridor',
  'landmark-courtyard',
  'landmark-elevated',
  'centre-blocked',
  'route-missing',
  'single-route',
  // any step (1)
  'validator-internal',
] as const);
export type ViolationCode = (typeof VIOLATION_CODES)[number];

export interface MapViolation {
  readonly code: ViolationCode;
  /** Literal text per code. Never contains a received value. */
  readonly message: string;
  /** Index of the solid, spawn, node or landmark, when the violation names one. */
  readonly index?: number;
}

/** G2 to G6. G1 always runs and is never skipped. */
export type GroupName = 'world' | 'spawns' | 'nodes' | 'graph' | 'features';

export interface MapStats {
  readonly solids: number;
  readonly playerSpawns: number;
  readonly botSpawns: number;
  readonly nodes: number;
  /** null when the step that computes the value did not run. */
  readonly candidatePairs: number | null;
  readonly links: number | null;
  readonly regions: number | null;
  readonly coverSolids: number | null;
  /** Violations not listed because of the per-code cap. */
  readonly dropped: number;
  /** Steps that did not run. Each has a blocking code in violations. */
  readonly skipped: readonly GroupName[];
}

export interface MapIntegrityReport {
  /** null when the id is unknown. */
  readonly mapId: MapId | null;
  /** Empty means valid. */
  readonly violations: readonly MapViolation[];
  readonly stats: MapStats;
}

/** True only for one of the two literal ids. Never throws and never calls a method of its argument. */
export function isMapId(value: unknown): value is MapId {
  for (const id of MAP_IDS) {
    if (value === id) return true;
  }
  return false;
}
