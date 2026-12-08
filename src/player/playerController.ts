import { approach, clamp, DEG, type Vec3 } from '../core/math';
import { moveCharacter, fitsAt, type CharacterBody } from '../physics/characterMover';
import type { CollisionWorld } from '../physics/collisionWorld';
import { CROUCH_HEIGHT, STAND_HEIGHT } from '../combat/hitboxes';

export const WALK_SPEED = 5.0;
export const SPRINT_SPEED = 7.5;
export const CROUCH_SPEED = 2.5;
export const GRAVITY = 12;
export const JUMP_APEX = 1.15;
export const JUMP_VELOCITY = Math.sqrt(2 * GRAVITY * JUMP_APEX);
export const STAND_EYE = 1.7;
export const CROUCH_EYE = 1.1;
export const PLAYER_HALF_WIDTH = 0.35;
/** Seconds to reach full speed from rest (and to stop from full speed). */
export const ACCEL_TIME = 0.12;
/** Radians of yaw per pixel of mouse movement at sensitivity 1.0. */
export const MOUSE_RADIANS_PER_PIXEL = 0.0022;
const AIR_CONTROL = 0.35;
const STRIDE_WALK = 2.1;
const STRIDE_SPRINT = 2.6;
const STRIDE_CROUCH = 1.6;

export interface MoveIntent {
  forward: number;
  right: number;
  jump: boolean;
  sprint: boolean;
  crouch: boolean;
}

export type PlayerMoveEvent =
  | { type: 'footstep'; sprinting: boolean; pos: Vec3 }
  | { type: 'jump' }
  | { type: 'land'; impact: number };

/**
 * First-person character controller: acceleration-based WASD movement, gravity, jump, sprint,
 * crouch (with smooth eye-height change) and footsteps. Mouse look lives in {@link applyLook}.
 */
export class PlayerController {
  readonly body: CharacterBody;
  readonly velocity: Vec3 = { x: 0, y: 0, z: 0 };
  yaw = 0;
  pitch = 0;
  crouching = false;
  sprinting = false;
  eyeHeight = STAND_EYE;
  private strideAccum = 0;

  constructor(spawn: Vec3, yaw: number) {
    this.body = {
      pos: { ...spawn },
      halfWidth: PLAYER_HALF_WIDTH,
      height: STAND_HEIGHT,
      grounded: true,
    };
    this.yaw = yaw;
  }

  reset(spawn: Vec3, yaw: number): void {
    this.body.pos = { ...spawn };
    this.body.height = STAND_HEIGHT;
    this.body.grounded = true;
    this.velocity.x = this.velocity.y = this.velocity.z = 0;
    this.yaw = yaw;
    this.pitch = 0;
    this.crouching = false;
    this.sprinting = false;
    this.eyeHeight = STAND_EYE;
    this.strideAccum = 0;
  }

  get position(): Vec3 {
    return this.body.pos;
  }

  get eyePosition(): Vec3 {
    return { x: this.body.pos.x, y: this.body.pos.y + this.eyeHeight, z: this.body.pos.z };
  }

  get horizontalSpeed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  /** Applies raw mouse deltas (pixels) scaled by sensitivity. */
  applyLook(dx: number, dy: number, sensitivity: number): void {
    const k = MOUSE_RADIANS_PER_PIXEL * sensitivity;
    this.yaw -= dx * k;
    this.pitch = clamp(this.pitch - dy * k, -89 * DEG, 89 * DEG);
  }

  update(dt: number, intent: MoveIntent, world: CollisionWorld, canMove = true): PlayerMoveEvent[] {
    const events: PlayerMoveEvent[] = [];
    const body = this.body;

    // Crouch: shrink immediately, stand up only when there is head room.
    if (intent.crouch && canMove) {
      this.crouching = true;
      body.height = CROUCH_HEIGHT;
    } else if (this.crouching && fitsAt(world, body.pos, body.halfWidth, STAND_HEIGHT)) {
      this.crouching = false;
      body.height = STAND_HEIGHT;
    }
    const targetEye = this.crouching ? CROUCH_EYE : STAND_EYE;
    this.eyeHeight = approach(this.eyeHeight, targetEye, dt * 6);

    let fx = canMove ? clamp(intent.forward, -1, 1) : 0;
    let rx = canMove ? clamp(intent.right, -1, 1) : 0;
    const len = Math.hypot(fx, rx);
    if (len > 1) {
      fx /= len;
      rx /= len;
    }
    this.sprinting = canMove && intent.sprint && !this.crouching && fx > 0.1 && body.grounded;
    const speed = this.crouching ? CROUCH_SPEED : this.sprinting ? SPRINT_SPEED : WALK_SPEED;
    // Forward is -Z at yaw 0; right is +X.
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const wishX = (-sin * fx + cos * rx) * speed;
    const wishZ = (-cos * fx - sin * rx) * speed;
    const control = body.grounded ? 1 : AIR_CONTROL;
    const maxDelta = (Math.max(speed, WALK_SPEED) / ACCEL_TIME) * dt * control;
    const dvx = wishX - this.velocity.x;
    const dvz = wishZ - this.velocity.z;
    const dvLen = Math.hypot(dvx, dvz);
    if (dvLen <= maxDelta) {
      this.velocity.x = wishX;
      this.velocity.z = wishZ;
    } else {
      this.velocity.x += (dvx / dvLen) * maxDelta;
      this.velocity.z += (dvz / dvLen) * maxDelta;
    }

    if (canMove && intent.jump && body.grounded && !this.crouching) {
      this.velocity.y = JUMP_VELOCITY;
      body.grounded = false;
      events.push({ type: 'jump' });
    }
    const vyBefore = this.velocity.y;
    this.velocity.y -= GRAVITY * dt;

    const result = moveCharacter(world, body, {
      x: this.velocity.x * dt,
      y: (vyBefore + this.velocity.y) * 0.5 * dt,
      z: this.velocity.z * dt,
    });
    if (result.blockedX) this.velocity.x = 0;
    if (result.blockedZ) this.velocity.z = 0;
    if (result.hitCeiling && this.velocity.y > 0) this.velocity.y = 0;
    if (body.grounded) {
      if (result.landed && vyBefore < -3) events.push({ type: 'land', impact: -vyBefore });
      if (this.velocity.y < 0) this.velocity.y = 0;
    }

    // Footsteps: cadence tied to distance travelled; silent when still or airborne.
    const hs = this.horizontalSpeed;
    if (body.grounded && hs > 0.8) {
      this.strideAccum += hs * dt;
      const stride = this.crouching ? STRIDE_CROUCH : this.sprinting ? STRIDE_SPRINT : STRIDE_WALK;
      if (this.strideAccum >= stride) {
        this.strideAccum -= stride;
        events.push({ type: 'footstep', sprinting: this.sprinting, pos: { ...body.pos } });
      }
    } else if (!body.grounded || hs < 0.2) {
      this.strideAccum = Math.min(this.strideAccum, 0.6);
    }
    return events;
  }
}
