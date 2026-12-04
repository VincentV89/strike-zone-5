// Step G6, features: landmarks, the map centre and the two-route rule (business logic model 4.3 G6;
// rules BR-MP-V18 to V22; decisions FD-MP-10, FD-MP-22, amendment AM-NFR-MP-3).
//
// Only valid landmarks reach a geometry loop. A landmark is valid when its record is well formed
// (G1), its box lies inside the bounds (CONTACT_EPS slack) and its id is not a repeat. Courtyard
// enclosure is answered by containment on the solids of the view, never from a ray hit's solid.
// Every range test gets CONTACT_EPS slack so that a corridor authored at 3.0 minus a rounding error
// is judged by its meaning.

import { createRng } from '../sim-core/index';
import type { Aabb, Vec3 } from '../sim-core/index';
import { findFlankPath, findPath, isConnected, nearestNode } from '../navigation/index';
import type { NavGraph, NavPath } from '../navigation/index';
import { COLLISION_CONFIG, groundHeight, isCapsuleClear, raycast } from '../world-collision/index';
import type { CollisionWorld } from '../world-collision/index';
import {
  MAP_LIMITS,
  MAP_NAV,
  MAP_REQUIREMENTS,
  boxContains,
  footprintContains,
  listHasTag,
  sampleCount,
  tagsContaining,
} from './map-config';
import type { LandmarkView, SpawnView, ValidationContext } from './map-config';

const EPS = COLLISION_CONFIG.CONTACT_EPS;

interface Indexed<T> {
  readonly index: number;
  readonly item: T;
}

function insideBounds(box: Aabb, bounds: Aabb): boolean {
  return (
    box.min.x >= bounds.min.x - EPS &&
    box.max.x <= bounds.max.x + EPS &&
    box.min.y >= bounds.min.y - EPS &&
    box.max.y <= bounds.max.y + EPS &&
    box.min.z >= bounds.min.z - EPS &&
    box.max.z <= bounds.max.z + EPS
  );
}

/** Support under a standing pose: clear, and an authored top within the probe of the pose's y. */
function standsAt(world: CollisionWorld, pos: Vec3): boolean {
  if (!isCapsuleClear(world, pos, MAP_NAV.AGENT)) return false;
  const probe = COLLISION_CONFIG.GROUND_PROBE;
  const ground = groundHeight(world, pos, MAP_NAV.AGENT, probe, probe);
  return ground !== null && Math.abs(ground - pos.y) <= probe + EPS;
}

/** Nodes whose position lies in the box footprint with y inside the box (inclusive). */
function nodesInside(ctx: ValidationContext, box: Aabb): number {
  let count = 0;
  for (const node of ctx.view.nodes) {
    if (node.ok && boxContains(box, node.pos.x, node.pos.y, node.pos.z)) count += 1;
  }
  return count;
}

function corridorOk(ctx: ValidationContext, world: CollisionWorld, lm: LandmarkView): boolean {
  const b = lm.box;
  const alongX = lm.axis === 'x';
  const alongMin = alongX ? b.min.x : b.min.z;
  const length = (alongX ? b.max.x : b.max.z) - alongMin;
  if (!(length >= MAP_LIMITS.CORRIDOR_MIN_LENGTH - EPS)) return false;
  const cross = alongX ? (b.min.z + b.max.z) / 2 : (b.min.x + b.max.x) / 2;
  const inset = MAP_LIMITS.CORRIDOR_STATION_INSET;
  const step = MAP_LIMITS.CORRIDOR_STATION_STEP;
  const n = sampleCount(length - 2 * inset, step);
  if (n < 1) return false;
  const towardA: Vec3 = alongX ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  const towardB: Vec3 = alongX ? { x: 0, y: 0, z: -1 } : { x: -1, y: 0, z: 0 };
  for (let k = 0; k < n; k += 1) {
    const s = alongMin + inset + k * step;
    const x = alongX ? s : cross;
    const z = alongX ? cross : s;
    if (!isCapsuleClear(world, { x, y: b.min.y, z }, MAP_NAV.AGENT)) return false;
    for (const h of MAP_LIMITS.CORRIDOR_PROBE_HEIGHTS) {
      const origin = { x, y: b.min.y + h, z };
      const a = raycast(world, origin, towardA, MAP_LIMITS.CORRIDOR_PROBE_RANGE);
      const c = raycast(world, origin, towardB, MAP_LIMITS.CORRIDOR_PROBE_RANGE);
      if (a === null || c === null) return false;
      const width = a.distance + c.distance;
      const wide = width >= MAP_LIMITS.CORRIDOR_MIN_WIDTH - EPS;
      if (!(wide && width < MAP_LIMITS.CORRIDOR_MAX_WIDTH)) return false;
    }
  }
  return nodesInside(ctx, b) >= MAP_LIMITS.CORRIDOR_MIN_NODES;
}

function courtyardOk(ctx: ValidationContext, world: CollisionWorld, lm: LandmarkView): boolean {
  const b = lm.box;
  const need = MAP_LIMITS.COURTYARD_MIN_SIDE - EPS;
  if (!(b.max.x - b.min.x >= need && b.max.z - b.min.z >= need)) return false;
  const cx = (b.min.x + b.max.x) / 2;
  const cz = (b.min.z + b.max.z) / 2;
  if (!isCapsuleClear(world, { x: cx, y: b.min.y, z: cz }, MAP_NAV.AGENT)) return false;
  // Open sky: the upward ray hits nothing.
  const upFrom = { x: cx, y: b.min.y + 1.0, z: cz };
  const upRange = ctx.view.bounds.max.y - upFrom.y + 1;
  if (raycast(world, upFrom, { x: 0, y: 1, z: 0 }, upRange) !== null) return false;
  // Enclosure: at least three of the four axis rays hit a wall or boundary within range.
  const eye = { x: cx, y: b.min.y + MAP_LIMITS.COURTYARD_PROBE_HEIGHT, z: cz };
  const dirs: readonly Vec3[] = [
    { x: 1, y: 0, z: 0 },
    { x: -1, y: 0, z: 0 },
    { x: 0, y: 0, z: 1 },
    { x: 0, y: 0, z: -1 },
  ];
  let enclosed = 0;
  for (const dir of dirs) {
    const hit = raycast(world, eye, dir, MAP_LIMITS.COURTYARD_ENCLOSURE_DIST);
    if (hit === null) continue;
    const px = hit.point.x + dir.x * 1e-6;
    const py = hit.point.y + dir.y * 1e-6;
    const pz = hit.point.z + dir.z * 1e-6;
    const tags = tagsContaining(ctx.view.solids, px, py, pz);
    if (listHasTag(tags, 'wall') || listHasTag(tags, 'boundary')) enclosed += 1;
  }
  if (enclosed < MAP_LIMITS.COURTYARD_MIN_ENCLOSED_SIDES) return false;
  return nodesInside(ctx, b) >= MAP_LIMITS.COURTYARD_MIN_NODES;
}

function elevatedOk(
  ctx: ValidationContext,
  world: CollisionWorld,
  graph: NavGraph,
  lm: LandmarkView,
  firstPlayer: SpawnView | null,
): boolean {
  const b = lm.box;
  const level = lm.level;
  if (!(level >= MAP_LIMITS.ELEVATED_MIN_LEVEL)) return false;
  const cell = MAP_LIMITS.ELEVATED_CELL;
  const nx = sampleCount(b.max.x - b.min.x - cell, cell);
  const nz = sampleCount(b.max.z - b.min.z - cell, cell);
  let cells = 0;
  for (let i = 0; i < nx && cells < MAP_LIMITS.ELEVATED_MIN_CELLS; i += 1) {
    for (let k = 0; k < nz && cells < MAP_LIMITS.ELEVATED_MIN_CELLS; k += 1) {
      const x = b.min.x + cell / 2 + i * cell;
      const z = b.min.z + cell / 2 + k * cell;
      if (standsAt(world, { x, y: level, z })) cells += 1;
    }
  }
  if (cells < MAP_LIMITS.ELEVATED_MIN_CELLS) return false;
  // A node on the platform, connected to the nearest node of the first valid player spawn.
  const start = firstPlayer === null ? -1 : nearestNode(graph, firstPlayer.pos);
  for (const node of ctx.view.nodes) {
    if (!node.ok) continue;
    if (!footprintContains(b, node.pos.x, node.pos.z)) continue;
    if (!(Math.abs(node.pos.y - level) <= MAP_LIMITS.ELEVATED_NODE_TOL)) continue;
    if (firstPlayer === null) return true;
    if (start >= 0 && isConnected(graph, start, node.id)) return true;
  }
  return false;
}

export function runFeatures(ctx: ValidationContext): void {
  const { view, acc } = ctx;
  const world = ctx.world;
  const graph = ctx.graph;
  if (world === null || graph === null) {
    acc.add('validator-internal');
    return;
  }
  const bounds = view.bounds;

  // Valid landmarks: well-formed, inside the bounds, first occurrence of the id.
  const valid: Indexed<LandmarkView>[] = [];
  const repeated: number[] = [];
  for (let i = 0; i < view.landmarks.length; i += 1) {
    const lm = view.landmarks[i];
    if (lm === undefined || !lm.ok) continue;
    let seen = false;
    for (const earlier of view.landmarks.slice(0, i)) {
      if (earlier.ok && earlier.id === lm.id) seen = true;
    }
    if (seen) {
      repeated.push(i);
      continue;
    }
    if (insideBounds(lm.box, bounds)) valid.push({ index: i, item: lm });
  }

  // landmark-missing: every kind the map requires has at least one valid record.
  for (const row of MAP_REQUIREMENTS) {
    if (row.id !== view.mapId) continue;
    for (const kind of row.kinds) {
      let found = false;
      for (const entry of valid) {
        if (entry.item.kind === kind) found = true;
      }
      if (!found) acc.add('landmark-missing');
    }
  }
  for (const i of repeated) acc.add('landmark-duplicate-id', i);

  for (const entry of valid) {
    if (entry.item.kind === 'corridor' && !corridorOk(ctx, world, entry.item)) {
      acc.add('landmark-corridor', entry.index);
    }
  }
  for (const entry of valid) {
    if (entry.item.kind === 'courtyard' && !courtyardOk(ctx, world, entry.item)) {
      acc.add('landmark-courtyard', entry.index);
    }
  }
  let firstPlayer: SpawnView | null = null;
  for (const spawn of view.playerSpawns) {
    if (spawn.ok) {
      firstPlayer = spawn;
      break;
    }
  }
  for (const entry of valid) {
    if (entry.item.kind === 'elevated' && !elevatedOk(ctx, world, graph, entry.item, firstPlayer)) {
      acc.add('landmark-elevated', entry.index);
    }
  }

  // The map centre, then a path and a flank route from every valid player spawn to it.
  const centre: Vec3 = {
    x: (bounds.min.x + bounds.max.x) / 2,
    y: MAP_LIMITS.FLOOR_TOP_Y,
    z: (bounds.min.z + bounds.max.z) / 2,
  };
  const centreOk = standsAt(world, centre);
  if (!centreOk) acc.add('centre-blocked');
  if (!centreOk) return;
  const players: Indexed<SpawnView>[] = [];
  for (let i = 0; i < view.playerSpawns.length; i += 1) {
    const spawn = view.playerSpawns[i];
    if (spawn !== undefined && spawn.ok) players.push({ index: i, item: spawn });
  }
  const direct: { index: number; path: NavPath }[] = [];
  for (const p of players) {
    const path = findPath(graph, p.item.pos, centre);
    if (path === null) acc.add('route-missing', p.index);
    else direct.push({ index: p.index, path });
  }
  for (const d of direct) {
    const spawn = view.playerSpawns[d.index];
    if (spawn === undefined) continue;
    const rng = createRng(MAP_LIMITS.VALIDATION_SEED);
    const flank = findFlankPath(graph, spawn.pos, centre, d.path, rng);
    if (flank === null) acc.add('single-route', d.index);
  }
}
