// Weapon numbers and the shared helper block of the weapons directory (rules BR-WC-01 to BR-WC-05;
// decisions SDD-WC-1, SDD-WC-2, SDD-WC-16; amendment AM-SDD-WC-8).
//
// WEAPON_SPECS is the only place weapon numbers live (RD-5). Head damage is never stored: it is
// the body damage times HEAD_MULTIPLIER in the combat directory. Every duration is converted to
// whole ticks once, here, with secondsToTicks, and the tick tables are frozen at every level.
//
// The marked block below is the only place in this directory that throws or catches. The same
// text sits in combat/combat-config.ts and a test compares the two copies. The block is exported
// for the sibling files and never from the barrel.

import { InvariantError, secondsToTicks } from '../sim-core/index';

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

export type WeaponId = 'assault-rifle' | 'pistol' | 'sniper';
export type Slot = 1 | 2 | 3;
export type FireMode = 'automatic' | 'semi';

export interface WeaponSpec {
  readonly id: WeaponId;
  readonly fireMode: FireMode;
  readonly bodyDamage: number;
  readonly fireIntervalSec: number;
  readonly magazineSize: number;
  readonly reserveAmmo: number;
  readonly reloadSec: number;
  readonly drawSec: number;
  readonly baseSpreadDeg: number;
  readonly scopedSpreadDeg: number | null;
  readonly spreadGrowthDeg: number;
  readonly spreadCapDeg: number;
  readonly recoilKickDeg: number;
  readonly recoilRecoverDegPerSec: number;
  readonly scopeFovDeg: number | null;
  readonly noiseRadius: number;
}

export interface WeaponTicks {
  readonly fireIntervalTicks: number;
  readonly reloadTicks: number;
  readonly drawTicks: number;
}

export const WEAPON_IDS: readonly WeaponId[] = Object.freeze([
  'assault-rifle',
  'pistol',
  'sniper',
] as const);

// Slot 1 rifle, slot 2 pistol, slot 3 sniper (RD-1).
export const SLOT_WEAPON_IDS: readonly [WeaponId, WeaponId, WeaponId] = Object.freeze([
  'assault-rifle',
  'pistol',
  'sniper',
] as const);

export const WEAPON_SPECS: Readonly<Record<WeaponId, WeaponSpec>> = Object.freeze({
  'assault-rifle': Object.freeze({
    id: 'assault-rifle',
    fireMode: 'automatic',
    bodyDamage: 22,
    fireIntervalSec: 0.1,
    magazineSize: 30,
    reserveAmmo: 90,
    reloadSec: 2.2,
    drawSec: 0.5,
    baseSpreadDeg: 1.0,
    scopedSpreadDeg: null,
    spreadGrowthDeg: 0.25,
    spreadCapDeg: 3.0,
    recoilKickDeg: 0.8,
    recoilRecoverDegPerSec: 6,
    scopeFovDeg: null,
    noiseRadius: 35,
  }),
  pistol: Object.freeze({
    id: 'pistol',
    fireMode: 'semi',
    bodyDamage: 18,
    fireIntervalSec: 0.25,
    magazineSize: 15,
    reserveAmmo: 60,
    reloadSec: 1.4,
    drawSec: 0.3,
    baseSpreadDeg: 0.5,
    scopedSpreadDeg: null,
    spreadGrowthDeg: 0.4,
    spreadCapDeg: 2.0,
    recoilKickDeg: 0.5,
    recoilRecoverDegPerSec: 8,
    scopeFovDeg: null,
    noiseRadius: 35,
  }),
  sniper: Object.freeze({
    id: 'sniper',
    fireMode: 'semi',
    bodyDamage: 90,
    fireIntervalSec: 1.5,
    magazineSize: 5,
    reserveAmmo: 20,
    reloadSec: 3.2,
    drawSec: 0.7,
    baseSpreadDeg: 4.0,
    scopedSpreadDeg: 0.1,
    spreadGrowthDeg: 0,
    spreadCapDeg: 4.0,
    recoilKickDeg: 3.5,
    recoilRecoverDegPerSec: 4,
    scopeFovDeg: 20,
    noiseRadius: 35,
  }),
});

// Derived once with secondsToTicks: interval 6, 15, 90; reload 132, 84, 192; draw 30, 18, 42.
export const WEAPON_TICKS: Readonly<Record<WeaponId, WeaponTicks>> = Object.freeze({
  'assault-rifle': Object.freeze({
    fireIntervalTicks: secondsToTicks(WEAPON_SPECS['assault-rifle'].fireIntervalSec),
    reloadTicks: secondsToTicks(WEAPON_SPECS['assault-rifle'].reloadSec),
    drawTicks: secondsToTicks(WEAPON_SPECS['assault-rifle'].drawSec),
  }),
  pistol: Object.freeze({
    fireIntervalTicks: secondsToTicks(WEAPON_SPECS.pistol.fireIntervalSec),
    reloadTicks: secondsToTicks(WEAPON_SPECS.pistol.reloadSec),
    drawTicks: secondsToTicks(WEAPON_SPECS.pistol.drawSec),
  }),
  sniper: Object.freeze({
    fireIntervalTicks: secondsToTicks(WEAPON_SPECS.sniper.fireIntervalSec),
    reloadTicks: secondsToTicks(WEAPON_SPECS.sniper.reloadSec),
    drawTicks: secondsToTicks(WEAPON_SPECS.sniper.drawSec),
  }),
});

// Spread growth resets after 0.3 s without a shot (18 ticks) and on every switch-in.
export const SPREAD_RESET_TICKS: number = secondsToTicks(0.3);

const MIN_AIM_LENGTH = 1e-9;

// Judgement constants (open items OI-WC-3, SDD-WC-6). MAX_COORDINATE is a copy of
// COLLISION_CONFIG.MAX_COORDINATE: this directory may import sim-core only, and a test in the
// combat directory asserts that the two numbers are equal (AM-SDD-WC-8).
export const WEAPON_CONFIG = Object.freeze({
  /** Candidate pairs drawn per spread sample: 32 draws on every path. */
  SPREAD_SAMPLE_PAIRS: 16,
  /** Aim axes with a vertical component below this use the Y axis as the reference. */
  SPREAD_BASIS_Y_LIMIT: 0.99,
  MIN_AIM_LENGTH,
  MIN_AIM_LENGTH_SQ: MIN_AIM_LENGTH * MIN_AIM_LENGTH,
  /** Half-angle cap for sampleSpread (degrees). */
  MAX_SPREAD_HALF_ANGLE_DEG: 90,
  /** Tolerance of a unit-length check. */
  UNIT_TOLERANCE: 1e-6,
  MAX_COORDINATE: 100000,
} as const);

// Closed-vocabulary lookups by switch, never by indexing a table with a caller value.
export function specFor(id: WeaponId): WeaponSpec {
  switch (id) {
    case 'assault-rifle':
      return WEAPON_SPECS['assault-rifle'];
    case 'pistol':
      return WEAPON_SPECS.pistol;
    case 'sniper':
      return WEAPON_SPECS.sniper;
    default:
      return fail('createWeapon: unknown weapon id');
  }
}

export function ticksFor(id: WeaponId): WeaponTicks {
  switch (id) {
    case 'assault-rifle':
      return WEAPON_TICKS['assault-rifle'];
    case 'pistol':
      return WEAPON_TICKS.pistol;
    case 'sniper':
      return WEAPON_TICKS.sniper;
    default:
      return fail('weapon ticks: unknown weapon id');
  }
}
