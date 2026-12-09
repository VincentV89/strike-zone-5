import { DEG, type Vec3 } from '../src/core/math';
import { MOUSE_RADIANS_PER_PIXEL } from '../src/player/playerController';
import { Simulation, type RoundConfig } from '../src/game/simulation';

export function newSim(config: Partial<RoundConfig> = {}, seed = 1234): Simulation {
  const sim = new Simulation();
  sim.startRound(
    { map: 'desert', botCount: 1, difficulty: 'normal', roundDuration: 180, ...config },
    seed,
  );
  return sim;
}

/** Skips the countdown and runs one step so combat is active. */
export function enterCombat(sim: Simulation): void {
  sim.skipCountdown();
  sim.step();
}

/**
 * Turns the player's view towards a world point by injecting mouse deltas through the input
 * pipeline (no direct yaw/pitch mutation), then steps once to apply them.
 */
export function aimAt(sim: Simulation, target: Vec3): void {
  const eye = sim.player.eyePosition;
  const dx = target.x - eye.x;
  const dy = target.y - eye.y;
  const dz = target.z - eye.z;
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.atan2(dy, Math.hypot(dx, dz));
  let dYaw = yaw - sim.player.yaw;
  while (dYaw > Math.PI) dYaw -= 2 * Math.PI;
  while (dYaw < -Math.PI) dYaw += 2 * Math.PI;
  const k = MOUSE_RADIANS_PER_PIXEL * sim.sensitivity;
  const pitchTarget = pitch - sim.weapons.recoilOffset * DEG;
  // Real mice deliver large turns as many small deltas (InputState drops > 800 px spikes).
  const px = -dYaw / k;
  const py = -(pitchTarget - sim.player.pitch) / k;
  const chunks = Math.max(1, Math.ceil(Math.max(Math.abs(px), Math.abs(py)) / 400));
  for (let i = 0; i < chunks; i++) sim.input.mouseMove(px / chunks, py / chunks);
  sim.step();
}

/** Places every bot except `keep` far away and disables their perception-driven behaviour. */
export function parkOtherBots(sim: Simulation, keep: string[]): void {
  let i = 0;
  for (const b of sim.ai.bots) {
    if (keep.includes(b.id)) continue;
    sim.placeBot(b.id, { x: -45 + i * 2, y: 0, z: 46 }, 0);
    i++;
  }
}

export function holdFire(sim: Simulation, seconds: number): void {
  sim.input.mouseButton(0, true);
  sim.advance(seconds);
  sim.input.mouseButton(0, false);
  sim.step();
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] as number;
}
