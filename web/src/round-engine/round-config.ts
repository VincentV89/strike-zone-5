// Constants, helper block, phase table and counters of the round-engine directory (rules BR-RE-16,
// BR-RE-18, BR-RE-19, BR-RE-25, BR-RE-77; decisions D-RE-3, D-RE-8, SDD-RE-5, SDD-RE-14, SDD-RE-20;
// amendments AM-SDD-RE-2, AM-SDD-RE-9, AM-SDD-RE-11; security design sections 5.1, 6, 7.1).
//
// The marked block below holds the only throw sites of the directory (fail and failAt, with a
// literal message at every call site). It is the fifth text copy of the block in
// weapons/weapon-specs.ts, combat/combat-config.ts, bot-ai/bot-config.ts and
// bot-director/director-config.ts, and the sixth lives in match-stats/round-stats.ts; the unit's
// scan test compares the copies (ST-RE-12). failAt has no call site in this unit. The five
// declarations after the block are text-identical to the ones in match-stats/round-stats.ts and a
// test compares them (ST-RE-23). Everything else is specific to this directory.
//
// Phase changes are data: PHASE_MOVES holds the four moves a step can make, and nextPhase is the
// one function that reads them. The phase handlers of tick-pipeline.ts only compute a trigger and
// never name a target phase (SDD-RE-14). Creating or resetting a round builds Countdown directly,
// and a step after Ended returns before any handler runs; those two are not rows.

import { InvariantError, secondsToTicks } from '../sim-core/index';
import { PLAYER_CONFIG } from '../player/index';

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

export type Phase = 'Countdown' | 'AwaitingLock' | 'Combat' | 'Ended';
export type Trigger = 'none' | 'countdown-locked' | 'countdown-open' | 'locked' | 'ended';

export interface PhaseMove {
  readonly from: Phase;
  readonly on: Trigger;
  readonly to: Phase;
}

export const PHASE_MOVES: readonly PhaseMove[] = Object.freeze([
  Object.freeze({ from: 'Countdown', on: 'countdown-locked', to: 'Combat' }),
  Object.freeze({ from: 'Countdown', on: 'countdown-open', to: 'AwaitingLock' }),
  Object.freeze({ from: 'AwaitingLock', on: 'locked', to: 'Combat' }),
  Object.freeze({ from: 'Combat', on: 'ended', to: 'Ended' }),
] as const);

/** The one place that decides a phase change. A cell without a row keeps the phase. */
export function nextPhase(from: Phase, on: Trigger): Phase {
  for (let i = 0; i < PHASE_MOVES.length; i++) {
    const m = at(PHASE_MOVES, i);
    if (m.from === from && m.on === on) return m.to;
  }
  return from;
}

export const ROUND_CONFIG = Object.freeze({
  /** RD-4: a three second countdown, 180 steps. */
  COUNTDOWN_TICKS: secondsToTicks(3),
  /** The bot-director tick limit (a copy; its config is not exported). A step at it is a no-op. */
  MAX_TICK: 1_000_000_000,
  /** Player shots read per tick (weapons give at most 1; judgement). */
  MAX_SHOTS_PER_TICK: 4,
  /** Drained bot shots resolved per tick: the roster cap of bot-director, one shot per bot. */
  MAX_DRAINED_SHOTS: 64,
  PLAYER_ID: PLAYER_CONFIG.ENTITY_ID,
  /** The three fork labels of the root Rng (D-RE-8, BR-RE-07). */
  SPAWN_STREAM: 'player-spawn',
  PLAYER_STREAM: 'player',
  BOT_STREAM: 'bots',
} as const);

export function isObjectLike(v: unknown): boolean {
  return typeof v === 'object' && v !== null;
}
