// isCapsuleClear and sweepCapsule (business logic model 4.9, 4.10; rules BR-WN-L3, S1, S2).
//
// sweepCapsule is a pure translation test with no sliding, step-up or gravity. It samples the
// path every half radius and bisects at the first overlapping sample. A face crossing or a graze
// along a face is never missed. A graze of a vertical edge or a corner can be missed by up to
// 0.0318 r of penetration (0.0111 m at r = 0.35). That tolerance is documented (D-WN-23).

import type { Capsule, Vec3 } from '../sim-core/index';
import { COLLISION_CONFIG, at, fail } from './collision-config';
import { gather } from './gather';
import { firstOverlap, isClearAt, pushOut } from './overlap';
import type { CollisionWorld, SweepHit } from './world';
import { isPointBounded, isValidShape } from './world';

export function isCapsuleClear(world: CollisionWorld, pos: Vec3, shape: Capsule): boolean {
  const px = pos.x;
  const py = pos.y;
  const pz = pos.z;
  const r = shape.radius;
  const h = shape.height;
  if (!isPointBounded(px, py, pz)) fail('isCapsuleClear: pos is not a bounded finite point');
  if (!isValidShape(r, h)) fail('isCapsuleClear: shape is not a valid capsule');
  const candidates = gather(world, px - r, py, pz - r, px + r, py + h, pz + r);
  return isClearAt(world, candidates, px, py, pz, r, h);
}

function unitNormal(dx: number, dy: number, dz: number): Vec3 {
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (!(len > 0)) return Object.freeze({ x: 0, y: 1, z: 0 });
  return Object.freeze({ x: dx / len, y: dy / len, z: dz / len });
}

export function sweepCapsule(
  world: CollisionWorld,
  from: Vec3,
  to: Vec3,
  shape: Capsule,
): SweepHit | null {
  const fx = from.x;
  const fy = from.y;
  const fz = from.z;
  const tx = to.x;
  const ty = to.y;
  const tz = to.z;
  const r = shape.radius;
  const h = shape.height;
  if (!isPointBounded(fx, fy, fz)) fail('sweepCapsule: from is not a bounded finite point');
  if (!isPointBounded(tx, ty, tz)) fail('sweepCapsule: to is not a bounded finite point');
  if (!isValidShape(r, h)) fail('sweepCapsule: shape is not a valid capsule');
  const ddx = tx - fx;
  const ddy = ty - fy;
  const ddz = tz - fz;
  const length = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
  const spacing = COLLISION_CONFIG.SWEEP_SAMPLE_RADIUS_FRACTION * r;
  const rawSamples = Math.ceil(length / spacing);
  if (!(rawSamples <= COLLISION_CONFIG.MAX_SWEEP_SAMPLES)) fail('sweepCapsule: sweep is too long');
  const samples = Math.max(1, rawSamples);

  const candidates = gather(
    world,
    Math.min(fx, tx) - r,
    Math.min(fy, ty),
    Math.min(fz, tz) - r,
    Math.max(fx, tx) + r,
    Math.max(fy, ty) + h,
    Math.max(fz, tz) + r,
  );

  // The first sample is the start pose.
  const startHit = firstOverlap(world, candidates, fx, fy, fz, r, h);
  if (startHit >= 0) {
    const p = pushOut(at(world.solids, startHit), fx, fy, fz, r, h);
    return Object.freeze({
      fraction: 0,
      point: Object.freeze({ x: fx, y: fy, z: fz }),
      normal: unitNormal(p.dx, p.dy, p.dz),
      solidIndex: startHit,
    });
  }
  let clearT = 0;
  for (let i = 1; i <= samples; i += 1) {
    const t = i / samples;
    const hit = firstOverlap(world, candidates, fx + ddx * t, fy + ddy * t, fz + ddz * t, r, h);
    if (hit < 0) {
      clearT = t;
      continue;
    }
    // Bisect between the last clear fraction and this overlapping one.
    let lo = clearT;
    let hi = t;
    for (let b = 0; b < COLLISION_CONFIG.SWEEP_BISECTIONS; b += 1) {
      const mid = (lo + hi) * 0.5;
      const midHit = firstOverlap(world, candidates, fx + ddx * mid, fy + ddy * mid, fz + ddz * mid, r, h);
      if (midHit < 0) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    const hx = fx + ddx * hi;
    const hy = fy + ddy * hi;
    const hz = fz + ddz * hi;
    const k = firstOverlap(world, candidates, hx, hy, hz, r, h);
    const solidIndex = k >= 0 ? k : hit;
    const p = pushOut(at(world.solids, solidIndex), hx, hy, hz, r, h);
    return Object.freeze({
      fraction: lo,
      point: Object.freeze({ x: fx + ddx * lo, y: fy + ddy * lo, z: fz + ddz * lo }),
      normal: unitNormal(p.dx, p.dy, p.dz),
      solidIndex,
    });
  }
  return null;
}
