// Scalar helpers (rule BR-U11). Angles are radians. Degrees exist only in configuration.

import { InvariantError, typeLabel } from './errors';

const TWO_PI = Math.PI * 2;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/** Requires lo <= hi. Returns lo for a NaN input. */
export function clamp(x: number, lo: number, hi: number): number {
  if (!(lo <= hi)) {
    throw new InvariantError(
      'clamp: lo must not exceed hi; received ' + typeLabel(lo) + ' and ' + typeLabel(hi),
    );
  }
  if (Number.isNaN(x)) return lo;
  if (x < lo) return lo;
  return x > hi ? hi : x;
}

/** Does not clamp t. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Wraps an angle into [-pi, pi). A non-finite input gives 0. The remainder operator is exact for
 * any finite double, so a huge input still lands in range (a floor-multiply form would not).
 */
export function wrapAngle(radians: number): number {
  if (!Number.isFinite(radians)) return 0;
  let r = (radians + Math.PI) % TWO_PI;
  if (r < 0) {
    r += TWO_PI;
    // A tiny negative remainder can round up to exactly TWO_PI.
    if (r >= TWO_PI) r = 0;
  }
  return r - Math.PI;
}

export function degToRad(degrees: number): number {
  return degrees * DEG_TO_RAD;
}

export function radToDeg(radians: number): number {
  return radians * RAD_TO_DEG;
}
