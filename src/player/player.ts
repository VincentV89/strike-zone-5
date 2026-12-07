import { PLAYER_START_ARMOR, PLAYER_START_HEALTH } from '../config/gameConfig';
import { type Vec3, vec3 } from '../core/math';
import type { Damageable } from '../combat/damage';
import type { HitTarget } from '../combat/hitscan';
import type { Aabb } from '../physics/aabb';
import type { CharacterBody } from '../physics/characterMotor';
import { WeaponInventory } from '../weapons/weaponInventory';

export const PLAYER_HALF_WIDTH = 0.3;
export const PLAYER_STAND_HEIGHT = 1.8;
export const PLAYER_CROUCH_HEIGHT = 1.15;
export const PLAYER_STAND_EYE = 1.65;
export const PLAYER_CROUCH_EYE = 1.02;
export const PLAYER_ID = 0;

/** The human player: physical body, view angles, vitals and weapons. */
export class Player implements Damageable, HitTarget {
  readonly id = PLAYER_ID;
  readonly body: CharacterBody;
  yaw = 0;
  pitch = 0;
  health = PLAYER_START_HEALTH;
  armor = PLAYER_START_ARMOR;
  alive = true;
  crouching = false;
  /** Smoothed 0 (standing) .. 1 (crouched) for camera height. */
  crouchBlend = 0;
  sprinting = false;
  scoped = false;
  /** Visual recoil offset added to pitch; recovers over time. */
  recoilOffset = 0;
  readonly inventory = new WeaponInventory();
  readonly headBox: Aabb = { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
  readonly bodyBox: Aabb = { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 };
  /** Horizontal speed (m/s) last frame, used for spread and footsteps. */
  horizontalSpeed = 0;
  footstepDistance = 0;

  constructor() {
    this.body = {
      position: vec3(),
      velocity: vec3(),
      halfWidth: PLAYER_HALF_WIDTH,
      height: PLAYER_STAND_HEIGHT,
      onGround: true,
    };
    this.updateHitboxes();
  }

  get position(): Vec3 {
    return this.body.position;
  }

  get eyeHeight(): number {
    return PLAYER_STAND_EYE + (PLAYER_CROUCH_EYE - PLAYER_STAND_EYE) * this.crouchBlend;
  }

  eyePosition(out: Vec3): Vec3 {
    out.x = this.body.position.x;
    out.y = this.body.position.y + this.eyeHeight;
    out.z = this.body.position.z;
    return out;
  }

  /** Pitch including transient recoil kick. */
  get viewPitch(): number {
    return Math.max(-1.55, Math.min(1.55, this.pitch + this.recoilOffset));
  }

  spawn(position: Vec3, yaw: number): void {
    this.body.position.x = position.x;
    this.body.position.y = position.y;
    this.body.position.z = position.z;
    this.body.velocity.x = this.body.velocity.y = this.body.velocity.z = 0;
    this.body.height = PLAYER_STAND_HEIGHT;
    this.body.onGround = true;
    this.yaw = yaw;
    this.pitch = 0;
    this.health = PLAYER_START_HEALTH;
    this.armor = PLAYER_START_ARMOR;
    this.alive = true;
    this.crouching = false;
    this.crouchBlend = 0;
    this.sprinting = false;
    this.scoped = false;
    this.recoilOffset = 0;
    this.horizontalSpeed = 0;
    this.footstepDistance = 0;
    this.inventory.reset();
    this.updateHitboxes();
  }

  updateHitboxes(): void {
    const p = this.body.position;
    const h = this.body.height;
    const headSize = 0.32;
    this.bodyBox.minX = p.x - 0.3;
    this.bodyBox.maxX = p.x + 0.3;
    this.bodyBox.minZ = p.z - 0.3;
    this.bodyBox.maxZ = p.z + 0.3;
    this.bodyBox.minY = p.y;
    this.bodyBox.maxY = p.y + h - headSize;
    this.headBox.minX = p.x - 0.16;
    this.headBox.maxX = p.x + 0.16;
    this.headBox.minZ = p.z - 0.16;
    this.headBox.maxZ = p.z + 0.16;
    this.headBox.minY = p.y + h - headSize;
    this.headBox.maxY = p.y + h;
  }
}
