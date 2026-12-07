import { describe, expect, it } from 'vitest';
import { aabb, aabbOverlaps, createRayHit, rayAabb } from '../../src/physics/aabb';
import { CollisionWorld } from '../../src/physics/collisionWorld';
import { type CharacterBody, moveCharacter } from '../../src/physics/characterMotor';
import { Rng } from '../../src/core/rng';

const floor = aabb(-50, -1, -50, 50, 0, 50);

function body(x: number, y: number, z: number): CharacterBody {
  return { position: { x, y, z }, velocity: { x: 0, y: 0, z: 0 }, halfWidth: 0.3, height: 1.8, onGround: true };
}

function simulate(world: CollisionWorld, b: CharacterBody, seconds: number, vx = 0, vz = 0): void {
  for (let t = 0; t < seconds; t += 1 / 60) {
    b.velocity.x = vx;
    b.velocity.z = vz;
    moveCharacter(world, b, 1 / 60);
  }
}

describe('aabb', () => {
  it('rejects inverted boxes', () => {
    expect(() => aabb(1, 0, 0, 0, 1, 1)).toThrow();
  });

  it('touching faces do not overlap', () => {
    expect(aabbOverlaps(aabb(0, 0, 0, 1, 1, 1), aabb(1, 0, 0, 2, 1, 1))).toBe(false);
    expect(aabbOverlaps(aabb(0, 0, 0, 1, 1, 1), aabb(0.5, 0.5, 0.5, 2, 2, 2))).toBe(true);
  });

  it('ray hits the near face with the correct normal', () => {
    const hit = createRayHit();
    const t = rayAabb(-5, 0.5, 0.5, 1, 0, 0, aabb(0, 0, 0, 1, 1, 1), 100, hit);
    expect(t).toBeCloseTo(5);
    expect(hit.nx).toBe(-1);
    expect(rayAabb(-5, 3, 0.5, 1, 0, 0, aabb(0, 0, 0, 1, 1, 1), 100)).toBe(-1);
    expect(rayAabb(-5, 0.5, 0.5, 1, 0, 0, aabb(0, 0, 0, 1, 1, 1), 2)).toBe(-1);
  });
});

describe('CollisionWorld', () => {
  it('DDA raycast matches brute force on random rays', () => {
    const rng = new Rng(9);
    const boxes = [floor];
    for (let i = 0; i < 80; i++) {
      const x = rng.range(-45, 45);
      const z = rng.range(-45, 45);
      boxes.push(aabb(x, 0, z, x + rng.range(0.5, 6), rng.range(0.5, 5), z + rng.range(0.5, 6)));
    }
    const world = new CollisionWorld(boxes, 4);
    const a = createRayHit();
    const b = createRayHit();
    for (let i = 0; i < 400; i++) {
      const ox = rng.range(-48, 48), oy = rng.range(0.2, 4), oz = rng.range(-48, 48);
      let dx = rng.range(-1, 1), dy = rng.range(-0.3, 0.3), dz = rng.range(-1, 1);
      const l = Math.hypot(dx, dy, dz);
      dx /= l; dy /= l; dz /= l;
      const hitA = world.raycast(ox, oy, oz, dx, dy, dz, 120, a);
      const hitB = world.raycastBruteForce(ox, oy, oz, dx, dy, dz, 120, b);
      expect(hitA).toBe(hitB);
      if (hitA) expect(a.t).toBeCloseTo(b.t, 4);
    }
  });

  it('segmentClear is blocked by a wall and clear otherwise', () => {
    const world = new CollisionWorld([floor, aabb(-1, 0, -5, 1, 3, 5)]);
    expect(world.segmentClear(-5, 1.5, 0, 5, 1.5, 0)).toBe(false);
    expect(world.segmentClear(-5, 4, 0, 5, 4, 0)).toBe(true);
  });

  it('groundHeightAt finds the highest surface below a point', () => {
    const world = new CollisionWorld([floor, aabb(0, 0, 0, 2, 3, 2)]);
    expect(world.groundHeightAt(1, 1, 10)).toBeCloseTo(3);
    expect(world.groundHeightAt(5, 5, 10)).toBeCloseTo(0);
  });

  it('requires at least one box', () => {
    expect(() => new CollisionWorld([])).toThrow();
  });
});

describe('character motor', () => {
  it('gravity pulls a body down onto the floor', () => {
    const world = new CollisionWorld([floor]);
    const b = body(0, 3, 0);
    b.onGround = false;
    simulate(world, b, 2);
    expect(b.position.y).toBeCloseTo(0, 3);
    expect(b.onGround).toBe(true);
  });

  it('cannot walk through a wall at any speed', () => {
    const world = new CollisionWorld([floor, aabb(2, 0, -10, 2.5, 4, 10)]);
    for (const speed of [3, 10, 60]) {
      const b = body(0, 0, 0);
      simulate(world, b, 2, speed, 0);
      expect(b.position.x).toBeLessThanOrEqual(2 - 0.3 + 1e-3);
    }
  });

  it('slides along a wall when moving diagonally', () => {
    const world = new CollisionWorld([floor, aabb(2, 0, -10, 2.5, 4, 10)]);
    const b = body(0, 0, 0);
    simulate(world, b, 1, 4, 4);
    expect(b.position.z).toBeGreaterThan(3);
    expect(b.position.x).toBeLessThan(1.71);
  });

  it('steps up low obstacles but not tall ones', () => {
    const step = new CollisionWorld([floor, aabb(1, 0, -2, 3, 0.3, 2)]);
    const b = body(0, 0, 0);
    simulate(step, b, 1, 3, 0);
    expect(b.position.y).toBeCloseTo(0.3, 2);
    expect(b.position.x).toBeGreaterThan(1);

    const wall = new CollisionWorld([floor, aabb(1, 0, -2, 3, 0.9, 2)]);
    const c = body(0, 0, 0);
    simulate(wall, c, 1, 3, 0);
    expect(c.position.y).toBeCloseTo(0, 2);
    expect(c.position.x).toBeLessThan(0.71);
  });

  it('stops at a ceiling when jumping', () => {
    const world = new CollisionWorld([floor, aabb(-5, 2.2, -5, 5, 2.5, 5)]);
    const b = body(0, 0, 0);
    b.velocity.y = 8;
    let hitCeiling = false;
    for (let i = 0; i < 30; i++) {
      const r = moveCharacter(world, b, 1 / 60);
      hitCeiling ||= r.hitCeiling;
    }
    expect(hitCeiling).toBe(true);
    expect(b.position.y + b.height).toBeLessThanOrEqual(2.2 + 1e-3);
  });

  it('ignores zero or negative dt', () => {
    const world = new CollisionWorld([floor]);
    const b = body(0, 0, 0);
    moveCharacter(world, b, 0);
    moveCharacter(world, b, -1);
    expect(b.position).toEqual({ x: 0, y: 0, z: 0 });
  });
});
