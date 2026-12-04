// Damage arithmetic (T-WC-02, T-WC-80 to T-WC-83, T-WC-100, T-WC-121; rules BR-WC-02, BR-WC-70 to
// BR-WC-73, SDD-WC-11).

import { describe, expect, it } from 'vitest';
import { WEAPON_IDS, WEAPON_SPECS } from '../weapons/index';
import { COMBAT_CONFIG } from './combat-config';
import { computeDamage } from './damage';
import type { Zone } from './damage-target';

describe('head damage is derived (T-WC-02, T-WC-81)', () => {
  it('is exactly 2.5 times the body damage for the three weapons: 55, 45, 225', () => {
    const heads = WEAPON_IDS.map((id) => WEAPON_SPECS[id].bodyDamage * COMBAT_CONFIG.HEAD_MULTIPLIER);
    expect(heads).toEqual([55, 45, 225]);
    for (const id of WEAPON_IDS) {
      const body = WEAPON_SPECS[id].bodyDamage;
      for (const armor of [0, 100]) {
        expect(computeDamage(body, 'head', armor).damage).toBe(body * 2.5);
        expect(computeDamage(body, 'body', armor).damage).toBe(body);
      }
    }
  });
});

describe('worked examples (T-WC-80)', () => {
  it('rifle body with armor 100 loses 11 armor and 11 health (armor 89, health 89)', () => {
    expect(computeDamage(22, 'body', 100)).toEqual({ damage: 22, healthLost: 11, armorLost: 11 });
  });

  it('a hit of 20 against armor 4 takes 4 armor and 16 health', () => {
    expect(computeDamage(20, 'body', 4)).toEqual({ damage: 20, healthLost: 16, armorLost: 4 });
  });

  it('sniper body with armor 0 takes 90 health', () => {
    expect(computeDamage(90, 'body', 0)).toEqual({ damage: 90, healthLost: 90, armorLost: 0 });
  });

  it('rifle head with armor 100 absorbs 27.5 and takes 27.5; sniper head with armor 0 takes 225', () => {
    expect(computeDamage(22, 'head', 100)).toEqual({ damage: 55, healthLost: 27.5, armorLost: 27.5 });
    expect(computeDamage(90, 'head', 0)).toEqual({ damage: 225, healthLost: 225, armorLost: 0 });
  });
});

describe('exactness (T-WC-82)', () => {
  it('splits the gross damage exactly for every armor from 0 to 100 in 0.25 steps, three weapons, two zones', () => {
    let cells = 0;
    for (const id of WEAPON_IDS) {
      for (const zone of ['head', 'body'] as const) {
        for (let armor = 0; armor <= 100; armor += 0.25) {
          const r = computeDamage(WEAPON_SPECS[id].bodyDamage, zone, armor);
          cells += 1;
          expect(r.healthLost + r.armorLost).toBe(r.damage);
          expect(r.armorLost).toBeLessThanOrEqual(0.5 * r.damage);
          expect(r.armorLost).toBeLessThanOrEqual(armor);
          expect(r.armorLost).toBeGreaterThanOrEqual(0);
          expect(r.healthLost).toBeGreaterThanOrEqual(0.5 * r.damage);
        }
      }
    }
    expect(cells).toBe(3 * 2 * 401);
  });

  it('never absorbs more than half even for a huge armor', () => {
    expect(computeDamage(100, 'body', 1e9).armorLost).toBe(50);
  });
});

describe('totality (T-WC-83, T-WC-121)', () => {
  const ZERO = { damage: 0, healthLost: 0, armorLost: 0 };

  it('gives the shared zero result for a base that is not a number in (0, 1000]', () => {
    const first = computeDamage(NaN, 'body', 10);
    for (const bad of [NaN, 0, -0, -1, Infinity, -Infinity, 1000.0000000000001, '5', null, undefined, 5n, Object(5)]) {
      const r = computeDamage(bad as number, 'body', 10);
      expect(r).toEqual(ZERO);
      expect(r).toBe(first);
    }
    expect(Object.isFrozen(first)).toBe(true);
  });

  it('accepts a base of exactly 1000', () => {
    expect(computeDamage(1000, 'body', 0).damage).toBe(1000);
    expect(computeDamage(400, 'head', 0).damage).toBe(1000);
  });

  it('counts an armor that is not finite and above 0 as 0, with +0 as the armor share', () => {
    for (const bad of [NaN, -1, -Infinity, Infinity, -0, 0, '5', null, undefined, {}, 5n]) {
      const r = computeDamage(22, 'body', bad as number);
      expect(r, String(bad)).toEqual({ damage: 22, healthLost: 22, armorLost: 0 });
      expect(Object.is(r.armorLost, 0), String(bad)).toBe(true);
    }
  });

  it('counts any zone other than head as body', () => {
    for (const zone of ['x', '', 'HEAD', null, undefined, 5, {}]) {
      expect(computeDamage(22, zone as unknown as Zone, 0).damage).toBe(22);
    }
  });

  it('returns a fresh frozen result for a valid call', () => {
    const a = computeDamage(22, 'body', 10);
    const b = computeDamage(22, 'body', 10);
    expect(a).not.toBe(b);
    expect(Object.isFrozen(a)).toBe(true);
    expect(() => {
      (a as { damage: number }).damage = 1;
    }).toThrow();
  });
});
