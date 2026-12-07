import { describe, expect, it } from 'vitest';
import { MAP_IDS } from '../../src/config/gameConfig';
import { generateSpawnPoints, chooseSpawnPoints, MIN_SPAWN_SEPARATION } from '../../src/ai/botManager';
import { Rng } from '../../src/core/rng';
import { getMapDefinition, solidAabbs } from '../../src/maps';
import { NavGrid } from '../../src/navigation/navGrid';
import { Pathfinder } from '../../src/navigation/pathfinder';
import { CollisionWorld } from '../../src/physics/collisionWorld';
import { bodyOverlaps } from '../../src/physics/characterMotor';
import { emptyInputFrame } from '../../src/player/inputFrame';
import { Player } from '../../src/player/player';
import { updatePlayerMovement } from '../../src/player/playerController';

function setup(id: (typeof MAP_IDS)[number]) {
  const map = getMapDefinition(id);
  const boxes = solidAabbs(map);
  const world = new CollisionWorld(boxes);
  const grid = new NavGrid(boxes, map.bounds);
  return { map, world, grid, pf: new Pathfinder(grid) };
}

/** Counts corridor-disjoint routes: each found route blocks a 2 m corridor around itself. */
function countDisjointRoutes(grid: NavGrid, from: { x: number; z: number }, to: { x: number; z: number }, maxRoutes: number): number {
  const saved = grid.walkable.slice();
  const pf = new Pathfinder(grid);
  let routes = 0;
  try {
    for (; routes < maxRoutes; routes++) {
      const path = pf.findPath({ x: from.x, y: 0, z: from.z }, { x: to.x, y: 0, z: to.z }, { raw: true });
      if (!path) break;
      for (const p of path) {
        if (Math.hypot(p.x - from.x, p.z - from.z) < 9 || Math.hypot(p.x - to.x, p.z - to.z) < 9) continue;
        for (let dz = -2; dz <= 2; dz += grid.cellSize) {
          for (let dx = -2; dx <= 2; dx += grid.cellSize) {
            const idx = grid.cellIndex(p.x + dx, p.z + dz);
            if (idx >= 0) grid.walkable[idx] = 0;
          }
        }
      }
    }
  } finally {
    grid.walkable.set(saved);
  }
  return routes;
}

describe.each(MAP_IDS)('map %s', (id) => {
  const { map, world, grid } = setup(id);

  it('has a name, environment and enclosed bounds', () => {
    expect(map.name.length).toBeGreaterThan(3);
    expect(map.boxes.length).toBeGreaterThan(30);
    // Probing just outside the bounds always hits a perimeter wall.
    for (const [x, z] of [
      [map.bounds.minX - 0.5, 0],
      [map.bounds.maxX + 0.5, 0],
      [0, map.bounds.minZ - 0.5],
      [0, map.bounds.maxZ + 0.5],
    ] as const) {
      expect(bodyOverlaps(world, x, 0.1, z, 0.3, 1.8)).toBe(true);
    }
  });

  it('provides at least 21 non-overlapping spawn points reachable from the player spawn', () => {
    const playerSpawn = map.playerSpawns[0]!;
    const candidates = generateSpawnPoints(world, grid, map.botSpawnZones, playerSpawn);
    expect(candidates.length + map.playerSpawns.length).toBeGreaterThanOrEqual(21);
    const chosen = chooseSpawnPoints(candidates, 20, new Rng(3));
    expect(chosen.length).toBe(20);
    for (let i = 0; i < chosen.length; i++) {
      for (let j = i + 1; j < chosen.length; j++) {
        expect(Math.hypot(chosen[i]!.x - chosen[j]!.x, chosen[i]!.z - chosen[j]!.z)).toBeGreaterThanOrEqual(MIN_SPAWN_SEPARATION);
      }
      expect(bodyOverlaps(world, chosen[i]!.x, 0.01, chosen[i]!.z, 0.3, 1.8)).toBe(false);
    }
  });

  it('player spawns are clear of geometry', () => {
    for (const p of map.playerSpawns) expect(bodyOverlaps(world, p.x, p.y + 0.01, p.z, 0.3, 1.8)).toBe(false);
  });

  it('every patrol point is walkable and reachable from every bot spawn zone', () => {
    const zoneCenters = map.botSpawnZones.map((z) => ({ x: (z.minX + z.maxX) / 2, z: (z.minZ + z.maxZ) / 2 }));
    for (const p of map.patrolPoints) {
      expect(grid.isWalkable(p.x, p.z), `patrol point ${p.x},${p.z}`).toBe(true);
      for (const c of zoneCenters) expect(grid.connected(c.x, c.z, p.x, p.z)).toBe(true);
    }
  });

  it('has at least three distinct routes between the player and bot spawn regions', () => {
    const from = map.playerSpawns[0]!;
    const zone = map.botSpawnZones[1]!;
    const to = { x: (zone.minX + zone.maxX) / 2, z: (zone.minZ + zone.maxZ) / 2 };
    expect(countDisjointRoutes(grid, from, to, 3)).toBe(3);
  });

  it('has an elevated position the player can physically climb to', () => {
    const elevated = map.elevatedPositions[0]!;
    expect(elevated.y).toBeGreaterThanOrEqual(2.5);
    expect(world.groundHeightAt(elevated.x, elevated.z, elevated.y + 0.5)).toBeCloseTo(elevated.y, 1);
    // Walk the player up the stairs that lead to the vantage point.
    const stairsStart = id === 'desert' ? { x: 0, z: 10.5 } : { x: 26, z: 27.5 };
    const player = new Player();
    player.spawn({ x: stairsStart.x, y: 0, z: stairsStart.z }, 0);
    let maxY = 0;
    for (let i = 0; i < 60 * 5; i++) {
      updatePlayerMovement(player, { ...emptyInputFrame(), moveZ: 1 }, world, 1 / 60);
      maxY = Math.max(maxY, player.position.y);
    }
    expect(maxY).toBeGreaterThanOrEqual(elevated.y - 0.05);
  });
});
