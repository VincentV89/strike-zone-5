// Near-plane solver (business-logic-model-renderer section 4.7, D-RN-9, BR-RN-26; AM-NFR-RN-4).
//
// The camera sits at the player's eye. The near plane must stay inside the capsule so a wall
// cannot clip it. With tv = tan(fov / 2) and th = tv * aspect the near plane's corner is at
// near * sqrt(1 + tv^2 + th^2) from the eye and its top edge at near * sqrt(1 + tv^2). The
// renderer has no declared edge to the player unit, so the two bounds are copied into
// RENDERER_CONFIG.NEAR_CLEARANCE and one test compares this file with the real nearPlaneClears.

import { degToRad } from '../sim-core/index';
import { RENDERER_CONFIG, isFiniteNumber } from './renderer-config';

function inDomain(fovDeg: number, aspect: number): boolean {
  return fovDeg > 0 && fovDeg < 180 && aspect > 0;
}

/** The largest near plane that still clears both bounds, for a usable FOV and aspect. */
export function maxClearNear(fovDeg: number, aspect: number): number {
  const tv = Math.tan(degToRad(fovDeg / 2));
  const th = tv * aspect;
  return Math.min(
    RENDERER_CONFIG.NEAR_CLEARANCE.RADIUS / Math.sqrt(1 + tv * tv + th * th),
    RENDERER_CONFIG.NEAR_CLEARANCE.EYE_BELOW_TOP / Math.sqrt(1 + tv * tv),
  );
}

/**
 * The near plane for a vertical FOV in degrees and an aspect ratio. 0.05 m when it clears, else
 * 98 percent of the clear maximum, never below the 0.01 m floor. An unusable input gives 0.05.
 * Above the solvable aspect the floor result does not clear: `nearIsClear` says so.
 */
export function solveNear(fovDeg: unknown, aspect: unknown): number {
  if (!isFiniteNumber(fovDeg) || !isFiniteNumber(aspect) || !inDomain(fovDeg, aspect)) {
    return RENDERER_CONFIG.NEAR_PREFERRED_M;
  }
  const bound = RENDERER_CONFIG.NEAR_SAFETY * maxClearNear(fovDeg, aspect);
  return Math.max(RENDERER_CONFIG.NEAR_MIN_M, Math.min(RENDERER_CONFIG.NEAR_PREFERRED_M, bound));
}

/** The clearance test in accept form (NaN and wrong types give false). */
export function nearIsClear(near: unknown, fovDeg: unknown, aspect: unknown): boolean {
  if (!isFiniteNumber(near) || !isFiniteNumber(fovDeg) || !isFiniteNumber(aspect)) return false;
  if (!(near > 0) || !inDomain(fovDeg, aspect)) return false;
  const tv = Math.tan(degToRad(fovDeg / 2));
  const th = tv * aspect;
  return (
    near * Math.sqrt(1 + tv * tv + th * th) <= RENDERER_CONFIG.NEAR_CLEARANCE.RADIUS &&
    near * Math.sqrt(1 + tv * tv) <= RENDERER_CONFIG.NEAR_CLEARANCE.EYE_BELOW_TOP
  );
}
