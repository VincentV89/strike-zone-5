// Spread growth and the cone sampler (rules BR-WC-50 to BR-WC-52; decisions D-WC-8, D-WC-9,
// SDD-WC-5).
//
// sampleSpread draws exactly 32 numbers from the Rng on every path, whatever it returns: all 16
// candidate pairs are drawn, the first pair inside the unit disc is used, and the centre is used
// when every pair is rejected. A draw counts only when it is a number, otherwise the pair is
// rejected (a bigint, symbol or throwing valueOf would otherwise raise a TypeError). No sin, cos
// or tan: the offset is the disc point times the half-angle in radians in the plane
// perpendicular to the axis, so every sample lies inside the cone.

import type { Rng, Vec3 } from '../sim-core/index';
import { UP, add, cross, degToRad, normalize, scale } from '../sim-core/index';
import { WEAPON_CONFIG } from './weapon-specs';
import type { WeaponSpec } from './weapon-specs';

const X_AXIS: Vec3 = Object.freeze({ x: 1, y: 0, z: 0 });

/**
 * Half-angle in degrees of a shot after burstShots earlier shots in the burst. A scoped weapon with
 * a scoped spread returns that value without growth. A burst count that is not a non-negative safe
 * integer counts as 0.
 */
export function spreadDeg(spec: WeaponSpec, burstShots: number, scoped: boolean): number {
  if (scoped === true && spec.scopedSpreadDeg !== null) return spec.scopedSpreadDeg;
  const n =
    typeof burstShots === 'number' && Number.isSafeInteger(burstShots) && burstShots >= 0
      ? burstShots
      : 0;
  return Math.min(spec.spreadCapDeg, spec.baseSpreadDeg + spec.spreadGrowthDeg * n);
}

/**
 * A fresh unit vector inside the cone of halfAngleDeg around axis. A half-angle that is not a
 * finite number at or above 0 counts as 0, one above the cap is cut to the cap. An unusable axis
 * gives a fresh zero vector, after the 32 draws.
 */
export function sampleSpread(axisIn: Vec3, halfAngleDeg: number, rng: Rng): Vec3 {
  const axis = normalize(axisIn);
  const half =
    typeof halfAngleDeg === 'number' && Number.isFinite(halfAngleDeg) && halfAngleDeg >= 0
      ? Math.min(halfAngleDeg, WEAPON_CONFIG.MAX_SPREAD_HALF_ANGLE_DEG)
      : 0;
  const theta = degToRad(half);
  const ref = Math.abs(axis.y) < WEAPON_CONFIG.SPREAD_BASIS_Y_LIMIT ? UP : X_AXIS;
  const right = normalize(cross(ref, axis));
  const up = cross(axis, right);
  let chosen = false;
  let cu = 0;
  let cv = 0;
  for (let i = 0; i < WEAPON_CONFIG.SPREAD_SAMPLE_PAIRS; i += 1) {
    const d1: unknown = rng.next();
    const d2: unknown = rng.next();
    const u = typeof d1 === 'number' ? 2 * d1 - 1 : NaN;
    const v = typeof d2 === 'number' ? 2 * d2 - 1 : NaN;
    // Positive accept form: NaN and infinities fail it, so the pair is rejected.
    if (!chosen && u * u + v * v <= 1) {
      chosen = true;
      cu = u;
      cv = v;
    }
  }
  if (axis.x === 0 && axis.y === 0 && axis.z === 0) return { x: 0, y: 0, z: 0 };
  return normalize(add(axis, add(scale(right, theta * cu), scale(up, theta * cv))));
}
