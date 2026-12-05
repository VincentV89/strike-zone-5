// First-person weapon pose (business-logic-model-actor-view section 5.7; BR-AV-30 to BR-AV-37;
// D-AV-8, D-AV-9, D-AV-10, D-AV-19). Camera-space offsets of the active weapon: rest pose plus a
// draw drop, a reload dip, a kick of the newest player shot, a dry-fire twitch and a walking bob.
// Every layer is a closed-form function of `display` and a recorded start tick; the only
// accumulated value is the bob phase, which adds displayed distance. WeaponView carries no tick
// counters, so draw and reload progress use the nominal tick counts of ACTOR_CONFIG (copies of
// WEAPON_TICKS, guarded by a test-only parity import, RQ-AV-4).

import { ACTOR_CONFIG, RAD_PER_DEG, clamp, smoothstep } from './actor-config';
import type { ViewModelFrame } from './actor-config';
import type { MotionContext } from './bot-motion';
import { WEAPON_PHASE_DRAWING, WEAPON_PHASE_RELOADING } from './view-gate';
import type { PlayerSnap } from './view-gate';

const TURN = 2 * Math.PI;

export class ViewModelMotion {
  private lastKey = -1;
  private phaseStart = 0;
  private kickStart = Number.NaN;
  private kickWeapon = 0;
  private emptyStart = Number.NaN;
  private walkPhase = 0;
  private moving = false;
  private stopT = -1e9;

  clear(): void {
    this.lastKey = -1;
    this.phaseStart = 0;
    this.kickStart = Number.NaN;
    this.kickWeapon = 0;
    this.emptyStart = Number.NaN;
    this.walkPhase = 0;
    this.moving = false;
    this.stopT = -1e9;
  }

  /** A player ShotFired was consumed. Only the newest shot counts (BR-AV-33). */
  noteKick(tick: number, weapon: number): void {
    if (Number.isNaN(this.kickStart) || tick >= this.kickStart) {
      this.kickStart = tick;
      this.kickWeapon = weapon;
    }
  }

  /** A player WeaponEvent `empty` was consumed (BR-AV-34). */
  noteEmpty(tick: number): void {
    if (Number.isNaN(this.emptyStart) || tick >= this.emptyStart) this.emptyStart = tick;
  }

  /** Writes the pose into `rec`. The record is hidden unless the player is alive and not scoped. */
  write(rec: ViewModelFrame, p: PlayerSnap, ctx: MotionContext): void {
    rec.visible = false;
    if (!p.usable || !p.alive || p.scoped) {
      this.lastKey = -1;
      this.moving = false;
      return;
    }
    const slot = p.slot - 1;
    const code = p.weaponCode[slot] ?? 0;
    const phase = p.weaponPhase[slot] ?? 0;
    const model = ACTOR_CONFIG.WEAPONS[code];
    const kickModel = ACTOR_CONFIG.WEAPONS[this.kickWeapon] ?? model;
    if (model === undefined || kickModel === undefined) return;
    const display = ctx.display;
    const rm = ctx.reducedMotion;

    const key = slot * 3 + phase;
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.phaseStart = display;
    }

    let drop = 0;
    let dip = 0;
    if (phase === WEAPON_PHASE_DRAWING) {
      drop = ACTOR_CONFIG.DRAW_DROP_M * (1 - clamp((display - this.phaseStart) / model.drawTicks, 0, 1));
    } else if (phase === WEAPON_PHASE_RELOADING) {
      const progress = clamp((display - this.phaseStart) / model.reloadTicks, 0, 1);
      dip = smoothstep(0, 0.2, progress) * (1 - smoothstep(0.85, 1, progress));
    }

    let kickBack = 0;
    let kickPitch = 0;
    if (!Number.isNaN(this.kickStart)) {
      const age = Math.max(0, display - this.kickStart);
      if (age < kickModel.kickTicks) {
        const u = 1 - age / kickModel.kickTicks;
        const k = u * u * (rm ? ACTOR_CONFIG.KICK_RM_SCALE : 1);
        kickBack = kickModel.kickBackM * k;
        kickPitch = kickModel.kickPitchDeg * k;
      }
    }

    let twitch = 0;
    if (!Number.isNaN(this.emptyStart)) {
      const age = display - this.emptyStart;
      if (age >= 0 && age < ACTOR_CONFIG.TWITCH_TICKS) {
        twitch = ACTOR_CONFIG.TWITCH_M * (1 - age / ACTOR_CONFIG.TWITCH_TICKS);
      }
    }

    const vx = p.velocity.x;
    const vz = p.velocity.z;
    const perTick = Math.sqrt(vx * vx + vz * vz) / ACTOR_CONFIG.TICK_RATE;
    if (p.grounded && perTick > ACTOR_CONFIG.BOB_MIN_M_PER_TICK) {
      this.moving = true;
      if (ctx.dt > 0) {
        this.walkPhase = (this.walkPhase + ((perTick * ctx.dt) / ACTOR_CONFIG.STRIDE_M) * TURN) % TURN;
      }
    } else if (this.moving) {
      this.moving = false;
      this.stopT = display;
    }
    const amplitude = this.moving ? 1 : clamp(1 - (display - this.stopT) / ACTOR_CONFIG.BOB_DECAY_TICKS, 0, 1);
    const swing = rm ? 0 : amplitude;

    rec.visible = true;
    rec.slot = slot;
    rec.x = model.rest.x + ACTOR_CONFIG.BOB_X_M * swing * Math.sin(this.walkPhase);
    rec.y =
      model.rest.y +
      ACTOR_CONFIG.BOB_Y_M * swing * Math.sin(2 * this.walkPhase) -
      drop -
      ACTOR_CONFIG.RELOAD_DIP_M * dip;
    rec.z = model.rest.z + kickBack + twitch;
    rec.pitchRad = (kickPitch - ACTOR_CONFIG.RELOAD_PITCH_DEG * dip) * RAD_PER_DEG;
    rec.rollRad = ACTOR_CONFIG.RELOAD_ROLL_DEG * dip * RAD_PER_DEG;
  }
}
