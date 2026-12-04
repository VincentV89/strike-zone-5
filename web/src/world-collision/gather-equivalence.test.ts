// Local gather equivalence (T-WN-43, rule BR-WN-C1, decision D-WN-24).
//
// Two checks. First, public queries are compared with a naive in-test oracle that scans every
// solid. Second, adding solids far from every query (appended after the real ones, so indices do
// not shift) changes no result of any query. Both prove that the gather only drops solids that
// cannot take part. Each check asserts that its corpus produced hits and misses, so an empty
// corpus cannot pass.

import { describe, expect, it } from 'vitest';
import type { Aabb, Capsule, Vec3 } from '../sim-core/index';
import { createRng } from '../sim-core/index';
import { COLLISION_CONFIG } from './collision-config';
import { moveCapsule } from './move';
import { hasLineOfSight, raycast } from './raycast';
import { groundHeight } from './ground';
import { isCapsuleClear, sweepCapsule } from './sweep';
import type { CollisionWorld } from './world';
import { createCollisionWorld } from './world';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const SHAPE: Capsule = { radius: 0.35, height: 1.8 };
const BOUNDS = box(-40, -1, -40, 40, 20, 40);
const OPTS = { stepHeight: COLLISION_CONFIG.STEP_HEIGHT };
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

function randomSolids(seed: number, count: number): Aabb[] {
  const rng = createRng(seed);
  const solids: Aabb[] = [box(-40, -1, -40, 40, 0, 40)];
  for (let i = 0; i < count; i += 1) {
    const x = rng.next() * 60 - 30;
    const z = rng.next() * 60 - 30;
    const w = 0.2 + rng.next() * 4;
    const d = 0.2 + rng.next() * 4;
    const h = 0.2 + rng.next() * 3.5;
    solids.push(box(x, 0, z, x + w, h, z + d));
  }
  return solids;
}

function withDistractors(solids: readonly Aabb[]): Aabb[] {
  const out = solids.slice();
  for (let i = 0; i < 150; i += 1) out.push(box(5000 + i * 3, 0, 5000, 5002 + i * 3, 3, 5002));
  return out;
}

// Naive oracle: the slab test of the design over every solid, with no filter.
function naiveRay(solids: readonly Aabb[], o: Vec3, d: Vec3): { distance: number; index: number } | null {
  const len = Math.sqrt(d.x * d.x + d.y * d.y + d.z * d.z);
  const dir = [d.x / len, d.y / len, d.z / len];
  const org = [o.x, o.y, o.z];
  let best: { distance: number; index: number } | null = null;
  solids.forEach((b, index) => {
    const lo = [b.min.x - 1e-9, b.min.y - 1e-9, b.min.z - 1e-9];
    const hi = [b.max.x + 1e-9, b.max.y + 1e-9, b.max.z + 1e-9];
    let near = -Infinity;
    let far = Infinity;
    for (let a = 0; a < 3; a += 1) {
      const da = dir[a] ?? 0;
      const oa = org[a] ?? 0;
      const la = lo[a] ?? 0;
      const ha = hi[a] ?? 0;
      if (da === 0) {
        if (oa < la || oa > ha) return;
        continue;
      }
      const t1 = (la - oa) / da;
      const t2 = (ha - oa) / da;
      near = Math.max(near, Math.min(t1, t2));
      far = Math.min(far, Math.max(t1, t2));
    }
    if (near <= far && far >= 0) {
      const distance = Math.max(near, 0);
      if (best === null || distance < best.distance) best = { distance, index };
    }
  });
  return best;
}

function naiveClear(solids: readonly Aabb[], p: Vec3, shape: Capsule): boolean {
  const eps = COLLISION_CONFIG.CONTACT_EPS;
  const r = shape.radius;
  const h = shape.height;
  if (p.x - r < BOUNDS.min.x - eps || p.x + r > BOUNDS.max.x + eps) return false;
  if (p.z - r < BOUNDS.min.z - eps || p.z + r > BOUNDS.max.z + eps) return false;
  if (p.y < BOUNDS.min.y - eps || p.y + h > BOUNDS.max.y + eps) return false;
  for (const b of solids) {
    if (!(b.max.y > p.y + eps && b.min.y < p.y + h - eps)) continue;
    const dx = p.x - Math.max(b.min.x, Math.min(b.max.x, p.x));
    const dz = p.z - Math.max(b.min.z, Math.min(b.max.z, p.z));
    if (dx * dx + dz * dz < (r - eps) * (r - eps)) return false;
  }
  return true;
}

describe('gather equivalence against a naive oracle (T-WN-43)', () => {
  // 300 solids: the floor and 299 seeded random boxes (T-WN-43).
  const solids = randomSolids(11, 299);
  const world = createCollisionWorld(solids, BOUNDS);

  it('raycast gives the nearest hit and the lowest index, as a scan of every solid does', () => {
    const rng = createRng(99);
    let hits = 0;
    let misses = 0;
    for (let i = 0; i < 2000; i += 1) {
      const o = v(rng.next() * 60 - 30, 0.5 + rng.next() * 3, rng.next() * 60 - 30);
      const d = v(rng.next() - 0.5, (rng.next() - 0.5) * 0.4, rng.next() - 0.5);
      if (d.x === 0 && d.y === 0 && d.z === 0) continue;
      const got = raycast(world, o, d, 50);
      const want = naiveRay(solids, o, d);
      const wantInRange = want !== null && want.distance <= 50 ? want : null;
      if (wantInRange === null) {
        expect(got).toBeNull();
        misses += 1;
      } else {
        expect(got?.solidIndex).toBe(wantInRange.index);
        expect(got?.distance).toBeCloseTo(wantInRange.distance, 9);
        hits += 1;
      }
    }
    expect(hits).toBeGreaterThan(300);
    expect(misses).toBeGreaterThan(10);
  });

  it('isCapsuleClear agrees with a scan of every solid', () => {
    const rng = createRng(3);
    let clear = 0;
    let blocked = 0;
    for (let i = 0; i < 2000; i += 1) {
      const p = v(rng.next() * 76 - 38, rng.next() < 0.7 ? 0 : rng.next() * 3, rng.next() * 76 - 38);
      const got = isCapsuleClear(world, p, SHAPE);
      expect(got).toBe(naiveClear(solids, p, SHAPE));
      if (got) clear += 1;
      else blocked += 1;
    }
    expect(clear).toBeGreaterThan(20);
    expect(blocked).toBeGreaterThan(200);
  });
});

describe('solids far from every query change no result (T-WN-43)', () => {
  const near = randomSolids(21, 50);
  const a = createCollisionWorld(near, BOUNDS);
  const b: CollisionWorld = createCollisionWorld(withDistractors(near), BOUNDS);

  it('gives equal results for moveCapsule, raycast, hasLineOfSight, sweepCapsule, groundHeight and isCapsuleClear', () => {
    const rng = createRng(1234);
    let moved = 0;
    let rays = 0;
    let sweeps = 0;
    let grounded = 0;
    for (let i = 0; i < 300; i += 1) {
      const p = v(rng.next() * 60 - 30, rng.next() < 0.5 ? 0 : rng.next() * 2, rng.next() * 60 - 30);
      const vel = v((rng.next() - 0.5) * 16, (rng.next() - 0.7) * 6, (rng.next() - 0.5) * 16);
      const ra = moveCapsule(a, p, vel, SHAPE, 1 / 60, OPTS);
      expect(moveCapsule(b, p, vel, SHAPE, 1 / 60, OPTS)).toEqual(ra);
      if (ra.hitWall || ra.grounded) moved += 1;
      if (ra.grounded) grounded += 1;
      const eye = v(p.x, 1.65, p.z);
      const target = v(rng.next() * 60 - 30, 1.65, rng.next() * 60 - 30);
      const rayA = raycast(a, eye, v(target.x - eye.x, 0.01, target.z - eye.z), 80);
      expect(raycast(b, eye, v(target.x - eye.x, 0.01, target.z - eye.z), 80)).toEqual(rayA);
      if (rayA !== null) rays += 1;
      expect(hasLineOfSight(b, eye, target)).toBe(hasLineOfSight(a, eye, target));
      const sweepA = sweepCapsule(a, p, v(target.x, 0, target.z), SHAPE);
      expect(sweepCapsule(b, p, v(target.x, 0, target.z), SHAPE)).toEqual(sweepA);
      if (sweepA !== null) sweeps += 1;
      expect(groundHeight(b, p, SHAPE, 0.4, 0.4)).toBe(groundHeight(a, p, SHAPE, 0.4, 0.4));
      expect(isCapsuleClear(b, p, SHAPE)).toBe(isCapsuleClear(a, p, SHAPE));
    }
    expect(moved).toBeGreaterThan(100);
    expect(rays).toBeGreaterThan(30);
    expect(sweeps).toBeGreaterThan(30);
    expect(grounded).toBeGreaterThan(50);
  });
});

describe('boundary-ray grid against the in-test oracle (T-WN-50)', () => {
  const unit = box(0, 0, 0, 1, 1, 1);
  const abutting = [box(0, 0, 0, 1, 1, 1), box(1, 0, 0, 2, 1, 1)];

  function grid(solids: readonly Aabb[]): { rays: number; hits: number; zeroComponent: number; seams: number } {
    const w = createCollisionWorld(solids, BOUNDS);
    let rays = 0;
    let hits = 0;
    let zeroComponent = 0;
    let seams = 0;
    // Origins on a grid of quarter metres around the boxes, including the faces and the seam plane.
    for (let ix = -4; ix <= 12; ix += 1) {
      for (let iy = -4; iy <= 8; iy += 1) {
        for (let iz = -4; iz <= 8; iz += 1) {
          const o = v(ix / 4, iy / 4, iz / 4);
          for (const d of [v(1, 0, 0), v(-1, 0, 0), v(0, 1, 0), v(0, -1, 0), v(0, 0, 1), v(0, 0, -1), v(1, 1, 0), v(-1, 0, 1), v(1, 1, 1), v(-2, -1, 1)]) {
            const got = raycast(w, o, d, 50);
            const want = naiveRay(solids, o, d);
            const wantInRange = want !== null && want.distance <= 50 ? want : null;
            rays += 1;
            if (d.x === 0 || d.y === 0 || d.z === 0) zeroComponent += 1;
            if (wantInRange === null) {
              expect(got, JSON.stringify([o, d])).toBeNull();
            } else {
              hits += 1;
              expect(got?.solidIndex, JSON.stringify([o, d])).toBe(wantInRange.index);
              expect(got?.distance).toBeCloseTo(wantInRange.distance, 9);
              if (o.x === 1 && solids.length === 2) seams += 1;
            }
          }
        }
      }
    }
    return { rays, hits, zeroComponent, seams };
  }

  it('one box: every ray agrees with the oracle, with positive hit and zero-component counts', () => {
    const out = grid([unit]);
    expect(out.rays).toBe(17 * 13 * 13 * 10);
    expect(out.hits).toBeGreaterThan(2000);
    expect(out.zeroComponent).toBeGreaterThan(10000);
  });

  it('two abutting boxes: rays on and through the seam plane are blocked, as the oracle says', () => {
    const out = grid(abutting);
    expect(out.hits).toBeGreaterThan(3000);
    expect(out.seams).toBeGreaterThan(300);
  });
});
