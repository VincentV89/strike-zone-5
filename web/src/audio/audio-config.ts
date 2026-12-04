// Constants, closed lists and the small total helpers of the audio unit (domain-entities-audio
// section 5, security-design-audio SDD-AU-1, section 5.1).
//
// The unit holds zero throw statements. Exactly four try sites exist in the core: readProp,
// isList, callPort here and awaitStart in audio-engine.ts. Every catch clause is bare and never
// reads the caught value. Every value that comes from a caller is read once through readProp and
// judged by an accept form; a table is never indexed with an untrusted key.

import type {
  ListRead,
  PortResult,
  Priority,
  SoundId,
  Vec3Like,
} from './audio-types';

/** "J" values are judgement constants that were never auditioned (see domain-entities-audio). */
export const AUDIO_CONFIG = Object.freeze({
  MAX_VOICES: 16,
  MAX_EVENTS_PER_CALL: 256,
  MAX_ROSTER_SCAN: 64,
  MAX_ID_LENGTH: 64,
  REF_DISTANCE_M: 2,
  MAX_DISTANCE_M: 60,
  MIN_AUDIBLE_GAIN: 0.01,
  PAN_DEADZONE_M: 0.5,
  PITCH_JITTER: 0.02,
  LEAD_S: 0.005,
  MAX_OFFSET_S: 0.1,
  RAMP_S: 0.02,
  FLOOR_GAIN: 0.0001,
  TAIL_S: 0.02,
  MAX_UNLOCK_ATTEMPTS: 5,
  MAX_PORT_FAILURES: 5,
  NOISE_SECONDS: 1,
  MAX_NOISE_SAMPLES: 192000,
  CLOCK_CEILING_S: 1_000_000_000,
  RNG_SEED: 0x41554449,
  /** Copies of the procedural-assets limits; real-recipes.test.ts compares them. */
  MAX_RECIPES: 64,
  MAX_LAYERS: 8,
  MAX_DURATION_S: 2,
  MIN_HZ: 20,
  MAX_HZ: 20000,
  /** Plan frequency bounds: recipe range times the jitter factor, with a hair of slack. */
  MIN_PLAN_HZ: 19.599,
  MAX_PLAN_HZ: 20400.001,
  /** Slack for the timing sum of a layer (floating point addition). */
  TIMING_EPS: 1e-9,
  VOLUME_MIN: 0,
  VOLUME_MAX: 1,
  SATURATION: 9007199254740991,
} as const);

/** The eleven sounds, in the closed order of the recipe book (same order as procedural-assets). */
export const AUDIO_SOUND_IDS: readonly SoundId[] = Object.freeze([
  'fire-rifle',
  'fire-pistol',
  'fire-sniper',
  'reload',
  'footstep',
  'hit-confirm',
  'player-damage',
  'enemy-death',
  'menu-click',
  'victory',
  'defeat',
] as const);

const BAD_LIST: ListRead = Object.freeze({ kind: 'bad' } as const);

/**
 * The value of a property of a caller-owned object, or undefined. Never throws: a getter that
 * throws, a revoked proxy and a primitive all read as undefined. The key is a string literal at
 * every call site except readIndex (rule ST-AU-15).
 */
export function readProp(source: unknown, key: string): unknown {
  try {
    if (typeof source !== 'object' || source === null) return undefined;
    return Reflect.get(source, key);
  } catch {
    return undefined;
  }
}

/** Array.isArray throws for a revoked proxy, so it runs inside a try. */
export function isList(value: unknown): boolean {
  try {
    return Array.isArray(value);
  } catch {
    return false;
  }
}

/** Element i of a caller list: the only readProp call with a computed key. */
export function readIndex(list: unknown, i: number): unknown {
  return readProp(list, String(i));
}

/**
 * Judges a caller list: its length is read once and the cap is applied before any element is
 * read (a proxy over [] may report a length of 1e9).
 */
export function readList(source: unknown, cap: number): ListRead {
  if (!isList(source)) return BAD_LIST;
  const length = readProp(source, 'length');
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) return BAD_LIST;
  const count = Math.min(length, cap);
  return Object.freeze({ kind: 'ok', count, over: length - count } as const);
}

/** Runs a synchronous call of a fallible neighbour. The caught value is never read. */
export function callPort<T>(fn: () => T): PortResult<T> {
  try {
    return { ok: true, value: fn() };
  } catch {
    return { ok: false, value: undefined };
  }
}

/** Counters grow only through this function; an invalid amount leaves the counter alone. */
export function saturatingAdd(current: number, by: number): number {
  if (typeof by !== 'number' || !Number.isSafeInteger(by) || by <= 0) return current;
  if (!Number.isSafeInteger(current) || current < 0) return current;
  const room = 9007199254740991 - current;
  return by >= room ? 9007199254740991 : current + by;
}

export function isId(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length >= 1 && value.length <= AUDIO_CONFIG.MAX_ID_LENGTH
  );
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** A draw: a number in [0, 1). */
export function isUnit(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value < 1;
}

export function isTick(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** A vector of three finite numbers, each read once, as a fresh frozen literal. */
export function readVec3(value: unknown): Vec3Like | null {
  const x = readProp(value, 'x');
  const y = readProp(value, 'y');
  const z = readProp(value, 'z');
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) return null;
  return Object.freeze({ x, y, z });
}

/** Slot of a sound id in the closed list, or -1. A counted loop compares with ===. */
export function soundSlotOf(value: unknown): number {
  for (let i = 0; i < AUDIO_SOUND_IDS.length; i++) {
    if (AUDIO_SOUND_IDS[i] === value) return i;
  }
  return -1;
}

/** The sound in a slot of the closed list, or null. */
export function soundAt(slot: number): SoundId | null {
  return AUDIO_SOUND_IDS[slot] ?? null;
}

/** Priority of a sound (D-AU-13). `own` is true for a cue that comes from the player. */
export function priorityFor(sound: SoundId, own: boolean): Priority {
  switch (sound) {
    case 'player-damage':
    case 'menu-click':
    case 'victory':
    case 'defeat':
      return 3;
    case 'fire-rifle':
    case 'fire-pistol':
    case 'fire-sniper':
      return own ? 2 : 1;
    case 'hit-confirm':
      return 2;
    case 'reload':
    case 'enemy-death':
      return 1;
    case 'footstep':
      return 0;
  }
}
