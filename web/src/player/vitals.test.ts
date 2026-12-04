// Vitals and hit volumes (T-PL-52, T-PL-57, T-PL-58, T-PL-59, T-PL-123; rules BR-PL-72 to BR-PL-79;
// decisions D-PL-22, D-PL-23; SDD-PL-11; amendment AM-SDD-PL-8).

import { describe, expect, it } from 'vitest';
import { applyDamageTo, buildVolumes } from './vitals';
import type { Vitals } from './vitals';

const fresh = (health = 100, armor = 100): Vitals => ({ health, armor, alive: true });

describe('buildVolumes (BR-PL-78; T-PL-52)', () => {
  it('returns the body cylinder at the feet with radius 0.35 and no head', () => {
    for (const height of [1.8, 1.2, 1.5]) {
      const volumes = buildVolumes({ x: 1, y: 2, z: 3 }, height);
      expect(volumes.body).toEqual({ pos: { x: 1, y: 2, z: 3 }, radius: 0.35, height });
      expect(volumes.head).toBeNull();
    }
  });

  it('is frozen at depth two and fresh on every call, so no reader can change the player', () => {
    const pos = { x: 1, y: 2, z: 3 };
    const a = buildVolumes(pos, 1.8);
    const b = buildVolumes(pos, 1.8);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(a.body).not.toBe(b.body);
    expect(a.body.pos).not.toBe(pos);
    expect(Object.isFrozen(a) && Object.isFrozen(a.body) && Object.isFrozen(a.body.pos)).toBe(true);
    pos.x = 99;
    expect(a.body.pos.x).toBe(1);
  });
});

describe('applyDamageTo (BR-PL-72, BR-PL-76, BR-PL-77; T-PL-57 to T-PL-59, T-PL-123)', () => {
  it('subtracts both numbers', () => {
    const v = fresh();
    applyDamageTo(v, 11, 11);
    expect(v).toEqual({ health: 89, armor: 89, alive: true });
    applyDamageTo(v, 0.5, 0.25);
    expect(v).toEqual({ health: 88.5, armor: 88.75, alive: true });
  });

  it('floors both at 0 and clears alive exactly when health reaches 0', () => {
    const v = fresh(10, 4);
    applyDamageTo(v, 3, 10);
    expect(v).toEqual({ health: 7, armor: 0, alive: true });
    applyDamageTo(v, 7, 0);
    expect(v).toEqual({ health: 0, armor: 0, alive: false });
    const over = fresh(10, 5);
    applyDamageTo(over, 1e9, 1e9);
    expect(over).toEqual({ health: 0, armor: 0, alive: false });
  });

  it('counts anything that is not a finite number above 0 as 0', () => {
    const bad: unknown[] = [NaN, Infinity, -Infinity, -1, -0, 0, '5', null, undefined, true, {}];
    for (const value of bad) {
      const v = fresh();
      applyDamageTo(v, value as number, value as number);
      expect(v, String(value)).toEqual({ health: 100, armor: 100, alive: true });
    }
    const mixed = fresh();
    applyDamageTo(mixed, NaN, 5);
    expect(mixed).toEqual({ health: 100, armor: 95, alive: true });
    applyDamageTo(mixed, 5, -2);
    expect(mixed).toEqual({ health: 95, armor: 95, alive: true });
  });

  it('is inert once the player is dead, and alive never returns to true', () => {
    const v = fresh(5, 50);
    applyDamageTo(v, 5, 0);
    expect(v.alive).toBe(false);
    applyDamageTo(v, 1, 1);
    applyDamageTo(v, 0, 0);
    expect(v).toEqual({ health: 0, armor: 50, alive: false });
  });

  it('never raises health or armor (no regeneration, no pickup)', () => {
    const v = fresh(60, 40);
    for (const hl of [0, 1, 0.5, 0]) {
      const before = { ...v };
      applyDamageTo(v, hl, hl);
      expect(v.health).toBeLessThanOrEqual(before.health);
      expect(v.armor).toBeLessThanOrEqual(before.armor);
    }
  });
});
