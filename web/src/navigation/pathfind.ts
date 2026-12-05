// A star path search, the binary heap and NavPath (business logic model 5.4; rules BR-WN-P1 to P5).
//
// The open list is a binary heap ordered by (f, h, id), so ties are fully ordered and the same
// graph and arguments always give the same route. The search is iterative. Scratch arrays are
// sized by the validated node count and never leave the call. A NavPath is fresh and frozen.

import type { Vec3 } from '../sim-core/index';
import { distance } from '../sim-core/index';
import { at, fail } from './nav-config';
import { isNodeId, isPointBounded, nearestNodeDir, readGraph } from './graph';
import type { GraphInternals, NavGraph } from './graph';

export interface NavPath {
  readonly nodes: readonly number[];
  /** From, node positions, to. */
  readonly waypoints: readonly Vec3[];
  /** Polyline length of the waypoints. */
  readonly length: number;
  readonly startNode: number;
  readonly goalNode: number;
}

/** Pushes onto a binary min-heap ordered by `less`. */
export function heapPush<T>(heap: T[], item: T, less: (a: T, b: T) => boolean): void {
  heap.push(item);
  let i = heap.length - 1;
  while (i > 0) {
    const parent = Math.floor((i - 1) / 2);
    const above = at(heap, parent);
    if (!less(item, above)) break;
    heap[i] = above;
    heap[parent] = item;
    i = parent;
  }
}

/** Removes and returns the smallest item. The heap must not be empty. */
export function heapPop<T>(heap: T[], less: (a: T, b: T) => boolean): T {
  const top = at(heap, 0);
  const last = heap.pop();
  if (heap.length > 0 && last !== undefined) {
    heap[0] = last;
    let i = 0;
    for (;;) {
      const left = 2 * i + 1;
      const right = left + 1;
      let smallest = i;
      if (left < heap.length && less(at(heap, left), at(heap, smallest))) smallest = left;
      if (right < heap.length && less(at(heap, right), at(heap, smallest))) smallest = right;
      if (smallest === i) break;
      const swap = at(heap, smallest);
      heap[smallest] = at(heap, i);
      heap[i] = swap;
      i = smallest;
    }
  }
  return top;
}

interface Entry {
  readonly f: number;
  readonly h: number;
  readonly id: number;
}

function entryLess(a: Entry, b: Entry): boolean {
  if (a.f !== b.f) return a.f < b.f;
  if (a.h !== b.h) return a.h < b.h;
  return a.id < b.id;
}

/** Least-cost node route from s to t, or null. Each node is expanded at most once. */
export function searchRoute(gi: GraphInternals, s: number, t: number): number[] | null {
  const n = gi.nodes.length;
  const goal = at(gi.nodes, t).pos;
  const score = new Float64Array(n).fill(Infinity);
  const parent = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const heap: Entry[] = [];
  const h0 = distance(at(gi.nodes, s).pos, goal);
  score[s] = 0;
  heapPush(heap, { f: h0, h: h0, id: s }, entryLess);
  while (heap.length > 0) {
    const e = heapPop(heap, entryLess);
    if (at(closed, e.id) === 1) continue;
    closed[e.id] = 1;
    if (e.id === t) {
      const route: number[] = [];
      let cursor = t;
      while (cursor >= 0) {
        route.push(cursor);
        cursor = at(parent, cursor);
      }
      route.reverse();
      return route;
    }
    const base = at(score, e.id);
    for (const link of at(gi.lists, e.id)) {
      if (at(closed, link.to) === 1) continue;
      const next = base + link.cost;
      if (next < at(score, link.to)) {
        score[link.to] = next;
        parent[link.to] = e.id;
        const h = distance(at(gi.nodes, link.to).pos, goal);
        heapPush(heap, { f: next + h, h, id: link.to }, entryLess);
      }
    }
  }
  return null;
}

/**
 * A fresh frozen path: copies of from and to as the end waypoints, the graph's own frozen node
 * positions in between. The route must hold valid node ids.
 */
export function buildPath(
  gi: GraphInternals,
  route: readonly number[],
  from: Vec3,
  to: Vec3,
): NavPath {
  const waypoints: Vec3[] = [Object.freeze({ x: from.x, y: from.y, z: from.z })];
  for (const id of route) waypoints.push(at(gi.nodes, id).pos);
  waypoints.push(Object.freeze({ x: to.x, y: to.y, z: to.z }));
  let length = 0;
  for (let i = 1; i < waypoints.length; i += 1) {
    length += distance(at(waypoints, i - 1), at(waypoints, i));
  }
  return Object.freeze({
    nodes: Object.freeze(route.slice()),
    waypoints: Object.freeze(waypoints),
    length,
    startNode: at(route, 0),
    goalNode: at(route, route.length - 1),
  });
}

export function findPath(g: NavGraph, from: Vec3, to: Vec3): NavPath | null {
  const gi = readGraph(g);
  if (gi === undefined) fail('findPath: g was not built by buildNavGraph');
  const fx = from.x;
  const fy = from.y;
  const fz = from.z;
  const tx = to.x;
  const ty = to.y;
  const tz = to.z;
  if (!isPointBounded(fx, fy, fz)) fail('findPath: from is not a bounded finite point');
  if (!isPointBounded(tx, ty, tz)) fail('findPath: to is not a bounded finite point');
  // One read: the judged numbers go on as frozen literals (AM-DSN-WN-1).
  const start: Vec3 = Object.freeze({ x: fx, y: fy, z: fz });
  const goal: Vec3 = Object.freeze({ x: tx, y: ty, z: tz });
  const s = nearestNodeDir(gi, start, 'depart');
  if (s < 0) return null;
  const t = nearestNodeDir(gi, goal, 'arrive');
  if (t < 0) return null;
  if (!isNodeId(s, gi.nodes.length) || at(gi.component, s) !== at(gi.component, t)) return null;
  const route = searchRoute(gi, s, t);
  return route === null ? null : buildPath(gi, route, start, goal);
}
