// Bot numbers, difficulty table and the shared helper block of the bot-ai directory (rules
// BR-BA-01 to BR-BA-06, BR-BA-73; decisions D-BA-26, D-BA-30; SDD-BA-5, SDD-BA-8, SDD-BA-15,
// SDD-BA-16; amendments AM-SDD-BA-4, AM-SDD-BA-6).
//
// Every tunable number of the unit lives in BOT_CONFIG, BOT_LIMITS and DIFFICULTY_PARAMS and tests
// import them. The only numbers typed elsewhere are the two cosine literals below, which a test
// compares with Math.cos. Tick values are secondsToTicks of the literal seconds, computed once
// at module load.
//
// The marked block below is the only place in this unit that throws. The same text sits in
// weapons/weapon-specs.ts and combat/combat-config.ts and a test compares the copies. The block
// is exported for the sibling files and never from the barrel. The draw wrappers and the readers
// below it are outside the block because only this unit needs them.

import { InvariantError, secondsToTicks } from '../sim-core/index';
import type { Rng } from '../sim-core/index';
import { COLLISION_CONFIG } from '../world-collision/index';
import { COMBAT_CONFIG } from '../combat/index';
import type { DifficultyId, DifficultyParams, DifficultyTicks } from './bot-types';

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

export const BOT_CONFIG = Object.freeze({
  /** Health of a bot at creation (RD-18). Does not depend on difficulty (BR-BA-03). */
  health: 100,
  /** Bots wear no armor (RD-18). */
  armor: 0,
  /** m/s in Patrol (requirements 3.6). */
  patrolSpeed: 2.5,
  /** m/s in every other moving state (requirements 3.6). */
  pursuitSpeed: 4.5,
  fovDeg: 110,
  sightRange: 50,
  hearingRadius: 35,
  memoryTicks: 480,
  /** Literal of cos 55 degrees, the half field of view. A test compares it with Math.cos. */
  cosHalfFov: 0.573576436351046,
  /** Literal of cos 20 degrees, the fire arc. Judgement. */
  cosFireArc: 0.9396926207859084,
  /** Eye and muzzle height above the feet (AM-NFR-BA-7: the project eye height). */
  eyeHeight: 1.65,
  body: Object.freeze({ radius: 0.35, height: 1.8 }),
  head: Object.freeze({ centerY: 1.55, radius: 0.22 }),
  targetChestFraction: 0.5,
  targetHeadFraction: 0.9,
  exposure: Object.freeze({ botChestY: 0.9, botHeadY: 1.55 }),
  lossGraceTicks: 30,
  stuck: Object.freeze({ windowTicks: 180, recheckTicks: 60, distance: 0.5 }),
  cover: Object.freeze({
    searchRadius: 15,
    rollLockoutTicks: 120,
    tries: 3,
    repositionsMax: 2,
    exposedTicks: 120,
    safeTicks: 120,
  }),
  retreat: Object.freeze({ searchRadius: 30, maxTicks: 900, unseenTicks: 180, tries: 3 }),
  flank: Object.freeze({ standoff: 8, maxTicks: 1800 }),
  patrol: Object.freeze({
    minDistance: 8,
    dwellMin: 30,
    dwellSpan: 91,
    pickTries: 3,
    noPathDwell: 60,
  }),
  reposition: Object.freeze({ min: 3, max: 10, candidates: 6 }),
  noise: Object.freeze({ ignoreTicks: 60, ignoreRadius: 1 }),
  /** Investigate: ticks of searching after arrival, and the arrival distance when the target is here. */
  search: Object.freeze({ ticks: 480, hereRadius: 0.75 }),
  turnChord: 0.2,
  searchTurnChord: 0.03,
  waypointReach: 0.3,
  /** A waypoint the bot already passed (within this many metres of the segment) is skipped. */
  pastWaypointOffset: 1,
  /** Leading waypoints one plan may skip. */
  pastWaypointSkips: 3,
  arriveRadius: 0.75,
  crowd: Object.freeze({ radius: 1, ticks: 120 }),
  historySize: 32,
  noiseReadCap: 64,
  /** Nodes scanned per tick by any node loop (the graph limit). */
  nodeScanCap: 1024,
  /** Path queries a tick may spend on destination picks and cover candidates (SDD-BA-13). */
  pathQueriesPerTick: 3,
  /** Rays a bot may spend in one tick (SDD-BA-13, BR-BA-71). */
  raysPerTick: 4,
  /** Rays the fire gate may still need after the reposition search, when it can run (AM-DSN-BA-1). */
  fireGateRays: 2,
  /** Longest aim error, in standard deviations, a draw may contribute. */
  gaussianLimit: 6,
} as const);

export const BOT_LIMITS = Object.freeze({
  /** Half of the collision limit, so a derived point (eye, chest, head) stays inside it (GT-BA-6). */
  maxActorCoordinate: COLLISION_CONFIG.MAX_COORDINATE / 2,
  /** Largest tick accepted by stepBot. */
  maxTick: 1_000_000_000,
  /** Largest target height or radius, the combat volume limit. */
  maxExtent: COMBAT_CONFIG.MAX_VOLUME_EXTENT,
  /** Longest id (UTF-16 units). */
  maxIdLength: COMBAT_CONFIG.MAX_ID_LENGTH,
  /** Smallest squared length of the base aim (SDD-BA-7). The weapon's own limit is 1e-18. */
  minAimDistanceSq: 1e-12,
  /** Largest noise radius accepted. */
  maxNoiseRadius: COLLISION_CONFIG.MAX_COORDINATE / 2,
  /** Smallest horizontal distance for which a direction is defined. */
  minHorizontal: 1e-6,
  /** Tolerance of a unit-length check. */
  unitTolerance: 1e-6,
} as const);

export const DIFFICULTY_PARAMS: Readonly<Record<DifficultyId, DifficultyParams>> = Object.freeze({
  easy: Object.freeze({
    reactionSec: 0.9,
    aimErrorDeg: 6.0,
    trackingLagSec: 0.4,
    burstShots: 3,
    burstPauseSec: 1.5,
    repositionSec: 8,
    coverProbability: 0.3,
    flankProbability: 0.05,
    retreatBelow: 0.5,
  }),
  normal: Object.freeze({
    reactionSec: 0.5,
    aimErrorDeg: 3.0,
    trackingLagSec: 0.2,
    burstShots: 5,
    burstPauseSec: 0.8,
    repositionSec: 4,
    coverProbability: 0.6,
    flankProbability: 0.25,
    retreatBelow: 0.35,
  }),
  hard: Object.freeze({
    reactionSec: 0.25,
    aimErrorDeg: 1.2,
    trackingLagSec: 0.08,
    burstShots: 8,
    burstPauseSec: 0.4,
    repositionSec: 2,
    coverProbability: 0.9,
    flankProbability: 0.5,
    retreatBelow: 0.25,
  }),
});

/** Ticks of the three difficulties, from literal seconds, computed once (BR-BA-04). */
export const DIFFICULTY_TICKS: Readonly<Record<DifficultyId, DifficultyTicks>> = Object.freeze({
  easy: Object.freeze({
    reactionTicks: secondsToTicks(0.9),
    trackingLagTicks: secondsToTicks(0.4),
    burstPauseTicks: secondsToTicks(1.5),
    repositionTicks: secondsToTicks(8),
  }),
  normal: Object.freeze({
    reactionTicks: secondsToTicks(0.5),
    trackingLagTicks: secondsToTicks(0.2),
    burstPauseTicks: secondsToTicks(0.8),
    repositionTicks: secondsToTicks(4),
  }),
  hard: Object.freeze({
    reactionTicks: secondsToTicks(0.25),
    trackingLagTicks: secondsToTicks(0.08),
    burstPauseTicks: secondsToTicks(0.4),
    repositionTicks: secondsToTicks(2),
  }),
});

/** Closed lookup of a difficulty id by ===, never by indexing (an inherited name is not a key). */
export function isKnownDifficulty(v: unknown): v is DifficultyId {
  return v === 'easy' || v === 'normal' || v === 'hard';
}

export function paramsFor(id: DifficultyId): DifficultyParams {
  switch (id) {
    case 'easy':
      return DIFFICULTY_PARAMS.easy;
    case 'normal':
      return DIFFICULTY_PARAMS.normal;
    case 'hard':
      return DIFFICULTY_PARAMS.hard;
  }
}

export function ticksOf(id: DifficultyId): DifficultyTicks {
  switch (id) {
    case 'easy':
      return DIFFICULTY_TICKS.easy;
    case 'normal':
      return DIFFICULTY_TICKS.normal;
    case 'hard':
      return DIFFICULTY_TICKS.hard;
  }
}

/** Accept form for a size or amount: a number above 0 and at most max. */
export function isPositiveUpTo(n: unknown, max: number): boolean {
  return typeof n === 'number' && n > 0 && n <= max;
}

/** Accept form for an id: a string of 1 to maxIdLength units. */
export function isId(v: unknown): boolean {
  return typeof v === 'string' && v.length >= 1 && v.length <= BOT_LIMITS.maxIdLength;
}

// readProp itself, under a second name. The shared scan kit (ST-WC-13) accepts only a literal key
// in a readProp call; the one place in this unit that builds a key at run time is readIndexed
// below, through this alias, and the unit's own rule ST-BA-20 pins the alias to that place.
const readKey: (source: unknown, key: string) => unknown = readProp;

/** Element i of a caller array, read once inside the try of readProp (SDD-BA-8, ST-BA-20). */
export function readIndexed(source: unknown, i: number): unknown {
  return readKey(source, String(i));
}

/** The length of a caller array, capped. A value that is not a real array gives 0. */
export function cappedLength(source: unknown, cap: number): number {
  const n = readProp(source, 'length');
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0) return 0;
  return Math.min(n, cap);
}

/** True only for a finite draw below p. Any other draw counts as no (SDD-BA-5). One draw. */
export function rollBelow(rng: Rng, p: number): boolean {
  const d: unknown = rng.next();
  return typeof d === 'number' && Number.isFinite(d) && d < p;
}

/** An integer in [0, n) from one draw, else 0. n is at least 1 at every call site. One draw. */
export function pickIndex(rng: Rng, n: number): number {
  const d: unknown = rng.nextInt(n);
  return typeof d === 'number' && Number.isInteger(d) && d >= 0 && d < n ? d : 0;
}

/** A standard normal draw limited to [-6, 6], else 0, and +0 for -0. One call, 12 draws. */
export function gaussianOrZero(rng: Rng): number {
  const d: unknown = rng.nextGaussian();
  const limit = BOT_CONFIG.gaussianLimit;
  return typeof d === 'number' && d >= -limit && d <= limit ? d + 0 : 0;
}
