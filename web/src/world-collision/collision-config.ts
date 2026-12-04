// Tunable numbers and the shared helper block of world-collision (decision dec-per-feature-config-modules,
// design SDD-WN-1 to SDD-WN-4, SDD-WN-16, amendments AM-NFR-WN-8 and AM-SDD-WN-1).
//
// Every tunable number of the unit lives in COLLISION_CONFIG and tests import it. Values marked
// provisional in domain-entities section 7 are design estimates that no run has checked.
//
// The marked block below is the only place in this directory that throws or catches. The same text
// sits in navigation/nav-config.ts and a test compares the two copies. The block is exported from
// this file for the sibling files and never from the barrel.

import { InvariantError } from '../sim-core/index';

export const COLLISION_CONFIG = Object.freeze({
  /** Highest riser a walking capsule climbs (m). From the proposed decision dec-inhouse-collision. */
  STEP_HEIGHT: 0.4,
  /** Overlap tolerance, contact slack and range-test slack (m). */
  CONTACT_EPS: 1e-6,
  /** Distance below the feet that counts as ground (m). */
  GROUND_PROBE: 0.02,
  /** Horizontal sub-step cap as a fraction of the radius. */
  SUBSTEP_RADIUS_FRACTION: 0.5,
  /** Sub-steps per call. */
  MAX_SUBSTEPS: 16,
  /** Push-out passes per sub-step. */
  MAX_SLIDE_ITERATIONS: 4,
  /** Push-out passes for a start pose. */
  MAX_DEPEN_ITERATIONS: 8,
  /** Smallest box extent accepted (m). */
  MIN_SOLID_EXTENT: 0.1,
  /** Solid count limit. */
  MAX_SOLIDS: 4096,
  /** Box expansion for ray tests (m). */
  SLAB_EPS: 1e-9,
  /** End tolerance for line of sight (m). */
  LOS_END_EPS: 1e-6,
  /** Sweep sample spacing as a fraction of the radius. */
  SWEEP_SAMPLE_RADIUS_FRACTION: 0.5,
  /** Longest sweep in samples. */
  MAX_SWEEP_SAMPLES: 2048,
  /** Refinement steps at first contact. */
  SWEEP_BISECTIONS: 24,
  /** Downward speed a kinematic caller passes after a non-grounded result (m/s). Provisional. */
  KINEMATIC_FALL_SPEED: 10,
  /** Smallest capsule radius accepted (m). Judgement constant (AM-NFR-WN-5). */
  MIN_CAPSULE_RADIUS: 0.05,
  /** Largest coordinate magnitude accepted (m). Judgement constant (AM-NFR-WN-8). */
  MAX_COORDINATE: 100000,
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
