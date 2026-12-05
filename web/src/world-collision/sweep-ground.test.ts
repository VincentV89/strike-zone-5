// isCapsuleClear and sweepCapsule (T-WN-11, T-WN-18, T-WN-21, T-WN-41, T-WN-49; rules BR-WN-L3,
// S1, S2) and groundHeight (T-WN-20, T-WN-46; rule BR-WN-Gr1).

import { describe, expect, it } from 'vitest';
import type { Aabb, Capsule, Vec3 } from '../sim-core/index';
import { InvariantError } from '../sim-core/index';
import { COLLISION_CONFIG } from './collision-config';
import { groundHeight } from './ground';
import { isCapsuleClear, sweepCapsule } from './sweep';
import type { CollisionWorld } from './world';
import { createCollisionWorld } from './world';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const SHAPE: Capsule = { radius: 0.35, height: 1.8 };
const BOUNDS = box(-50, -1, -50, 50, 20, 50);
const FLOOR = box(-50, -1, -50, 50, 0, 50);
const world = (...solids: Aabb[]): CollisionWorld => createCollisionWorld([FLOOR, ...solids], BOUNDS);
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

describe('isCapsuleClear (BR-WN-L3)', () => {
  const w = world(box(5, 0, -10, 5.5, 3, 10), box(-10, 1.5, -10, 10, 3, -5));

  it('is true standing on the floor in open space', () => {
    expect(isCapsuleClear(w, v(0, 0, 0), SHAPE)).toBe(true);
  });

  it('is true when touching a wall and false when overlapping it deeper than CONTACT_EPS', () => {
    expect(isCapsuleClear(w, v(5 - SHAPE.radius, 0, 0), SHAPE)).toBe(true);
    expect(isCapsuleClear(w, v(5 - SHAPE.radius + 1e-4, 0, 0), SHAPE)).toBe(false);
    expect(isCapsuleClear(w, v(5 - SHAPE.radius + COLLISION_CONFIG.CONTACT_EPS / 2, 0, 0), SHAPE)).toBe(true);
  });

  it('is false when the head meets a ceiling and true under a high one', () => {
    expect(isCapsuleClear(w, v(0, 0, -7), SHAPE)).toBe(false);
    expect(isCapsuleClear(w, v(0, 0.6, -7), SHAPE)).toBe(false);
    expect(isCapsuleClear(w, v(0, 0, -4), SHAPE)).toBe(true);
  });

  it('is false outside the bounds, in x, z and y, and true at the face', () => {
    expect(isCapsuleClear(w, v(50 - SHAPE.radius, 0, 0), SHAPE)).toBe(true);
    expect(isCapsuleClear(w, v(50 - SHAPE.radius + 0.01, 0, 0), SHAPE)).toBe(false);
    expect(isCapsuleClear(w, v(0, 0, -50 + SHAPE.radius - 0.01), SHAPE)).toBe(false);
    expect(isCapsuleClear(w, v(0, -1.5, 0), SHAPE)).toBe(false);
    expect(isCapsuleClear(w, v(0, 20 - SHAPE.height + 0.1, 0), SHAPE)).toBe(false);
  });

  it('throws for an invalid shape or point', () => {
    expect(() => isCapsuleClear(w, v(0, 0, 0), { radius: 0.01, height: 1.8 })).toThrow(InvariantError);
    expect(() => isCapsuleClear(w, v(0, 0, 0), { radius: 0.35, height: 0.5 })).toThrow(InvariantError);
    expect(() => isCapsuleClear(w, v(NaN, 0, 0), SHAPE)).toThrow(InvariantError);
  });
});

describe('sweepCapsule (BR-WN-S1, S2, T-WN-21)', () => {
  const wall = box(5, 0, -10, 5.5, 3, 10);
  const w = world(wall);

  it('returns null for a clear sweep and for a zero-length clear sweep', () => {
    expect(sweepCapsule(w, v(0, 0, 0), v(3, 0, 0), SHAPE)).toBeNull();
    expect(sweepCapsule(w, v(0, 0, 0), v(0, 0, 0), SHAPE)).toBeNull();
  });

  it('reports the last clear fraction, the pose there, the unit normal and the solid index', () => {
    const hit = sweepCapsule(w, v(0, 0, 0), v(8, 0, 0), SHAPE);
    expect(hit).not.toBeNull();
    const expected = (5 - SHAPE.radius) / 8;
    expect(hit?.fraction).toBeGreaterThan(expected - 1e-6);
    expect(hit?.fraction).toBeLessThanOrEqual(expected + 1e-6);
    expect(hit?.point.x).toBeCloseTo(5 - SHAPE.radius, 5);
    expect(hit?.normal.x).toBeCloseTo(-1, 9);
    expect(hit?.solidIndex).toBe(1);
  });

  it('reports fraction 0 for a start pose that overlaps, with the push-out normal', () => {
    const hit = sweepCapsule(w, v(4.8, 0, 0), v(0, 0, 0), SHAPE);
    expect(hit?.fraction).toBe(0);
    expect(hit?.point).toEqual(v(4.8, 0, 0));
    expect(Math.hypot(hit?.normal.x ?? 0, hit?.normal.y ?? 0, hit?.normal.z ?? 0)).toBeCloseTo(1, 9);
  });

  it('finds a floor on a vertical sweep with an upward normal', () => {
    const hit = sweepCapsule(w, v(0, 3, 0), v(0, -0.5, 0), { radius: 0.35, height: 1.8 });
    expect(hit?.point.y).toBeCloseTo(0, 5);
    expect(hit?.normal.y).toBeCloseTo(1, 9);
    expect(hit?.solidIndex).toBe(0);
  });

  it('does not see the bounds: a sweep out of the bounds in open space is clear', () => {
    const open = createCollisionWorld([], BOUNDS);
    expect(sweepCapsule(open, v(0, 5, 0), v(0, 40, 0), SHAPE)).toBeNull();
  });

  it('throws beyond 2,048 samples and accepts the longest sweep', () => {
    const spacing = COLLISION_CONFIG.SWEEP_SAMPLE_RADIUS_FRACTION * SHAPE.radius;
    const longest = COLLISION_CONFIG.MAX_SWEEP_SAMPLES * spacing;
    const open = createCollisionWorld([], BOUNDS);
    expect(() => sweepCapsule(open, v(0, 5, 0), v(longest - 1e-6, 5, 0), SHAPE)).not.toThrow();
    expect(() => sweepCapsule(open, v(0, 5, 0), v(longest + 1, 5, 0), SHAPE)).toThrow(InvariantError);
    expect(() => sweepCapsule(open, v(0, 5, 0), v(1e5, 5, 0), SHAPE)).toThrow('sweepCapsule: sweep is too long');
  });

  it('never misses a face crossing, at any sample phase', () => {
    const spacing = COLLISION_CONFIG.SWEEP_SAMPLE_RADIUS_FRACTION * SHAPE.radius;
    let found = 0;
    for (let phase = 0; phase < 200; phase += 1) {
      const startX = 1 + (phase / 200) * spacing;
      // The end pose penetrates the wall face by 1 mm.
      const hit = sweepCapsule(w, v(startX, 0, 0), v(5 - SHAPE.radius + 0.001, 0, 0), SHAPE);
      if (hit !== null) found += 1;
    }
    expect(found).toBe(200);
  });

  // A graze of a vertical edge: the centre passes the corner of a box through the diagonal region,
  // so the circle touches the edge and no face. Overlap length is 2 sqrt(2 r p - p squared).
  function cornerGrazeDetections(penetration: number): number {
    const corner = world(box(0, 0, 0, 10, 3, 10));
    const r = SHAPE.radius;
    const a = (r - penetration) / Math.SQRT2;
    const spacing = (COLLISION_CONFIG.SWEEP_SAMPLE_RADIUS_FRACTION * r) / Math.SQRT2;
    let found = 0;
    for (let phase = 0; phase < 200; phase += 1) {
      const s0 = -1 + (phase / 200) * spacing;
      const hit = sweepCapsule(corner, v(-a + s0, 0, -a - s0), v(-a + 1, 0, -a - 1), SHAPE);
      if (hit !== null) found += 1;
    }
    return found;
  }

  it('never misses a corner graze deeper than the documented tolerance 0.0318 r (T-WN-49)', () => {
    const tolerance = SHAPE.radius * (1 - Math.sqrt(1 - 1 / 16));
    expect(cornerGrazeDetections(tolerance * 1.05)).toBe(200);
    expect(cornerGrazeDetections(tolerance * 3)).toBe(200);
  });

  it('can miss a corner graze shallower than the tolerance, which is documented (D-WN-23)', () => {
    const tolerance = SHAPE.radius * (1 - Math.sqrt(1 - 1 / 16));
    const found = cornerGrazeDetections(tolerance * 0.5);
    expect(found).toBeLessThan(200);
    expect(found).toBeGreaterThan(0);
  });
});

describe('groundHeight (BR-WN-Gr1, T-WN-20)', () => {
  const step = COLLISION_CONFIG.STEP_HEIGHT;

  it('returns the top of the floor within the range', () => {
    const w = world();
    expect(groundHeight(w, v(0, 0.3, 0), SHAPE, step, step)).toBe(0);
    expect(groundHeight(w, v(0, 0, 0), SHAPE, 0, 0)).toBe(0);
    expect(groundHeight(w, v(0, -0.3, 0), SHAPE, step, step)).toBe(0);
  });

  it('respects maxDown and maxUp, with CONTACT_EPS slack on the permissive side', () => {
    const w = world();
    const eps = COLLISION_CONFIG.CONTACT_EPS;
    expect(groundHeight(w, v(0, 1, 0), SHAPE, 0, 0.5)).toBeNull();
    expect(groundHeight(w, v(0, 1, 0), SHAPE, 0, 1)).toBe(0);
    expect(groundHeight(w, v(0, 1 + eps / 2, 0), SHAPE, 0, 1)).toBe(0);
    expect(groundHeight(w, v(0, 1 + eps * 3, 0), SHAPE, 0, 1)).toBeNull();
    const high = world(box(-5, 0, -5, 5, 0.4, 5));
    expect(groundHeight(high, v(0, 0, 0), SHAPE, 0.4 - eps / 2, 0.4)).toBe(0.4);
    // The 0.4 block is outside the range, and the floor pose would overlap it: no support.
    expect(groundHeight(high, v(0, 0, 0), SHAPE, 0.4 - eps * 3, 0.4)).toBeNull();
    expect(groundHeight(high, v(10, 0, 0), SHAPE, 0.4 - eps * 3, 0.4)).toBe(0);
  });

  it('returns the highest support, and null when the pose on it would put the head into a roof', () => {
    const stack = world(box(-5, 0, -5, 5, 0.3, 5), box(-5, 0, -5, 5, 0.4, 5));
    expect(groundHeight(stack, v(0, 0.4, 0), SHAPE, 0.4, 0.4)).toBe(0.4);
    const lowRoof = world(box(-5, 0, -5, 5, 0.4, 5), box(-5, 1.8, -5, 5, 2.5, 5));
    // The pose on the 0.4 block meets the roof. Every lower pose overlaps the block itself.
    expect(groundHeight(lowRoof, v(0, 0.2, 0), SHAPE, 0.4, 0.4)).toBeNull();
    expect(groundHeight(lowRoof, v(10, 0.2, 0), SHAPE, 0.4, 0.4)).toBe(0);
  });

  it('needs the footprint to overlap the box strictly and ignores the bounds plane (D-WN-20)', () => {
    const edge = createCollisionWorld([box(0, 0, -5, 5, 0.2, 5)], BOUNDS);
    expect(groundHeight(edge, v(-SHAPE.radius, 0.2, 0), SHAPE, 0.4, 0.4)).toBeNull();
    expect(groundHeight(edge, v(-SHAPE.radius + 0.01, 0.2, 0), SHAPE, 0.4, 0.4)).toBe(0.2);
    const none = createCollisionWorld([], BOUNDS);
    expect(groundHeight(none, v(0, -1, 0), SHAPE, 0.4, 0.4)).toBeNull();
  });

  it('throws for bad scalars and shapes', () => {
    const w = world();
    for (const bad of [NaN, Infinity, -Infinity, -1, COLLISION_CONFIG.MAX_COORDINATE + 1]) {
      expect(() => groundHeight(w, v(0, 0, 0), SHAPE, bad, 0.4), String(bad)).toThrow(InvariantError);
      expect(() => groundHeight(w, v(0, 0, 0), SHAPE, 0.4, bad), String(bad)).toThrow(InvariantError);
    }
    expect(() => groundHeight(w, v(NaN, 0, 0), SHAPE, 0.4, 0.4)).toThrow(InvariantError);
    expect(() => groundHeight(w, v(0, 0, 0), { radius: 0.35, height: 0.1 }, 0.4, 0.4)).toThrow(InvariantError);
  });
});
