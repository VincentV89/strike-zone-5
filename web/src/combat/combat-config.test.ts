// COMBAT_CONFIG, the helper block, the copied constants and module load (T-WC-04, T-WC-100,
// T-WC-101, T-WC-125; rules BR-WC-02, BR-WC-05; decision AM-SDD-WC-8).

import { describe, expect, it } from 'vitest';
import { InvariantError, createRng } from '../sim-core/index';
import { createWeapon, stepWeapon } from '../weapons/index';
import type { WeaponCommand } from '../weapons/index';
import { COLLISION_CONFIG, createCollisionWorld } from '../world-collision/index';
import { resolveShot } from './resolve';
import {
  COMBAT_CONFIG,
  at,
  fail,
  failAt,
  isBoundedNumber,
  isId,
  isPositiveUpTo,
  readProp,
} from './combat-config';

function message(run: () => unknown): string {
  try {
    run();
  } catch (e) {
    expect(e).toBeInstanceOf(InvariantError);
    return (e as Error).message;
  }
  return 'no throw';
}

describe('COMBAT_CONFIG', () => {
  it('holds the numbers of the design, frozen, with the exact key set', () => {
    expect({ ...COMBAT_CONFIG }).toEqual({
      HEAD_MULTIPLIER: 2.5,
      ARMOR_ABSORB_FRACTION: 0.5,
      MAX_SHOT_RANGE: 500,
      VERTICAL_RAY_EPS: 1e-12,
      MAX_VOLUME_EXTENT: 100,
      MAX_BASE_DAMAGE: 1000,
      MAX_TARGETS: 256,
      MAX_ID_LENGTH: 64,
      MAX_LEDGER_ENTRIES: 16384,
      UNIT_TOLERANCE: 1e-6,
      MIN_AIM_LENGTH_SQ: 1e-18,
    });
    expect(Object.isFrozen(COMBAT_CONFIG)).toBe(true);
    expect(() => {
      (COMBAT_CONFIG as { HEAD_MULTIPLIER: number }).HEAD_MULTIPLIER = 3;
    }).toThrow();
  });

  it('is large enough for a round: 16,384 keys against about 2,620 shots (player 220 plus 20 bots times 120)', () => {
    expect(COMBAT_CONFIG.MAX_LEDGER_ENTRIES).toBeGreaterThan(6 * (220 + 20 * 120));
  });
});

describe('numbers copied across the layer boundary (AM-SDD-WC-8, T-WC-125)', () => {
  // WEAPON_CONFIG is internal to the weapons directory, so the copies are compared by behaviour:
  // stepWeapon (weapons) and resolveShot (combat) must accept and reject the same aims.
  const BOX = { min: { x: -1, y: -1, z: -1 }, max: { x: 1, y: 0, z: 1 } };
  const world = createCollisionWorld([BOX], BOX);
  const max = COLLISION_CONFIG.MAX_COORDINATE;
  const just = max + 2 ** -36;
  const cases: ReadonlyArray<readonly [string, { x: number; y: number; z: number }, { x: number; y: number; z: number }, boolean]> = [
    ['origin at the limit', { x: max, y: max, z: max }, { x: 1, y: 0, z: 0 }, true],
    ['origin just beyond the limit', { x: just, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, false],
    ['direction at the limit', { x: 0, y: 1, z: 0 }, { x: max, y: -max, z: max }, true],
    ['direction just beyond the limit', { x: 0, y: 1, z: 0 }, { x: just, y: 0, z: 0 }, false],
    ['direction at the length floor', { x: 0, y: 1, z: 0 }, { x: 1e-9, y: 0, z: 0 }, false],
    ['direction just above the floor', { x: 0, y: 1, z: 0 }, { x: 1.0000001e-9, y: 0, z: 0 }, true],
    ['zero direction', { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 0 }, false],
    ['NaN direction', { x: 0, y: 1, z: 0 }, { x: NaN, y: 0, z: 1 }, false],
  ];

  it('weapons and combat accept and reject the same coordinates and directions', () => {
    for (const [label, origin, dir, accepted] of cases) {
      const cmd = { triggerHeld: true, triggerPressed: true, reload: false, scope: false, aimOrigin: origin, aimDir: dir } as WeaponCommand;
      const step = stepWeapon(createWeapon('pistol'), cmd, createRng(1), () => 0);
      expect(step.shots.length === 1, `stepWeapon ${label}`).toBe(accepted);
      const request = {
        shotId: 0,
        weaponId: 'pistol',
        origin,
        dir,
        bodyDamage: 18,
        noiseRadius: 35,
        spreadDeg: 0.5,
      } as const;
      const result = resolveShot(world, [], request, { id: 'p', kind: 'player' });
      expect(result.kind !== 'invalid', `resolveShot ${label}`).toBe(accepted);
    }
  });

  it('uses the same unit tolerance in both directories: a shot direction is unit within 1e-6', () => {
    const step = stepWeapon(createWeapon('pistol'), { triggerHeld: true, triggerPressed: true, reload: false, scope: false, aimOrigin: { x: 0, y: 1, z: 0 }, aimDir: { x: 0, y: 0, z: -7 } }, createRng(1), () => 0);
    const shot = step.shots[0];
    expect(shot).toBeDefined();
    if (shot === undefined) return;
    expect(resolveShot(world, [], shot, { id: 'p', kind: 'player' }).kind).not.toBe('invalid');
  });
});

describe('helper block (T-WC-100, T-WC-101)', () => {
  it('fail and failAt throw InvariantError with a literal message and at most one integer', () => {
    expect(message(() => fail('x: y'))).toBe('x: y');
    expect(message(() => failAt('limit', 0))).toBe('limit: 0');
    expect(message(() => failAt('limit', 16384))).toBe('limit: 16384');
    for (const bad of [-1, 1.5, NaN, Infinity, 1_000_000_001]) {
      expect(message(() => failAt('limit', bad))).toBe('limit');
    }
  });

  it('at returns the value and throws for an index out of range', () => {
    expect(at(['a', 'b'], 1)).toBe('b');
    expect(message(() => at(['a'], 3))).toBe('internal: index out of range');
  });

  it('readProp never throws and reads length only from a real array', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(readProp({ a: 1 }, 'a')).toBe(1);
    expect(readProp([1, 2], 'length')).toBe(2);
    expect(readProp({ length: 2 }, 'length')).toBeUndefined();
    expect(readProp(revoked.proxy, 'a')).toBeUndefined();
    expect(readProp(revoked.proxy, 'length')).toBeUndefined();
    expect(readProp(null, 'a')).toBeUndefined();
    expect(readProp(
      {
        get a(): number {
          throw new Error('boom');
        },
      },
      'a',
    )).toBeUndefined();
  });

  it('isBoundedNumber is an accept form', () => {
    expect(isBoundedNumber(5, 5)).toBe(true);
    expect(isBoundedNumber(-5, 5)).toBe(true);
    for (const bad of [NaN, Infinity, 5.000000000000001, '1', null, undefined, {}, 1n]) {
      expect(isBoundedNumber(bad, 5)).toBe(false);
    }
  });

  it('isPositiveUpTo accepts a number above 0 and at most the maximum', () => {
    expect(isPositiveUpTo(1, 1000)).toBe(true);
    expect(isPositiveUpTo(1000, 1000)).toBe(true);
    expect(isPositiveUpTo(5e-324, 1000)).toBe(true);
    for (const bad of [0, -0, -1, 1000.0000000000001, NaN, Infinity, '5', null, undefined, 5n, Object(5)]) {
      expect(isPositiveUpTo(bad, 1000)).toBe(false);
    }
  });

  it('isId accepts a string of 1 to 64 units', () => {
    expect(isId('a')).toBe(true);
    expect(isId('x'.repeat(64))).toBe(true);
    for (const bad of ['', 'x'.repeat(65), 5, null, undefined, {}, ['a'], Symbol('a')]) {
      expect(isId(bad)).toBe(false);
    }
  });
});
