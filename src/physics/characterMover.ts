import type { Vec3 } from '../core/math';
import type { AABB } from './aabb';
import type { CollisionWorld, StaticBox } from './collisionWorld';

export const STEP_HEIGHT = 0.5;
const SKIN = 1e-3;

export interface CharacterBody {
  /** Feet position (centre of the footprint at the bottom of the body). */
  pos: Vec3;
  halfWidth: number;
  height: number;
  grounded: boolean;
}

export interface MoveResult {
  blockedX: boolean;
  blockedZ: boolean;
  hitCeiling: boolean;
  landed: boolean;
}

export function bodyAABB(pos: Vec3, halfWidth: number, height: number, out?: AABB): AABB {
  const box = out ?? { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
  box.min.x = pos.x - halfWidth;
  box.min.y = pos.y;
  box.min.z = pos.z - halfWidth;
  box.max.x = pos.x + halfWidth;
  box.max.y = pos.y + height;
  box.max.z = pos.z + halfWidth;
  return box;
}

const tmpBox: AABB = { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
const hits: StaticBox[] = [];

/**
 * Kinematic AABB character movement with per-axis resolution and automatic step-up.
 * Shared by the player and the bots so both obey identical collision rules.
 */
export function moveCharacter(world: CollisionWorld, body: CharacterBody, delta: Vec3): MoveResult {
  const result: MoveResult = { blockedX: false, blockedZ: false, hitCeiling: false, landed: false };
  const wasGrounded = body.grounded;
  // Sub-step long moves so thin walls are never tunnelled.
  const maxStep = Math.max(0.05, body.halfWidth * 0.9);
  const dist = Math.max(Math.abs(delta.x), Math.abs(delta.y), Math.abs(delta.z));
  const steps = Math.max(1, Math.ceil(dist / maxStep));
  const sx = delta.x / steps;
  const sy = delta.y / steps;
  const sz = delta.z / steps;
  body.grounded = false;
  for (let i = 0; i < steps; i++) {
    if (sx !== 0 && moveHorizontal(world, body, 'x', sx, wasGrounded)) result.blockedX = true;
    if (sz !== 0 && moveHorizontal(world, body, 'z', sz, wasGrounded)) result.blockedZ = true;
    moveVertical(world, body, sy, result);
  }
  if (sy === 0) moveVertical(world, body, 0, result);
  if (body.grounded && !wasGrounded) result.landed = true;
  return result;
}

function moveHorizontal(
  world: CollisionWorld,
  body: CharacterBody,
  axis: 'x' | 'z',
  amount: number,
  canStep: boolean,
): boolean {
  body.pos[axis] += amount;
  const box = bodyAABB(body.pos, body.halfWidth, body.height, tmpBox);
  world.queryAABB(box, hits);
  if (hits.length === 0) return false;
  // Try stepping up onto low obstacles.
  if (canStep || body.grounded) {
    let top = body.pos.y;
    let steppable = true;
    for (const h of hits) {
      if (h.max.y - body.pos.y > STEP_HEIGHT) {
        steppable = false;
        break;
      }
      top = Math.max(top, h.max.y);
    }
    if (steppable) {
      const raised = { x: body.pos.x, y: top + SKIN, z: body.pos.z };
      if (!world.isBlocked(bodyAABB(raised, body.halfWidth, body.height, tmpBox))) {
        body.pos.y = raised.y;
        body.grounded = true;
        return false;
      }
    }
  }
  // Push back out of every overlapping box along the movement axis.
  for (const h of hits) {
    if (amount > 0) body.pos[axis] = Math.min(body.pos[axis], h.min[axis] - body.halfWidth - SKIN);
    else body.pos[axis] = Math.max(body.pos[axis], h.max[axis] + body.halfWidth + SKIN);
  }
  return true;
}

function moveVertical(
  world: CollisionWorld,
  body: CharacterBody,
  amount: number,
  result: MoveResult,
): void {
  body.pos.y += amount;
  if (body.pos.y <= 0) {
    body.pos.y = 0;
    body.grounded = true;
  }
  const box = bodyAABB(body.pos, body.halfWidth, body.height, tmpBox);
  world.queryAABB(box, hits);
  for (const h of hits) {
    if (amount > 0) {
      body.pos.y = Math.min(body.pos.y, h.min.y - body.height - SKIN);
      result.hitCeiling = true;
    } else {
      body.pos.y = Math.max(body.pos.y, h.max.y);
      body.grounded = true;
    }
  }
  if (amount <= 0 && !body.grounded) {
    // Ground probe: standing exactly on a surface counts as grounded.
    const probe = bodyAABB(
      { x: body.pos.x, y: body.pos.y - 0.02, z: body.pos.z },
      body.halfWidth,
      0.02,
      tmpBox,
    );
    if (body.pos.y <= 1e-6 || world.isBlocked(probe)) body.grounded = true;
  }
}

/** True when a body of the given size fits at `pos` without overlapping static geometry. */
export function fitsAt(
  world: CollisionWorld,
  pos: Vec3,
  halfWidth: number,
  height: number,
): boolean {
  return !world.isBlocked(bodyAABB(pos, halfWidth, height, tmpBox));
}
