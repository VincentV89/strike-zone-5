// Hang guards (T-WC-99, rule BR-WC-85). These are not performance evidence: each test only shows
// that a realistic batch of calls finishes inside a generous per-test timeout. Counts are sized
// from the budget of the design (20,000 stepWeapon calls, AM-NFR-WC-11). A synchronous infinite
// loop is not interrupted by the test timeout and is caught by the row deadline of verify.

import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../sim-core/index';
import { createRng } from '../sim-core/index';
import { createLoadout, activeWeapon, switchWeapon } from './loadout';
import { sampleSpread } from './spread';
import { stepWeapon } from './weapon-state';
import type { WeaponCommand } from './weapon-state';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

describe('weapons hang guards', () => {
  it('finishes 20,000 stepWeapon calls with random input and switches in the timeout', () => {
    const l = createLoadout();
    const dice = createRng(5);
    const rng = createRng(6);
    let next = 0;
    let shots = 0;
    for (let t = 0; t < 20000; t += 1) {
      if (t % 97 === 0) switchWeapon(l, 1 + (t % 3));
      const input = {
        triggerHeld: dice.next() < 0.7,
        triggerPressed: dice.next() < 0.4,
        reload: dice.next() < 0.02,
        scope: dice.next() < 0.5,
        aimOrigin: v(0, 1.6, 0),
        aimDir: v(dice.next() - 0.5, dice.next() - 0.5, -1),
      } as WeaponCommand;
      shots += stepWeapon(activeWeapon(l), input, rng, () => next++).shots.length;
    }
    expect(shots).toBeGreaterThan(10);
  }, 2000);

  it('finishes 20,000 calls rejected at the aim gate and 20,000 sampleSpread calls', () => {
    const l = createLoadout();
    const rng = createRng(1);
    const bad = {
      triggerHeld: true,
      triggerPressed: true,
      reload: false,
      scope: false,
      aimOrigin: v(0, 0, 0),
      aimDir: v(NaN, 0, 0),
    } as WeaponCommand;
    for (let i = 0; i < 20000; i += 1) stepWeapon(activeWeapon(l), bad, rng, () => 0);
    for (let i = 0; i < 20000; i += 1) sampleSpread(v(0, 0, -1), 4, rng);
    expect(activeWeapon(l).magazine).toBe(30);
  }, 2000);
});
