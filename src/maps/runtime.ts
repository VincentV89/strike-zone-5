import { distanceXZ, type Vec3 } from '../core/math';
import { CollisionWorld, type StaticBox } from '../physics/collisionWorld';
import { buildNavGraph } from '../navigation/buildNavGraph';
import type { NavGraph } from '../navigation/navGraph';
import type { MapDefinition, Rect2D } from './types';

export const MIN_SPAWN_PATH_DISTANCE = 25;
export const MIN_SPAWN_SEPARATION = 3;
export const TARGET_SPAWN_POINTS = 24;

/** Everything the simulation needs for one map: collision, navigation and spawn points. */
export interface MapRuntime {
  def: MapDefinition;
  world: CollisionWorld;
  nav: NavGraph;
  playerSpawnNode: number;
  /** Path distance (m) from the player spawn to every nav node. */
  spawnDistances: Float64Array;
  botSpawns: Vec3[];
}

export function createCollisionWorld(def: MapDefinition): CollisionWorld {
  const boxes: StaticBox[] = def.boxes
    .filter((b) => !b.visualOnly)
    .map((b, i) => ({
      id: i,
      min: { ...b.min },
      max: { ...b.max },
      material: b.material,
      noNav: b.noNav,
    }));
  return new CollisionWorld(boxes, def.bounds);
}

export function inRect(p: Vec3, r: Rect2D): boolean {
  return p.x >= r.minX && p.x <= r.maxX && p.z >= r.minZ && p.z <= r.maxZ;
}

/**
 * Selects bot spawn points from ground nav nodes inside the map's spawn zones that are at least
 * 25 m of path distance from the player spawn, using farthest-point sampling for spread.
 */
export function selectBotSpawns(
  def: MapDefinition,
  nav: NavGraph,
  spawnDistances: Float64Array,
): Vec3[] {
  const candidates = nav.nodes.filter(
    (n) =>
      n.pos.y === 0 &&
      def.botSpawnZones.some((z) => inRect(n.pos, z)) &&
      (spawnDistances[n.id] as number) >= MIN_SPAWN_PATH_DISTANCE + 5 &&
      Number.isFinite(spawnDistances[n.id] as number),
  );
  if (candidates.length === 0) return [];
  const chosen: Vec3[] = [];
  // Start with the candidate farthest from the player spawn for a deterministic seed.
  let first = candidates[0] as (typeof candidates)[number];
  for (const c of candidates)
    if ((spawnDistances[c.id] as number) > (spawnDistances[first.id] as number)) first = c;
  chosen.push({ ...first.pos });
  const minD = candidates.map((c) => distanceXZ(c.pos, first.pos));
  while (chosen.length < TARGET_SPAWN_POINTS) {
    let bestIdx = -1;
    let bestD = MIN_SPAWN_SEPARATION;
    for (let i = 0; i < candidates.length; i++) {
      if ((minD[i] as number) > bestD) {
        bestD = minD[i] as number;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    const pick = (candidates[bestIdx] as (typeof candidates)[number]).pos;
    chosen.push({ ...pick });
    for (let i = 0; i < candidates.length; i++) {
      minD[i] = Math.min(
        minD[i] as number,
        distanceXZ((candidates[i] as (typeof candidates)[number]).pos, pick),
      );
    }
  }
  return chosen;
}

export function buildMapRuntime(def: MapDefinition): MapRuntime {
  const world = createCollisionWorld(def);
  const nav = buildNavGraph(def, world);
  if (nav.nodes.length === 0) throw new Error(`Map ${def.id} produced an empty navigation graph`);
  const playerSpawnNode = nav.nearest(def.playerSpawn.pos);
  const spawnDistances = nav.dijkstra(playerSpawnNode);
  const botSpawns = selectBotSpawns(def, nav, spawnDistances);
  if (botSpawns.length < 20) {
    throw new Error(
      `Map ${def.id} has only ${botSpawns.length} valid bot spawn points (need ≥ 20)`,
    );
  }
  return { def, world, nav, playerSpawnNode, spawnDistances, botSpawns };
}
