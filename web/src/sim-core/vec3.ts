// Immutable 3D vector values (decision D-9, rules BR-U1, BR-U3, BR-U8, BR-U9).
//
// World frame: right-handed, y up, 1 unit = 1 m. Every helper returns a new object and never
// changes its arguments. The helpers do not check for NaN (hot path); NaN is stopped at the
// boundaries of the unit. Square roots use Math.sqrt only, which is exact in every engine.

export type Vec3 = { readonly x: number; readonly y: number; readonly z: number };

export const ZERO: Vec3 = Object.freeze({ x: 0, y: 0, z: 0 });
export const UP: Vec3 = Object.freeze({ x: 0, y: 1, z: 0 });

const NORMALIZE_FLOOR_SQ = 1e-24;
const DEFAULT_EQUALS_EPSILON = 1e-9;

export function vec3(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** Standard right-handed cross product. */
export function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function lengthSq(v: Vec3): number {
  return v.x * v.x + v.y * v.y + v.z * v.z;
}

export function length(v: Vec3): number {
  return Math.sqrt(lengthSq(v));
}

export function distanceSq(a: Vec3, b: Vec3): number {
  return lengthSq(sub(a, b));
}

export function distance(a: Vec3, b: Vec3): number {
  return Math.sqrt(distanceSq(a, b));
}

/**
 * Returns a unit vector in the direction of v. A zero, NaN or overflowing vector gives a fresh
 * zero vector and never throws (rule BR-U8). The result is never the frozen ZERO constant.
 */
export function normalize(v: Vec3): Vec3 {
  const lenSq = lengthSq(v);
  if (!Number.isFinite(lenSq) || lenSq < NORMALIZE_FLOOR_SQ) {
    return { x: 0, y: 0, z: 0 };
  }
  const len = Math.sqrt(lenSq);
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

/** Does not clamp t. */
export function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

export function vec3Equals(a: Vec3, b: Vec3, eps: number = DEFAULT_EQUALS_EPSILON): boolean {
  return Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps && Math.abs(a.z - b.z) <= eps;
}
