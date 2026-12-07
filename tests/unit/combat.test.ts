import { describe, expect, it } from 'vitest';
import { ARMOR_ABSORPTION, applyDamage, falloffFactor, shotDamage } from '../../src/combat/damage';
import { type HitTarget, applySpread, castShot } from '../../src/combat/hitscan';
import { aabb } from '../../src/physics/aabb';
import { CollisionWorld } from '../../src/physics/collisionWorld';
import { Rng } from '../../src/core/rng';
import { lengthVec3, vec3 } from '../../src/core/math';

function target(id: number, x: number, z: number): HitTarget {
  return {
    id,
    alive: true,
    bodyBox: aabb(x - 0.3, 0, z - 0.3, x + 0.3, 1.48, z + 0.3),
    headBox: aabb(x - 0.16, 1.48, z - 0.16, x + 0.16, 1.8, z + 0.16),
  };
}

describe('damage model', () => {
  it('armor absorbs part of the damage and wears down', () => {
    const t = { health: 100, armor: 100, alive: true };
    const r = applyDamage(t, 40);
    expect(t.health).toBeCloseTo(100 - 40 * (1 - ARMOR_ABSORPTION));
    expect(t.armor).toBeCloseTo(100 - 40 * ARMOR_ABSORPTION);
    expect(r.healthDamage).toBeLessThan(40);
  });

  it('without armor health drops by exactly the damage', () => {
    const t = { health: 100, armor: 0, alive: true };
    applyDamage(t, 37);
    expect(t.health).toBe(63);
  });

  it('partial armor absorbs only what remains', () => {
    const t = { health: 100, armor: 5, alive: true };
    applyDamage(t, 40);
    expect(t.armor).toBe(0);
    expect(t.health).toBe(65);
  });

  it('reports a kill exactly once and ignores further damage', () => {
    const t = { health: 10, armor: 0, alive: true };
    expect(applyDamage(t, 50).killed).toBe(true);
    expect(t.health).toBe(0);
    const again = applyDamage(t, 50);
    expect(again.applied).toBe(false);
    expect(again.killed).toBe(false);
  });

  it('ignores non-positive damage', () => {
    const t = { health: 100, armor: 0, alive: true };
    expect(applyDamage(t, 0).applied).toBe(false);
    expect(applyDamage(t, -5).applied).toBe(false);
    expect(t.health).toBe(100);
  });

  it('falloff is linear between start and end', () => {
    expect(falloffFactor(10, 20, 60, 0.5)).toBe(1);
    expect(falloffFactor(40, 20, 60, 0.5)).toBeCloseTo(0.75);
    expect(falloffFactor(100, 20, 60, 0.5)).toBe(0.5);
    expect(shotDamage(30, true, 2.5)).toBe(75);
  });
});

describe('hitscan', () => {
  const world = new CollisionWorld([aabb(-50, -1, -50, 50, 0, 50), aabb(-2, 0, -6, 2, 3, -5.5)]);

  it('a wall between shooter and target blocks the shot', () => {
    const behindWall = target(1, 0, -10);
    const r = castShot(world, vec3(0, 1.2, 0), vec3(0, 0, -1), 100, [behindWall]);
    expect(r.target).toBeNull();
    expect(r.hitWorld).toBe(true);
    expect(r.point.z).toBeCloseTo(-5.5);
  });

  it('distinguishes head and body hits', () => {
    const t = target(1, 6, 0);
    const body = castShot(world, vec3(0, 1.0, 0), vec3(1, 0, 0), 100, [t]);
    expect(body.part).toBe('body');
    const head = castShot(world, vec3(0, 1.65, 0), vec3(1, 0, 0), 100, [t]);
    expect(head.part).toBe('head');
  });

  it('reports only the nearest target when targets overlap along the ray', () => {
    const near = target(1, 5, 0);
    const far = target(2, 9, 0);
    const r = castShot(world, vec3(0, 1, 0), vec3(1, 0, 0), 100, [far, near]);
    expect(r.target?.id).toBe(1);
  });

  it('skips dead targets and the ignored id', () => {
    const dead = { ...target(1, 5, 0), alive: false };
    const r = castShot(world, vec3(0, 1, 0), vec3(1, 0, 0), 100, [dead]);
    expect(r.target).toBeNull();
    const self = target(3, 5, 0);
    expect(castShot(world, vec3(0, 1, 0), vec3(1, 0, 0), 100, [self], 3).target).toBeNull();
  });

  it('spread stays inside the cone and keeps unit length', () => {
    const rng = new Rng(2);
    const dir = vec3(0, 0, -1);
    for (let i = 0; i < 200; i++) {
      const out = applySpread(vec3(), dir, 0.05, () => rng.next());
      expect(lengthVec3(out)).toBeCloseTo(1, 5);
      expect(Math.acos(Math.min(1, -out.z))).toBeLessThanOrEqual(0.0501);
    }
    expect(applySpread(vec3(), dir, 0, Math.random)).toEqual(dir);
  });
});
