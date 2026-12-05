// Constants, guard helpers and public types of the actor-view unit (business-logic-model-actor-view
// sections 4.2, 4.3 and 7; security-design-actor-view AM-SDD-AV-4, AM-SDD-AV-5, GT-AV-2).
//
// Every number a test compares lives here. The values are judgement values that no GPU run has
// checked (OI-AV-3). `readProp` and `attempt` are two of the four try sites of the unit (the other
// two are `createActorView` and `prepare` in actor-view.three.ts). They live here, not in a helper
// file, because a non-test helper file in a core directory counts as product code and the
// inventory is pinned at 13 files (ST-AV-14). This file imports nothing from its siblings, so every
// other file may import it.
//
// The frame types are declared here too: both motion files write into them and the three-bound
// adapter reads them, and a type living in actor-scene.ts would close an import cycle.

import type { GameView, SimEvent } from '../round-engine/index';

/**
 * Weapon models of the first-person view: three part boxes at most (listed back to front, farthest
 * from the camera first, because the materials do not depth test), a muzzle and a rest pose.
 */
export interface WeaponPart {
  readonly w: number;
  readonly h: number;
  readonly d: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly shade: number;
}

export interface WeaponModel {
  readonly rest: Readonly<{ x: number; y: number; z: number }>;
  readonly muzzle: Readonly<{ x: number; y: number; z: number }>;
  readonly parts: readonly WeaponPart[];
  /** Kick length in ticks, backwards travel in metres and pitch in degrees (BR-AV-33). */
  readonly kickTicks: number;
  readonly kickBackM: number;
  readonly kickPitchDeg: number;
  /** Copies of WEAPON_TICKS (parity test only): nominal reload and draw length in ticks. */
  readonly reloadTicks: number;
  readonly drawTicks: number;
}

const RIFLE: WeaponModel = Object.freeze({
  rest: Object.freeze({ x: 0.18, y: -0.2, z: -0.45 }),
  muzzle: Object.freeze({ x: 0, y: 0.02, z: -0.48 }),
  parts: Object.freeze([
    Object.freeze({ w: 0.03, h: 0.03, d: 0.3, x: 0, y: 0.02, z: -0.3, shade: 1 }),
    Object.freeze({ w: 0.04, h: 0.12, d: 0.06, x: 0, y: -0.09, z: -0.05, shade: 2 }),
    Object.freeze({ w: 0.06, h: 0.1, d: 0.34, x: 0, y: 0, z: 0, shade: 0 }),
  ]),
  kickTicks: 6,
  kickBackM: 0.06,
  kickPitchDeg: 1.5,
  reloadTicks: 132,
  drawTicks: 30,
});

const PISTOL: WeaponModel = Object.freeze({
  rest: Object.freeze({ x: 0.15, y: -0.17, z: -0.36 }),
  muzzle: Object.freeze({ x: 0, y: 0, z: -0.18 }),
  parts: Object.freeze([
    Object.freeze({ w: 0.045, h: 0.06, d: 0.2, x: 0, y: 0, z: -0.05, shade: 0 }),
    Object.freeze({ w: 0.04, h: 0.1, d: 0.05, x: 0, y: -0.07, z: 0.03, shade: 2 }),
  ]),
  kickTicks: 8,
  kickBackM: 0.04,
  kickPitchDeg: 1.2,
  reloadTicks: 84,
  drawTicks: 18,
});

const SNIPER: WeaponModel = Object.freeze({
  rest: Object.freeze({ x: 0.18, y: -0.21, z: -0.55 }),
  muzzle: Object.freeze({ x: 0, y: 0.01, z: -0.66 }),
  parts: Object.freeze([
    Object.freeze({ w: 0.03, h: 0.03, d: 0.45, x: 0, y: 0.01, z: -0.4, shade: 1 }),
    Object.freeze({ w: 0.06, h: 0.09, d: 0.4, x: 0, y: 0, z: 0, shade: 0 }),
  ]),
  kickTicks: 24,
  kickBackM: 0.08,
  kickPitchDeg: 4,
  reloadTicks: 192,
  drawTicks: 42,
});

export const ACTOR_CONFIG = Object.freeze({
  /** Caps. MAX_BOTS has a parity test against the largest BOT_COUNTS value. */
  MAX_BOTS: 20,
  MAX_EVENTS: 4096,
  PENDING_MAX: 4096,
  MAX_ID_UNITS: 64,
  /** Amends 100,000 (AM-NFR-AV-2): the maps unit limits authored coordinates to 1,000 m. */
  MAX_COORD_M: 1000,
  MAX_ANGLE_DEG: 1000000,
  MAX_TICK: 1000000000,
  COUNTER_SATURATION: 9007199254740991,
  HIT_RING: 16,
  FACING_EPS_SQ: 1e-12,
  BOT_FLASH_POOL: 6,
  BOT_FLASH_MIN: 2,
  PLAYER_FLASH_SLOTS: 4,
  MARK_POOL: 64,
  MARK_MIN: 8,
  PARTICLE_POOL: 96,
  PARTICLE_MIN: 0,
  /** Time, all in simulation ticks. */
  DT_MAX_TICKS: 6,
  ENDED_CAP_TICKS: 120,
  EVENT_WINDOW_TICKS: 8,
  ENDED_DEFAULT_ADD: 1,
  PRESENTATION_TICKS_PER_MS: 0.06,
  FLASH_CAP_AGE_TICKS: 12,
  /** Flash. */
  FLASH_TICKS: 3,
  FLASH_SIZE_M: 0.08,
  FLASH_SIZE_RM_M: 0.04,
  FLASH_SCALE_MIN: 0.85,
  FLASH_SCALE_MAX: 1.15,
  RM_BOT_FLASH_GAP_TICKS: 20,
  /** Marks. */
  MARK_SIZE_M: 0.12,
  MARK_OFFSET_M: 0.012,
  NORMAL_LEN_MIN: 0.9,
  NORMAL_LEN_MAX: 1.1,
  TEXTURE_EDGE: 32,
  /** Particles. */
  PARTICLE_LIFE_MIN: 18,
  PARTICLE_LIFE_MAX: 36,
  PARTICLE_SIZE_MIN: 0.03,
  PARTICLE_SIZE_MAX: 0.07,
  PARTICLE_GRAVITY: 0.0027,
  DUST_COUNT: 4,
  SPARK_COUNT: 3,
  DEATH_DUST_COUNT: 6,
  DEATH_RING_M: 0.3,
  SPARK_HEAD_Y: 1.55,
  SPARK_CHEST_Y: 0.9,
  /** Bot rig. */
  BODY_RADIUS: 0.32,
  BODY_HEIGHT: 1.33,
  HEAD_Y: 1.55,
  HEAD_RADIUS: 0.22,
  GUN_SIZE: Object.freeze({ x: 0.06, y: 0.08, z: 0.45 }),
  GUN_POS: Object.freeze({ x: 0.22, y: 1.05, z: -0.3 }),
  MUZZLE: Object.freeze({ x: 0.22, y: 1.05, z: -0.58 }),
  SHADES: 4,
  ROTATION_ORDER: 'YXZ',
  /** Bot motion. */
  WALK_MIN_M_PER_TICK: 0.01,
  STRIDE_M: 1.6,
  BOB_M: 0.03,
  ROLL_DEG: 3,
  ENGAGE_BLEND_TICKS: 8,
  CARRY_PITCH_DEG: -35,
  FALL_TICKS: 36,
  FALL_TICKS_RM: 1,
  FALL_DEG: 90,
  CORPSE_TICKS: 300,
  /** First-person weapon. */
  DRAW_DROP_M: 0.3,
  RELOAD_DIP_M: 0.14,
  RELOAD_PITCH_DEG: 35,
  RELOAD_ROLL_DEG: 15,
  KICK_RM_SCALE: 0.25,
  TWITCH_M: 0.01,
  TWITCH_TICKS: 4,
  MIN_NEAR_CLEARANCE_M: 0.1,
  BOB_X_M: 0.006,
  BOB_Y_M: 0.01,
  BOB_DECAY_TICKS: 6,
  BOB_MIN_M_PER_TICK: 0.02,
  TICK_RATE: 60,
  /** Hash salts (jitter is a pure function of shot id, index and salt). */
  SALT_MARK: 1,
  SALT_FLASH_SCALE: 2,
  SALT_FLASH_SPIN: 3,
  SALT_PARTICLE: 4,
  /** Weapon models by code: 0 assault-rifle, 1 pistol, 2 sniper. */
  WEAPONS: Object.freeze([RIFLE, PISTOL, SNIPER]),
});

/** Mutable counters. Every field changes only through `bump` (ST-AV-17). */
export interface ActorCounters {
  framesApplied: number;
  framesSkipped: number;
  resets: number;
  eventsApplied: number;
  eventsIgnored: number;
  eventsFuture: number;
  eventsStale: number;
  eventsDropped: number;
  eventsOverCap: number;
  eventsUnbound: number;
  marksIgnored: number;
  marksSuppressed: number;
  botsOverCap: number;
  botsUnusable: number;
  idsUnusable: number;
  rosterDuplicates: number;
  disposeFaults: number;
}

/** The pinned stats record: 17 counters and 3 live counts, 20 numbers in all (AM-SDD-AV-5). */
export interface ActorStats extends ActorCounters {
  readonly marksLive: number;
  readonly flashesLive: number;
  readonly particlesLive: number;
}

export interface ActorQualityInput {
  readonly effectDensity: number;
  readonly advancedEffects: boolean;
}

export interface ActorAssetsLike {
  readonly mapId: string;
}

export interface ActorViewOptions {
  readonly reducedMotion?: boolean;
}

/** The unit's public object (business-logic-model-actor-view section 4.2). */
export interface ActorView {
  onEvents(events: readonly SimEvent[]): void;
  sync(prev: GameView, curr: GameView, alpha: number, presentationDtMs?: number): void;
  reset(): void;
  applyQuality(profile: ActorQualityInput): void;
  setReducedMotion(on: boolean): void;
  prepare(compile: () => void): void;
  stats(): ActorStats;
  dispose(): void;
}

/** One rig of the frame. All numbers are finite by construction (SEC-AV-04). */
export interface BotFrame {
  visible: boolean;
  x: number;
  /** Feet height including the fall lift. */
  y: number;
  z: number;
  yawRad: number;
  fallRad: number;
  bobM: number;
  rollRad: number;
  gunPitchRad: number;
  shade: number;
}

export interface FlashFrame {
  visible: boolean;
  scale: number;
  spinRad: number;
}

export interface ViewModelFrame {
  visible: boolean;
  /** 0 to 2. */
  slot: number;
  x: number;
  y: number;
  z: number;
  pitchRad: number;
  rollRad: number;
  flash: FlashFrame;
}

export interface BotFlashFrame {
  visible: boolean;
  x: number;
  y: number;
  z: number;
  scale: number;
  spinRad: number;
}

export interface MarksFrame {
  /** 64 x 16 floats, oldest first, valid for the first `count` marks. */
  readonly matrices: Float32Array;
  count: number;
  /** Saturating; rises whenever the marks change (AM-NFR-AV-4). */
  version: number;
}

export interface ParticlesFrame {
  /** 96 x 16 floats and 96 x 3 colours, valid for the first `count` particles. */
  readonly matrices: Float32Array;
  readonly colors: Float32Array;
  count: number;
}

export interface ActorFrame {
  /** Saturating sequence number; the adapter confirms it after a successful apply. */
  seq: number;
  readonly bots: BotFrame[];
  readonly viewModel: ViewModelFrame;
  readonly botFlashes: BotFlashFrame[];
  readonly camera: { yawRad: number; pitchRad: number };
  readonly marks: MarksFrame;
  readonly particles: ParticlesFrame;
}

/**
 * The value of a property of an object, or undefined. Only objects are read (a function, a string
 * or a number gives undefined). A getter that throws, a revoked proxy and a throwing trap give
 * undefined. A getter is invoked once and an inherited value is returned, which is the point:
 * views are class instances and the real GameView fields are prototype members. `key` is a string
 * literal at every call site except inside `readAt` (ST-AV-16).
 */
export function readProp(source: unknown, key: string): unknown {
  if (typeof source !== 'object' || source === null) return undefined;
  try {
    return Reflect.get(source, key);
  } catch {
    return undefined;
  }
}

/** The element of a list-like at a counted index, through readProp. */
export function readAt(list: unknown, index: number): unknown {
  return readProp(list, String(index));
}

/** The length of a list-like when it is a non-negative integer, else -1. Never Array.isArray. */
export function lengthOf(list: unknown): number {
  const n = readProp(list, 'length');
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : -1;
}

/** Runs a function and reports whether it returned. Never throws. Used for cleanup steps. */
export function attempt(fn: () => void): boolean {
  try {
    fn();
    return true;
  } catch {
    return false;
  }
}

/** Saturating counter step (AM-SDD-AV-5). A non-positive or non-finite amount adds nothing. */
export function bump(current: number, amount: number = 1): number {
  if (!(amount > 0) || !(amount <= ACTOR_CONFIG.COUNTER_SATURATION)) return current;
  const room = ACTOR_CONFIG.COUNTER_SATURATION - current;
  return amount >= room ? ACTOR_CONFIG.COUNTER_SATURATION : current + amount;
}

/** Math.max and Math.min only: callers pass finite operands (NaN propagates through both). */
export function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 1 - (1 - t)^3 for t in [0, 1]. */
export function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

/** A pool size: max(min, round(base x density)). Density is a finite value in [0, 1]. */
export function capFor(base: number, density: number, min: number): number {
  return Math.max(min, Math.round(base * density));
}

/** Typed-array read that fits noUncheckedIndexedAccess. Index is a counted loop value. */
export function at64(array: Float64Array, index: number): number {
  return array[index] ?? 0;
}

/** Radians per degree and degrees per radian, written once. */
export const RAD_PER_DEG: number = Math.PI / 180;
export const DEG_PER_RAD: number = 180 / Math.PI;
