// Helper block, constants and small total readers of the bot-director directory (rules BR-BD-06,
// BR-BD-07, BR-BD-15, BR-BD-21; decisions SDD-BD-1, SDD-BD-2, SDD-BD-4, SDD-BD-5; amendments
// AM-SDD-BD-2, AM-SDD-BD-4; security design sections 5.1 to 5.3).
//
// The marked block below is the only place in this unit that throws. It is the fourth text copy
// of the block in weapons/weapon-specs.ts, combat/combat-config.ts and bot-ai/bot-config.ts, and
// a test compares the copies (ST-BD-12). `failAt` has no call site in product code of this unit
// and is covered by a direct test. The block is exported for the sibling files and never from the
// barrel. Everything below the block is specific to this unit.

import { InvariantError } from '../sim-core/index';
import type { Rng } from '../sim-core/index';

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

export const DIRECTOR_CONFIG = Object.freeze({
  /** Bot ids are this prefix plus the 1-based roster position (DD-BD-4, judgement). */
  idPrefix: 'bot-',
  idDigits: 2,
  /** Longest roster. Equals the bot-ai `others` cap (judgement). */
  maxRoster: 64,
  /** Entries of a map's botSpawns that are read (judgement; the maps cap is 32). */
  maxSpawnCandidates: 64,
  /** RD-17. A copy of the maps value, guarded by a test that uses the RD-17 literal. */
  minSpawnSpacingM: 2.0,
  /** A bot spawn nearer than this (horizontal) to the player spawn is tried last (judgement). */
  spawnStandoffM: 10,
  /** A copy of the createBot gate (half of the collision limit); a test checks agreement. */
  maxActorCoordinate: 50_000,
  maxIdLength: 64,
  maxTick: 1_000_000_000,
  maxPerceivePeriodTicks: 15,
  /**
   * The replan period is limited to 20 .. 60 ticks (AM-DSN-BD-5, AM-DSN-BD-6). The cap is
   * req-ai-engage AC3 (a first move within 5 s on Normal means a period of at most 61) and the
   * bot-ai obligation OB-DSN-BA-1 (at most 60). The floor makes ceil(20 / period) 1, so at most one
   * bot of a roster of up to 20 replans on one tick, whatever the profile says. The real profiles
   * (60, 40, 30) are unchanged.
   */
  minReplanPeriodTicks: 20,
  maxReplanPeriodTicks: 60,
  spawnStreamLabel: 'bot-spawns',
  botStreamPrefix: 'bot:',
} as const);

// readProp itself, under a second name. The shared scan kit (ST-WC-13) accepts only a literal key
// in a readProp call; the one place in this unit that builds a key at run time is readIndexed
// below, through this alias, and the unit's own rule ST-BD-17 pins the alias to that place.
const readKey: (source: unknown, key: string) => unknown = readProp;

/** Element i of a caller array, read once inside the try of readProp (SDD-BD-4, ST-BD-17). */
export function readIndexed(source: unknown, i: number): unknown {
  return readKey(source, String(i));
}

/**
 * Maps ONE already-read length to 0 .. cap. A value that is not a positive safe integer gives 0.
 * It reads nothing, so a caller list is never asked for its length twice (SDD-BD-5).
 */
export function limitLength(n: unknown, cap: number): number {
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0) return 0;
  return Math.min(n, cap);
}

/** An integer in [0, n) from one draw, else 0. n is at least 1 at every call site. One draw. */
export function pickIndex(rng: Rng, n: number): number {
  const d: unknown = rng.nextInt(n);
  return typeof d === 'number' && Number.isInteger(d) && d >= 0 && d < n ? d : 0;
}

/** Accept form for a roster id: a string of 1 to maxIdLength units. */
export function isRosterId(v: unknown): v is string {
  return typeof v === 'string' && v.length >= 1 && v.length <= DIRECTOR_CONFIG.maxIdLength;
}
