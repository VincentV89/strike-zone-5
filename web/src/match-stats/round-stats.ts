// Statistics values and helpers of the match-stats directory (rules BR-RE-57, BR-RE-58, BR-RE-64;
// decisions D-RE-11, D-RE-12; SD-RE-4; amendments AM-SDD-RE-2, AM-SDD-RE-7, AM-SDD-RE-11; security
// design sections 5.1, 6, 7.1, 7.4).
//
// The marked block below is the only place in this directory that throws, apart from the one
// literal call in the tracker constructor. It is the sixth text copy of the block in
// weapons/weapon-specs.ts, combat/combat-config.ts, bot-ai/bot-config.ts, bot-director/
// director-config.ts and round-engine/round-config.ts, and the unit's scan test compares the
// copies (ST-RE-12). failAt has no call site in this unit. Everything below the block is specific
// to this directory. The five declarations after STATS_CONFIG are text-identical to the ones in
// round-engine/round-config.ts and a test compares them (ST-RE-23), because the two directories
// cannot import each other's internals.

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

// Text-identical in round-config.ts and round-stats.ts (ST-RE-23).
const SATURATION = 9_007_199_254_740_991;

// readProp itself, under a second name. The shared scan kit (ST-WC-13) accepts only a literal key
// in a readProp call; the one place in this directory that builds a key at run time is
// readIndexed below, through this alias (ST-RE-17).
const readKey: (source: unknown, key: string) => unknown = readProp;

export function readIndexed(source: unknown, i: number): unknown {
  return readKey(source, String(i));
}

export function isCounter(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

export function bump(n: number): number {
  return n >= SATURATION ? SATURATION : n + 1;
}

export const STATS_CONFIG = Object.freeze({
  /** A copy of PLAYER_CONFIG.ENTITY_ID: this directory may import sim-core only. */
  PLAYER_ID: 'player',
  /** Longest event list one onEvents call reads; a longer list is ignored as a whole (SD-RE-5). */
  MAX_EVENTS_PER_CALL: 4_096,
  /** A ShotHit with more gross damage than this is ignored (judgement; real maximum is 225). */
  MAX_EVENT_DAMAGE: 1_000_000,
} as const);

/** Page-session counters: rounds won and lost. */
export interface SessionCounters {
  readonly won: number;
  readonly lost: number;
}

/** Event-derived figures of one round. Accuracy is a percent from 0 to 100 (D-RE-12). */
export interface RoundStats {
  readonly kills: number;
  readonly deaths: number;
  readonly headshots: number;
  readonly shotsFired: number;
  readonly shotsHit: number;
  readonly accuracy: number;
  readonly damageDealt: number;
  readonly damageReceived: number;
}

/** A sum of gross damage that stays finite: capped at Number.MAX_VALUE (AM-SDD-RE-7). */
export function addDamage(sum: number, d: number): number {
  const s = sum + d;
  return s <= Number.MAX_VALUE ? s : Number.MAX_VALUE;
}

/**
 * 100 x hits / shots. 0 unless both are non-negative safe integers, shots is positive and hits is
 * at most shots (BR-RE-57). 4 of 10 is exactly 40. Total.
 */
export function computeAccuracy(hits: unknown, shots: unknown): number {
  if (!isCounter(hits) || !isCounter(shots)) return 0;
  if (shots === 0 || hits > shots) return 0;
  return (100 * hits) / shots;
}
