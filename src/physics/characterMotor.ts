import type { Vec3 } from '../core/math';
import type { Aabb } from './aabb';
import type { CollisionWorld } from './collisionWorld';

/** Kinematic character body: an upright box whose origin is at the feet centre. */
export interface CharacterBody {
  position: Vec3;
  velocity: Vec3;
  halfWidth: number;
  height: number;
  onGround: boolean;
}

export interface MotorResult {
  hitWall: boolean;
  hitCeiling: boolean;
  landed: boolean;
  /** Downward speed at the moment of landing (positive), 0 otherwise. */
  landingSpeed: number;
}

export const GRAVITY = 22;
export const DEFAULT_STEP_HEIGHT = 0.45;
const SKIN = 0.001;
const MAX_SUBSTEP = 0.2;

const scratchQuery: Aabb = { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
const scratchIndices: number[] = [];

function bodyBox(out: Aabb, x: number, y: number, z: number, halfWidth: number, height: number): Aabb {
  out.minX = x - halfWidth;
  out.maxX = x + halfWidth;
  out.minY = y;
  out.maxY = y + height;
  out.minZ = z - halfWidth;
  out.maxZ = z + halfWidth;
  return out;
}

/** True when a body of the given size would overlap geometry at (x, y, z). */
export function bodyOverlaps(
  world: CollisionWorld,
  x: number,
  y: number,
  z: number,
  halfWidth: number,
  height: number,
): boolean {
  return world.overlapsAny(bodyBox(scratchQuery, x, y, z, halfWidth, height));
}

function moveVertical(world: CollisionWorld, body: CharacterBody, dy: number, result: MotorResult): void {
  const p = body.position;
  const previousY = p.y;
  p.y += dy;
  const hits = world.queryOverlaps(bodyBox(scratchQuery, p.x, p.y, p.z, body.halfWidth, body.height), scratchIndices);
  if (hits.length === 0) return;
  if (dy <= 0) {
    let top = -Infinity;
    for (const i of hits) {
      const b = world.boxes[i]!;
      if (b.maxY <= previousY + SKIN * 10) top = Math.max(top, b.maxY);
    }
    if (top > -Infinity) {
      if (!body.onGround) {
        result.landed = true;
        result.landingSpeed = Math.max(result.landingSpeed, -body.velocity.y);
      }
      p.y = top;
      body.onGround = true;
      if (body.velocity.y < 0) body.velocity.y = 0;
    } else {
      p.y = previousY;
    }
  } else {
    let bottom = Infinity;
    for (const i of hits) bottom = Math.min(bottom, world.boxes[i]!.minY);
    p.y = Math.max(previousY, bottom - body.height - SKIN);
    if (body.velocity.y > 0) body.velocity.y = 0;
    result.hitCeiling = true;
  }
}

function moveHorizontal(
  world: CollisionWorld,
  body: CharacterBody,
  axis: 'x' | 'z',
  delta: number,
  stepHeight: number,
  result: MotorResult,
): void {
  if (delta === 0) return;
  const p = body.position;
  const hw = body.halfWidth;
  p[axis] += delta;
  for (let iteration = 0; iteration < 3; iteration++) {
    const hits = world.queryOverlaps(bodyBox(scratchQuery, p.x, p.y, p.z, hw, body.height), scratchIndices);
    if (hits.length === 0) return;
    // Try stepping up onto low obstacles (stairs, kerbs) when grounded.
    if (body.onGround && stepHeight > 0) {
      let stepTop = -Infinity;
      let steppable = true;
      for (const i of hits) {
        const b = world.boxes[i]!;
        const rise = b.maxY - p.y;
        if (rise <= 0 || rise > stepHeight) {
          steppable = false;
          break;
        }
        stepTop = Math.max(stepTop, b.maxY);
      }
      if (steppable && !bodyOverlaps(world, p.x, stepTop + SKIN, p.z, hw, body.height)) {
        p.y = stepTop + SKIN;
        return;
      }
    }
    // Push out along the movement axis against the nearest blocking face.
    let resolved = delta > 0 ? Infinity : -Infinity;
    for (const i of hits) {
      const b = world.boxes[i]!;
      if (delta > 0) resolved = Math.min(resolved, (axis === 'x' ? b.minX : b.minZ) - hw - SKIN);
      else resolved = Math.max(resolved, (axis === 'x' ? b.maxX : b.maxZ) + hw + SKIN);
    }
    const start = p[axis] - delta;
    // Never push the body further back than where it started this move.
    p[axis] = delta > 0 ? Math.max(start, Math.min(p[axis], resolved)) : Math.min(start, Math.max(p[axis], resolved));
    body.velocity[axis] = 0;
    result.hitWall = true;
  }
}

/**
 * Integrates gravity and moves the body through the world with per-axis collision resolution,
 * step-up for low obstacles and ground snapping when walking down steps.
 */
export function moveCharacter(
  world: CollisionWorld,
  body: CharacterBody,
  dt: number,
  options: { gravity?: number; stepHeight?: number } = {},
): MotorResult {
  const gravity = options.gravity ?? GRAVITY;
  const stepHeight = options.stepHeight ?? DEFAULT_STEP_HEIGHT;
  const result: MotorResult = { hitWall: false, hitCeiling: false, landed: false, landingSpeed: 0 };
  if (!(dt > 0)) return result;

  const wasGrounded = body.onGround;
  body.velocity.y -= gravity * dt;
  const dx = body.velocity.x * dt;
  const dy = body.velocity.y * dt;
  const dz = body.velocity.z * dt;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / MAX_SUBSTEP));

  for (let s = 0; s < steps; s++) {
    body.onGround = false;
    moveVertical(world, body, dy / steps, result);
    if (!body.onGround) {
      // Contact probe: resting exactly on a surface counts as grounded.
      if (bodyOverlaps(world, body.position.x, body.position.y - 0.02, body.position.z, body.halfWidth * 0.98, 0.02)) {
        body.onGround = body.velocity.y <= 0;
      }
    }
    moveHorizontal(world, body, 'x', dx / steps, stepHeight, result);
    moveHorizontal(world, body, 'z', dz / steps, stepHeight, result);
  }

  // Snap down small drops (descending stairs) instead of becoming airborne for a frame.
  if (wasGrounded && !body.onGround && body.velocity.y <= 0) {
    const p = body.position;
    const q = bodyBox(scratchQuery, p.x, p.y - stepHeight, p.z, body.halfWidth * 0.98, stepHeight);
    const hits = world.queryOverlaps(q, scratchIndices);
    let top = -Infinity;
    for (const i of hits) {
      const b = world.boxes[i]!;
      if (b.maxY <= p.y + SKIN) top = Math.max(top, b.maxY);
    }
    if (top > -Infinity && !bodyOverlaps(world, p.x, top, p.z, body.halfWidth, body.height)) {
      p.y = top;
      body.onGround = true;
      body.velocity.y = 0;
    }
  }
  return result;
}
