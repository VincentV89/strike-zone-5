import type { Vec3 } from '../core/math';
import { type Aabb, createRayHit, rayAabb } from '../physics/aabb';
import type { CollisionWorld } from '../physics/collisionWorld';

export type HitPart = 'head' | 'body';

/** Anything that can be hit by a shot. Hitboxes are kept up to date by the owner. */
export interface HitTarget {
  readonly id: number;
  readonly alive: boolean;
  readonly headBox: Aabb;
  readonly bodyBox: Aabb;
}

export interface ShotResult<T extends HitTarget = HitTarget> {
  /** Point where the shot stopped (target hit, wall impact, or max range). */
  point: Vec3;
  normal: Vec3;
  distance: number;
  hitWorld: boolean;
  target: T | null;
  part: HitPart | null;
}

const scratch = createRayHit();

/**
 * Resolves one hitscan shot. The closest intersection wins: a wall in front of a target blocks
 * the shot. At most one target and one part are reported, so damage is applied once per shot.
 */
export function castShot<T extends HitTarget>(
  world: CollisionWorld,
  origin: Vec3,
  direction: Vec3,
  maxRange: number,
  targets: readonly T[],
  ignoreId = -1,
): ShotResult<T> {
  let best = maxRange;
  let hitWorld = false;
  let nx = 0, ny = 0, nz = 0;
  if (world.raycast(origin.x, origin.y, origin.z, direction.x, direction.y, direction.z, maxRange, scratch)) {
    best = scratch.t;
    hitWorld = true;
    nx = scratch.nx;
    ny = scratch.ny;
    nz = scratch.nz;
  }
  let target: T | null = null;
  let part: HitPart | null = null;
  for (const candidate of targets) {
    if (!candidate.alive || candidate.id === ignoreId) continue;
    const tHead = rayAabb(origin.x, origin.y, origin.z, direction.x, direction.y, direction.z, candidate.headBox, best);
    if (tHead >= 0 && tHead < best) {
      best = tHead;
      target = candidate;
      part = 'head';
    }
    const tBody = rayAabb(origin.x, origin.y, origin.z, direction.x, direction.y, direction.z, candidate.bodyBox, best);
    if (tBody >= 0 && tBody < best) {
      best = tBody;
      target = candidate;
      part = 'body';
    }
  }
  if (target) {
    hitWorld = false;
    nx = -direction.x;
    ny = -direction.y;
    nz = -direction.z;
  }
  return {
    point: { x: origin.x + direction.x * best, y: origin.y + direction.y * best, z: origin.z + direction.z * best },
    normal: { x: nx, y: ny, z: nz },
    distance: best,
    hitWorld,
    target,
    part,
  };
}

/** Applies a random cone spread (radians) to a unit direction, writing into `out`. */
export function applySpread(out: Vec3, dir: Vec3, spread: number, random: () => number): Vec3 {
  if (spread <= 0) {
    out.x = dir.x;
    out.y = dir.y;
    out.z = dir.z;
    return out;
  }
  // Orthonormal basis around dir.
  const ux = Math.abs(dir.y) < 0.99 ? 0 : 1;
  const uy = Math.abs(dir.y) < 0.99 ? 1 : 0;
  // right = normalize(cross(dir, up))
  let rx = dir.y * 0 - dir.z * uy;
  let ry = dir.z * ux - dir.x * 0;
  let rz = dir.x * uy - dir.y * ux;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; ry /= rl; rz /= rl;
  // upv = cross(right, dir)
  const vx = ry * dir.z - rz * dir.y;
  const vy = rz * dir.x - rx * dir.z;
  const vz = rx * dir.y - ry * dir.x;
  const angle = random() * Math.PI * 2;
  const radius = Math.sqrt(random()) * Math.tan(spread);
  const ox = Math.cos(angle) * radius;
  const oy = Math.sin(angle) * radius;
  let x = dir.x + rx * ox + vx * oy;
  let y = dir.y + ry * ox + vy * oy;
  let z = dir.z + rz * ox + vz * oy;
  const l = Math.hypot(x, y, z) || 1;
  x /= l; y /= l; z /= l;
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}
