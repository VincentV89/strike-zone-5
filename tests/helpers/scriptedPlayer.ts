import type { GameSimulation } from '../../src/game/simulation';
import { pitchTowards, vec3, wrapAngle, yawTowards } from '../../src/core/math';
import { emptyInputFrame, type PlayerInputFrame } from '../../src/player/inputFrame';

/**
 * Test-only stand-in for a human: turns toward the nearest bot it can legitimately see and
 * fires when roughly on target. Used by headless integration tests to provoke combat.
 */
export class ScriptedPlayer {
  private readonly eye = vec3();
  aimTolerance = 0.03;
  /** Optional strafing to make the player a moving target. */
  strafe = false;
  private strafeTimer = 0;
  private strafeDir = 1;

  constructor(private readonly sim: GameSimulation) {}

  frame(dt: number): PlayerInputFrame {
    const input = emptyInputFrame();
    const sim = this.sim;
    const player = sim.player;
    if (!player.alive || sim.round.phase !== 'live') return input;
    const eye = player.eyePosition(this.eye);
    let best: { yaw: number; pitch: number; dist: number } | null = null;
    for (const bot of sim.bots) {
      if (!bot.alive) continue;
      const target = { x: bot.position.x, y: bot.position.y + 1.2, z: bot.position.z };
      if (!sim.world.segmentClear(eye.x, eye.y, eye.z, target.x, target.y, target.z)) continue;
      const dist = Math.hypot(target.x - eye.x, target.z - eye.z);
      if (best && dist >= best.dist) continue;
      best = { yaw: yawTowards(eye, target), pitch: pitchTowards(eye, target), dist };
    }
    if (best) {
      const dyaw = wrapAngle(player.yaw - best.yaw);
      const dpitch = player.viewPitch - best.pitch;
      input.lookYaw = Math.sign(dyaw) * Math.min(Math.abs(dyaw), 6 * dt);
      input.lookPitch = Math.sign(dpitch) * Math.min(Math.abs(dpitch), 6 * dt);
      input.fire = Math.abs(dyaw) < this.aimTolerance && Math.abs(dpitch) < this.aimTolerance;
    }
    if (player.inventory.current.magazine === 0) input.reload = true;
    if (this.strafe) {
      this.strafeTimer -= dt;
      if (this.strafeTimer <= 0) {
        this.strafeTimer = 1.2;
        this.strafeDir *= -1;
      }
      input.moveX = this.strafeDir;
    }
    return input;
  }
}
