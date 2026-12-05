// Weapon state machine (rules BR-WC-10 to BR-WC-27, BR-WC-53, BR-WC-54; decisions D-WC-1, D-WC-2,
// D-WC-11, D-WC-13, D-WC-14, D-WC-24; SDD-WC-3, 4, 6, 7, 15; amendment AM-WC-2).
//
// One stepWeapon call is one tick of 1/60 s. Counters count down at the END of a step and a phase
// whose counter is 0 resolves at the START of the next step, so a duration of T ticks spans
// exactly T ticks. Input during cooldown, draw or reload is dropped, never buffered.
//
// Atomicity (AM-SDD-WC-2): stepWeapon works on a private copy of the eight mutable fields and
// writes them back in one block after the last call that can throw (the Rng draws and the shot id
// provider). A throw from either leaves the weapon exactly as it was before the call.
//
// WeaponState is exported read-only. The unit writes it through the unexported mutable alias
// MutableWeaponState, which loadout.ts also uses.

import type { Rng, SimEvent, Vec3 } from '../sim-core/index';
import { length, normalize } from '../sim-core/index';
import {
  SPREAD_RESET_TICKS,
  WEAPON_CONFIG,
  fail,
  isBoundedNumber,
  readProp,
  specFor,
  ticksFor,
} from './weapon-specs';
import type { WeaponId, WeaponSpec, WeaponTicks } from './weapon-specs';
import { sampleSpread, spreadDeg } from './spread';

export type WeaponPhase = 'ready' | 'drawing' | 'reloading';
export type WeaponEventKind = Extract<SimEvent, { type: 'WeaponEvent' }>['kind'];

/** Written only by functions of this unit. Consumers read magazine, reserve, phase and scoped. */
export interface WeaponState {
  readonly spec: WeaponSpec;
  readonly magazine: number;
  readonly reserve: number;
  readonly phase: WeaponPhase;
  readonly phaseTicks: number;
  readonly cooldownTicks: number;
  readonly scoped: boolean;
  readonly burstShots: number;
  readonly idleTicks: number;
}

/** Unexported in the barrel. The one writable view of a WeaponState. */
export interface MutableWeaponState {
  spec: WeaponSpec;
  magazine: number;
  reserve: number;
  phase: WeaponPhase;
  phaseTicks: number;
  cooldownTicks: number;
  scoped: boolean;
  burstShots: number;
  idleTicks: number;
}

export interface WeaponCommand {
  readonly triggerHeld: boolean;
  readonly triggerPressed: boolean;
  readonly reload: boolean;
  readonly scope: boolean;
  readonly aimOrigin: Vec3;
  readonly aimDir: Vec3;
}

export interface ShotRequest {
  readonly shotId: number;
  readonly weaponId: WeaponId;
  /** A copy of aimOrigin: an eye or muzzle point above the floor. */
  readonly origin: Vec3;
  /** Unit length, already spread. */
  readonly dir: Vec3;
  /** Body damage before the zone multiplier and before armor. */
  readonly bodyDamage: number;
  readonly noiseRadius: number;
  /** Half-angle in degrees used for this shot. */
  readonly spreadDeg: number;
}

export interface WeaponStep {
  readonly shots: readonly ShotRequest[];
  readonly events: readonly WeaponEventKind[];
  /** Camera pitch kick of this tick in degrees: the spec value on a shot tick, else 0. */
  readonly recoilKickDeg: number;
  readonly scoped: boolean;
}

interface Aim {
  readonly origin: Vec3;
  readonly dir: Vec3;
}

/**
 * A full magazine, the spec reserve (or opts.reserve when it is a non-negative safe integer),
 * phase ready, cooldown 0, not scoped. Throws InvariantError for an unknown weapon id.
 * Mutated in place by this unit only. Never freeze, seal or replace; copy fields for a view.
 */
export function createWeapon(id: WeaponId, opts?: { readonly reserve?: number }): WeaponState {
  const spec = specFor(id);
  const requested = readProp(opts, 'reserve');
  const reserve =
    typeof requested === 'number' && Number.isSafeInteger(requested) && requested >= 0
      ? requested
      : spec.reserveAmmo;
  const state: MutableWeaponState = {
    spec,
    magazine: spec.magazineSize,
    reserve,
    phase: 'ready',
    phaseTicks: 0,
    cooldownTicks: 0,
    scoped: false,
    burstShots: 0,
    idleTicks: SPREAD_RESET_TICKS,
  };
  return state;
}

function numberOrNaN(value: unknown): number {
  return typeof value === 'number' ? value : NaN;
}

// The only reader of aimOrigin and aimDir. Each vector and each component is read once. The
// squared length is computed only after the six bound checks, so it cannot be NaN or overflow.
function readAim(cmd: unknown): Aim | null {
  const o = readProp(cmd, 'aimOrigin');
  const d = readProp(cmd, 'aimDir');
  const ox = numberOrNaN(readProp(o, 'x'));
  const oy = numberOrNaN(readProp(o, 'y'));
  const oz = numberOrNaN(readProp(o, 'z'));
  const dx = numberOrNaN(readProp(d, 'x'));
  const dy = numberOrNaN(readProp(d, 'y'));
  const dz = numberOrNaN(readProp(d, 'z'));
  const max = WEAPON_CONFIG.MAX_COORDINATE;
  const bounded =
    isBoundedNumber(ox, max) &&
    isBoundedNumber(oy, max) &&
    isBoundedNumber(oz, max) &&
    isBoundedNumber(dx, max) &&
    isBoundedNumber(dy, max) &&
    isBoundedNumber(dz, max);
  if (!bounded) return null;
  if (!(dx * dx + dy * dy + dz * dz > WEAPON_CONFIG.MIN_AIM_LENGTH_SQ)) return null;
  const dir = normalize({ x: dx, y: dy, z: dz });
  if (!(Math.abs(length(dir) - 1) <= WEAPON_CONFIG.UNIT_TOLERANCE)) return null;
  return { origin: { x: ox, y: oy, z: oz }, dir };
}

// Phase resolution at the start of a step: a counter at 0 ends the phase. A finished reload moves
// min(room, reserve) rounds.
function finishPhase(s: MutableWeaponState, events: WeaponEventKind[]): void {
  if (s.phase === 'ready' || s.phaseTicks !== 0) return;
  if (s.phase === 'reloading') {
    const moved = Math.min(s.spec.magazineSize - s.magazine, s.reserve);
    s.magazine += moved;
    s.reserve -= moved;
    events.push('reload-end');
  }
  s.phase = 'ready';
}

function startReload(s: MutableWeaponState, ticks: WeaponTicks, events: WeaponEventKind[]): void {
  s.phase = 'reloading';
  s.phaseTicks = ticks.reloadTicks;
  events.push('reload-start');
}

// Draws the spread (32 numbers) and the shot id, then updates the local copy. The copy is changed
// only after the shot id has been checked, so a failure leaves nothing half done.
function fire(
  s: MutableWeaponState,
  aim: Aim,
  rng: Rng,
  nextShotId: () => number,
): ShotRequest {
  const spec = s.spec;
  const burstBefore = s.idleTicks >= SPREAD_RESET_TICKS ? 0 : s.burstShots;
  const spread = spreadDeg(spec, burstBefore, s.scoped);
  const dir = sampleSpread(aim.dir, spread, rng);
  const id: unknown = nextShotId();
  if (!(typeof id === 'number' && Number.isSafeInteger(id) && id >= 0)) {
    fail('stepWeapon: nextShotId returned an unusable value');
  }
  s.magazine -= 1;
  s.cooldownTicks = ticksFor(spec.id).fireIntervalTicks;
  s.burstShots = burstBefore + 1;
  s.idleTicks = 0;
  return Object.freeze({
    // id + 0 turns a provider's -0 into +0.
    shotId: id + 0,
    weaponId: spec.id,
    origin: Object.freeze({ x: aim.origin.x, y: aim.origin.y, z: aim.origin.z }),
    dir: Object.freeze({ x: dir.x, y: dir.y, z: dir.z }),
    bodyDamage: spec.bodyDamage,
    noiseRadius: spec.noiseRadius,
    spreadDeg: spread,
  });
}

/**
 * One tick. nextShotId is called once per shot and never otherwise. Never throws for any cmd. It
 * throws InvariantError when nextShotId returns an unusable value (the weapon is then unchanged),
 * and exceptions of the Rng or of nextShotId propagate (the weapon is unchanged then too).
 */
export function stepWeapon(
  w: WeaponState,
  cmd: WeaponCommand,
  rng: Rng,
  nextShotId: () => number,
): WeaponStep {
  // The command is read once per call (SDD-WC-7). A semi weapon needs the press edge.
  const pressed = readProp(cmd, 'triggerPressed') === true;
  const held = readProp(cmd, 'triggerHeld') === true || pressed;
  const reloadIn = readProp(cmd, 'reload') === true;
  const scopeIn = readProp(cmd, 'scope') === true;

  const m: MutableWeaponState = w;
  const spec = m.spec;
  const ticks = ticksFor(spec.id);
  const s: MutableWeaponState = {
    spec,
    magazine: m.magazine,
    reserve: m.reserve,
    phase: m.phase,
    phaseTicks: m.phaseTicks,
    cooldownTicks: m.cooldownTicks,
    scoped: m.scoped,
    burstShots: m.burstShots,
    idleTicks: m.idleTicks,
  };
  const events: WeaponEventKind[] = [];
  const shots: ShotRequest[] = [];
  let kick = 0;

  finishPhase(s, events);
  s.scoped = spec.scopeFovDeg !== null && scopeIn;
  if (reloadIn && s.phase === 'ready' && s.magazine < spec.magazineSize && s.reserve > 0) {
    startReload(s, ticks, events);
  }

  const want = spec.fireMode === 'automatic' ? held : pressed;
  if (want && s.phase === 'ready') {
    if (s.magazine > 0) {
      // The aim is read only on a tick on which a shot is possible.
      const aim = s.cooldownTicks === 0 ? readAim(cmd) : null;
      if (aim !== null) {
        shots.push(fire(s, aim, rng, nextShotId));
        kick = spec.recoilKickDeg;
      }
    } else if (s.reserve > 0) {
      startReload(s, ticks, events);
    } else if (pressed) {
      events.push('empty');
    }
  }

  s.cooldownTicks = Math.max(0, s.cooldownTicks - 1);
  if (s.phaseTicks > 0) s.phaseTicks -= 1;
  s.idleTicks = Math.min(s.idleTicks + 1, SPREAD_RESET_TICKS);

  // Commit: the only writes to the caller's state in this function.
  m.phase = s.phase;
  m.phaseTicks = s.phaseTicks;
  m.cooldownTicks = s.cooldownTicks;
  m.scoped = s.scoped;
  m.magazine = s.magazine;
  m.reserve = s.reserve;
  m.burstShots = s.burstShots;
  m.idleTicks = s.idleTicks;

  return Object.freeze({
    shots: Object.freeze(shots),
    events: Object.freeze(events),
    recoilKickDeg: kick,
    scoped: s.scoped,
  });
}
