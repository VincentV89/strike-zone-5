// Step G3, spawns: counts, facing, clearance, support, spacing and line of sight (business logic
// model 4.3 G3; rules BR-MP-V6 to V9; decisions FD-MP-3, FD-MP-11, FD-MP-12, SDD-MP-6).
//
// A spawn with spawn-invalid is excluded from every check and from the counts. Clearance and
// support use the same expressions as node validity in navigation/graph.ts (readNode), so the
// validator and buildNavGraph agree (T-MP-82). Spacing uses the squared 3-D distance with no
// tolerance: two spawns exactly 2.0 m apart pass and 1.99 m fails.

import {
  COLLISION_CONFIG,
  groundHeight,
  hasLineOfSight,
  isCapsuleClear,
} from '../world-collision/index';
import { MAP_LIMITS, MAP_NAV } from './map-config';
import type { SpawnView, ValidationContext } from './map-config';

interface Indexed {
  readonly index: number;
  readonly spawn: SpawnView;
}

export function runSpawns(ctx: ValidationContext): void {
  const { view, acc } = ctx;
  const world = ctx.world;
  if (world === null) {
    acc.add('validator-internal');
    return;
  }
  const agent = MAP_NAV.AGENT;
  const probe = COLLISION_CONFIG.GROUND_PROBE;

  // Valid-shape spawns with their combined index: players first, then bots.
  const players: Indexed[] = [];
  const bots: Indexed[] = [];
  for (let i = 0; i < view.playerSpawns.length; i += 1) {
    const spawn = view.playerSpawns[i];
    if (spawn !== undefined && spawn.ok) players.push({ index: i, spawn });
  }
  for (let i = 0; i < view.botSpawns.length; i += 1) {
    const spawn = view.botSpawns[i];
    if (spawn !== undefined && spawn.ok) bots.push({ index: view.playerSpawns.length + i, spawn });
  }
  const all: Indexed[] = [...players, ...bots];

  if (players.length < MAP_LIMITS.MIN_PLAYER_SPAWNS) acc.add('player-spawn-count');
  if (bots.length < MAP_LIMITS.MIN_BOT_SPAWNS) acc.add('bot-spawn-count');

  // Facing is a horizontal unit vector: y is zero and the horizontal length is 1 within tolerance.
  for (const { index, spawn } of all) {
    const f = spawn.facing;
    const horizontal = Math.sqrt(f.x * f.x + f.z * f.z);
    if (!(f.y === 0 && Math.abs(horizontal - 1) <= MAP_LIMITS.FACING_TOLERANCE)) {
      acc.add('spawn-facing-invalid', index);
    }
  }

  // Clearance, then support of the clear ones (an uncleared pose has no support to speak of).
  const clear: boolean[] = [];
  for (const { index, spawn } of all) {
    const isClear = isCapsuleClear(world, spawn.pos, agent);
    clear.push(isClear);
    if (!isClear) acc.add('spawn-blocked', index);
  }
  for (let k = 0; k < all.length; k += 1) {
    const entry = all[k];
    if (entry === undefined || clear[k] !== true) continue;
    const pos = entry.spawn.pos;
    const ground = groundHeight(world, pos, agent, probe, probe);
    if (ground === null || Math.abs(ground - pos.y) > probe + COLLISION_CONFIG.CONTACT_EPS) {
      acc.add('spawn-unsupported', entry.index);
    }
  }

  // Spacing over every pair of valid-shape spawns. Reported once, at the later spawn of a pair.
  const minSq = MAP_LIMITS.MIN_SPAWN_SPACING * MAP_LIMITS.MIN_SPAWN_SPACING;
  for (let j = 1; j < all.length; j += 1) {
    const b = all[j];
    if (b === undefined) continue;
    for (let i = 0; i < j; i += 1) {
      const a = all[i];
      if (a === undefined) continue;
      const dx = a.spawn.pos.x - b.spawn.pos.x;
      const dy = a.spawn.pos.y - b.spawn.pos.y;
      const dz = a.spawn.pos.z - b.spawn.pos.z;
      if (!(dx * dx + dy * dy + dz * dz >= minSq)) {
        acc.add('spawn-too-close', b.index);
        break;
      }
    }
  }

  // No bot spawn sees any player spawn over the four pairs of sample heights (FD-MP-3).
  for (const bot of bots) {
    let seen = false;
    for (const player of players) {
      for (const ha of MAP_NAV.HIDE_SAMPLE_HEIGHTS) {
        for (const hb of MAP_NAV.HIDE_SAMPLE_HEIGHTS) {
          const from = { x: bot.spawn.pos.x, y: bot.spawn.pos.y + ha, z: bot.spawn.pos.z };
          const to = { x: player.spawn.pos.x, y: player.spawn.pos.y + hb, z: player.spawn.pos.z };
          if (hasLineOfSight(world, from, to)) seen = true;
        }
      }
      if (seen) break;
    }
    if (seen) acc.add('spawn-sees-player', bot.index);
  }
}
