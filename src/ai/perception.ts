import { DEG, type Vec3, wrapAngle, yawTowards } from '../core/math';
import type { CollisionWorld } from '../physics/collisionWorld';
import { samplePoints } from '../combat/hitboxes';

export interface VisionQuery {
  eye: Vec3;
  /** Facing yaw of the observer (radians). */
  yaw: number;
  fovDeg: number;
  range: number;
  targetFeet: Vec3;
  targetHeight: number;
}

/** True when the target lies inside the horizontal vision cone and within range. */
export function inVisionCone(q: VisionQuery): boolean {
  const dx = q.targetFeet.x - q.eye.x;
  const dz = q.targetFeet.z - q.eye.z;
  const dy = q.targetFeet.y + q.targetHeight * 0.6 - q.eye.y;
  if (Math.hypot(dx, dy, dz) > q.range) return false;
  const bearing = yawTowards(q.eye, q.targetFeet);
  return Math.abs(wrapAngle(bearing - q.yaw)) <= (q.fovDeg / 2) * DEG;
}

/**
 * Legitimate vision: inside the cone, within range, and an unobstructed line of sight from the
 * eye to at least one of the target's head / chest / feet sample points.
 */
export function canSee(world: CollisionWorld, q: VisionQuery): boolean {
  if (!inVisionCone(q)) return false;
  for (const p of samplePoints(q.targetFeet, q.targetHeight)) {
    if (world.lineOfSight(q.eye, p)) return true;
  }
  return false;
}

/** Hearing is distance-only (sound travels through walls) and yields a position estimate. */
export function canHear(listener: Vec3, source: Vec3, radius: number): boolean {
  const dx = listener.x - source.x;
  const dy = listener.y - source.y;
  const dz = listener.z - source.z;
  return dx * dx + dy * dy + dz * dz <= radius * radius;
}
