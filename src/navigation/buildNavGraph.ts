import { distance, type Vec3 } from '../core/math';
import type { AABB } from '../physics/aabb';
import type { CollisionWorld } from '../physics/collisionWorld';
import type { MapDefinition } from '../maps/types';
import { NavGraph, type NavNode } from './navGraph';

export const NAV_SPACING = 1.5;
const CLEARANCE_HALF = 0.4;
const BODY_HALF = 0.35;
const MAX_DH = 0.55;
const MAX_NODE_HEIGHT = 6;

const tmp: AABB = { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };

function clearBox(
  world: CollisionWorld,
  x: number,
  y: number,
  z: number,
  half: number,
  y0: number,
  y1: number,
): boolean {
  tmp.min.x = x - half;
  tmp.max.x = x + half;
  tmp.min.z = z - half;
  tmp.max.z = z + half;
  tmp.min.y = y + y0;
  tmp.max.y = y + y1;
  return !world.isBlocked(tmp);
}

/**
 * True when a bot body can walk the straight segment a→b: every sample has support within a
 * step of the interpolated height and head clearance above it.
 */
export function isWalkable(world: CollisionWorld, a: Vec3, b: Vec3, sampleStep = 0.25): boolean {
  const len = distance(a, b);
  const n = Math.max(1, Math.ceil(len / sampleStep));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    const h = a.y + (b.y - a.y) * t;
    const support = world.supportHeight(x, z, h + MAX_DH);
    if (support < h - MAX_DH - 0.1) return false;
    if (!clearBox(world, x, support, z, BODY_HALF, 0.3, 1.7)) return false;
  }
  return true;
}

/**
 * Generates the navigation graph for a map: a regular grid of walkable samples on the ground
 * and on reachable box tops, 8-connected where walkable, plus explicit stair/ramp links.
 * Only the largest connected component is kept so every node is reachable from every other.
 */
export function buildNavGraph(
  map: MapDefinition,
  world: CollisionWorld,
  spacing = NAV_SPACING,
): NavGraph {
  const { bounds } = map;
  const minX = bounds.min.x + 0.75;
  const minZ = bounds.min.z + 0.75;
  const cols = Math.floor((bounds.max.x - 0.75 - minX) / spacing) + 1;
  const rows = Math.floor((bounds.max.z - 0.75 - minZ) / spacing) + 1;
  const raw: Vec3[] = [];
  const cellNodes = new Map<number, number[]>();
  const navTops = world.boxes.filter((b) => !b.noNav && b.max.y <= MAX_NODE_HEIGHT);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = minX + c * spacing;
      const z = minZ + r * spacing;
      const heights = new Set<number>([0]);
      for (const box of navTops) {
        if (
          x > box.min.x + 0.2 &&
          x < box.max.x - 0.2 &&
          z > box.min.z + 0.2 &&
          z < box.max.z - 0.2
        )
          heights.add(box.max.y);
      }
      for (const h of heights) {
        if (!clearBox(world, x, h, z, CLEARANCE_HALF, 0.05, 1.8)) continue;
        if (h > 0 && world.supportHeight(x, z, h + 0.01) < h - 1e-3) continue;
        const id = raw.length;
        raw.push({ x, y: h, z });
        const key = r * cols + c;
        const list = cellNodes.get(key) ?? [];
        list.push(id);
        cellNodes.set(key, list);
      }
    }
  }

  const adj: Map<number, number>[] = raw.map(() => new Map());
  const connect = (a: number, b: number): void => {
    const d = distance(raw[a] as Vec3, raw[b] as Vec3);
    (adj[a] as Map<number, number>).set(b, d);
    (adj[b] as Map<number, number>).set(a, d);
  };

  const offsets = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const here = cellNodes.get(r * cols + c);
      if (!here) continue;
      for (const [dc, dr] of offsets) {
        const nc = c + (dc as number);
        const nr = r + (dr as number);
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
        const there = cellNodes.get(nr * cols + nc);
        if (!there) continue;
        for (const a of here) {
          for (const b of there) {
            const pa = raw[a] as Vec3;
            const pb = raw[b] as Vec3;
            if (Math.abs(pa.y - pb.y) > MAX_DH) continue;
            if (isWalkable(world, pa, pb)) connect(a, b);
          }
        }
      }
    }
  }

  // Explicit links (stairs): insert their points as nodes and attach them to the grid.
  for (const link of map.navLinks) {
    const ids = link.points.map((p) => {
      raw.push({ ...p });
      adj.push(new Map());
      return raw.length - 1;
    });
    for (let i = 1; i < ids.length; i++) connect(ids[i - 1] as number, ids[i] as number);
    for (const id of ids) {
      const p = raw[id] as Vec3;
      const c = Math.round((p.x - minX) / spacing);
      const r = Math.round((p.z - minZ) / spacing);
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          for (const other of cellNodes.get((r + dr) * cols + (c + dc)) ?? []) {
            const q = raw[other] as Vec3;
            if (Math.abs(q.y - p.y) > 0.3 || distance(p, q) > 2.4) continue;
            if (isWalkable(world, p, q)) connect(id, other);
          }
        }
      }
    }
  }

  // Keep only the largest connected component.
  const component = new Int32Array(raw.length).fill(-1);
  let bestComp = -1;
  let bestSize = 0;
  let compCount = 0;
  for (let i = 0; i < raw.length; i++) {
    if (component[i] !== -1) continue;
    const stack = [i];
    component[i] = compCount;
    let size = 0;
    while (stack.length) {
      const cur = stack.pop() as number;
      size++;
      for (const nb of (adj[cur] as Map<number, number>).keys()) {
        if (component[nb] === -1) {
          component[nb] = compCount;
          stack.push(nb);
        }
      }
    }
    if (size > bestSize) {
      bestSize = size;
      bestComp = compCount;
    }
    compCount++;
  }
  const remap = new Int32Array(raw.length).fill(-1);
  const nodes: NavNode[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (component[i] !== bestComp) continue;
    remap[i] = nodes.length;
    nodes.push({ id: nodes.length, pos: raw[i] as Vec3, neighbors: [], costs: [] });
  }
  for (let i = 0; i < raw.length; i++) {
    const ni = remap[i] as number;
    if (ni < 0) continue;
    const node = nodes[ni] as NavNode;
    for (const [nb, cost] of adj[i] as Map<number, number>) {
      const nn = remap[nb] as number;
      if (nn < 0) continue;
      node.neighbors.push(nn);
      node.costs.push(cost);
    }
  }
  return new NavGraph(nodes);
}

/**
 * Greedy string-pulling: drops intermediate nodes while the straight segment stays walkable.
 * Returns world-space waypoints (excluding the start position).
 */
export function smoothPath(world: CollisionWorld, graph: NavGraph, path: number[]): Vec3[] {
  if (path.length === 0) return [];
  const pts = path.map((id) => graph.node(id).pos);
  const out: Vec3[] = [];
  let anchor = 0;
  while (anchor < pts.length - 1) {
    let next = anchor + 1;
    const limit = Math.min(pts.length - 1, anchor + 8);
    for (let k = limit; k > anchor + 1; k--) {
      const a = pts[anchor] as Vec3;
      const b = pts[k] as Vec3;
      // Only pull across (nearly) level stretches; stairs keep their explicit waypoints.
      if (Math.abs(a.y - b.y) < 0.3 && isWalkable(world, a, b, 0.4)) {
        next = k;
        break;
      }
    }
    out.push({ ...(pts[next] as Vec3) });
    anchor = next;
  }
  return out;
}
