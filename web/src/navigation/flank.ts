// findFlankPath, sharedLengthFraction (business logic model 5.5; rules BR-WN-F1 to F9, D-WN-12,
// D-WN-25, D-WN-27; amendments AM-NFR-WN-9, AM-DSN-WN-2 and AM-DSN-WN-6).
//
// Candidate routes come from four deterministic tiers: (A) via-point routes, (B) penalised routes
// for each penalty factor on the direct route's edges, (C) the shortest route that avoids every
// direct edge, and (D, only when A to C leave the pool empty) a bounded enumeration in
// flank-enum.ts. A candidate is kept when it is simple, no longer than FLANK_MAX_DETOUR times the
// direct route, and shares less than FLANK_MAX_SHARED_FRACTION of its length with it. The pool is
// the FLANK_POOL_SIZE shortest distinct routes. One rng.nextInt draw picks the result, and none
// happens when the result is null.
//
// Guarantees: G1 soundness. G2 non-null whenever a route that avoids every direct edge fits the
// length cap and is not listed in `avoid` (a route listed there is excluded, so with `avoid` the
// result is null when that route was the only one). G3 exact for graphs of at most 7 nodes. Above
// 7 nodes the search is best-effort and maps prove one flank pair each (limitation L-WN-3).
// G4: a route listed in the optional `avoid` argument (at most NAV_CONFIG.MAX_AVOID paths of this
// graph) is never returned, in any tier, so a caller that passes its previous flank gets a
// different one whenever a second route qualifies; the result is null, without a draw, when nothing
// else qualifies (req-ai-flank AC2, RW-WN-1). A caller that gets null for that reason must not
// repeat the call without `avoid`: that would repeat the previous route. It keeps the direct route
// or picks another destination.

import type { Rng, Vec3 } from '../sim-core/index';
import { distance } from '../sim-core/index';
import { compareSequences, enumerateRoutes } from './flank-enum';
import { isNodeId, isPointBounded, readGraph } from './graph';
import type { GraphInternals, NavGraph } from './graph';
import { NAV_CONFIG, at, fail, readOwn } from './nav-config';
import { buildPath } from './pathfind';
import type { NavPath } from './pathfind';

// Flat index of the link u to v in the entry table, or -1. Lists are sorted by `to`.
function entryIndex(gi: GraphInternals, u: number, v: number): number {
  const list = at(gi.lists, u);
  let lo = 0;
  let hi = list.length - 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const to = at(list, mid).to;
    if (to === v) return at(gi.offsets, u) + mid;
    if (to < v) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

// One flag per link entry. Both directed entries of every undirected edge of the route are marked,
// so a candidate that uses an edge in the reverse direction is counted (AM-NFR-WN-9).
function markEdges(gi: GraphInternals, route: readonly number[]): Uint8Array {
  const marks = new Uint8Array(at(gi.offsets, gi.nodes.length));
  for (let i = 1; i < route.length; i += 1) {
    const u = at(route, i - 1);
    const v = at(route, i);
    const forward = entryIndex(gi, u, v);
    const backward = entryIndex(gi, v, u);
    if (forward >= 0) marks[forward] = 1;
    if (backward >= 0) marks[backward] = 1;
  }
  return marks;
}

function routeLength(gi: GraphInternals, route: readonly number[]): number {
  let total = 0;
  for (let i = 1; i < route.length; i += 1) {
    total += distance(at(gi.nodes, at(route, i - 1)).pos, at(gi.nodes, at(route, i)).pos);
  }
  return total;
}

// Shared link length over total length of the route's node edges.
function sharedFraction(gi: GraphInternals, route: readonly number[], marks: Uint8Array): number {
  let shared = 0;
  let total = 0;
  for (let i = 1; i < route.length; i += 1) {
    const u = at(route, i - 1);
    const v = at(route, i);
    const len = distance(at(gi.nodes, u).pos, at(gi.nodes, v).pos);
    total += len;
    const e = entryIndex(gi, u, v);
    if (e >= 0 && at(marks, e) === 1) shared += len;
  }
  return total > 0 ? shared / total : 0;
}

// The ids of a path list as a fresh array, or a tag. The length is read once by descriptor and must
// be an integer in [0, count] (a simple path never holds more nodes than the graph), so a hostile
// length costs nothing; each entry is read once by descriptor, by index, never through an iterator.
// 'shape' means not a real list or a bad length, 'id' means an entry that is not a node id.
function snapshotIds(list: unknown, count: number): number[] | 'shape' | 'id' {
  const length = readOwn(list, 'length');
  if (!(typeof length === 'number' && Number.isInteger(length) && length >= 0 && length <= count)) {
    return 'shape';
  }
  const out: number[] = [];
  for (let i = 0; i < length; i += 1) {
    const id = readOwn(list, '' + i);
    if (typeof id !== 'number' || !isNodeId(id, count)) return 'id';
    out.push(id);
  }
  return out;
}

export function sharedLengthFraction(g: NavGraph, a: NavPath, b: NavPath): number {
  const gi = readGraph(g);
  if (gi === undefined) fail('sharedLengthFraction: g was not built by buildNavGraph');
  const n = gi.nodes.length;
  const aNodes = snapshotIds(readOwn(a, 'nodes'), n);
  const bNodes = snapshotIds(readOwn(b, 'nodes'), n);
  if (aNodes === 'shape' || bNodes === 'shape') fail('sharedLengthFraction: a and b must be paths');
  if (aNodes === 'id') fail('sharedLengthFraction: a holds an invalid node id');
  if (bNodes === 'id') fail('sharedLengthFraction: b holds an invalid node id');
  if (aNodes.length < 2) return 0;
  return sharedFraction(gi, aNodes, markEdges(gi, bNodes));
}

interface Tree {
  readonly dist: Float64Array;
  readonly parent: Int32Array;
}

// Single-source shortest paths over all nodes, O(n squared), ties by lowest id. When `marks` is
// given, a marked entry costs (1 + factor) times its length, or is skipped when `avoid` is set.
function shortestTree(
  gi: GraphInternals,
  source: number,
  marks: Uint8Array | null,
  factor: number,
  avoid: boolean,
): Tree {
  const n = gi.nodes.length;
  const dist = new Float64Array(n).fill(Infinity);
  const parent = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  dist[source] = 0;
  for (let round = 0; round < n; round += 1) {
    let u = -1;
    let best = Infinity;
    for (let v = 0; v < n; v += 1) {
      if (at(done, v) === 0 && at(dist, v) < best) {
        best = at(dist, v);
        u = v;
      }
    }
    if (u < 0) break;
    done[u] = 1;
    const list = at(gi.lists, u);
    const base = at(gi.offsets, u);
    for (let k = 0; k < list.length; k += 1) {
      const link = at(list, k);
      if (at(done, link.to) === 1) continue;
      const marked = marks !== null && at(marks, base + k) === 1;
      if (avoid && marked) continue;
      const next = best + (marked ? link.cost * (1 + factor) : link.cost);
      if (next < at(dist, link.to)) {
        dist[link.to] = next;
        parent[link.to] = u;
      }
    }
  }
  return { dist, parent };
}

// Nodes from the tree's source to v.
function pathFromSource(tree: Tree, v: number): number[] {
  const out: number[] = [];
  let cursor = v;
  while (cursor >= 0) {
    out.push(cursor);
    cursor = at(tree.parent, cursor);
  }
  return out.reverse();
}

// Nodes from v to the tree's source (the tree was grown from the goal).
function pathToSource(tree: Tree, v: number): number[] {
  const out: number[] = [];
  let cursor = v;
  while (cursor >= 0) {
    out.push(cursor);
    cursor = at(tree.parent, cursor);
  }
  return out;
}

// Via-point routes for every node v other than s and t, and the plain s to t route.
function viaRoutes(s: number, t: number, fromS: Tree, fromT: Tree, out: number[][]): void {
  const n = fromS.dist.length;
  if (Number.isFinite(at(fromS.dist, t))) out.push(pathFromSource(fromS, t));
  for (let v = 0; v < n; v += 1) {
    if (v === s || v === t) continue;
    if (!Number.isFinite(at(fromS.dist, v)) || !Number.isFinite(at(fromT.dist, v))) continue;
    out.push(pathFromSource(fromS, v).concat(pathToSource(fromT, v).slice(1)));
  }
}

function compareCandidates(
  a: { readonly seq: readonly number[]; readonly length: number },
  b: { readonly seq: readonly number[]; readonly length: number },
): number {
  if (a.length !== b.length) return a.length - b.length;
  return compareSequences(a.seq, b.seq);
}

// The routes of `avoid` as fresh id arrays. Omitted means none. Every throw of the argument comes
// here, before any sentinel return of findFlankPath (AM-DSN-WN-5).
function snapshotAvoid(avoid: unknown, count: number): number[][] {
  if (avoid === undefined) return [];
  const length = readOwn(avoid, 'length');
  const limit = NAV_CONFIG.MAX_AVOID;
  if (!(typeof length === 'number' && Number.isInteger(length) && length >= 0 && length <= limit)) {
    fail('findFlankPath: avoid is not a list of at most 16 paths');
  }
  const out: number[][] = [];
  for (let i = 0; i < length; i += 1) {
    const ids = snapshotIds(readOwn(readOwn(avoid, '' + i), 'nodes'), count);
    if (ids === 'shape') fail('findFlankPath: avoid holds something that is not a path');
    if (ids === 'id') fail('findFlankPath: avoid holds an invalid node id');
    out.push(ids);
  }
  return out;
}

export function findFlankPath(
  g: NavGraph,
  from: Vec3,
  to: Vec3,
  direct: NavPath,
  rng: Rng,
  avoid?: readonly NavPath[],
): NavPath | null {
  const gi = readGraph(g);
  if (gi === undefined) fail('findFlankPath: g was not built by buildNavGraph');
  const fx = from.x;
  const fy = from.y;
  const fz = from.z;
  const tx = to.x;
  const ty = to.y;
  const tz = to.z;
  if (!isPointBounded(fx, fy, fz)) fail('findFlankPath: from is not a bounded finite point');
  if (!isPointBounded(tx, ty, tz)) fail('findFlankPath: to is not a bounded finite point');
  const n = gi.nodes.length;
  const nodes = snapshotIds(readOwn(direct, 'nodes'), n);
  const waypoints = readOwn(direct, 'waypoints');
  const waypointCount = readOwn(waypoints, 'length');
  const startNode = readOwn(direct, 'startNode');
  const goalNode = readOwn(direct, 'goalNode');
  if (
    nodes === 'shape' ||
    !(typeof waypointCount === 'number' && Number.isInteger(waypointCount) && waypointCount >= 1)
  ) {
    fail('findFlankPath: direct is not a valid path');
  }
  if (nodes === 'id') fail('findFlankPath: direct holds an invalid node id');
  if (nodes.length < 1) fail('findFlankPath: direct is not a valid path');
  if (startNode !== nodes[0] || goalNode !== nodes[nodes.length - 1]) {
    fail('findFlankPath: direct start and goal nodes do not match its node list');
  }
  const first = readOwn(waypoints, '0');
  const last = readOwn(waypoints, '' + (waypointCount - 1));
  if (
    readOwn(first, 'x') !== fx ||
    readOwn(first, 'y') !== fy ||
    readOwn(first, 'z') !== fz ||
    readOwn(last, 'x') !== tx ||
    readOwn(last, 'y') !== ty ||
    readOwn(last, 'z') !== tz
  ) {
    fail('findFlankPath: from and to must equal the end waypoints of direct');
  }
  if (typeof rng !== 'object' || rng === null || typeof rng.nextInt !== 'function') {
    fail('findFlankPath: rng has no nextInt');
  }
  const avoided = snapshotAvoid(avoid, n);
  if (nodes.length < 2) return null;

  // `at` narrows the indexed read (noUncheckedIndexedAccess); the length was checked above.
  const s = at(nodes, 0);
  const t = at(nodes, nodes.length - 1);
  const directLength = routeLength(gi, nodes);
  const maxLength = NAV_CONFIG.FLANK_MAX_DETOUR * directLength;
  const directMarks = markEdges(gi, nodes);
  const seen = new Int32Array(n);
  let stamp = 0;

  const accept = (route: readonly number[], length: number): boolean => {
    if (!(length <= maxLength)) return false;
    for (const other of avoided) {
      if (compareSequences(route, other) === 0) return false;
    }
    stamp += 1;
    for (const id of route) {
      if (at(seen, id) === stamp) return false;
      seen[id] = stamp;
    }
    return sharedFraction(gi, route, directMarks) < NAV_CONFIG.FLANK_MAX_SHARED_FRACTION;
  };

  const raw: number[][] = [];
  // Tier A.
  const fromS = shortestTree(gi, s, null, 0, false);
  const fromT = shortestTree(gi, t, null, 0, false);
  viaRoutes(s, t, fromS, fromT, raw);
  // Tier B.
  for (const factor of NAV_CONFIG.FLANK_PENALTY_FACTORS) {
    viaRoutes(
      s,
      t,
      shortestTree(gi, s, directMarks, factor, false),
      shortestTree(gi, t, directMarks, factor, false),
      raw,
    );
  }
  // Tier C: the shortest route that uses no edge of the direct route.
  const clean = shortestTree(gi, s, directMarks, 0, true);
  if (Number.isFinite(at(clean.dist, t))) raw.push(pathFromSource(clean, t));

  let pool = collectPool(gi, raw, accept);
  if (pool.length === 0) {
    // Tier D: only when A to C give an empty pool.
    const found = enumerateRoutes({
      lists: gi.lists,
      start: s,
      goal: t,
      distToGoal: fromT.dist,
      maxLength,
      accept,
    });
    pool = collectPool(gi, found, accept);
  }
  if (pool.length === 0) return null;
  const pick = rng.nextInt(pool.length);
  if (!(Number.isInteger(pick) && pick >= 0 && pick < pool.length)) {
    fail('findFlankPath: rng draw out of range');
  }
  // One read: the judged numbers go on as frozen literals (AM-DSN-WN-1).
  const start: Vec3 = Object.freeze({ x: fx, y: fy, z: fz });
  const goal: Vec3 = Object.freeze({ x: tx, y: ty, z: tz });
  return buildPath(gi, at(pool, pick), start, goal);
}

// Keeps the accepted routes, sorted by (length, sequence), without duplicates, at most
// FLANK_POOL_SIZE of them.
function collectPool(
  gi: GraphInternals,
  routes: readonly (readonly number[])[],
  accept: (route: readonly number[], length: number) => boolean,
): number[][] {
  const kept: { seq: number[]; length: number }[] = [];
  for (const route of routes) {
    const length = routeLength(gi, route);
    if (accept(route, length)) kept.push({ seq: route.slice(), length });
  }
  kept.sort((a, b) => compareCandidates(a, b));
  const pool: number[][] = [];
  for (const item of kept) {
    const previous = pool.length > 0 ? at(pool, pool.length - 1) : undefined;
    if (previous !== undefined && compareSequences(previous, item.seq) === 0) continue;
    pool.push(item.seq);
    if (pool.length >= NAV_CONFIG.FLANK_POOL_SIZE) break;
  }
  return pool;
}
