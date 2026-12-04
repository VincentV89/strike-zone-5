// Bot pose and animation (business-logic-model-actor-view sections 5.5 and 5.6; BR-AV-10 to
// BR-AV-20, BR-AV-68, BR-AV-69; D-AV-5, D-AV-13, D-AV-14, D-AV-19; AM-SDD-AV-1, AM-SDD-AV-10).
//
// One tracker per roster index. Position is the same formula as the renderer's lerpVec3
// (a * (1 - t) + b * t, exact at both endpoints) applied inline to snapshot numbers; yaw takes the
// renderer's shortest arc. Walk bob, engage blend, death fall and corpse hiding are closed-form
// functions of `display` and a recorded start tick, so the same timeline cut into different frame
// sequences gives the same frames (BR-AV-69). The only accumulated value is the walk phase, which
// adds displayed distance (never time), so a paused or zero-step frame adds nothing.
//
// The rig turns about its feet. The fall tips the top backwards (rotation about the local X axis
// of a YXZ rig, BR-AV-68) and `lift = 0.32 sin(fall)` keeps the lowest point at or above y = 0.

import { RENDERER_CONFIG, shortestArcDeg } from '../renderer/index';
import { ACTOR_CONFIG, DEG_PER_RAD, RAD_PER_DEG, clamp, easeOutCubic } from './actor-config';
import type { BotFlashFrame, BotFrame } from './actor-config';
import type { BotSnap } from './view-gate';

const TURN = 2 * Math.PI;

export class MotionContext {
  display = 0;
  dt = 0;
  alpha = 1;
  reducedMotion = false;
}

export class BotTrack {
  yawSet = false;
  yawDeg = 0;
  posSet = false;
  x = 0;
  y = 0;
  z = 0;
  walkPhase = 0;
  moving = false;
  stopT = -1e9;
  engSet = false;
  engOn = false;
  engV0 = 0;
  engT0 = 0;
  engDir = 0;
  seenAlive = false;
  /** NaN while no fall has started. */
  deathStart = Number.NaN;
  /** The EntityKilled tick when the event was consumed, else NaN. */
  killTick = Number.NaN;

  clear(): void {
    this.yawSet = false;
    this.yawDeg = 0;
    this.posSet = false;
    this.x = 0;
    this.y = 0;
    this.z = 0;
    this.walkPhase = 0;
    this.moving = false;
    this.stopT = -1e9;
    this.engSet = false;
    this.engOn = false;
    this.engV0 = 0;
    this.engT0 = 0;
    this.engDir = 0;
    this.seenAlive = false;
    this.deathStart = Number.NaN;
    this.killTick = Number.NaN;
  }
}

function lerp(a: number, b: number, t: number): number {
  return a * (1 - t) + b * t;
}

/** Yaw in degrees from a horizontal facing, `+ 0` so a negative zero never appears (NC-AVD-2). */
export function yawFromFacing(fx: number, fz: number): number {
  return Math.atan2(-fx, -fz) * DEG_PER_RAD + 0;
}

export class BotMotion {
  readonly tracks: BotTrack[] = [];

  constructor() {
    for (let k = 0; k < ACTOR_CONFIG.MAX_BOTS; k += 1) this.tracks.push(new BotTrack());
  }

  clear(): void {
    for (let k = 0; k < this.tracks.length; k += 1) {
      const t = this.tracks[k];
      if (t !== undefined) t.clear();
    }
  }

  /** An EntityKilled event was consumed for the bot at index k (BR-AV-19). The earliest tick wins. */
  noteKill(k: number, tick: number): void {
    const t = this.tracks[k];
    if (t === undefined) return;
    if (Number.isNaN(t.killTick) || tick < t.killTick) t.killTick = tick;
  }

  private blend(t: BotTrack, display: number): number {
    return clamp(t.engV0 + (t.engDir * (display - t.engT0)) / ACTOR_CONFIG.ENGAGE_BLEND_TICKS, 0, 1);
  }

  /**
   * Writes the rig of bot k. `curr` is the bot of the current view; `prev` the bot of the previous
   * view at the same index (equal to `curr` when there is none); `sameBot` is true when both carry
   * the same id. A bot with an unusable position is hidden.
   */
  write(k: number, rec: BotFrame, curr: BotSnap, prev: BotSnap, sameBot: boolean, ctx: MotionContext): void {
    const t = this.tracks[k];
    rec.shade = k % ACTOR_CONFIG.SHADES;
    if (t === undefined || !curr.usable) {
      rec.visible = false;
      return;
    }
    const a = ctx.alpha;
    const display = ctx.display;
    const havePrev = sameBot && prev.usable;
    const jx = prev.pos.x - curr.pos.x;
    const jz = prev.pos.z - curr.pos.z;
    const jumped = Math.sqrt(jx * jx + jz * jz) > RENDERER_CONFIG.TELEPORT_SNAP_M;
    const blendPos = havePrev && !jumped;
    const x = blendPos ? lerp(prev.pos.x, curr.pos.x, a) : curr.pos.x;
    const y = blendPos ? lerp(prev.pos.y, curr.pos.y, a) : curr.pos.y;
    const z = blendPos ? lerp(prev.pos.z, curr.pos.z, a) : curr.pos.z;

    const currYaw = curr.facingOk ? yawFromFacing(curr.facing.x, curr.facing.z) : t.yawSet ? t.yawDeg : 0;
    const prevYaw = havePrev && prev.facingOk ? yawFromFacing(prev.facing.x, prev.facing.z) : currYaw;
    const yaw = blendPos ? shortestArcDeg(prevYaw, currYaw, a) : currYaw;
    t.yawDeg = yaw;
    t.yawSet = true;

    const alive = curr.alive;
    if (alive && ctx.dt > 0 && t.posSet && !jumped) {
      const dx = x - t.x;
      const dz = z - t.z;
      const distance = Math.sqrt(dx * dx + dz * dz);
      if (distance / ctx.dt > ACTOR_CONFIG.WALK_MIN_M_PER_TICK) {
        t.walkPhase = (t.walkPhase + (distance / ACTOR_CONFIG.STRIDE_M) * TURN) % TURN;
        t.moving = true;
      } else if (t.moving) {
        t.moving = false;
        t.stopT = display;
      }
    }
    if (!alive) t.moving = false;
    t.x = x;
    t.y = y;
    t.z = z;
    t.posSet = true;

    const amplitude = t.moving ? 1 : clamp(1 - (display - t.stopT) / ACTOR_CONFIG.BOB_DECAY_TICKS, 0, 1);
    const swing = ctx.reducedMotion || !alive ? 0 : amplitude;
    rec.bobM = ACTOR_CONFIG.BOB_M * swing * Math.abs(Math.sin(t.walkPhase));
    rec.rollRad = ACTOR_CONFIG.ROLL_DEG * RAD_PER_DEG * swing * Math.sin(t.walkPhase);

    let blend = 0;
    if (alive) {
      const engage = curr.engage;
      if (!t.engSet) {
        t.engSet = true;
        t.engOn = engage;
        t.engV0 = engage ? 1 : 0;
        t.engT0 = display;
        t.engDir = 0;
      } else if (engage !== t.engOn) {
        t.engV0 = this.blend(t, display);
        t.engT0 = display;
        t.engDir = engage ? 1 : -1;
        t.engOn = engage;
      }
      blend = this.blend(t, display);
    }
    rec.gunPitchRad = ACTOR_CONFIG.CARRY_PITCH_DEG * RAD_PER_DEG * (1 - blend);

    let fall = 0;
    let lift = 0;
    let hidden = false;
    if (alive) {
      t.seenAlive = true;
      t.deathStart = Number.NaN;
      t.killTick = Number.NaN;
    } else {
      const fallTicks = ctx.reducedMotion ? ACTOR_CONFIG.FALL_TICKS_RM : ACTOR_CONFIG.FALL_TICKS;
      if (Number.isNaN(t.deathStart)) {
        if (!t.seenAlive) t.deathStart = display - fallTicks;
        else t.deathStart = Number.isNaN(t.killTick) ? display : t.killTick;
      }
      const progress = clamp((display - t.deathStart) / fallTicks, 0, 1);
      fall = ACTOR_CONFIG.FALL_DEG * RAD_PER_DEG * easeOutCubic(progress);
      lift = ACTOR_CONFIG.BODY_RADIUS * Math.sin(fall);
      hidden = display - t.deathStart > ACTOR_CONFIG.CORPSE_TICKS;
    }
    rec.visible = !hidden;
    rec.x = x;
    rec.y = y + lift;
    rec.z = z;
    rec.yawRad = yaw * RAD_PER_DEG;
    rec.fallRad = fall;
  }
}

/** Places a bot flash at the rig muzzle, turned by the rig yaw (BR-AV-40). */
export function placeMuzzle(rec: BotFrame, flash: BotFlashFrame): void {
  const c = Math.cos(rec.yawRad);
  const s = Math.sin(rec.yawRad);
  const m = ACTOR_CONFIG.MUZZLE;
  flash.x = rec.x + m.x * c + m.z * s;
  flash.y = rec.y + m.y;
  flash.z = rec.z - m.x * s + m.z * c;
}
