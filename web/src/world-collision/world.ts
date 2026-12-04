// World types and createCollisionWorld (business logic model 4.2, rule BR-WN-W1 to W3, gates GT-WN-1).
//
// Map data is read through own data descriptors once and copied (rule untrusted-ids-never-index-
// plain-objects). Nothing from the input survives in the result. Floors, roofs and boundary walls
// are authored solids (BR-WN-R6). The bounds are a clamp for capsules only.

import type { Aabb, Vec3 } from '../sim-core/index';
import { COLLISION_CONFIG, fail, failAt, isBounded, readOwn } from './collision-config';

/** Immutable. The index of a solid in `solids` is the solidIndex of every result. */
export interface CollisionWorld {
  readonly solids: readonly Aabb[];
  readonly bounds: Aabb;
}

export interface MoveOptions {
  /** Finite, at least 0. Callers pass COLLISION_CONFIG.STEP_HEIGHT. */
  readonly stepHeight: number;
}

export interface MoveResult {
  /** Feet centre. */
  readonly pos: Vec3;
  /** Blocked components removed. */
  readonly vel: Vec3;
  readonly grounded: boolean;
  /** Any horizontal contact or horizontal clamp this call. */
  readonly hitWall: boolean;
}

export interface RayHit {
  /** At least 0. 0 when the origin is on or inside a solid. */
  readonly distance: number;
  readonly point: Vec3;
  /** Unit length, facing against the ray. */
  readonly normal: Vec3;
  readonly solidIndex: number;
}

export interface SweepHit {
  /** In [0, 1]: the last clear fraction. */
  readonly fraction: number;
  /** Feet centre at that fraction. */
  readonly point: Vec3;
  /** Unit push-out direction at the overlapping side. */
  readonly normal: Vec3;
  readonly solidIndex: number;
}

/** Accept form for three coordinates: each a number within the coordinate limit. */
export function isPointBounded(x: unknown, y: unknown, z: unknown): boolean {
  const max = COLLISION_CONFIG.MAX_COORDINATE;
  return isBounded(x, max) && isBounded(y, max) && isBounded(z, max);
}

/** Accept form for a capsule shape (the five shape parameters of the argument table). */
export function isValidShape(radius: unknown, height: unknown): boolean {
  return (
    typeof radius === 'number' &&
    typeof height === 'number' &&
    radius >= COLLISION_CONFIG.MIN_CAPSULE_RADIUS &&
    radius <= COLLISION_CONFIG.MAX_COORDINATE &&
    height <= COLLISION_CONFIG.MAX_COORDINATE &&
    height >= 2 * radius
  );
}

function readPoint(raw: unknown): Vec3 | undefined {
  const x = readOwn(raw, 'x');
  const y = readOwn(raw, 'y');
  const z = readOwn(raw, 'z');
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return undefined;
  if (!isPointBounded(x, y, z)) return undefined;
  return Object.freeze({ x, y, z });
}

function readBox(raw: unknown): Aabb | undefined {
  const min = readPoint(readOwn(raw, 'min'));
  const max = readPoint(readOwn(raw, 'max'));
  if (min === undefined || max === undefined) return undefined;
  return Object.freeze({ min, max });
}

// Extent at least the minimum on every axis (this also implies min <= max). CONTACT_EPS slack.
function hasMinExtent(box: Aabb): boolean {
  const need = COLLISION_CONFIG.MIN_SOLID_EXTENT - COLLISION_CONFIG.CONTACT_EPS;
  return (
    box.max.x - box.min.x >= need && box.max.y - box.min.y >= need && box.max.z - box.min.z >= need
  );
}

export function createCollisionWorld(solids: readonly Aabb[], bounds: Aabb): CollisionWorld {
  const length = readOwn(solids, 'length');
  if (
    !(
      typeof length === 'number' &&
      Number.isInteger(length) &&
      length >= 0 &&
      length <= COLLISION_CONFIG.MAX_SOLIDS
    )
  ) {
    fail('createCollisionWorld: solids is not a list within the solid limit');
  }
  const box = readBox(bounds);
  if (box === undefined) fail('createCollisionWorld: bounds is not a box');
  const copy: Aabb[] = [];
  for (let i = 0; i < length; i += 1) {
    const solid = readBox(readOwn(solids, '' + i));
    if (solid === undefined || !hasMinExtent(solid)) {
      failAt('createCollisionWorld: solid is not a valid box', i);
    }
    copy.push(solid);
  }
  if (!(box.min.x < box.max.x && box.min.y < box.max.y && box.min.z < box.max.z)) {
    fail('createCollisionWorld: bounds are not a valid box');
  }
  return Object.freeze({ solids: Object.freeze(copy), bounds: box });
}
