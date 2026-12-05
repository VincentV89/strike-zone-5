// The read side of the player: playerView (rules BR-PL-57, BR-PL-63, BR-PL-88; decision D-PL-25;
// amendment AM-PL-5; gate GT-PL-11).
//
// playerView is pure. It returns a fresh snapshot frozen at depth two and never a reference to a
// mutable object, so renderer, hud, actor-view, hud-extra and bot-ai cannot change the player
// (they read only this view; round-engine keeps the previous view if it interpolates, the player
// keeps no history). Angles are degrees. The direction includes the recoil offset. The vertical FOV
// is the scope FOV of the active weapon while it is scoped, else the base FOV from settings.

import type { Vec3 } from '../sim-core/index';
import { activeWeapon } from '../weapons/index';
import type { Slot, WeaponId, WeaponPhase, WeaponState } from '../weapons/index';
import { directionFromAngles, viewPitch } from './orientation';
import { PLAYER_CONFIG } from './player-config';
import type { PlayerState } from './player-state';

export interface WeaponView {
  readonly id: WeaponId;
  readonly magazine: number;
  readonly reserve: number;
  readonly phase: WeaponPhase;
  readonly scoped: boolean;
}

export interface PlayerView {
  readonly id: 'player';
  readonly pos: Vec3;
  readonly eye: Vec3;
  readonly velocity: Vec3;
  readonly yawDeg: number;
  /** View pitch: mouse pitch plus recoil, clamped to [-89, 89]. */
  readonly pitchDeg: number;
  readonly recoilDeg: number;
  /** Unit view direction (includes recoil). */
  readonly dir: Vec3;
  /** Vertical FOV in degrees: the scope value while scoped, else the settings value. */
  readonly fovDeg: number;
  readonly scoped: boolean;
  readonly crouched: boolean;
  readonly grounded: boolean;
  readonly capsuleHeight: number;
  readonly health: number;
  readonly armor: number;
  readonly alive: boolean;
  readonly activeSlot: Slot;
  /** Slot 1, 2, 3 in order. Frozen copies, never the live weapon states. */
  readonly weapons: readonly [WeaponView, WeaponView, WeaponView];
}

function weaponView(w: WeaponState): WeaponView {
  return Object.freeze({
    id: w.spec.id,
    magazine: w.magazine,
    reserve: w.reserve,
    phase: w.phase,
    scoped: w.scoped,
  });
}

function copyVec(v: Vec3): Vec3 {
  return Object.freeze({ x: v.x, y: v.y, z: v.z });
}

export function playerView(p: PlayerState): PlayerView {
  const active = activeWeapon(p.loadout);
  const pitch = viewPitch(p.pitchDeg, p.recoilDeg);
  const scopeFov = active.spec.scopeFovDeg;
  return Object.freeze({
    id: p.id,
    pos: copyVec(p.pos),
    eye: Object.freeze({
      x: p.pos.x,
      y: p.pos.y + p.capsuleHeight - PLAYER_CONFIG.EYE_BELOW_TOP,
      z: p.pos.z,
    }),
    velocity: copyVec(p.vel),
    yawDeg: p.yawDeg,
    pitchDeg: pitch,
    recoilDeg: p.recoilDeg,
    dir: Object.freeze(directionFromAngles(p.yawDeg, pitch)),
    fovDeg: scopeFov !== null && active.scoped ? scopeFov : p.baseFovDeg,
    scoped: scopeFov !== null && active.scoped,
    crouched: p.capsuleHeight < PLAYER_CONFIG.STAND_HEIGHT,
    grounded: p.grounded,
    capsuleHeight: p.capsuleHeight,
    health: p.health,
    armor: p.armor,
    alive: p.alive,
    activeSlot: p.loadout.activeSlot,
    weapons: Object.freeze([
      weaponView(p.loadout.weapons[0]),
      weaponView(p.loadout.weapons[1]),
      weaponView(p.loadout.weapons[2]),
    ] as const),
  });
}
