import type { Difficulty } from '../config/gameConfig';
import { type Vec3, yawTowards } from '../core/math';
import type { Rng } from '../core/rng';
import type { Rect } from '../maps/mapTypes';
import type { NavGrid } from '../navigation/navGrid';
import { bodyOverlaps } from '../physics/characterMotor';
import type { CollisionWorld } from '../physics/collisionWorld';
import { BOT_HALF_WIDTH, BOT_HEIGHT, Bot, type BotEnvironment, resetBotIds } from './bot';
import { getDifficultyProfile } from './difficulty';

export const MIN_SPAWN_SEPARATION = 1.5;

/**
 * Generates candidate spawn points on a 2 m lattice inside the zones, keeping only points that
 * are walkable, free of geometry and connected to `reachableFrom`.
 */
export function generateSpawnPoints(
  world: CollisionWorld,
  grid: NavGrid,
  zones: readonly Rect[],
  reachableFrom: Vec3,
  spacing = 2,
): Vec3[] {
  const points: Vec3[] = [];
  for (const zone of zones) {
    for (let z = zone.minZ; z <= zone.maxZ + 1e-6; z += spacing) {
      for (let x = zone.minX; x <= zone.maxX + 1e-6; x += spacing) {
        if (!grid.isWalkable(x, z)) continue;
        if (bodyOverlaps(world, x, 0.01, z, BOT_HALF_WIDTH + 0.05, BOT_HEIGHT)) continue;
        if (!grid.connected(x, z, reachableFrom.x, reachableFrom.z)) continue;
        points.push({ x, y: 0, z });
      }
    }
  }
  return points;
}

/** Picks `count` spawn points at least MIN_SPAWN_SEPARATION apart, spread across zones. */
export function chooseSpawnPoints(candidates: readonly Vec3[], count: number, rng: Rng): Vec3[] {
  const pool = rng.shuffle([...candidates]);
  const chosen: Vec3[] = [];
  for (const p of pool) {
    if (chosen.length >= count) break;
    if (chosen.every((c) => Math.hypot(c.x - p.x, c.z - p.z) >= MIN_SPAWN_SEPARATION)) chosen.push(p);
  }
  if (chosen.length < count) {
    throw new Error(`Not enough spawn points: needed ${count}, found ${chosen.length}`);
  }
  return chosen;
}

/** Owns the bot roster for a round and drives their updates. */
export class BotManager {
  readonly bots: Bot[] = [];

  spawn(
    count: number,
    difficulty: Difficulty,
    spawnPoints: readonly Vec3[],
    faceToward: Vec3,
  ): Bot[] {
    resetBotIds();
    this.bots.length = 0;
    const profile = getDifficultyProfile(difficulty);
    spawnPoints.slice(0, count).forEach((p, i) => {
      const bot = new Bot(profile, p, yawTowards(p, faceToward), (i % 8) * 0.015);
      this.bots.push(bot);
    });
    return this.bots;
  }

  get aliveCount(): number {
    let n = 0;
    for (const b of this.bots) if (b.alive) n++;
    return n;
  }

  byId(id: number): Bot | undefined {
    return this.bots.find((b) => b.id === id);
  }

  update(dt: number, env: BotEnvironment): void {
    for (const bot of this.bots) {
      try {
        bot.update(dt, env);
      } catch (err) {
        // One misbehaving bot must not take the whole round down.
        console.error(`[ai] ${bot.name} update failed`, err);
      }
    }
  }

  /** Broadcast a sound to every bot that can hear it. Returns the number of listeners alerted. */
  broadcastNoise(world: CollisionWorld, source: Vec3, radius: number): number {
    let alerted = 0;
    for (const bot of this.bots) if (bot.hear(world, source, radius)) alerted++;
    return alerted;
  }

  callout(from: Bot, position: Vec3, radius = 25): void {
    for (const bot of this.bots) {
      if (bot === from || !bot.alive) continue;
      if (Math.hypot(bot.position.x - from.position.x, bot.position.z - from.position.z) <= radius) {
        bot.receiveCallout(position);
      }
    }
  }
}
