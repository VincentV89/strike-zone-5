// The player root: PlayerState, SpawnLike, createPlayer and applyPlayerSettings (rules BR-PL-50,
// BR-PL-70, BR-PL-71, BR-PL-79, BR-PL-85, BR-PL-89; decisions D-PL-20, D-PL-21, D-PL-25; SDD-PL-10,
// SDD-PL-11; gates GT-PL-1, GT-PL-12).
//
// PlayerState is one mutable aggregate, created per round and dropped at the end of the round.
// There is no reset method: round-engine builds a new root and nothing of the old round survives,
// because no module state exists. The root is a class instance with plain own data fields and
// PROTOTYPE methods, so two fresh players are deeply equal (closures and #private fields would
// break toEqual and the restart test) and combat can read the DamageTarget fields by plain access.
// The exported type is read-only; the unit writes through the unexported MutablePlayer alias.
// The combat import is type-only, so no cycle exists between the two L2 units.

import type { DamageTarget, HitVolumes } from '../combat/index';
import type { Vec3 } from '../sim-core/index';
import { createLoadout } from '../weapons/index';
import type { Loadout } from '../weapons/index';
import type { Settings } from '../settings/index';
import { yawFromFacing } from './orientation';
import { PLAYER_CONFIG, fail, isBoundedNumber, readProp, readSettings } from './player-config';
import { applyDamageTo, buildVolumes } from './vitals';

/** Structural copy of the maps SpawnPoint fields the player needs (no edge to maps). */
export interface SpawnLike {
  /** Feet centre on a floor top. */
  readonly pos: Vec3;
  /** Horizontal unit vector. */
  readonly facing: Vec3;
}

export interface PlayerState extends DamageTarget {
  readonly id: 'player';
  readonly kind: 'player';
  readonly health: number;
  readonly armor: number;
  readonly alive: boolean;
  /** Feet centre. */
  readonly pos: Vec3;
  readonly vel: Vec3;
  readonly grounded: boolean;
  /** Degrees in [-180, 180). Yaw 0 faces -Z; positive turns left. */
  readonly yawDeg: number;
  /** Degrees in [-89, 89]. Positive looks up. The mouse-set pitch, without recoil. */
  readonly pitchDeg: number;
  /** Degrees in [0, MAX_RECOIL_DEG], added to the view pitch. */
  readonly recoilDeg: number;
  /** Metres in [1.2, 1.8]. The eye is 0.15 below the top. */
  readonly capsuleHeight: number;
  /** Vertical field of view from settings, degrees in [60, 100]. */
  readonly baseFovDeg: number;
  /** Metres walked since the last footstep, in [0, STRIDE_M). */
  readonly strideM: number;
  readonly loadout: Loadout;
  volumes(): HitVolumes;
  applyDamage(healthLost: number, armorLost: number): void;
}

/** Unexported in the barrel. The one writable view of a PlayerState. */
export interface MutablePlayer {
  readonly id: 'player';
  readonly kind: 'player';
  health: number;
  armor: number;
  alive: boolean;
  pos: Vec3;
  vel: Vec3;
  grounded: boolean;
  yawDeg: number;
  pitchDeg: number;
  recoilDeg: number;
  capsuleHeight: number;
  baseFovDeg: number;
  strideM: number;
  readonly loadout: Loadout;
  volumes(): HitVolumes;
  applyDamage(healthLost: number, armorLost: number): void;
}

// Fields are declared in a fixed order. Not exported: the barrel hands out only the interface.
class PlayerImpl implements MutablePlayer {
  id = 'player' as const;
  kind = 'player' as const;
  health: number = PLAYER_CONFIG.START_HEALTH;
  armor: number = PLAYER_CONFIG.START_ARMOR;
  alive = true;
  pos: Vec3;
  vel: Vec3 = Object.freeze({ x: 0, y: 0, z: 0 });
  grounded = false;
  yawDeg: number;
  pitchDeg = 0;
  recoilDeg = 0;
  capsuleHeight: number = PLAYER_CONFIG.STAND_HEIGHT;
  baseFovDeg: number;
  strideM = 0;
  loadout: Loadout = createLoadout();

  constructor(pos: Vec3, yawDeg: number, baseFovDeg: number) {
    this.pos = pos;
    this.yawDeg = yawDeg;
    this.baseFovDeg = baseFovDeg;
  }

  volumes(): HitVolumes {
    return buildVolumes(this.pos, this.capsuleHeight);
  }

  applyDamage(healthLost: number, armorLost: number): void {
    applyDamageTo(this, healthLost, armorLost);
  }
}

/**
 * A fresh player: health 100, armor 100, the full loadout, standing, recoil 0, not grounded (it
 * lands on its first stepped tick). Every untrusted field is read once. A spawn position that is
 * not a point within SPAWN_MAX_COORDINATE throws InvariantError with a literal message; an
 * unusable facing gives yaw 0; settings that are not usable give the defaults.
 */
export function createPlayer(spawn: SpawnLike, settings: Settings): PlayerState {
  const pos = readProp(spawn, 'pos');
  const x = readProp(pos, 'x');
  const y = readProp(pos, 'y');
  const z = readProp(pos, 'z');
  const limit = PLAYER_CONFIG.SPAWN_MAX_COORDINATE;
  if (!(isBoundedNumber(x, limit) && isBoundedNumber(y, limit) && isBoundedNumber(z, limit))) {
    fail('createPlayer: spawn.pos is not a bounded finite point');
  }
  const facing = readProp(spawn, 'facing');
  const yaw = yawFromFacing(readProp(facing, 'x'), readProp(facing, 'z'));
  const fovDeg = readSettings(settings).fovDeg;
  // + 0 turns a -0 coordinate into +0.
  return new PlayerImpl(Object.freeze({ x: x + 0, y: y + 0, z: z + 0 }), yaw, fovDeg);
}

/**
 * Updates the stored base field of view with the clamping of the per-tick read, so the view is
 * right while the round is paused and no tick runs. Changes nothing else and never throws.
 */
export function applyPlayerSettings(p: PlayerState, settings: Settings): void {
  const m: MutablePlayer = p;
  m.baseFovDeg = readSettings(settings).fovDeg;
}
