// validateMap and its test seam runValidation (business logic model 4.3; rules BR-MP-V1, V24;
// decisions FD-MP-9, FD-MP-18, FD-MP-25, FD-MP-27, SDD-MP-1, SDD-MP-4, SDD-MP-5, SDD-MP-7,
// SDD-MP-12).
//
// This file orchestrates the six steps. It holds the closed message table, the per-run accumulator,
// the prerequisite matrix and the report assembly. Each step runs inside guard(), the only try of
// the file apart from readOwn, and the catch clause never reads the caught value, so a thrown
// string, null, symbol or stack overflow all become one validator-internal violation.
//
// validateMap never throws, is deterministic and keeps no state between calls. Steps report a code
// and an optional integer index. The text of a message comes from the table below and never holds
// a received value.
//
// Deviation from the import table of security-design-maps section 6.1 (recorded in the code
// summary): this file also imports ./world, because the default graph builder is buildMapNavGraph
// and that function is the one place that fixes agent, step height and link range.

import type { NavGraph, NavNode } from '../navigation/index';
import { NAV_CONFIG } from '../navigation/index';
import type { CollisionWorld } from '../world-collision/index';
import { EMPTY_VIEW, MAP_LIMITS, tagOf } from './map-config';
import type {
  Accumulator,
  GraphBuildOutcome,
  MapView,
  ValidationContext,
  ValidationStats,
  ViewCounts,
} from './map-config';
import { VIOLATION_CODES } from './map-types';
import type {
  GroupName,
  MapDefinition,
  MapIntegrityReport,
  MapViolation,
  SolidDef,
  ViolationCode,
} from './map-types';
import { runFeatures } from './validate-features';
import { runGraph } from './validate-graph';
import { runNodes } from './validate-nodes';
import { runSpawns } from './validate-spawns';
import { readView } from './validate-data';
import { runWorld } from './validate-world';
import { buildMapNavGraph } from './world';

export interface MessageRow {
  readonly code: ViolationCode;
  readonly message: string;
}

/** One record per code in VIOLATION_CODES order. Literal text, no received value, at most 120 characters. */
export const VIOLATION_MESSAGES: readonly MessageRow[] = Object.freeze([
  Object.freeze({
    code: 'def-shape',
    message: 'The definition is not an object with the required fields',
  }),
  Object.freeze({ code: 'id-unknown', message: 'The map id is not one of the known ids' }),
  Object.freeze({
    code: 'bounds-invalid',
    message: 'The bounds are not a valid box within the size limits',
  }),
  Object.freeze({ code: 'solid-budget', message: 'The solid count is outside the allowed range' }),
  Object.freeze({ code: 'solid-invalid', message: 'A solid has an invalid box' }),
  Object.freeze({
    code: 'solid-tag-unknown',
    message: 'A solid has a tag that is not in the closed set',
  }),
  Object.freeze({ code: 'material-unknown', message: 'A material id is not in the closed set' }),
  Object.freeze({
    code: 'materials-mismatch',
    message: 'The materials list is not the set of materials the solids use',
  }),
  Object.freeze({ code: 'lighting-invalid', message: 'The lighting values are not valid' }),
  Object.freeze({
    code: 'spawn-invalid',
    message: 'A spawn has an invalid id, position or facing',
  }),
  Object.freeze({ code: 'spawn-id-duplicate', message: 'Two spawns share one id' }),
  Object.freeze({
    code: 'node-invalid',
    message: 'A nav node has an invalid id, position or region',
  }),
  Object.freeze({ code: 'solid-outside-bounds', message: 'A solid lies outside the bounds' }),
  Object.freeze({
    code: 'solid-straddles-bounds',
    message: 'A solid crosses a face of the bounds',
  }),
  Object.freeze({
    code: 'floor-missing',
    message: 'The floor slab at height zero does not cover every sample point',
  }),
  Object.freeze({ code: 'boundary-gap', message: 'A boundary wall has a gap at a probe point' }),
  Object.freeze({
    code: 'boundary-thin',
    message: 'A boundary wall is thinner than the minimum thickness',
  }),
  Object.freeze({
    code: 'cover-mistag',
    message: 'A solid tagged cover fails the cover geometry test',
  }),
  Object.freeze({ code: 'cover-count', message: 'There are fewer cover solids than the minimum' }),
  Object.freeze({
    code: 'player-spawn-count',
    message: 'There are fewer player spawns than the minimum',
  }),
  Object.freeze({
    code: 'bot-spawn-count',
    message: 'There are fewer bot spawns than the minimum',
  }),
  Object.freeze({
    code: 'spawn-facing-invalid',
    message: 'A spawn facing is not a horizontal unit vector',
  }),
  Object.freeze({
    code: 'spawn-blocked',
    message: 'A spawn capsule overlaps a solid or leaves the bounds',
  }),
  Object.freeze({
    code: 'spawn-unsupported',
    message: 'A spawn does not stand on an authored floor',
  }),
  Object.freeze({
    code: 'spawn-too-close',
    message: 'Two spawns are closer than the minimum spacing',
  }),
  Object.freeze({
    code: 'spawn-sees-player',
    message: 'A bot spawn has line of sight to a player spawn',
  }),
  Object.freeze({
    code: 'node-blocked',
    message: 'A nav node capsule overlaps a solid or leaves the bounds',
  }),
  Object.freeze({
    code: 'node-unsupported',
    message: 'A nav node does not stand on an authored floor',
  }),
  Object.freeze({ code: 'node-count', message: 'The nav node count is outside the allowed range' }),
  Object.freeze({
    code: 'region-count',
    message: 'There are fewer distinct regions than the minimum',
  }),
  Object.freeze({ code: 'pair-budget', message: 'Too many node pairs lie within the link range' }),
  Object.freeze({ code: 'nav-build-failed', message: 'The nav graph could not be built' }),
  Object.freeze({
    code: 'nav-fragmented',
    message: 'The nav graph has more than one connected component',
  }),
  Object.freeze({ code: 'spawn-no-node', message: 'A spawn has no reachable nav node' }),
  Object.freeze({
    code: 'spawn-disconnected',
    message: 'A spawn has no clear path to another spawn',
  }),
  Object.freeze({
    code: 'landmark-missing',
    message: 'A landmark kind that the map requires is missing',
  }),
  Object.freeze({ code: 'landmark-duplicate-id', message: 'Two landmarks share one id' }),
  Object.freeze({
    code: 'landmark-corridor',
    message: 'A corridor landmark fails its geometry test',
  }),
  Object.freeze({
    code: 'landmark-courtyard',
    message: 'A courtyard landmark fails its geometry test',
  }),
  Object.freeze({
    code: 'landmark-elevated',
    message: 'An elevated landmark fails its geometry test',
  }),
  Object.freeze({ code: 'centre-blocked', message: 'The map centre is blocked or unsupported' }),
  Object.freeze({ code: 'route-missing', message: 'A player spawn has no path to the map centre' }),
  Object.freeze({
    code: 'single-route',
    message: 'A player spawn has no second route to the map centre',
  }),
  Object.freeze({ code: 'validator-internal', message: 'A validator step failed internally' }),
]);

/** Test seam: the steps and the dependency that runValidation calls. Not in the barrel. */
export interface ValidationSteps {
  data(def: unknown, acc: Accumulator): MapView;
  world(ctx: ValidationContext): void;
  spawns(ctx: ValidationContext): void;
  nodes(ctx: ValidationContext): void;
  graph(ctx: ValidationContext): void;
  features(ctx: ValidationContext): void;
}

export interface ValidationDeps {
  buildGraph(def: MapDefinition, world: CollisionWorld): NavGraph;
}

export interface AccumulatorResult {
  readonly violations: readonly MapViolation[];
  readonly dropped: number;
}

export interface RunAccumulator extends Accumulator {
  /** Freezes and returns the list and the dropped count. */
  done(): AccumulatorResult;
}

function messageFor(code: ViolationCode): string {
  for (const row of VIOLATION_MESSAGES) {
    if (row.code === code) return row.message;
  }
  return 'A validator step failed internally';
}

function codeSlot(code: unknown): number {
  for (let i = 0; i < VIOLATION_CODES.length; i += 1) {
    if (VIOLATION_CODES[i] === code) return i;
  }
  return -1;
}

/**
 * One accumulator per validation run, no module state (SDD-MP-4). A code is looked up by a counted
 * loop with ===. An unknown code folds into validator-internal. An index that is not a
 * non-negative integer is dropped from the record. At most 25 are listed per code and 1,100 in
 * total. The rest is counted in `dropped`.
 */
export function createAccumulator(): RunAccumulator {
  const internal = VIOLATION_CODES.length - 1;
  const seen: number[] = [];
  const listed: number[] = [];
  for (let i = 0; i < VIOLATION_CODES.length; i += 1) {
    seen.push(0);
    listed.push(0);
  }
  const list: MapViolation[] = [];
  let dropped = 0;
  return {
    add(code: ViolationCode, index?: number): void {
      let slot = codeSlot(code);
      let at: number | undefined = index;
      if (slot < 0) {
        slot = internal;
        at = undefined;
      }
      seen[slot] = (seen[slot] ?? 0) + 1;
      if ((listed[slot] ?? 0) >= MAP_LIMITS.MAX_VIOLATIONS_PER_CODE) {
        dropped += 1;
        return;
      }
      if (list.length >= MAP_LIMITS.MAX_TOTAL_VIOLATIONS) {
        dropped += 1;
        return;
      }
      listed[slot] = (listed[slot] ?? 0) + 1;
      const known = VIOLATION_CODES[slot] ?? 'validator-internal';
      const message = messageFor(known);
      const validIndex = typeof at === 'number' && Number.isInteger(at) && at >= 0;
      list.push(
        validIndex && at !== undefined
          ? Object.freeze({ code: known, message, index: at })
          : Object.freeze({ code: known, message }),
      );
    },
    has(code: ViolationCode): boolean {
      const slot = codeSlot(code);
      return slot >= 0 && (seen[slot] ?? 0) > 0;
    },
    done(): AccumulatorResult {
      return Object.freeze({ violations: Object.freeze(list.slice()), dropped });
    },
  };
}

/** Runs a function. True when it returned, false when it threw anything. The thrown value is never read. */
function guard(fn: () => void): boolean {
  try {
    fn();
    return true;
  } catch {
    return false;
  }
}

function anyOf(acc: Accumulator, codes: readonly ViolationCode[]): boolean {
  for (const code of codes) {
    if (acc.has(code)) return true;
  }
  return false;
}

// Blocking codes of the prerequisite matrix (business-rules-maps section 5.2).
const WORLD_BLOCKERS: readonly ViolationCode[] = Object.freeze([
  'def-shape',
  'bounds-invalid',
  'solid-budget',
  'solid-invalid',
]);
const GRAPH_BLOCKERS: readonly ViolationCode[] = Object.freeze([
  'node-invalid',
  'node-blocked',
  'node-unsupported',
  'pair-budget',
]);
const FEATURE_BLOCKERS: readonly ViolationCode[] = Object.freeze([
  'nav-build-failed',
  'id-unknown',
  'def-shape',
]);

const PLACEHOLDER_LIGHTING = Object.freeze({
  sunDirection: Object.freeze({ x: 0, y: -1, z: 0 }),
  sunIntensity: 0,
  sunColor: 0,
  ambientIntensity: 0,
  skyColor: 0,
  groundColor: 0,
  backgroundColor: 0,
  fog: Object.freeze({ color: 0, near: 0, far: 1 }),
});

/**
 * The view reassembled as a definition-shaped frozen object, for the injected graph builder. It
 * holds no reference to the caller's object. The default builder reads only navNodes.
 */
function definitionOf(view: MapView): MapDefinition {
  const solids: SolidDef[] = [];
  for (const s of view.solids) {
    solids.push(
      Object.freeze({
        box: s.box,
        materialId: s.material ?? 'sand-ground',
        tag: tagOf(s) ?? 'prop',
      }),
    );
  }
  const navNodes: NavNode[] = [];
  for (const n of view.nodes) {
    navNodes.push(Object.freeze({ id: n.id, pos: n.pos, region: n.region }));
  }
  const spawnOf = (s: { id: string; pos: NavNode['pos']; facing: NavNode['pos'] }) =>
    Object.freeze({ id: s.id, pos: s.pos, facing: s.facing });
  return Object.freeze({
    id: view.mapId ?? 'desert-compound',
    displayName: 'validation view',
    solids: Object.freeze(solids),
    bounds: view.bounds,
    playerSpawns: Object.freeze(view.playerSpawns.map(spawnOf)),
    botSpawns: Object.freeze(view.botSpawns.map(spawnOf)),
    navNodes: Object.freeze(navNodes),
    lighting: PLACEHOLDER_LIGHTING,
    materials: Object.freeze([]),
  });
}

function readCounts(view: MapView): ViewCounts {
  const zero: ViewCounts = Object.freeze({ solids: 0, playerSpawns: 0, botSpawns: 0, nodes: 0 });
  let counts = zero;
  guard(() => {
    const c = view.counts;
    counts = Object.freeze({
      solids: typeof c.solids === 'number' ? c.solids : 0,
      playerSpawns: typeof c.playerSpawns === 'number' ? c.playerSpawns : 0,
      botSpawns: typeof c.botSpawns === 'number' ? c.botSpawns : 0,
      nodes: typeof c.nodes === 'number' ? c.nodes : 0,
    });
  });
  return counts;
}

/**
 * The validation pipeline with injected steps and dependency. validateMap calls it with the
 * defaults. Tests inject a throwing step or a throwing or garbage graph builder to reach
 * validator-internal and nav-build-failed. Never throws.
 */
export function runValidation(
  def: unknown,
  steps: ValidationSteps,
  deps: ValidationDeps,
): MapIntegrityReport {
  const acc = createAccumulator();
  const holder: { view: MapView } = { view: EMPTY_VIEW };
  const g1 = guard(() => {
    holder.view = steps.data(def, acc);
  });
  if (!g1) {
    acc.add('validator-internal');
    holder.view = EMPTY_VIEW;
  }
  const view = holder.view;
  const counts = readCounts(view);

  const stats: ValidationStats = {
    candidatePairs: null,
    links: null,
    regions: null,
    coverSolids: null,
  };
  const ctx: ValidationContext = {
    view,
    acc,
    stats,
    world: null,
    graph: null,
    build(): GraphBuildOutcome {
      const out: { graph: NavGraph | null } = { graph: null };
      const world = ctx.world;
      const ok =
        world !== null &&
        guard(() => {
          out.graph = deps.buildGraph(definitionOf(ctx.view), world);
        });
      return Object.freeze({ ok, graph: ok ? out.graph : null });
    },
  };

  const skipped: GroupName[] = [];
  let ranWorld = false;
  let ranNodes = false;
  let ranGraph = false;

  // G2 world.
  if (g1 && !anyOf(acc, WORLD_BLOCKERS)) {
    ranWorld = guard(() => steps.world(ctx));
    if (!ranWorld) acc.add('validator-internal');
  } else {
    skipped.push('world');
  }
  // G3 spawns.
  if (ranWorld) {
    if (!guard(() => steps.spawns(ctx))) acc.add('validator-internal');
  } else {
    skipped.push('spawns');
  }
  // G4 nodes.
  if (ranWorld) {
    ranNodes = guard(() => steps.nodes(ctx));
    if (!ranNodes) acc.add('validator-internal');
  } else {
    skipped.push('nodes');
  }
  // G5 graph.
  const tooManyNodes = counts.nodes > NAV_CONFIG.MAX_NODES;
  if (ranWorld && ranNodes && !anyOf(acc, GRAPH_BLOCKERS) && !tooManyNodes) {
    ranGraph = guard(() => steps.graph(ctx));
    if (!ranGraph) acc.add('validator-internal');
  } else {
    skipped.push('graph');
  }
  // G6 features.
  if (ranGraph && ctx.graph !== null && !anyOf(acc, FEATURE_BLOCKERS)) {
    if (!guard(() => steps.features(ctx))) acc.add('validator-internal');
  } else {
    skipped.push('features');
  }

  const result = acc.done();
  let mapId: MapIntegrityReport['mapId'] = null;
  guard(() => {
    mapId = view.mapId ?? null;
  });
  return Object.freeze({
    mapId,
    violations: result.violations,
    stats: Object.freeze({
      solids: counts.solids,
      playerSpawns: counts.playerSpawns,
      botSpawns: counts.botSpawns,
      nodes: counts.nodes,
      candidatePairs: ranNodes ? stats.candidatePairs : null,
      links: ranGraph && ctx.graph !== null ? stats.links : null,
      regions: ranNodes ? stats.regions : null,
      coverSolids: ranWorld ? stats.coverSolids : null,
      dropped: result.dropped,
      skipped: Object.freeze(skipped),
    }),
  });
}

const DEFAULT_STEPS: ValidationSteps = Object.freeze({
  data: readView,
  world: runWorld,
  spawns: runSpawns,
  nodes: runNodes,
  graph: runGraph,
  features: runFeatures,
});

const DEFAULT_DEPS: ValidationDeps = Object.freeze({ buildGraph: buildMapNavGraph });

/** Reports every integrity violation of a map definition. Never throws. Returns a fresh frozen report. */
export function validateMap(def: MapDefinition): MapIntegrityReport {
  return runValidation(def, DEFAULT_STEPS, DEFAULT_DEPS);
}
