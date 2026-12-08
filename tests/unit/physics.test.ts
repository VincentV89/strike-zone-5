import { describe, expect, it } from 'vitest';
import { aabb, boxAt, containsPoint, overlaps, rayAABB } from '../../src/physics/aabb';
import { CollisionWorld } from '../../src/physics/collisionWorld';
import { fitsAt, moveCharacter } from '../../src/physics/characterMover';

const world = () =>
  new CollisionWorld(
    [
      { id: 0, ...boxAt(0, 5, 10, 1, 0, 3), material: 'stone' }, // wall across z = 5
      { id: 1, ...boxAt(5, 0, 2, 2, 0, 0.4), material: 'wood' }, // low step
      { id: 2, ...boxAt(-5, 0, 2, 2, 0, 1.2), material: 'wood' }, // crate (too high to step)
    ],
    aabb(-20, 0, -20, 20, 10, 20),
  );

describe('AABB helpers', () => {
  it('detects overlap, containment and ray hits with face normals', () => {
    const a = aabb(0, 0, 0, 1, 1, 1);
    expect(overlaps(a, aabb(0.5, 0.5, 0.5, 2, 2, 2))).toBe(true);
    expect(overlaps(a, aabb(1, 0, 0, 2, 1, 1))).toBe(false);
    expect(containsPoint(a, { x: 0.5, y: 0.5, z: 0.5 })).toBe(true);
    const hit = rayAABB({ x: -1, y: 0.5, z: 0.5 }, { x: 1, y: 0, z: 0 }, a, 10);
    expect(hit?.t).toBeCloseTo(1);
    expect(hit?.normal).toEqual({ x: -1, y: 0, z: 0 });
    expect(rayAABB({ x: -1, y: 5, z: 0.5 }, { x: 1, y: 0, z: 0 }, a, 10)).toBeNull();
    expect(rayAABB({ x: 0.5, y: 0.5, z: 0.5 }, { x: 1, y: 0, z: 0 }, a, 10)?.t).toBe(0);
  });
});

describe('CollisionWorld', () => {
  it('ray casts hit the nearest wall and the ground plane', () => {
    const w = world();
    const hit = w.raycast({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 0, z: 1 }, 50);
    expect(hit?.distance).toBeCloseTo(4.5);
    expect(hit?.boxId).toBe(0);
    const ground = w.raycast({ x: 0, y: 2, z: -5 }, { x: 0, y: -1, z: 0 }, 50);
    expect(ground?.boxId).toBe(-1);
    expect(ground?.distance).toBeCloseTo(2);
    expect(w.lineOfSight({ x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 10 })).toBe(false);
    expect(w.lineOfSight({ x: 0, y: 4, z: 0 }, { x: 0, y: 4, z: 10 })).toBe(true);
  });

  it('reports support height and validates ids', () => {
    const w = world();
    expect(w.supportHeight(5, 0, 1)).toBeCloseTo(0.4);
    expect(w.supportHeight(10, 10, 1)).toBe(0);
    expect(
      () =>
        new CollisionWorld(
          [{ id: 3, ...aabb(0, 0, 0, 1, 1, 1), material: 'x' }],
          aabb(-1, 0, -1, 1, 1, 1),
        ),
    ).toThrow();
  });
});

describe('character mover', () => {
  it('is stopped by walls (no penetration)', () => {
    const w = world();
    const body = { pos: { x: 0, y: 0, z: 0 }, halfWidth: 0.35, height: 1.8, grounded: true };
    for (let i = 0; i < 120; i++) moveCharacter(w, body, { x: 0, y: -0.01, z: 0.1 });
    expect(body.pos.z).toBeLessThanOrEqual(4.5 - 0.35 + 1e-6);
    expect(fitsAt(w, body.pos, 0.35, 1.8)).toBe(true);
  });

  it('steps up low obstacles but not tall crates', () => {
    const w = world();
    const body = { pos: { x: 2, y: 0, z: 0 }, halfWidth: 0.35, height: 1.8, grounded: true };
    for (let i = 0; i < 40; i++) moveCharacter(w, body, { x: 0.1, y: -0.02, z: 0 });
    expect(body.pos.y).toBeCloseTo(0.4, 2);
    const b2 = { pos: { x: -2, y: 0, z: 0 }, halfWidth: 0.35, height: 1.8, grounded: true };
    const r = moveCharacter(w, b2, { x: -2, y: 0, z: 0 });
    expect(r.blockedX).toBe(true);
    expect(b2.pos.x).toBeGreaterThanOrEqual(-4 + 0.35 - 1e-6);
  });

  it('lands on the ground under gravity', () => {
    const w = world();
    const body = { pos: { x: 10, y: 2, z: 10 }, halfWidth: 0.35, height: 1.8, grounded: false };
    let landed = false;
    for (let i = 0; i < 60; i++)
      landed = moveCharacter(w, body, { x: 0, y: -0.1, z: 0 }).landed || landed;
    expect(body.pos.y).toBe(0);
    expect(body.grounded).toBe(true);
    expect(landed).toBe(true);
  });
});
