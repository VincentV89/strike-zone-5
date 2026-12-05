// Tunable numbers and the shared helper block of navigation (decision dec-per-feature-config-modules,
// design SDD-WN-1 to SDD-WN-4, SDD-WN-16 and amendment AM-NFR-WN-4).
//
// Every tunable number of the unit lives in NAV_CONFIG and tests import it. Values marked
// provisional in domain-entities section 7 are design estimates that no run has checked.
//
// The marked block below is text-identical to the block in world-collision/collision-config.ts and
// a test compares the two copies. It is exported from this file for the sibling files and never
// from the barrel. Nothing else in this directory throws or catches.

import { InvariantError } from '../sim-core/index';

export const NAV_CONFIG = Object.freeze({
  /** Node count limit (maps use 60 to 120). */
  MAX_NODES: 1024,
  /** Candidate-pair limit of buildNavGraph (AM-NFR-WN-4). Judgement constant. */
  MAX_CANDIDATE_PAIRS: 4096,
  /** Link range maps may pass (m). Provisional. */
  DEFAULT_MAX_LINK_DIST: 15,
  /** Walk-trace step as a fraction of the radius. */
  TRACE_STEP_RADIUS_FRACTION: 0.5,
  /** Longest walk trace in steps. A longer corridor is not a link. */
  MAX_TRACE_STEPS: 4096,
  /** Candidates tried by nearestNode. */
  NEAREST_NODE_TRIES: 6,
  /** Furthest drop to the floor for an end point (m). Provisional. */
  ENDPOINT_DROP_MAX: 2.0,
  /** Heights above the feet that are tested for cover (m). Provisional. */
  HIDE_SAMPLE_HEIGHTS: Object.freeze([0.9, 1.65] as const),
  /** Shared-length limit of a flank route. Requirement story-bot-flank. */
  FLANK_MAX_SHARED_FRACTION: 0.5,
  /** Longest flank relative to the direct route. Provisional. */
  FLANK_MAX_DETOUR: 2.5,
  /** Routes the rng chooses between. Provisional. */
  FLANK_POOL_SIZE: 5,
  /** Penalty on the direct route's edges for tier B. */
  FLANK_PENALTY_FACTORS: Object.freeze([0.25, 0.5, 1, 2, 4, 16, 1000000] as const),
  /** Budget of the tier D enumeration. Exact for graphs of at most 7 nodes. */
  FLANK_ENUM_EXPANSIONS: 2048,
  /** Most routes findFlankPath takes as `avoid` (AM-DSN-WN-5). Judgement constant. */
  MAX_AVOID: 16,
  /** Bot agent shape, equal to the player standing shape. Assumption OI-WN-3. */
  DEFAULT_AGENT: Object.freeze({ radius: 0.35, height: 1.8 }),
} as const);

// >>> helper block begin
export function fail(message: string): never {
  throw new InvariantError(message);
}

export function failAt(message: string, n: number): never {
  throw new InvariantError(
    Number.isInteger(n) && n >= 0 && n <= 1_000_000_000 ? message + ': ' + n : message,
  );
}

export function at<T>(items: ArrayLike<T>, index: number): T {
  const value = items[index];
  if (value === undefined) fail('internal: index out of range');
  return value;
}

// Own data property of an object, or undefined. Never throws. For 'length' the source must be a
// real array, so a lookalike object reads as undefined.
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

// Accept form. NaN, Infinity, strings, null, booleans and boxed numbers are all false.
export function isBounded(n: unknown, limit: number): boolean {
  return typeof n === 'number' && n >= -limit && n <= limit;
}
// <<< helper block end
