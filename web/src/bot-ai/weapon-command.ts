// The shot predicate and the weapon command (rules BR-BA-36, BR-BA-69, BR-BA-70; decisions
// D-BA-23, D-BA-27, D-BA-28; GT-BA-13).
//
// willShoot mirrors the order of steps inside stepWeapon: the phase is finished first, then the
// cooldown and the magazine are checked. A reload that completes on this tick lets the weapon
// shoot on the same tick, so the predicate looks at the state after the finish, not before. A
// differential test against the real stepWeapon pins the mirror. The command has a value for
// every field on every tick, including idle ticks.

import type { Vec3 } from '../sim-core/index';
import type { WeaponCommand, WeaponState } from '../weapons/index';

/** What the weapon looks like after the phase finish at the start of its next step. */
export interface EffectiveWeapon {
  readonly ready: boolean;
  readonly magazine: number;
  readonly reserve: number;
}

export function effectiveWeapon(w: WeaponState): EffectiveWeapon {
  const ready = w.phase === 'ready' || w.phaseTicks === 0;
  const completes = w.phase === 'reloading' && w.phaseTicks === 0;
  const moved = completes ? Math.min(w.spec.magazineSize - w.magazine, w.reserve) : 0;
  return { ready, magazine: w.magazine + moved, reserve: w.reserve - moved };
}

/** True exactly when stepWeapon with a held trigger and a usable aim produces a shot (BR-BA-69). */
export function willShoot(w: WeaponState): boolean {
  const eff = effectiveWeapon(w);
  return eff.ready && w.cooldownTicks === 0 && eff.magazine > 0;
}

/**
 * The command of one tick (BR-BA-70). A reload is asked for out of combat when the magazine is
 * not full and there is reserve, and in Engage only when the magazine is empty. It is never asked
 * for on a tick on which the trigger is held, so a reload never pre-empts a shot.
 */
export function buildCommand(
  fire: boolean,
  eye: Vec3,
  aimDir: Vec3,
  facing: Vec3,
  weapon: WeaponState,
  inEngage: boolean,
): WeaponCommand {
  const eff = effectiveWeapon(weapon);
  const wantsReload =
    !fire &&
    eff.ready &&
    eff.magazine < weapon.spec.magazineSize &&
    eff.reserve > 0 &&
    (!inEngage || eff.magazine === 0);
  return Object.freeze({
    triggerHeld: fire,
    triggerPressed: false,
    reload: wantsReload,
    scope: false,
    aimOrigin: eye,
    aimDir: fire ? aimDir : Object.freeze({ x: facing.x, y: 0, z: facing.z }),
  });
}
