import { approach, clamp } from '../core/math';
import { bodyOverlaps, moveCharacter } from '../physics/characterMotor';
import type { CollisionWorld } from '../physics/collisionWorld';
import type { PlayerInputFrame } from './inputFrame';
import { PLAYER_CROUCH_HEIGHT, PLAYER_STAND_HEIGHT, type Player } from './player';

export const MOVE_TUNING = {
  walkSpeed: 4.8,
  sprintSpeed: 7.0,
  crouchSpeed: 2.3,
  scopedSpeedFactor: 0.55,
  groundAcceleration: 45,
  groundDeceleration: 32,
  airAcceleration: 9,
  jumpVelocity: 7.2,
  maxPitch: (89 * Math.PI) / 180,
  crouchBlendSpeed: 9,
  footstepStride: 2.3,
} as const;

export interface PlayerMoveEvents {
  footstep: boolean;
  jumped: boolean;
  landed: boolean;
  /** Loudness of the footstep for bot hearing: 0 (silent) .. 1 (sprinting). */
  footstepLoudness: number;
}

/** Applies look input. Separated so the camera can update even while movement is frozen. */
export function applyLook(player: Player, input: PlayerInputFrame): void {
  player.yaw -= input.lookYaw;
  player.yaw = ((player.yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  player.pitch = clamp(player.pitch - input.lookPitch, -MOVE_TUNING.maxPitch, MOVE_TUNING.maxPitch);
}

/**
 * First-person movement: acceleration / deceleration, sprint, crouch (with headroom check),
 * jump, gravity and collision via the character motor.
 */
export function updatePlayerMovement(
  player: Player,
  input: PlayerInputFrame,
  world: CollisionWorld,
  dt: number,
): PlayerMoveEvents {
  const events: PlayerMoveEvents = { footstep: false, jumped: false, landed: false, footstepLoudness: 0 };
  const body = player.body;

  // Crouch: shrink instantly, stand up only when there is headroom.
  if (input.crouch && !player.crouching) {
    player.crouching = true;
    body.height = PLAYER_CROUCH_HEIGHT;
  } else if (!input.crouch && player.crouching) {
    if (!bodyOverlaps(world, body.position.x, body.position.y, body.position.z, body.halfWidth, PLAYER_STAND_HEIGHT)) {
      player.crouching = false;
      body.height = PLAYER_STAND_HEIGHT;
    }
  }
  player.crouchBlend = approach(player.crouchBlend, player.crouching ? 1 : 0, MOVE_TUNING.crouchBlendSpeed * dt);

  // Desired horizontal velocity in world space.
  let mx = clamp(input.moveX, -1, 1);
  let mz = clamp(input.moveZ, -1, 1);
  const len = Math.hypot(mx, mz);
  if (len > 1) {
    mx /= len;
    mz /= len;
  }
  player.sprinting = input.sprint && mz > 0.1 && !player.crouching && !player.scoped && body.onGround;
  let speed: number = player.crouching
    ? MOVE_TUNING.crouchSpeed
    : player.sprinting
      ? MOVE_TUNING.sprintSpeed
      : MOVE_TUNING.walkSpeed;
  if (player.scoped) speed *= MOVE_TUNING.scopedSpeedFactor;
  const sin = Math.sin(player.yaw);
  const cos = Math.cos(player.yaw);
  // forward = (-sin, -cos), right = (cos, -sin)
  const targetX = (-sin * mz + cos * mx) * speed;
  const targetZ = (-cos * mz - sin * mx) * speed;

  const v = body.velocity;
  if (body.onGround) {
    const accelerating = len > 0.01;
    const rate = (accelerating ? MOVE_TUNING.groundAcceleration : MOVE_TUNING.groundDeceleration) * dt;
    v.x = approach(v.x, targetX, rate);
    v.z = approach(v.z, targetZ, rate);
    if (input.jump && !player.crouching) {
      v.y = MOVE_TUNING.jumpVelocity;
      body.onGround = false;
      events.jumped = true;
    }
  } else if (len > 0.01) {
    const rate = MOVE_TUNING.airAcceleration * dt;
    v.x = approach(v.x, targetX, rate);
    v.z = approach(v.z, targetZ, rate);
  }

  const before = { x: body.position.x, z: body.position.z };
  const result = moveCharacter(world, body, dt);
  if (result.landed) events.landed = true;
  const moved = Math.hypot(body.position.x - before.x, body.position.z - before.z);
  player.horizontalSpeed = dt > 0 ? moved / dt : 0;

  if (body.onGround && moved > 0) {
    player.footstepDistance += moved;
    const stride = MOVE_TUNING.footstepStride * (player.sprinting ? 1.25 : 1);
    if (player.footstepDistance >= stride) {
      player.footstepDistance -= stride;
      events.footstep = true;
      events.footstepLoudness = player.crouching ? 0 : player.sprinting ? 1 : 0.55;
    }
  }
  player.updateHitboxes();
  return events;
}
