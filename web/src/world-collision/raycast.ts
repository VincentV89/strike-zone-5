// raycast and hasLineOfSight (business logic model 4.7, 4.8; rules BR-WN-R1 to R6, L1 to L4;
// amendments AM-NFR-WN-6 and AM-DSN-WN-1).
//
// Boxes are tested inclusive and expanded by SLAB_EPS, so a ray through the seam between two
// abutting boxes is blocked. A zero direction component is tested by an explicit range check on
// that axis and never divides. The origin is a point: an origin on or inside a solid is a
// distance-0 hit for every direction, so callers pass eye or muzzle points above the floor.
// Rays see authored solids only and never the bounds (D-WN-6).

import type { Vec3 } from '../sim-core/index';
import { COLLISION_CONFIG, at, fail } from './collision-config';
import { gather } from './gather';
import type { CollisionWorld, RayHit } from './world';
import { isPointBounded } from './world';

// Entry time of the ray into the slab [lo, hi] on one axis. A zero component gives -Infinity
// inside the slab and +Infinity outside it (an empty interval together with axisFar).
function axisNear(o: number, d: number, lo: number, hi: number): number {
  if (d === 0) return o >= lo && o <= hi ? -Infinity : Infinity;
  const t1 = (lo - o) / d;
  const t2 = (hi - o) / d;
  return Math.min(t1, t2);
}

function axisFar(o: number, d: number, lo: number, hi: number): number {
  if (d === 0) return o >= lo && o <= hi ? Infinity : -Infinity;
  const t1 = (lo - o) / d;
  const t2 = (hi - o) / d;
  return Math.max(t1, t2);
}

// True when the point lies on or inside any solid (inclusive, expanded by SLAB_EPS).
function pointOnOrInside(world: CollisionWorld, x: number, y: number, z: number): boolean {
  const eps = COLLISION_CONFIG.SLAB_EPS;
  const candidates = gather(world, x, y, z, x, y, z);
  for (const k of candidates) {
    const b = at(world.solids, k);
    if (
      x >= b.min.x - eps &&
      x <= b.max.x + eps &&
      y >= b.min.y - eps &&
      y <= b.max.y + eps &&
      z >= b.min.z - eps &&
      z <= b.max.z + eps
    ) {
      return true;
    }
  }
  return false;
}

export function raycast(
  world: CollisionWorld,
  origin: Vec3,
  dir: Vec3,
  maxDist: number,
): RayHit | null {
  const ox = origin.x;
  const oy = origin.y;
  const oz = origin.z;
  const rx = dir.x;
  const ry = dir.y;
  const rz = dir.z;
  if (!isPointBounded(ox, oy, oz)) fail('raycast: origin is not a bounded finite point');
  if (!(Number.isFinite(rx) && Number.isFinite(ry) && Number.isFinite(rz))) {
    fail('raycast: dir is not a finite vector');
  }
  // One negated check rejects a zero, underflowing or overflowing direction.
  const lenSq = rx * rx + ry * ry + rz * rz;
  if (!(lenSq > 0 && lenSq <= Number.MAX_VALUE)) fail('raycast: dir has no usable length');
  if (typeof maxDist !== 'number' || Number.isNaN(maxDist)) {
    fail('raycast: maxDist is not a number');
  }
  if (!(maxDist > 0)) return null;

  const len = Math.sqrt(lenSq);
  const dx = rx / len;
  const dy = ry / len;
  const dz = rz / len;
  const eps = COLLISION_CONFIG.SLAB_EPS;

  // Every coordinate is within MAX_COORDINATE, so no hit can lie further than 4 * MAX_COORDINATE.
  const reach = Math.min(maxDist, 4 * COLLISION_CONFIG.MAX_COORDINATE);
  const ex = ox + dx * reach;
  const ey = oy + dy * reach;
  const ez = oz + dz * reach;
  const candidates = gather(
    world,
    Math.min(ox, ex),
    Math.min(oy, ey),
    Math.min(oz, ez),
    Math.max(ox, ex),
    Math.max(oy, ey),
    Math.max(oz, ez),
  );

  let bestDist = Infinity;
  let bestIndex = -1;
  let bestNx = 0;
  let bestNy = 0;
  let bestNz = 0;
  for (const k of candidates) {
    const b = at(world.solids, k);
    const nearX = axisNear(ox, dx, b.min.x - eps, b.max.x + eps);
    const nearY = axisNear(oy, dy, b.min.y - eps, b.max.y + eps);
    const nearZ = axisNear(oz, dz, b.min.z - eps, b.max.z + eps);
    const tNear = Math.max(nearX, nearY, nearZ);
    const tFar = Math.min(
      axisFar(ox, dx, b.min.x - eps, b.max.x + eps),
      axisFar(oy, dy, b.min.y - eps, b.max.y + eps),
      axisFar(oz, dz, b.min.z - eps, b.max.z + eps),
    );
    if (!(tNear <= tFar && tFar >= 0)) continue;
    const entry = Math.max(tNear, 0);
    if (!(entry <= maxDist && entry < bestDist) || !Number.isFinite(entry)) continue;
    bestDist = entry;
    bestIndex = k;
    if (tNear <= 0) {
      // Origin on or inside the expanded box: distance 0, normal against the ray.
      bestNx = -dx;
      bestNy = -dy;
      bestNz = -dz;
    } else if (nearX >= nearY && nearX >= nearZ) {
      bestNx = dx > 0 ? -1 : 1;
      bestNy = 0;
      bestNz = 0;
    } else if (nearY >= nearZ) {
      bestNx = 0;
      bestNy = dy > 0 ? -1 : 1;
      bestNz = 0;
    } else {
      bestNx = 0;
      bestNy = 0;
      bestNz = dz > 0 ? -1 : 1;
    }
  }
  if (bestIndex < 0) return null;
  return Object.freeze({
    distance: bestDist,
    point: Object.freeze({ x: ox + dx * bestDist, y: oy + dy * bestDist, z: oz + dz * bestDist }),
    normal: Object.freeze({ x: bestNx, y: bestNy, z: bestNz }),
    solidIndex: bestIndex,
  });
}

export function hasLineOfSight(world: CollisionWorld, from: Vec3, to: Vec3): boolean {
  const fx = from.x;
  const fy = from.y;
  const fz = from.z;
  const tx = to.x;
  const ty = to.y;
  const tz = to.z;
  if (!isPointBounded(fx, fy, fz)) fail('hasLineOfSight: from is not a bounded finite point');
  if (!isPointBounded(tx, ty, tz)) fail('hasLineOfSight: to is not a bounded finite point');
  const ddx = tx - fx;
  const ddy = ty - fy;
  const ddz = tz - fz;
  const len = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
  // Coincident points: sight exists when the point is not on or inside a solid (BR-WN-L1, L4).
  if (len <= COLLISION_CONFIG.LOS_END_EPS) return !pointOnOrInside(world, fx, fy, fz);
  // The judged locals go on as a fresh literal, so raycast never reads the caller's object again.
  const hit = raycast(
    world,
    { x: fx, y: fy, z: fz },
    { x: ddx, y: ddy, z: ddz },
    len - COLLISION_CONFIG.LOS_END_EPS,
  );
  return hit === null;
}
