// Directional walk trace and end-point preparation (business logic model 5.2, 5.3; rules BR-WN-G3,
// N1, N3, P3; decisions D-WN-8, D-WN-18, D-WN-19).
//
// canWalk is the only trace primitive. It describes walking from a to b and is never called with
// the arguments swapped to stand in for the reverse walk. Every query it makes goes through the
// public world-collision functions, so each one gathers its own local solids (BR-WN-C1).

import type { Capsule, Vec3 } from '../sim-core/index';
import {
  COLLISION_CONFIG,
  groundHeight,
  isCapsuleClear,
  sweepCapsule,
} from '../world-collision/index';
import type { CollisionWorld } from '../world-collision/index';
import { NAV_CONFIG } from './nav-config';

/**
 * True when the agent can walk from the ground point a to the ground point b. The trace advances in
 * steps of half the radius. At each step it finds the floor within the step height (with slack) and
 * checks the move with sweepCapsule: up then forward, or forward then down. The final ground height
 * at b is not compared with b.y, because end points are dropped to the floor first (D-WN-18).
 */
export function canWalk(
  world: CollisionWorld,
  agent: Capsule,
  stepHeight: number,
  a: Vec3,
  b: Vec3,
): boolean {
  if (!isCapsuleClear(world, a, agent)) return false;
  const hx = b.x - a.x;
  const hz = b.z - a.z;
  const horizontal = Math.sqrt(hx * hx + hz * hz);
  const rawSteps = Math.ceil(horizontal / (NAV_CONFIG.TRACE_STEP_RADIUS_FRACTION * agent.radius));
  if (!(rawSteps <= NAV_CONFIG.MAX_TRACE_STEPS)) return false;
  const steps = Math.max(1, rawSteps);
  let cx = a.x;
  let cy = a.y;
  let cz = a.z;
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const tx = a.x + hx * t;
    const tz = a.z + hz * t;
    const gy = groundHeight(world, { x: tx, y: cy, z: tz }, agent, stepHeight, stepHeight);
    if (gy === null) return false;
    if (gy >= cy) {
      if (sweepCapsule(world, { x: cx, y: cy, z: cz }, { x: cx, y: gy, z: cz }, agent) !== null) {
        return false;
      }
      if (sweepCapsule(world, { x: cx, y: gy, z: cz }, { x: tx, y: gy, z: tz }, agent) !== null) {
        return false;
      }
    } else {
      if (sweepCapsule(world, { x: cx, y: cy, z: cz }, { x: tx, y: cy, z: tz }, agent) !== null) {
        return false;
      }
      if (sweepCapsule(world, { x: tx, y: cy, z: tz }, { x: tx, y: gy, z: tz }, agent) !== null) {
        return false;
      }
    }
    cx = tx;
    cy = gy;
    cz = tz;
  }
  return true;
}

/**
 * Drops an end point to an authored floor (up to ENDPOINT_DROP_MAX below, up to the step height
 * above). When the point is above its ground point the vertical column between them must pass a
 * vertical sweep. Returns the ground point, or null when there is no floor in range or the column
 * is blocked (BR-WN-N1).
 */
export function prepareEnd(
  world: CollisionWorld,
  agent: Capsule,
  stepHeight: number,
  p: Vec3,
): Vec3 | null {
  const ground = groundHeight(world, p, agent, stepHeight, NAV_CONFIG.ENDPOINT_DROP_MAX);
  if (ground === null) return null;
  if (p.y > ground + COLLISION_CONFIG.CONTACT_EPS) {
    if (sweepCapsule(world, p, { x: p.x, y: ground, z: p.z }, agent) !== null) return null;
  }
  return Object.freeze({ x: p.x, y: ground, z: p.z });
}
