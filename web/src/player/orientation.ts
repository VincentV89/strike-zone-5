// Angles, directions and the camera near-plane test (rules BR-PL-03, BR-PL-08, BR-PL-41, BR-PL-85;
// decisions D-PL-2, D-PL-3, D-PL-12; SDD-PL-4, SDD-PL-13; SD-PL-11, SD-PL-13, SD-PL-14).
//
// This is the only file with trigonometry (sin, cos, tan, atan2). Angles are degrees in state and
// in the view; radians exist only inside the functions below. Convention: y up, yaw 0 faces -Z,
// positive yaw turns left (counter-clockwise from above), pitch positive looks up. Forward is
// (-sin yaw, 0, -cos yaw), right is (cos yaw, 0, -sin yaw). This equals the three.js camera
// convention with Euler order YXZ. Determinism is per runtime: the last bit of a sine can differ
// between engines (residual RR-PL-1).

import { degToRad, radToDeg } from '../sim-core/index';
import type { Vec3 } from '../sim-core/index';
import { PLAYER_CONFIG } from './player-config';

/** A facing whose squared horizontal length is below this gives yaw 0. */
const MIN_FACING_SQ = 1e-12;

/**
 * Wraps degrees into [-180, 180). A value already in range is returned unchanged, because the
 * double remainder alone moves 80 percent of in-range values by up to 7e-14 and would make an idle
 * yaw drift (AM-SDD-PL-3). NaN and the infinities give NaN, so the finite-state gate sees them.
 */
export function wrapDeg(x: number): number {
  return x >= -180 && x < 180 ? x : ((((x + 180) % 360) + 360) % 360) - 180;
}

/** Clamps to the pitch limit. Math.min and Math.max keep NaN as NaN (sim-core clamp would not). */
export function clampPitch(deg: number): number {
  const limit = PLAYER_CONFIG.PITCH_LIMIT_DEG;
  return Math.max(-limit, Math.min(limit, deg));
}

/** The view pitch: the mouse pitch plus the recoil offset, clamped (BR-PL-63). */
export function viewPitch(pitchDeg: number, recoilDeg: number): number {
  return clampPitch(pitchDeg + recoilDeg);
}

/**
 * Yaw of a spawn facing in degrees, wrapped into [-180, 180) with -0 turned into 0. A facing is
 * usable only when both horizontal components are finite numbers and the squared length is at
 * least 1e-12; otherwise the yaw is 0. The vertical component is ignored by the caller.
 */
export function yawFromFacing(fx: unknown, fz: unknown): number {
  if (typeof fx !== 'number' || typeof fz !== 'number') return 0;
  if (!(Number.isFinite(fx) && Number.isFinite(fz))) return 0;
  if (!(fx * fx + fz * fz >= MIN_FACING_SQ)) return 0;
  return wrapDeg(radToDeg(Math.atan2(-fx, -fz))) + 0;
}

export interface HorizontalBasis {
  readonly forwardX: number;
  readonly forwardZ: number;
  readonly rightX: number;
  readonly rightZ: number;
}

/** Forward and right on the horizontal plane. Pitch never affects walking. */
export function horizontalBasis(yawDeg: number): HorizontalBasis {
  const yaw = degToRad(yawDeg);
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  return { forwardX: -s, forwardZ: -c, rightX: c, rightZ: -s };
}

/** The unit view direction for a yaw and a (clamped) pitch in degrees. */
export function directionFromAngles(yawDeg: number, pitchDeg: number): Vec3 {
  const basis = horizontalBasis(yawDeg);
  const pitch = degToRad(pitchDeg);
  const cp = Math.cos(pitch);
  return { x: basis.forwardX * cp, y: Math.sin(pitch), z: basis.forwardZ * cp };
}

/**
 * True when the near-plane rectangle of a camera stays inside the capsule horizontally (bound
 * RADIUS) and below a touching ceiling vertically (bound EYE_BELOW_TOP). With tv = tan(fov / 2)
 * and th = tv * aspect the corner of the rectangle is at near * sqrt(1 + tv^2 + th^2) from the eye
 * and the top edge at near * sqrt(1 + tv^2). Total: anything that is not a usable number gives
 * false, and the comparison is in accept form so NaN gives false (SDD-PL-13).
 */
export function nearPlaneClears(near: number, fovDeg: number, aspect: number): boolean;
export function nearPlaneClears(near: unknown, fovDeg: unknown, aspect: unknown): boolean {
  if (typeof near !== 'number' || typeof fovDeg !== 'number' || typeof aspect !== 'number') {
    return false;
  }
  if (!(Number.isFinite(near) && Number.isFinite(fovDeg) && Number.isFinite(aspect))) return false;
  if (!(near > 0 && aspect > 0 && fovDeg > 0 && fovDeg < 180)) return false;
  const tv = Math.tan(degToRad(fovDeg / 2));
  const th = tv * aspect;
  return (
    near * Math.sqrt(1 + tv * tv + th * th) <= PLAYER_CONFIG.RADIUS &&
    near * Math.sqrt(1 + tv * tv) <= PLAYER_CONFIG.EYE_BELOW_TOP
  );
}
