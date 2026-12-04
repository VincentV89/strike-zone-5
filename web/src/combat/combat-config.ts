// Combat numbers and the shared helper block of the combat directory (rules BR-WC-02, BR-WC-05,
// BR-WC-60; decisions D-WC-21, D-WC-23, SDD-WC-1, SDD-WC-2, SDD-WC-10, SDD-WC-14; amendments
// AM-NFR-WC-2 to AM-NFR-WC-9, AM-SDD-WC-8).
//
// Every tunable number of the directory lives in COMBAT_CONFIG and tests import it. Head damage is
// derived (body damage times HEAD_MULTIPLIER), never typed. The coordinate limit is not copied
// here: combat reads COLLISION_CONFIG.MAX_COORDINATE through the world-collision barrel.
//
// The marked block below is the only place in this directory that throws or catches. The same
// text sits in weapons/weapon-specs.ts and a test compares the two copies. The block is exported
// for the sibling files and never from the barrel. isPositiveUpTo and isId sit outside the block
// because only this directory needs them.

import { InvariantError } from '../sim-core/index';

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

// Plain property read of a first-party value object inside one try. Never throws: a getter that
// throws, a revoked proxy or a primitive gives undefined. For 'length' the source must be a real
// array, so a lookalike object reads as undefined. The key is always a string literal at the call
// site, and the result is used only after a typeof check outside the try.
export function readProp(source: unknown, key: string): unknown {
  try {
    if (typeof source !== 'object' || source === null) return undefined;
    if (key === 'length' && !Array.isArray(source)) return undefined;
    return Reflect.get(source, key);
  } catch {
    return undefined;
  }
}

// Accept form. NaN, Infinity, strings, null, booleans and boxed numbers are all false.
export function isBoundedNumber(n: unknown, limit: number): boolean {
  return typeof n === 'number' && n >= -limit && n <= limit;
}
// <<< helper block end

const MIN_AIM_LENGTH = 1e-9;

export const COMBAT_CONFIG = Object.freeze({
  /** Head damage is body damage times this (RD-6). */
  HEAD_MULTIPLIER: 2.5,
  /** Share of a hit that armor can absorb, at most (RD-7). */
  ARMOR_ABSORB_FRACTION: 0.5,
  /** Longest shot (m). Provisional (OI-WC-3). */
  MAX_SHOT_RANGE: 500,
  /** A ray whose horizontal part squared is below this counts as vertical. */
  VERTICAL_RAY_EPS: 1e-12,
  /** Largest body radius, body height or head radius accepted (m). */
  MAX_VOLUME_EXTENT: 100,
  /** Largest base damage accepted. */
  MAX_BASE_DAMAGE: 1000,
  /** Largest roster accepted by resolveShot and applyShot. */
  MAX_TARGETS: 256,
  /** Longest shooter or target id accepted (UTF-16 units). */
  MAX_ID_LENGTH: 64,
  /** Ledger keys per round. A round holds at most about 2,620 shots. */
  MAX_LEDGER_ENTRIES: 16384,
  /** Tolerance of a unit-length check. */
  UNIT_TOLERANCE: 1e-6,
  /** Smallest squared length of a shot direction. */
  MIN_AIM_LENGTH_SQ: MIN_AIM_LENGTH * MIN_AIM_LENGTH,
} as const);

/** Accept form for a size or amount: a number above 0 and at most max. */
export function isPositiveUpTo(n: unknown, max: number): boolean {
  return typeof n === 'number' && n > 0 && n <= max;
}

/** Accept form for an id: a string of 1 to MAX_ID_LENGTH units. */
export function isId(v: unknown): boolean {
  return typeof v === 'string' && v.length >= 1 && v.length <= COMBAT_CONFIG.MAX_ID_LENGTH;
}
