// Tests of weapon-command.ts (T-BA-100 to T-BA-102, T-BA-116, BR-BA-69, BR-BA-70): the shot
// predicate against the real stepWeapon, and the command table.

import { describe, expect, it } from 'vitest';
import { createRng } from '../sim-core/index';
import type { Vec3 } from '../sim-core/index';
import { createWeapon, stepWeapon } from '../weapons/index';
import type { WeaponCommand, WeaponState } from '../weapons/index';
import { buildCommand, effectiveWeapon, willShoot } from './weapon-command';

const EYE: Vec3 = { x: 0, y: 1.65, z: 0 };
const AIM: Vec3 = { x: 0, y: 0, z: 1 };
const FACING: Vec3 = { x: 1, y: 0, z: 0 };

function command(held: boolean, reload: boolean): WeaponCommand {
  return { triggerHeld: held, triggerPressed: false, reload, scope: false, aimOrigin: EYE, aimDir: AIM };
}

describe('willShoot mirrors stepWeapon (BR-BA-69)', () => {
  it('T-BA-100 agrees with the real stepWeapon on every trigger tick of a long random run', () => {
    const rng = createRng(42);
    const shotIds = (() => {
      let n = 0;
      return () => n++;
    })();
    let triggerTicks = 0;
    let shots = 0;
    let reloadEndShots = 0;
    for (let round = 0; round < 40; round++) {
      const w = createWeapon('assault-rifle', { reserve: rng.nextInt(95) });
      const weaponRng = createRng(round + 1);
      for (let tick = 0; tick < 700; tick++) {
        const held = rng.next() < 0.7;
        const reload = !held && rng.next() < 0.3;
        const before = willShoot(w);
        const wasReloadEnd = w.phase === 'reloading' && w.phaseTicks === 0;
        const step = stepWeapon(w, command(held, reload), weaponRng, shotIds);
        if (held) {
          triggerTicks += 1;
          expect(step.shots.length === 1, 'round ' + round + ' tick ' + tick).toBe(before);
          if (before) shots += 1;
          if (before && wasReloadEnd) reloadEndShots += 1;
        }
      }
    }
    expect(triggerTicks).toBeGreaterThan(10_000);
    expect(shots).toBeGreaterThan(500);
    // The case the pre-step rule missed: a shot on the tick on which a reload completes.
    expect(reloadEndShots).toBeGreaterThan(0);
  });

  it('predicts a shot on the tick a reload completes, and none while the reload runs', () => {
    const w = createWeapon('assault-rifle');
    const rng = createRng(3);
    let id = 0;
    const next = (): number => id++;
    // Empty the magazine: 30 shots.
    let ticks = 0;
    while (w.magazine > 0 && ticks < 400) {
      stepWeapon(w, command(willShoot(w), false), rng, next);
      ticks += 1;
    }
    expect(w.magazine).toBe(0);
    expect(willShoot(w)).toBe(false);
    stepWeapon(w, command(false, true), rng, next);
    expect(w.phase).toBe('reloading');
    expect(willShoot(w)).toBe(false);
    let guard = 0;
    while (!(w.phase === 'reloading' && w.phaseTicks === 0) && guard < 300) {
      stepWeapon(w, command(false, false), rng, next);
      guard += 1;
    }
    expect(w.phase).toBe('reloading');
    expect(w.phaseTicks).toBe(0);
    expect(willShoot(w)).toBe(true);
    expect(stepWeapon(w, command(true, false), rng, next).shots.length).toBe(1);
  });

  it('effectiveWeapon moves min(room, reserve) rounds on a completing reload only', () => {
    const base = createWeapon('assault-rifle');
    const reloading = (magazine: number, reserve: number, phaseTicks: number): WeaponState => ({
      ...base, magazine, reserve, phase: 'reloading', phaseTicks,
    });
    expect(effectiveWeapon(reloading(0, 90, 0))).toEqual({ ready: true, magazine: 30, reserve: 60 });
    expect(effectiveWeapon(reloading(10, 5, 0))).toEqual({ ready: true, magazine: 15, reserve: 0 });
    expect(effectiveWeapon(reloading(0, 90, 3))).toEqual({ ready: false, magazine: 0, reserve: 90 });
    expect(effectiveWeapon(base)).toEqual({ ready: true, magazine: 30, reserve: 90 });
  });

  it('is false during a cooldown and with an empty magazine and no reserve', () => {
    const w = createWeapon('assault-rifle');
    stepWeapon(w, command(true, false), createRng(1), () => 0);
    expect(w.cooldownTicks).toBeGreaterThan(0);
    expect(willShoot(w)).toBe(false);
    expect(willShoot({ ...createWeapon('assault-rifle', { reserve: 0 }), magazine: 0 })).toBe(false);
  });
});

describe('buildCommand (BR-BA-70, D-BA-28)', () => {
  const rifle = createWeapon('assault-rifle');

  it('T-BA-116 gives every field a value: held trigger carries the aim, otherwise the horizontal facing', () => {
    const fire = buildCommand(true, EYE, AIM, FACING, rifle, true);
    expect(fire).toEqual({ triggerHeld: true, triggerPressed: false, reload: false, scope: false, aimOrigin: EYE, aimDir: AIM });
    const idle = buildCommand(false, EYE, AIM, { x: 0.6, y: 0.3, z: 0.8 }, rifle, true);
    expect(idle.triggerHeld).toBe(false);
    expect(idle.triggerPressed).toBe(false);
    expect(idle.scope).toBe(false);
    expect(idle.aimDir).toEqual({ x: 0.6, y: 0, z: 0.8 });
    expect(Object.isFrozen(idle)).toBe(true);
  });

  it('asks for a reload out of combat when the magazine is not full and there is reserve', () => {
    const half: WeaponState = { ...rifle, magazine: 12 };
    expect(buildCommand(false, EYE, AIM, FACING, half, false).reload).toBe(true);
    expect(buildCommand(false, EYE, AIM, FACING, rifle, false).reload).toBe(false);
    expect(buildCommand(false, EYE, AIM, FACING, { ...half, reserve: 0 }, false).reload).toBe(false);
  });

  it('in Engage reloads only on an empty magazine, and never on a tick with the trigger held', () => {
    const half: WeaponState = { ...rifle, magazine: 12 };
    const empty: WeaponState = { ...rifle, magazine: 0 };
    expect(buildCommand(false, EYE, AIM, FACING, half, true).reload).toBe(false);
    expect(buildCommand(false, EYE, AIM, FACING, empty, true).reload).toBe(true);
    expect(buildCommand(true, EYE, AIM, FACING, empty, true).reload).toBe(false);
  });

  it('does not ask for a reload while the weapon is busy', () => {
    const busy: WeaponState = { ...rifle, magazine: 0, phase: 'reloading', phaseTicks: 5 };
    expect(buildCommand(false, EYE, AIM, FACING, busy, false).reload).toBe(false);
    const finishing: WeaponState = { ...rifle, magazine: 12, phase: 'reloading', phaseTicks: 0 };
    // The reload completes on this step: afterwards the magazine is full or the reserve is empty,
    // so there is nothing to ask for.
    expect(buildCommand(false, EYE, AIM, FACING, { ...finishing, reserve: 90 }, false).reload).toBe(false);
    expect(buildCommand(false, EYE, AIM, FACING, { ...finishing, reserve: 5 }, false).reload).toBe(false);
  });
});
