// findPath, the A star search and the heap (T-WN-25, T-WN-26, T-WN-28, T-WN-38, T-WN-47;
// rules BR-WN-P1 to P5).

import { describe, expect, it } from 'vitest';
import type { Aabb, Vec3 } from '../sim-core/index';
import { createRng, distance } from '../sim-core/index';
import { COLLISION_CONFIG, createCollisionWorld } from '../world-collision/index';
import { readGraph } from './graph';
import type { NavBuildOptions, NavNode, NavPath } from './index';
import { buildNavGraph, findPath, isConnected } from './index';
import { NAV_CONFIG } from './nav-config';
import { heapPop, heapPush, searchRoute } from './pathfind';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const OPTS: NavBuildOptions = {
  agent: NAV_CONFIG.DEFAULT_AGENT,
  stepHeight: COLLISION_CONFIG.STEP_HEIGHT,
  maxLinkDist: 10,
};
const BOUNDS = box(-60, -1, -60, 60, 10, 60);
const FLOOR = box(-60, -1, -60, 60, 0, 60);
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const node = (id: number, x: number, y: number, z: number): NavNode => ({ id, pos: v(x, y, z), region: 'r' });

const world = createCollisionWorld(
  [FLOOR, box(-0.25, 0, -30, 0.25, 3, -12), box(-0.25, 0, -6, 0.25, 3, 6), box(-0.25, 0, 12, 0.25, 3, 30)],
  BOUNDS,
);
const roomPoints: [number, number][] = [
  [-8, -9], [-8, 0], [-8, 9], [0, -9], [0, 9], [8, -9], [8, 0], [8, 9], [-3, 0], [3, 0],
];
const graph = buildNavGraph(roomPoints.map(([x, z], i) => node(i, x, 0, z)), world, OPTS);

describe('findPath: shape of the result (BR-WN-P3, IV-WN-9)', () => {
  const from = v(-8, 0, 0);
  const to = v(8, 0, 0);
  const found = findPath(graph, from, to);
  // The first test asserts that the path exists, so the later tests may read it directly.
  const path = found as NavPath;

  it('goes from the left room to the right room through a door', () => {
    expect(found).not.toBeNull();
    expect(path.nodes[0]).toBe(1);
    expect(path.nodes[path.nodes.length - 1]).toBe(6);
    expect(path.nodes.some((n) => n === 3 || n === 4)).toBe(true);
  });

  it('starts with a copy of from, ends with a copy of to, and holds node positions between', () => {
    expect(path.waypoints.length).toBe(path.nodes.length + 2);
    expect(path.waypoints[0]).toEqual(from);
    expect(path.waypoints[0]).not.toBe(from);
    expect(path.waypoints[path.waypoints.length - 1]).toEqual(to);
    expect(path.waypoints[path.waypoints.length - 1]).not.toBe(to);
    path.nodes.forEach((id, i) => expect(path.waypoints[i + 1]).toBe(graph.nodes[id]?.pos));
  });

  it('sets length to the polyline length and startNode and goalNode to the ends of nodes', () => {
    let total = 0;
    for (let i = 1; i < path.waypoints.length; i += 1) {
      total += distance(path.waypoints[i - 1] ?? from, path.waypoints[i] ?? to);
    }
    expect(path.length).toBeCloseTo(total, 10);
    expect(path.startNode).toBe(path.nodes[0]);
    expect(path.goalNode).toBe(path.nodes[path.nodes.length - 1]);
  });

  it('is frozen and pure: the same arguments give deep-equal results (BR-WN-P5, T-WN-38)', () => {
    const again = findPath(graph, from, to);
    expect(again).toEqual(path);
    expect(Object.isFrozen(path) && Object.isFrozen(path.nodes) && Object.isFrozen(path.waypoints)).toBe(true);
  });

  it('gives a one-node path when both ends map to one node', () => {
    const p = findPath(graph, v(-8, 0, 0.5), v(-8.5, 0, -0.5));
    expect(p?.nodes).toEqual([1]);
    expect(p?.startNode).toBe(1);
    expect(p?.goalNode).toBe(1);
    expect(p?.waypoints.length).toBe(3);
  });
});

describe('findPath: null results (BR-WN-P2, T-WN-28)', () => {
  it('is null for a goal in another component, without searching', () => {
    const split = createCollisionWorld([FLOOR, box(-0.25, 0, -60, 0.25, 3, 60)], BOUNDS);
    const g = buildNavGraph([node(0, -4, 0, 0), node(1, 4, 0, 0)], split, OPTS);
    expect(isConnected(g, 0, 1)).toBe(false);
    expect(findPath(g, v(-4, 0, 0), v(4, 0, 0))).toBeNull();
  });

  it('is null when an end has no floor, is too high, is inside a solid, or has no reachable node', () => {
    expect(findPath(graph, v(-8, 0, 0), v(50, 0, 50))).toBeNull();
    expect(findPath(graph, v(-8, NAV_CONFIG.ENDPOINT_DROP_MAX + 1, 0), v(8, 0, 0))).toBeNull();
    expect(findPath(graph, v(0, 0, 0), v(8, 0, 0))).toBeNull();
    expect(findPath(graph, v(-8, 0, 0), v(0, 0, 0))).toBeNull();
  });

  it('accepts an end point above the floor and drops it first (D-WN-18)', () => {
    const p = findPath(graph, v(-8, 1.2, 0), v(8, 1.0, 0));
    expect(p).not.toBeNull();
    expect(p?.waypoints[0]).toEqual(v(-8, 1.2, 0));
  });

  it('is null on an empty graph', () => {
    const empty = buildNavGraph([], world, OPTS);
    expect(findPath(empty, v(-8, 0, 0), v(8, 0, 0))).toBeNull();
  });
});

// Floyd-Warshall over the link costs of a built graph.
function allPairs(gi: NonNullable<ReturnType<typeof readGraph>>): number[][] {
  const n = gi.nodes.length;
  const d: number[][] = [];
  for (let i = 0; i < n; i += 1) {
    d.push(new Array<number>(n).fill(Infinity));
    (d[i] as number[])[i] = 0;
    for (const link of gi.lists[i] ?? []) (d[i] as number[])[link.to] = link.cost;
  }
  for (let k = 0; k < n; k += 1) {
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) {
        const via = ((d[i] as number[])[k] ?? Infinity) + ((d[k] as number[])[j] ?? Infinity);
        if (via < ((d[i] as number[])[j] ?? Infinity)) (d[i] as number[])[j] = via;
      }
    }
  }
  return d;
}

describe('searchRoute: least cost against Floyd-Warshall (BR-WN-P1, T-WN-26)', () => {
  it('finds the least-cost route for every pair of a graph with random obstacles', () => {
    const rng = createRng(31);
    const solids: Aabb[] = [FLOOR];
    for (let i = 0; i < 14; i += 1) {
      const x = rng.next() * 24 - 12;
      const z = rng.next() * 24 - 12;
      solids.push(box(x, 0, z, x + 0.3, 2, z + 2 + rng.next() * 4));
    }
    const w = createCollisionWorld(solids, BOUNDS);
    const nodes: NavNode[] = [];
    for (let i = 0; i < 7; i += 1) {
      for (let j = 0; j < 7; j += 1) {
        const x = i * 4 - 12;
        const z = j * 4 - 12;
        // Keep nodes out of the random obstacles.
        const blocked = solids.some((b) => b.min.y < 2 && b.max.y > 0 && x > b.min.x - 0.8 && x < b.max.x + 0.8 && z > b.min.z - 0.8 && z < b.max.z + 0.8);
        if (!blocked) nodes.push(node(nodes.length, x, 0, z));
      }
    }
    const g = buildNavGraph(nodes, w, { ...OPTS, maxLinkDist: 6 });
    const gi = readGraph(g);
    expect(gi).toBeDefined();
    if (gi === undefined) return;
    const d = allPairs(gi);
    let reachable = 0;
    let unreachable = 0;
    for (let s = 0; s < nodes.length; s += 1) {
      for (let t = 0; t < nodes.length; t += 1) {
        const route = searchRoute(gi, s, t);
        const want = (d[s] as number[])[t] ?? Infinity;
        if (!Number.isFinite(want)) {
          expect(route).toBeNull();
          unreachable += 1;
          continue;
        }
        reachable += 1;
        expect(route).not.toBeNull();
        const steps = route as number[];
        let cost = 0;
        for (let i = 1; i < steps.length; i += 1) {
          const previous = steps[i - 1] ?? 0;
          cost += gi.lists[previous]?.find((l) => l.to === steps[i])?.cost ?? Infinity;
        }
        expect(cost).toBeCloseTo(want, 9);
        expect(steps[0]).toBe(s);
        expect(steps[steps.length - 1]).toBe(t);
        expect(new Set(steps).size).toBe(steps.length);
      }
    }
    expect(nodes.length).toBeGreaterThan(30);
    expect(reachable).toBeGreaterThan(500);
    expect(unreachable + reachable).toBe(nodes.length * nodes.length);
  });

  it('orders ties by (f, h, id): the same graph always gives the same route', () => {
    const gi = readGraph(graph);
    if (gi === undefined) throw new Error('graph');
    const first = searchRoute(gi, 1, 6);
    for (let i = 0; i < 5; i += 1) expect(searchRoute(gi, 1, 6)).toEqual(first);
    expect(first).not.toBeNull();
  });
});

describe('heap', () => {
  it('pops in order, including duplicates and ties, for random input', () => {
    const rng = createRng(4);
    for (let round = 0; round < 40; round += 1) {
      const items: number[] = [];
      for (let i = 0; i < 1 + round * 3; i += 1) items.push(Math.floor(rng.next() * 20));
      const heap: number[] = [];
      for (const x of items) heapPush(heap, x, (a, b) => a < b);
      const out: number[] = [];
      while (heap.length > 0) out.push(heapPop(heap, (a, b) => a < b));
      expect(out).toEqual(items.slice().sort((a, b) => a - b));
    }
  });
});
