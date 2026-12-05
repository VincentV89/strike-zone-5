// Geometry value types and their validating factories (rules BR-U4 to BR-U7, design 4.8).
//
// Ray-versus-box tests, capsule bounds and yaw/pitch direction helpers are deliberately not here
// (decision D-16): world-collision owns them.

import { InvariantError } from './errors';
import { add, normalize, scale, sub, vec3 } from './vec3';
import type { Vec3 } from './vec3';

export type Aabb = { readonly min: Vec3; readonly max: Vec3 };
/** dir has unit length. */
export type Ray = { readonly origin: Vec3; readonly dir: Vec3 };
/** A vertical capsule. height is the full height from feet to top. */
export type Capsule = { readonly radius: number; readonly height: number };

/** Requires min <= max on every axis and no NaN, otherwise InvariantError. */
export function aabb(min: Vec3, max: Vec3): Aabb {
  if (!(min.x <= max.x) || !(min.y <= max.y) || !(min.z <= max.z)) {
    throw new InvariantError('aabb: min must not exceed max on any axis and no value may be NaN');
  }
  return { min: vec3(min.x, min.y, min.z), max: vec3(max.x, max.y, max.z) };
}

/** Every half extent must be >= 0. */
export function aabbFromCenter(center: Vec3, halfExtents: Vec3): Aabb {
  if (!(halfExtents.x >= 0) || !(halfExtents.y >= 0) || !(halfExtents.z >= 0)) {
    throw new InvariantError('aabbFromCenter: every half extent must be a number >= 0');
  }
  return aabb(sub(center, halfExtents), add(center, halfExtents));
}

export function aabbCenter(box: Aabb): Vec3 {
  return scale(add(box.min, box.max), 0.5);
}

export function aabbSize(box: Aabb): Vec3 {
  return sub(box.max, box.min);
}

/** Inclusive of the boundary: the playable-bounds rule is "stays inside". */
export function aabbContainsPoint(box: Aabb, p: Vec3): boolean {
  return (
    p.x >= box.min.x &&
    p.x <= box.max.x &&
    p.y >= box.min.y &&
    p.y <= box.max.y &&
    p.z >= box.min.z &&
    p.z <= box.max.z
  );
}

/** Strict: boxes that only touch on a face do not overlap, so resting on a floor is not a hit. */
export function aabbOverlaps(a: Aabb, b: Aabb): boolean {
  return (
    a.min.x < b.max.x &&
    a.max.x > b.min.x &&
    a.min.y < b.max.y &&
    a.max.y > b.min.y &&
    a.min.z < b.max.z &&
    a.max.z > b.min.z
  );
}

/** Requires a finite radius > 0 and a finite height >= 2 * radius. */
export function capsule(radius: number, height: number): Capsule {
  if (!Number.isFinite(radius) || !(radius > 0)) {
    throw new InvariantError('capsule: radius must be a finite number > 0');
  }
  if (!Number.isFinite(height) || !(height >= 2 * radius)) {
    throw new InvariantError('capsule: height must be a finite number >= 2 * radius');
  }
  return { radius, height };
}

/** Normalises dir. A zero, NaN or infinite direction is a programmer error. */
export function ray(origin: Vec3, dir: Vec3): Ray {
  const unit = normalize(dir);
  if (unit.x === 0 && unit.y === 0 && unit.z === 0) {
    throw new InvariantError('ray: dir must be a finite non-zero vector');
  }
  return { origin: vec3(origin.x, origin.y, origin.z), dir: unit };
}

/** origin + dir * t */
export function rayAt(r: Ray, t: number): Vec3 {
  return add(r.origin, scale(r.dir, t));
}
