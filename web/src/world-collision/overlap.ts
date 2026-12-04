// Cylinder-versus-box predicate, shortest-axis push-out and clearance (business logic model 4.1, 4.3).
//
// A capsule at (px, py, pz) is the vertical cylinder with a circle footprint of radius r around
// (px, pz) and the vertical span [py, py + h] (decisions D-WN-1, D-WN-2). Overlap means a
// penetration deeper than CONTACT_EPS. Touching is clear (D-WN-17). All functions are pure and
// take the pose as numbers so the hot paths allocate nothing.

import { COLLISION_CONFIG, at } from './collision-config';
import type { Aabb } from '../sim-core/index';
import type { CollisionWorld } from './world';

export interface Push {
  readonly dx: number;
  readonly dy: number;
  readonly dz: number;
  /** Unit horizontal normal of the push, or 0 and 0 for a vertical push. */
  readonly nx: number;
  readonly nz: number;
}

export interface HorizontalExit {
  readonly dx: number;
  readonly dz: number;
  readonly mag: number;
  readonly nx: number;
  readonly nz: number;
}

function clampTo(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** True when the footprint circle strictly overlaps the box footprint (no vertical test). */
export function footprintHit(box: Aabb, px: number, pz: number, r: number): boolean {
  const ddx = px - clampTo(px, box.min.x, box.max.x);
  const ddz = pz - clampTo(pz, box.min.z, box.max.z);
  return ddx * ddx + ddz * ddz < r * r;
}

export function overlapsBox(
  box: Aabb,
  px: number,
  py: number,
  pz: number,
  r: number,
  h: number,
): boolean {
  const eps = COLLISION_CONFIG.CONTACT_EPS;
  if (!(box.max.y > py + eps && box.min.y < py + h - eps)) return false;
  const ddx = px - clampTo(px, box.min.x, box.max.x);
  const ddz = pz - clampTo(pz, box.min.z, box.max.z);
  const rr = r - eps;
  return ddx * ddx + ddz * ddz < rr * rr;
}

/** The smallest horizontal translation that takes the circle out of the box footprint. */
export function horizontalExit(box: Aabb, px: number, pz: number, r: number): HorizontalExit {
  const ddx = px - clampTo(px, box.min.x, box.max.x);
  const ddz = pz - clampTo(pz, box.min.z, box.max.z);
  const d2 = ddx * ddx + ddz * ddz;
  if (d2 > 0) {
    const d = Math.sqrt(d2);
    const k = (r - d) / d;
    return { dx: ddx * k, dz: ddz * k, mag: r - d, nx: ddx / d, nz: ddz / d };
  }
  // The centre lies inside the footprint: leave through the nearest face. Ties: -x, +x, -z, +z.
  const toMinX = px - box.min.x + r;
  const toMaxX = box.max.x - px + r;
  const toMinZ = pz - box.min.z + r;
  const toMaxZ = box.max.z - pz + r;
  let best = toMinX;
  let dx = -toMinX;
  let dz = 0;
  let nx = -1;
  let nz = 0;
  if (toMaxX < best) {
    best = toMaxX;
    dx = toMaxX;
    nx = 1;
  }
  if (toMinZ < best) {
    best = toMinZ;
    dx = 0;
    dz = -toMinZ;
    nx = 0;
    nz = -1;
  }
  if (toMaxZ < best) {
    best = toMaxZ;
    dx = 0;
    dz = toMaxZ;
    nx = 0;
    nz = 1;
  }
  return { dx, dz, mag: best, nx, nz };
}

/** Smallest translation that clears one overlapping box. Ties: up, then horizontal, then down. */
export function pushOut(
  box: Aabb,
  px: number,
  py: number,
  pz: number,
  r: number,
  h: number,
): Push {
  const up = box.max.y - py;
  const down = py + h - box.min.y;
  const side = horizontalExit(box, px, pz, r);
  if (up <= side.mag && up <= down) return { dx: 0, dy: up, dz: 0, nx: 0, nz: 0 };
  if (side.mag <= down) return { dx: side.dx, dy: 0, dz: side.dz, nx: side.nx, nz: side.nz };
  return { dx: 0, dy: -down, dz: 0, nx: 0, nz: 0 };
}

/** Index of the first overlapping solid among the candidates (ascending), or -1. */
export function firstOverlap(
  world: CollisionWorld,
  candidates: readonly number[],
  px: number,
  py: number,
  pz: number,
  r: number,
  h: number,
): number {
  for (const k of candidates) {
    if (overlapsBox(at(world.solids, k), px, py, pz, r, h)) return k;
  }
  return -1;
}

export interface Depenetrated {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** False when overlap remained after the push-out passes. */
  readonly clear: boolean;
}

/** Applies the shortest push-out of the first overlapping solid, up to MAX_DEPEN_ITERATIONS times. */
export function depenetrate(
  world: CollisionWorld,
  candidates: readonly number[],
  px: number,
  py: number,
  pz: number,
  r: number,
  h: number,
): Depenetrated {
  let x = px;
  let y = py;
  let z = pz;
  for (let pass = 0; pass < COLLISION_CONFIG.MAX_DEPEN_ITERATIONS; pass += 1) {
    const k = firstOverlap(world, candidates, x, y, z, r, h);
    if (k < 0) return { x, y, z, clear: true };
    const p = pushOut(at(world.solids, k), x, y, z, r, h);
    x += p.dx;
    y += p.dy;
    z += p.dz;
  }
  return { x, y, z, clear: firstOverlap(world, candidates, x, y, z, r, h) < 0 };
}

/** Inside the bounds (with CONTACT_EPS slack) and overlapping no candidate solid. */
export function isClearAt(
  world: CollisionWorld,
  candidates: readonly number[],
  px: number,
  py: number,
  pz: number,
  r: number,
  h: number,
): boolean {
  const b = world.bounds;
  const eps = COLLISION_CONFIG.CONTACT_EPS;
  if (
    !(
      px - r >= b.min.x - eps &&
      px + r <= b.max.x + eps &&
      pz - r >= b.min.z - eps &&
      pz + r <= b.max.z + eps &&
      py >= b.min.y - eps &&
      py + h <= b.max.y + eps
    )
  ) {
    return false;
  }
  return firstOverlap(world, candidates, px, py, pz, r, h) < 0;
}
