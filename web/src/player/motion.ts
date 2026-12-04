// Horizontal and vertical motion and the footstep stride (rules BR-PL-20 to BR-PL-25, BR-PL-30 to
// BR-PL-37, BR-PL-81; decisions D-PL-8 to D-PL-11, D-PL-24; SD-PL-6; amendment AM-NFR-PL-3).
//
// Speed class: crouched (H below 1.8) 2.5 m/s, sprinting 7.5, else 5.0. Sprint needs sprintHeld, a
// forward component, the full standing height and no scope. The horizontal velocity moves toward
// wish * class speed by at most class / 9 per tick (linear, 0.15 s) with a 1e-9 snap, because nine
// floating-point steps of 5/9 sum to just below 5. Vertical motion is exact for constant
// acceleration: moveCapsule gets the tick-average vertical velocity, vy - g dt / 2, and the next
// velocity is vy - g dt unless a contact changed the returned one. Semi-implicit Euler would give
// a 0.9474 m peak and explicit Euler 1.0528 m, both outside the 5 percent bound. moveCapsule owns
// wall sliding, step-up, the step-down snap, push-out and the bounds clamp; this file keeps no
// state and reads no clock.

import { DT, capsule } from '../sim-core/index';
import type { SimInput, Vec3 } from '../sim-core/index';
import { moveCapsule } from '../world-collision/index';
import type { CollisionWorld } from '../world-collision/index';
import { horizontalBasis } from './orientation';
import { PLAYER_CONFIG } from './player-config';

const STAND = PLAYER_CONFIG.STAND_HEIGHT;

export interface MotionState {
  readonly pos: Vec3;
  readonly vel: Vec3;
  /** From the previous tick: a jump needs it. */
  readonly grounded: boolean;
}

export interface MotionContext {
  /** The capsule height after this tick's stance step. */
  readonly capsuleHeight: number;
  /** The yaw after this tick's look step. */
  readonly yawDeg: number;
  readonly wantsScope: boolean;
}

export interface MotionResult {
  readonly pos: Vec3;
  readonly vel: Vec3;
  readonly grounded: boolean;
}

export type MotionInput = Pick<
  SimInput,
  'moveForward' | 'moveRight' | 'sprintHeld' | 'jumpPressed'
>;

/** The class speed for a capsule height and a sprint state (BR-PL-20). */
export function classSpeed(capsuleHeight: number, sprinting: boolean): number {
  if (capsuleHeight < STAND) return PLAYER_CONFIG.CROUCH_SPEED;
  return sprinting ? PLAYER_CONFIG.SPRINT_SPEED : PLAYER_CONFIG.WALK_SPEED;
}

/**
 * One tick of movement. Port exceptions of moveCapsule propagate (the caller's finite-state gate
 * runs before this call). The returned pos is the frozen vector of moveCapsule; vel is a fresh
 * frozen vector that carries the tick's vertical velocity.
 */
export function stepMotion(
  state: MotionState,
  input: MotionInput,
  ctx: MotionContext,
  world: CollisionWorld,
): MotionResult {
  const basis = horizontalBasis(ctx.yawDeg);
  let wishX = basis.forwardX * input.moveForward + basis.rightX * input.moveRight;
  let wishZ = basis.forwardZ * input.moveForward + basis.rightZ * input.moveRight;
  const wishLength = Math.sqrt(wishX * wishX + wishZ * wishZ);
  if (wishLength > 1) {
    wishX = wishX / wishLength;
    wishZ = wishZ / wishLength;
  }
  const sprinting =
    input.sprintHeld && input.moveForward > 0 && ctx.capsuleHeight === STAND && !ctx.wantsScope;
  const speed = classSpeed(ctx.capsuleHeight, sprinting);
  const targetX = wishX * speed;
  const targetZ = wishZ * speed;
  const maxStep = speed / PLAYER_CONFIG.RAMP_TICKS;
  const dx = targetX - state.vel.x;
  const dz = targetZ - state.vel.z;
  const gap = Math.sqrt(dx * dx + dz * dz);
  let vx = targetX;
  let vz = targetZ;
  if (gap > maxStep + PLAYER_CONFIG.SNAP_EPS) {
    vx = state.vel.x + (dx / gap) * maxStep;
    vz = state.vel.z + (dz / gap) * maxStep;
  }

  const gravity = PLAYER_CONFIG.GRAVITY;
  const vy = input.jumpPressed && state.grounded ? PLAYER_CONFIG.JUMP_SPEED : state.vel.y;
  const vyAverage = vy - 0.5 * gravity * DT;
  const moved = moveCapsule(
    world,
    state.pos,
    { x: vx, y: vyAverage, z: vz },
    capsule(PLAYER_CONFIG.RADIUS, ctx.capsuleHeight),
    DT,
    { stepHeight: PLAYER_CONFIG.STEP_HEIGHT },
  );
  const vyNext = moved.vel.y !== vyAverage ? moved.vel.y : vy - gravity * DT;
  return {
    pos: moved.pos,
    vel: Object.freeze({ x: moved.vel.x, y: vyNext, z: moved.vel.z }),
    grounded: moved.grounded,
  };
}

export interface StrideResult {
  /** In [0, STRIDE_M) for a valid input. */
  readonly value: number;
  readonly footstep: boolean;
}

/**
 * The footstep stride after one tick. Only the horizontal displacement of the committed position
 * counts, at most STRIDE_STEP_CAP_M, and only when the committed state is grounded at exactly the
 * standing height. depenetration can move a spawn tens of metres in one tick and must not count.
 * One subtraction of STRIDE_M per tick keeps the value below STRIDE_M. A non-finite displacement
 * gives a non-finite value, which the second finite-state gate rejects.
 */
export function strideStep(
  prev: Vec3,
  next: Vec3,
  grounded: boolean,
  capsuleHeight: number,
  stride: number,
): StrideResult {
  if (!(grounded && capsuleHeight === STAND)) return { value: stride, footstep: false };
  const ddx = next.x - prev.x;
  const ddz = next.z - prev.z;
  const walked = Math.min(PLAYER_CONFIG.STRIDE_STEP_CAP_M, Math.sqrt(ddx * ddx + ddz * ddz));
  const sum = stride + walked;
  return sum >= PLAYER_CONFIG.STRIDE_M
    ? { value: sum - PLAYER_CONFIG.STRIDE_M, footstep: true }
    : { value: sum, footstep: false };
}
