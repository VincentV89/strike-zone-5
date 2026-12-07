import { DEG2RAD, type Vec3, wrapAngle, yawTowards } from '../core/math';
import type { CollisionWorld } from '../physics/collisionWorld';

export interface SightQuery {
  eye: Vec3;
  /** Facing yaw of the observer's head. */
  yaw: number;
  sightRange: number;
  fovDegrees: number;
}

/** Maximum vertical look angle a bot can perceive (radians). */
const VERTICAL_LIMIT = 70 * DEG2RAD;

/** True when `point` lies inside the observer's view cone and range (ignores occlusion). */
export function inViewCone(query: SightQuery, point: Vec3): boolean {
  const dx = point.x - query.eye.x;
  const dy = point.y - query.eye.y;
  const dz = point.z - query.eye.z;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq > query.sightRange * query.sightRange) return false;
  const horizontal = Math.sqrt(dx * dx + dz * dz);
  if (horizontal < 0.5) return true; // Point-blank: always noticed.
  const yawToPoint = yawTowards(query.eye, point);
  if (Math.abs(wrapAngle(yawToPoint - query.yaw)) > (query.fovDegrees * DEG2RAD) / 2) return false;
  return Math.abs(Math.atan2(dy, horizontal)) <= VERTICAL_LIMIT;
}

/**
 * Legitimate sight check: the target must be within range, inside the FOV cone and at least one
 * of its sample points (head, chest) must have an unobstructed line of sight.
 */
export function canSee(world: CollisionWorld, query: SightQuery, samplePoints: readonly Vec3[]): boolean {
  for (const p of samplePoints) {
    if (!inViewCone(query, p)) continue;
    if (world.segmentClear(query.eye.x, query.eye.y, query.eye.z, p.x, p.y, p.z)) return true;
  }
  return false;
}

/**
 * Hearing check. Sound through solid geometry is muffled, reducing the effective radius.
 */
export function canHear(
  world: CollisionWorld,
  listener: Vec3,
  source: Vec3,
  soundRadius: number,
  hearingRadius: number,
): boolean {
  const radius = Math.min(soundRadius, hearingRadius);
  const dx = source.x - listener.x;
  const dy = source.y - listener.y;
  const dz = source.z - listener.z;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dist > radius) return false;
  if (dist <= radius * 0.6) return true;
  return world.segmentClear(listener.x, listener.y, listener.z, source.x, source.y, source.z);
}
