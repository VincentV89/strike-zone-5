// Tunable numbers and the helper block of the player directory (decision RD-10; SDD-PL-5, SDD-PL-6,
// SDD-PL-16; SD-PL-15; amendments AM-NFR-PL-7, AM-NFR-PL-10, AM-SDD-PL-4, AM-SDD-PL-7).
//
// PLAYER_CONFIG is the one place where the unit's numbers live, and tests import it, so a retune
// breaks no test. Values the requirements do not give are judgement constants (open item OI-PL-7
// and OI-SDD-PL-5); no run has checked them. The collision limits are read from COLLISION_CONFIG
// and never copied (the player may import world-collision, unlike weapons).
//
// The marked block below is the only place in this directory that throws or catches. It is a
// single copy: no other directory holds the same text, so there is no text-identity test.
// Module load builds frozen constants only, so importing this file cannot throw (FM-PL-10).

import { DT, InvariantError, secondsToTicks } from '../sim-core/index';
import { SETTINGS_SCHEMA } from '../settings/index';
import { COLLISION_CONFIG } from '../world-collision/index';

// >>> helper block begin
export function fail(message: string): never {
  throw new InvariantError(message);
}

// Plain property read of a first-party value object inside one try. Never throws: a getter that
// throws, a revoked proxy or a primitive gives undefined. The key is always a string literal at
// the call site and the result is used only after a typeof check outside the try.
export function readProp(source: unknown, key: string): unknown {
  if (typeof source !== 'object' || source === null) return undefined;
  try {
    return Reflect.get(source, key);
  } catch {
    return undefined;
  }
}

// Accept form. NaN, Infinity, strings, null, booleans and boxed numbers are all false.
export function isBoundedNumber(n: unknown, limit: number): n is number {
  return typeof n === 'number' && n >= -limit && n <= limit;
}
// <<< helper block end

const WALK_SPEED = 5.0;
const SPRINT_SPEED = 7.5;
const CROUCH_SPEED = 2.5;
const GRAVITY = 20;
const JUMP_PEAK_M = 1.0;
const RAMP_SEC = 0.15;

export const PLAYER_CONFIG = Object.freeze({
  ENTITY_ID: 'player',
  /** Metres per second (RD-10). */
  WALK_SPEED,
  SPRINT_SPEED,
  CROUCH_SPEED,
  /** The linear ramp to the class speed: 0.15 s, nine ticks. */
  RAMP_SEC,
  RAMP_TICKS: secondsToTicks(RAMP_SEC),
  /** m/s2 (RD-10). */
  GRAVITY,
  JUMP_PEAK_M,
  /** Exact IEEE square root, identical on every engine (SD-PL-13). */
  JUMP_SPEED: Math.sqrt(2 * GRAVITY * JUMP_PEAK_M),
  RADIUS: 0.35,
  STAND_HEIGHT: 1.8,
  CROUCH_HEIGHT: 1.2,
  /** Eye height is the capsule height minus this (1.65 standing, 1.05 crouched). */
  EYE_BELOW_TOP: 0.15,
  STANCE_TICKS: secondsToTicks(RAMP_SEC),
  /** Snap tolerance for ramps and capsule heights. Judgement. */
  SNAP_EPS: 1e-9,
  PITCH_LIMIT_DEG: 89,
  /** Degrees per count at sensitivity 1.0. Judgement (OI-PL-1): the story gives no number. */
  LOOK_DEG_PER_COUNT: 0.1,
  /** Counts per tick. Judgement. */
  LOOK_DELTA_LIMIT: 10000,
  START_HEALTH: 100,
  START_ARMOR: 100,
  /** Judgement (OI-PL-7). */
  MAX_RECOIL_DEG: 15,
  /** Metres per footstep. Judgement (OI-PL-7). */
  STRIDE_M: 2.0,
  /** Valid for a vertical FOV up to 100 degrees and an aspect up to 2.4 (SD-PL-14). */
  CAMERA_NEAR_MAX_M: 0.08,
  /** 21:9 ultrawide. Judgement. */
  CAMERA_MAX_ASPECT: 2.4,
  /** Metres, inclusive (AM-NFR-PL-2). Judgement. */
  SPAWN_MAX_COORDINATE: 10000,
  /** The most a tick can add to the stride: SPRINT_SPEED * DT (AM-NFR-PL-3). */
  STRIDE_STEP_CAP_M: SPRINT_SPEED * DT,
  MAX_WEAPON_EVENTS_PER_STEP: 2,
  MAX_EVENTS_PER_TICK: 4,
  /** Read from world-collision, not copied. */
  STEP_HEIGHT: COLLISION_CONFIG.STEP_HEIGHT,
  MAX_COORDINATE: COLLISION_CONFIG.MAX_COORDINATE,
} as const);

function clampSetting(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

/**
 * The two settings the unit uses, each key read once. A value that is not a finite number gives the
 * default (an infinity is not clamped to the bound); a finite value is clamped to the schema range
 * and not snapped. The frozen schema is a module constant and is read by plain access.
 */
export function readSettings(settings: unknown): {
  readonly sensitivity: number;
  readonly fovDeg: number;
} {
  const sensitivity = readProp(settings, 'mouseSensitivity');
  const fieldOfView = readProp(settings, 'fieldOfView');
  const s = SETTINGS_SCHEMA.mouseSensitivity;
  const f = SETTINGS_SCHEMA.fieldOfView;
  return {
    sensitivity: clampSetting(sensitivity, s.min, s.max, s.default),
    fovDeg: clampSetting(fieldOfView, f.min, f.max, f.default),
  };
}
