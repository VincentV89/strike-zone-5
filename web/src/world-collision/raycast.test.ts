// raycast and hasLineOfSight (T-WN-12 to T-WN-15, T-WN-42, T-WN-44, T-WN-50; rules BR-WN-R1 to R6,
// L1 to L4).

import { describe, expect, it } from 'vitest';
import type { Aabb, Vec3 } from '../sim-core/index';
import { InvariantError, createRng } from '../sim-core/index';
import { COLLISION_CONFIG } from './collision-config';
import { hasLineOfSight, raycast } from './raycast';
import type { CollisionWorld } from './world';
import { createCollisionWorld } from './world';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const BOUNDS = box(-50, -1, -50, 50, 20, 50);
const FLOOR = box(-50, -1, -50, 50, 0, 50);
const world = (...solids: Aabb[]): CollisionWorld => createCollisionWorld(solids, BOUNDS);
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const EYE = 1.65;

describe('raycast: hits (BR-WN-R4)', () => {
  const w = world(box(0, 0, 0, 2, 2, 2));

  it('reports distance, point and the face normal against the ray on every axis', () => {
    const cases: [Vec3, Vec3, number, Vec3][] = [
      [v(-3, 1, 1), v(1, 0, 0), 3, v(-1, 0, 0)],
      [v(5, 1, 1), v(-1, 0, 0), 3, v(1, 0, 0)],
      [v(1, 1, -4), v(0, 0, 1), 4, v(0, 0, -1)],
      [v(1, 1, 6), v(0, 0, -1), 4, v(0, 0, 1)],
      [v(1, 5, 1), v(0, -1, 0), 3, v(0, 1, 0)],
      [v(1, -3, 1), v(0, 1, 0), 3, v(0, -1, 0)],
    ];
    for (const [origin, dir, distance, normal] of cases) {
      const hit = raycast(w, origin, dir, 100);
      expect(hit, JSON.stringify(origin)).not.toBeNull();
      expect(hit?.distance).toBeCloseTo(distance, 7);
      expect(hit?.normal).toEqual(normal);
      expect(hit?.solidIndex).toBe(0);
      expect(hit?.point.x).toBeCloseTo(origin.x + dir.x * distance, 7);
    }
  });

  it('does not depend on the length of the direction vector', () => {
    const a = raycast(w, v(-3, 1, 1), v(1, 0, 0), 100);
    const b = raycast(w, v(-3, 1, 1), v(250, 0, 0), 100);
    expect(a).toEqual(b);
  });

  it('returns the nearest hit and gives ties to the lowest index', () => {
    const two = world(box(10, 0, 0, 11, 2, 2), box(4, 0, 0, 5, 2, 2));
    expect(raycast(two, v(0, 1, 1), v(1, 0, 0), 100)?.solidIndex).toBe(1);
    const same = world(box(4, 0, 0, 5, 2, 2), box(4, 0, 0, 5, 2, 2));
    expect(raycast(same, v(0, 1, 1), v(1, 0, 0), 100)?.solidIndex).toBe(0);
  });

  it('hits at the edge of the range and misses just beyond it', () => {
    const hit = raycast(w, v(-3, 1, 1), v(1, 0, 0), 3);
    expect(hit).not.toBeNull();
    expect(raycast(w, v(-3, 1, 1), v(1, 0, 0), 2.9)).toBeNull();
  });

  it('misses a box beside the ray', () => {
    expect(raycast(w, v(-3, 5, 1), v(1, 0, 0), 100)).toBeNull();
    expect(raycast(w, v(-3, 1, 1), v(-1, 0, 0), 100)).toBeNull();
  });

  it('returns frozen results', () => {
    const hit = raycast(w, v(-3, 1, 1), v(1, 0, 0), 100);
    expect(Object.isFrozen(hit) && Object.isFrozen(hit?.point) && Object.isFrozen(hit?.normal)).toBe(true);
  });
});

describe('raycast: seams, faces and zero components (BR-WN-R3, AM-NFR-WN-6, T-WN-13, T-WN-50)', () => {
  it('blocks a ray that runs along the seam between two abutting boxes', () => {
    const w = world(box(0, 0, 0, 1, 1, 1), box(1, 0, 0, 2, 1, 1));
    const hit = raycast(w, v(1, -2, 0.5), v(0, 1, 0), 100);
    expect(hit).not.toBeNull();
    expect(hit?.distance).toBeCloseTo(2, 6);
  });

  it('blocks a ray through the seam on a slanted line', () => {
    const w = world(box(0, 0, 0, 1, 1, 1), box(1, 0, 0, 2, 1, 1));
    let blocked = 0;
    for (let i = 0; i < 40; i += 1) {
      const z = 0.05 + i * 0.0225;
      const hit = raycast(w, v(1, -3, z), v(0, 1, 0), 100);
      if (hit !== null) blocked += 1;
    }
    expect(blocked).toBe(40);
  });

  it('hits when the origin lies exactly on an expanded face and the direction has a zero component', () => {
    const w = world(box(0, 0, 0, 1, 1, 1));
    const onTop = raycast(w, v(-2, 1, 0.5), v(1, 0, 0), 100);
    expect(onTop).not.toBeNull();
    expect(onTop?.distance).toBeCloseTo(2, 6);
    expect(raycast(w, v(-2, 1.1, 0.5), v(1, 0, 0), 100)).toBeNull();
    expect(raycast(w, v(-2, -0.1, 0.5), v(1, 0, 0), 100)).toBeNull();
  });

  it('never returns a NaN or infinite distance for rays parallel to an axis', () => {
    const w = world(box(0, 0, 0, 1, 1, 1));
    for (const dir of [v(1, 0, 0), v(0, 1, 0), v(0, 0, 1), v(1e-150, 1, 0), v(1, 1e-200, 1e-200)]) {
      const hit = raycast(w, v(-1, 0.5, 0.5), dir, Infinity);
      if (hit !== null) expect(Number.isFinite(hit.distance)).toBe(true);
    }
  });
});

describe('raycast: origin on or inside a solid (BR-WN-R2, BR-WN-L4, T-WN-42)', () => {
  const w = world(FLOOR, box(2, 0, 2, 4, 3, 4));

  it('gives a distance-0 hit with the origin as point and the reversed direction as normal', () => {
    const hit = raycast(w, v(3, 1, 3), v(0, 1, 0), 100);
    expect(hit?.distance).toBe(0);
    expect(hit?.point).toEqual(v(3, 1, 3));
    expect(hit?.normal.y).toBeCloseTo(-1, 12);
    expect(hit?.solidIndex).toBe(1);
  });

  it('treats a feet-level origin on the top face of an authored floor as inside (documented)', () => {
    for (const dir of [v(1, 0, 0), v(0, 1, 0), v(0, 0, 1), v(1, 1, 1)]) {
      const hit = raycast(w, v(0, 0, 0), dir, 100);
      expect(hit?.distance, JSON.stringify(dir)).toBe(0);
      expect(hit?.solidIndex).toBe(0);
    }
  });

  it('gives a downward ray from an eye point onto an authored floor an upward normal (BR-WN-R6)', () => {
    const hit = raycast(w, v(0, EYE, 0), v(0, -1, 0), 100);
    expect(hit?.distance).toBeCloseTo(EYE, 6);
    expect(hit?.normal).toEqual(v(0, 1, 0));
    expect(hit?.point.y).toBeCloseTo(0, 6);
  });

  it('does not see the playable bounds (BR-WN-R5)', () => {
    const empty = world();
    for (const dir of [v(1, 0, 0), v(0, -1, 0), v(0, 1, 0), v(-1, -1, 1)]) {
      expect(raycast(empty, v(0, 5, 0), dir, Infinity)).toBeNull();
    }
  });
});

describe('raycast: arguments (BR-WN-R1, AM-NFR-WN-10)', () => {
  const w = world(box(0, 0, 0, 1, 1, 1));
  const origin = v(-2, 0.5, 0.5);
  const dir = v(1, 0, 0);

  it('throws InvariantError for a zero, non-finite, underflowing or overflowing direction', () => {
    const bad = [v(0, 0, 0), v(NaN, 0, 0), v(Infinity, 0, 0), v(1e-170, 0, 0), v(1e155, 0, 0)];
    for (const d of bad) expect(() => raycast(w, origin, d, 10), JSON.stringify(d)).toThrow(InvariantError);
  });

  it('accepts the limits of the usable direction range', () => {
    for (const d of [v(1e-160, 0, 0), v(1e154, 0, 0), v(0, 0, -1)]) {
      expect(() => raycast(w, origin, d, 10)).not.toThrow();
    }
  });

  it('throws for a non-finite origin and for NaN maxDist', () => {
    expect(() => raycast(w, v(NaN, 0, 0), dir, 10)).toThrow(InvariantError);
    expect(() => raycast(w, v(0, Infinity, 0), dir, 10)).toThrow(InvariantError);
    expect(() => raycast(w, origin, dir, NaN)).toThrow(InvariantError);
  });

  it('returns null for maxDist at or below zero and accepts +Infinity', () => {
    for (const m of [0, -0, -1, -Infinity, -1e300]) expect(raycast(w, origin, dir, m), String(m)).toBeNull();
    expect(raycast(w, origin, dir, Infinity)?.distance).toBeCloseTo(2, 6);
    expect(raycast(w, origin, dir, Number.MAX_VALUE)?.distance).toBeCloseTo(2, 6);
  });

  it('keeps every distance finite at the coordinate limit (AM-NFR-WN-8)', () => {
    const m = COLLISION_CONFIG.MAX_COORDINATE;
    const big = createCollisionWorld([box(m - 2, m - 2, m - 2, m, m, m)], box(-m, -m, -m, m, m, m));
    const rng = createRng(77);
    let hits = 0;
    for (let i = 0; i < 400; i += 1) {
      const o = v(-m + rng.next() * 10, -m + rng.next() * 10, -m + rng.next() * 10);
      // Aim at a point inside the far box, so most rays hit and the hit count is a real check.
      const target = v(m - 1 + rng.next() * 0.5, m - 1 + rng.next() * 0.5, m - 1 + rng.next() * 0.5);
      const hit = raycast(big, o, v(target.x - o.x, target.y - o.y, target.z - o.z), Infinity);
      if (hit !== null) {
        hits += 1;
        expect(Number.isFinite(hit.distance) && hit.distance >= 0).toBe(true);
        expect(hit.distance).toBeGreaterThan(3e5);
      }
    }
    expect(hits).toBe(400);
  });
});

describe('hasLineOfSight (BR-WN-L1, L2, L4, T-WN-14, T-WN-15)', () => {
  const w = world(FLOOR, box(4, 0, -5, 4.5, 3, 5));

  it('is true across open space and false through a wall', () => {
    expect(hasLineOfSight(w, v(0, EYE, 0), v(3, EYE, 0))).toBe(true);
    expect(hasLineOfSight(w, v(0, EYE, 0), v(8, EYE, 0))).toBe(false);
  });

  it('is symmetric over 500 fixed eye-height pairs that touch no surface (T-WN-14)', () => {
    const rng = createRng(5);
    let seen = 0;
    let blocked = 0;
    for (let i = 0; i < 500; i += 1) {
      const a = v(rng.next() * 20 - 10, 1 + rng.next() * 2, rng.next() * 8 - 4);
      const b = v(rng.next() * 20 - 10, 1 + rng.next() * 2, rng.next() * 8 - 4);
      const ab = hasLineOfSight(w, a, b);
      expect(hasLineOfSight(w, b, a)).toBe(ab);
      if (ab) seen += 1;
      else blocked += 1;
    }
    expect(seen).toBeGreaterThan(20);
    expect(blocked).toBeGreaterThan(20);
  });

  it('a point 5 m behind a wall is never seen, in 10 s of evaluation at 60 Hz (T-WN-15)', () => {
    const rng = createRng(15);
    let evaluations = 0;
    for (let tick = 0; tick < 600; tick += 1) {
      const eye = v(0, EYE, (rng.next() - 0.5) * 6);
      const target = v(9.5, EYE, eye.z + (rng.next() - 0.5) * 2);
      expect(hasLineOfSight(w, eye, target), 'tick ' + tick).toBe(false);
      evaluations += 1;
    }
    expect(evaluations).toBe(600);
    expect(hasLineOfSight(w, v(0, EYE, 0), v(3, EYE, 0))).toBe(true);
  });

  it('lets a target that lies flush on a surface be seen (LOS_END_EPS)', () => {
    expect(hasLineOfSight(w, v(1, EYE, 0), v(4, EYE, 0))).toBe(true);
  });

  it('handles coincident points: true in open space, false on or inside a solid', () => {
    expect(hasLineOfSight(w, v(0, EYE, 0), v(0, EYE, 0))).toBe(true);
    expect(hasLineOfSight(w, v(4.2, 1, 0), v(4.2, 1, 0))).toBe(false);
  });

  it('gives false for a feet-level point on an authored floor, as documented (D-WN-21)', () => {
    expect(hasLineOfSight(w, v(0, 0, 0), v(3, EYE, 0))).toBe(false);
  });

  it('throws for non-finite or out-of-range points', () => {
    expect(() => hasLineOfSight(w, v(NaN, 0, 0), v(0, 0, 0))).toThrow(InvariantError);
    expect(() => hasLineOfSight(w, v(0, 0, 0), v(0, Infinity, 0))).toThrow(InvariantError);
    expect(() => hasLineOfSight(w, v(0, 0, 0), v(COLLISION_CONFIG.MAX_COORDINATE + 1, 0, 0))).toThrow(
      InvariantError,
    );
  });
});

// A proof of no sight between spawns that stand on the floor (RW-WN-3, rule V2, T-WN-76). Both ends
// are lifted by every sample height, the four height pairs are all tested, and a negative control
// on open ground shows the proof can fail.
describe('no-sight proof over the four height pairs (T-WN-76, rule V2)', () => {
  const HEIGHTS: readonly number[] = [0.9, 1.65];
  // Every pair of heights; one pair that sees is enough to deny a "no sight" claim.
  let evaluatedPairs = 0;
  function seenPairs(w: CollisionWorld, a: Vec3, b: Vec3): number {
    let seen = 0;
    for (const ha of HEIGHTS) {
      for (const hb of HEIGHTS) {
        evaluatedPairs += 1;
        if (hasLineOfSight(w, v(a.x, a.y + ha, a.z), v(b.x, b.y + hb, b.z))) seen += 1;
      }
    }
    return seen;
  }

  it('a full-height wall between two spawns on the floor blocks all four pairs, and open ground sees all four', () => {
    const walled = world(FLOOR, box(-0.25, 0, -30, 0.25, 4, 30));
    const open = world(FLOOR);
    const a = v(-6, 0, 2);
    const b = v(6, 0, -3);
    expect(seenPairs(walled, a, b)).toBe(0);
    // Negative control: the same four evaluations on open ground see.
    expect(seenPairs(open, a, b)).toBe(4);
    // Both proofs evaluated all four height pairs (a proof of zero pairs would pass vacuously).
    expect(evaluatedPairs).toBe(8);
  });

  it('a 1.2 m crate hides the low sample ray only, so the proof must count the high pair as sight', () => {
    const crate = world(FLOOR, box(-0.5, 0, -30, 0.5, 1.2, 30));
    const a = v(-6, 0, 0);
    const b = v(6, 0, 0);
    // Lifted 0.9 to 0.9 is blocked; 1.65 to 1.65 passes over the crate; mixed pairs depend on the slope.
    expect(hasLineOfSight(crate, v(-6, 0.9, 0), v(6, 0.9, 0))).toBe(false);
    expect(hasLineOfSight(crate, v(-6, 1.65, 0), v(6, 1.65, 0))).toBe(true);
    expect(seenPairs(crate, a, b)).toBeGreaterThanOrEqual(1);
  });

  it('feet-level points fail open: a proof that skips the lift says no sight on open ground too', () => {
    const open = world(FLOOR);
    expect(hasLineOfSight(open, v(-6, 0, 0), v(6, 0, 0))).toBe(false);
    expect(hasLineOfSight(open, v(-6, 0.001, 0), v(6, 0.001, 0))).toBe(true);
  });
});
