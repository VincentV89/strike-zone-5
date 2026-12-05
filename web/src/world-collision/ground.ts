// groundHeight, the ground probe and the exact vertical sweep (business logic model 4.4, 4.5;
// rules BR-WN-Gr1, BR-WN-M9). Only authored solids are supports. The bounds plane is not (D-WN-20).

import type { Capsule, Vec3 } from '../sim-core/index';
import { COLLISION_CONFIG, at, fail, isBounded } from './collision-config';
import { gather } from './gather';
import { footprintHit, isClearAt } from './overlap';
import type { CollisionWorld } from './world';
import { isPointBounded, isValidShape } from './world';

/**
 * Highest clear authored support top in [py - maxDown - eps, py + maxUp + eps] below the footprint
 * of the circle at (px, pz), or null. The candidates must cover the vertical span
 * [py - maxDown, py + maxUp + h].
 */
export function groundHeightAt(
  world: CollisionWorld,
  candidates: readonly number[],
  px: number,
  py: number,
  pz: number,
  r: number,
  h: number,
  maxUp: number,
  maxDown: number,
): number | null {
  const eps = COLLISION_CONFIG.CONTACT_EPS;
  const lo = py - maxDown - eps;
  const hi = py + maxUp + eps;
  const tops: number[] = [];
  for (const k of candidates) {
    const box = at(world.solids, k);
    if (box.max.y >= lo && box.max.y <= hi && footprintHit(box, px, pz, r)) tops.push(box.max.y);
  }
  tops.sort((a, b) => b - a);
  for (const top of tops) {
    if (isClearAt(world, candidates, px, top, pz, r, h)) return top;
  }
  return null;
}

/** True when an authored support top lies within GROUND_PROBE below the feet (or at them). */
export function hasSupport(
  world: CollisionWorld,
  candidates: readonly number[],
  px: number,
  py: number,
  pz: number,
  r: number,
): boolean {
  const eps = COLLISION_CONFIG.CONTACT_EPS;
  const lo = py - COLLISION_CONFIG.GROUND_PROBE - eps;
  const hi = py + eps;
  for (const k of candidates) {
    const box = at(world.solids, k);
    if (box.max.y >= lo && box.max.y <= hi && footprintHit(box, px, pz, r)) return true;
  }
  return false;
}

export interface VerticalResult {
  readonly y: number;
  /** A floor stopped a fall, or a ceiling stopped a rise. */
  readonly hit: boolean;
}

/**
 * Exact vertical move of the capsule along y. A fall or a rise of any size stops at the first
 * floor or ceiling in range, so a floor of any thickness is never passed.
 */
export function sweepVertical(
  world: CollisionWorld,
  candidates: readonly number[],
  px: number,
  py: number,
  pz: number,
  r: number,
  h: number,
  dy: number,
): VerticalResult {
  const eps = COLLISION_CONFIG.CONTACT_EPS;
  if (dy < 0) {
    let best = -Infinity;
    for (const k of candidates) {
      const box = at(world.solids, k);
      const top = box.max.y;
      if (top >= py + dy - eps && top <= py + eps && top > best && footprintHit(box, px, pz, r)) {
        best = top;
      }
    }
    return best === -Infinity ? { y: py + dy, hit: false } : { y: best, hit: true };
  }
  if (dy > 0) {
    let best = Infinity;
    for (const k of candidates) {
      const box = at(world.solids, k);
      const bottom = box.min.y;
      if (
        bottom >= py + h - eps &&
        bottom <= py + h + dy + eps &&
        bottom < best &&
        footprintHit(box, px, pz, r)
      ) {
        best = bottom;
      }
    }
    return best === Infinity ? { y: py + dy, hit: false } : { y: best - h, hit: true };
  }
  return { y: py, hit: false };
}

/**
 * Highest authored support top within [pos.y - maxDown, pos.y + maxUp] (with CONTACT_EPS slack)
 * whose resulting pose is clear, else null. pos is the feet centre.
 */
export function groundHeight(
  world: CollisionWorld,
  pos: Vec3,
  shape: Capsule,
  maxUp: number,
  maxDown: number,
): number | null {
  const px = pos.x;
  const py = pos.y;
  const pz = pos.z;
  const r = shape.radius;
  const h = shape.height;
  const max = COLLISION_CONFIG.MAX_COORDINATE;
  if (!isPointBounded(px, py, pz)) fail('groundHeight: pos is not a bounded finite point');
  if (!(isBounded(maxUp, max) && maxUp >= 0)) {
    fail('groundHeight: maxUp is not a finite number in range');
  }
  if (!(isBounded(maxDown, max) && maxDown >= 0)) {
    fail('groundHeight: maxDown is not a finite number in range');
  }
  if (!isValidShape(r, h)) fail('groundHeight: shape is not a valid capsule');
  const eps = COLLISION_CONFIG.CONTACT_EPS;
  const candidates = gather(
    world,
    px - r,
    py - maxDown - eps,
    pz - r,
    px + r,
    py + maxUp + h + eps,
    pz + r,
  );
  return groundHeightAt(world, candidates, px, py, pz, r, h, maxUp, maxDown);
}
