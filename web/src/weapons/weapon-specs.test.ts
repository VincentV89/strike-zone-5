// Weapon numbers, tick tables, constants and the helper block (T-WC-01 to T-WC-05, T-WC-100,
// T-WC-101, T-WC-125; rules BR-WC-01 to BR-WC-05).
//
// T-WC-01 is the one test that types the numbers of the requirement table. Every other test in
// the unit imports the table.

import { describe, expect, it } from 'vitest';
import { InvariantError } from '../sim-core/index';
import {
  SLOT_WEAPON_IDS,
  SPREAD_RESET_TICKS,
  WEAPON_CONFIG,
  WEAPON_IDS,
  WEAPON_SPECS,
  WEAPON_TICKS,
  at,
  fail,
  failAt,
  isBoundedNumber,
  readProp,
  specFor,
  ticksFor,
} from './weapon-specs';
import type { WeaponId } from './weapon-specs';

function deepFrozen(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return true;
  if (!Object.isFrozen(value)) return false;
  return Object.values(value).every((v) => deepFrozen(v));
}

function message(run: () => unknown): string {
  try {
    run();
  } catch (e) {
    expect(e).toBeInstanceOf(InvariantError);
    return (e as Error).message;
  }
  return 'no throw';
}

describe('WEAPON_SPECS (T-WC-01)', () => {
  it('equals the weapon table of requirements section 3.5 for every field', () => {
    expect(WEAPON_SPECS).toEqual({
      'assault-rifle': {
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
      },
      pistol: {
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
      },
      sniper: {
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
      },
    });
  });

  it('keys each spec by its own id', () => {
    for (const id of WEAPON_IDS) expect(WEAPON_SPECS[id].id).toBe(id);
  });
});

describe('ticks (T-WC-03)', () => {
  it('converts every duration once: interval 6/15/90, reload 132/84/192, draw 30/18/42, reset 18', () => {
    expect(WEAPON_TICKS['assault-rifle']).toEqual({ fireIntervalTicks: 6, reloadTicks: 132, drawTicks: 30 });
    expect(WEAPON_TICKS.pistol).toEqual({ fireIntervalTicks: 15, reloadTicks: 84, drawTicks: 18 });
    expect(WEAPON_TICKS.sniper).toEqual({ fireIntervalTicks: 90, reloadTicks: 192, drawTicks: 42 });
    expect(SPREAD_RESET_TICKS).toBe(18);
  });

  it('every spec duration is a whole number of ticks (a spec change that breaks this fails here)', () => {
    for (const id of WEAPON_IDS) {
      const s = WEAPON_SPECS[id];
      for (const seconds of [s.fireIntervalSec, s.reloadSec, s.drawSec]) {
        expect(Math.abs(seconds * 60 - Math.round(seconds * 60))).toBeLessThan(1e-9);
      }
    }
  });

  it('specFor and ticksFor follow the closed vocabulary and reject anything else', () => {
    for (const id of WEAPON_IDS) {
      expect(specFor(id)).toBe(WEAPON_SPECS[id]);
      expect(ticksFor(id)).toBe(WEAPON_TICKS[id]);
    }
    const hostile = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', '', 'pistol '];
    for (const bad of hostile) {
      expect(message(() => specFor(bad as WeaponId))).toBe('createWeapon: unknown weapon id');
      expect(message(() => ticksFor(bad as WeaponId))).toBe('weapon ticks: unknown weapon id');
    }
    for (const bad of [undefined, null, 1, {}, ['pistol']]) {
      expect(message(() => specFor(bad as unknown as WeaponId))).toBe('createWeapon: unknown weapon id');
    }
  });
});

describe('frozen tables (T-WC-04, T-WC-125)', () => {
  it('freezes every table at every level and rejects writes', () => {
    for (const table of [WEAPON_SPECS, WEAPON_TICKS, WEAPON_IDS, SLOT_WEAPON_IDS, WEAPON_CONFIG]) {
      expect(deepFrozen(table)).toBe(true);
    }
    expect(() => {
      (WEAPON_SPECS.pistol as { bodyDamage: number }).bodyDamage = 1;
    }).toThrow();
    expect(() => {
      (WEAPON_CONFIG as { UNIT_TOLERANCE: number }).UNIT_TOLERANCE = 1;
    }).toThrow();
    expect(WEAPON_SPECS.pistol.bodyDamage).toBe(18);
  });

  it('has the exact key sets', () => {
    expect(Object.keys(WEAPON_SPECS)).toEqual(['assault-rifle', 'pistol', 'sniper']);
    expect(Object.keys(WEAPON_TICKS)).toEqual(['assault-rifle', 'pistol', 'sniper']);
    expect(Object.keys(WEAPON_CONFIG).sort()).toEqual(
      [
        'MAX_COORDINATE',
        'MAX_SPREAD_HALF_ANGLE_DEG',
        'MIN_AIM_LENGTH',
        'MIN_AIM_LENGTH_SQ',
        'SPREAD_BASIS_Y_LIMIT',
        'SPREAD_SAMPLE_PAIRS',
        'UNIT_TOLERANCE',
      ].sort(),
    );
    expect(WEAPON_CONFIG.MIN_AIM_LENGTH_SQ).toBe(1e-18);
  });

  it('maps slots to weapons (T-WC-05)', () => {
    expect(SLOT_WEAPON_IDS).toEqual(['assault-rifle', 'pistol', 'sniper']);
    expect(WEAPON_IDS).toEqual(['assault-rifle', 'pistol', 'sniper']);
  });
});

describe('helper block (T-WC-100, T-WC-101)', () => {
  it('fail throws InvariantError with exactly the literal message', () => {
    expect(message(() => fail('x: y'))).toBe('x: y');
  });

  it('failAt adds an integer from 0 to 1e9 and nothing else', () => {
    expect(message(() => failAt('limit', 0))).toBe('limit: 0');
    expect(message(() => failAt('limit', 16384))).toBe('limit: 16384');
    expect(message(() => failAt('limit', 1_000_000_000))).toBe('limit: 1000000000');
    for (const bad of [-1, 1.5, NaN, Infinity, 1_000_000_001, 1e300]) {
      expect(message(() => failAt('limit', bad))).toBe('limit');
    }
  });

  it('at returns the value and throws for a hole, an index out of range and a negative index', () => {
    expect(at([5, 6], 1)).toBe(6);
    expect(message(() => at([5, 6], 2))).toBe('internal: index out of range');
    expect(message(() => at([5, 6], -1))).toBe('internal: index out of range');
    const sparse = new Array<number>(3);
    expect(message(() => at(sparse, 1))).toBe('internal: index out of range');
  });

  it('readProp reads plain, inherited and getter values and never throws', () => {
    class Holder {
      get x(): number {
        return 7;
      }
    }
    const proto = { inherited: 3 };
    const child = Object.create(proto) as { inherited: number; own: number };
    child.own = 4;
    expect(readProp({ a: 1 }, 'a')).toBe(1);
    expect(readProp(new Holder(), 'x')).toBe(7);
    expect(readProp(child, 'inherited')).toBe(3);
    expect(readProp(child, 'own')).toBe(4);
    expect(readProp({}, 'missing')).toBeUndefined();
    const throwing = {
      get boom(): number {
        throw new Error('boom');
      },
    };
    expect(readProp(throwing, 'boom')).toBeUndefined();
    const revoked = Proxy.revocable({ a: 1 }, {});
    revoked.revoke();
    expect(readProp(revoked.proxy, 'a')).toBeUndefined();
    expect(readProp(revoked.proxy, 'length')).toBeUndefined();
    for (const primitive of [null, undefined, 5, 'abc', true, Symbol('s')]) {
      expect(readProp(primitive, 'length')).toBeUndefined();
      expect(readProp(primitive, 'x')).toBeUndefined();
    }
  });

  it('readProp reads length only from a real array', () => {
    expect(readProp([1, 2, 3], 'length')).toBe(3);
    expect(readProp({ length: 3 }, 'length')).toBeUndefined();
    expect(readProp('abc', 'length')).toBeUndefined();
  });

  it('isBoundedNumber is an accept form: NaN, infinities, strings and boxed numbers fail', () => {
    expect(isBoundedNumber(0, 10)).toBe(true);
    expect(isBoundedNumber(-0, 10)).toBe(true);
    expect(isBoundedNumber(10, 10)).toBe(true);
    expect(isBoundedNumber(-10, 10)).toBe(true);
    expect(isBoundedNumber(10.000000000000002, 10)).toBe(false);
    const bad: unknown[] = [NaN, Infinity, -Infinity, '5', null, undefined, true, {}, [], 5n, Object(5)];
    for (const value of bad) expect(isBoundedNumber(value, 10), String(typeof value)).toBe(false);
  });
});
