// Nav graph: types, buildNavGraph, nearestNode, isConnected and the provenance stamp
// (business logic model 5.1, 5.3, 5.7; rules BR-WN-G1 to G7, N1 to N3; decisions D-WN-10, D-WN-15,
// SDD-WN-10, SDD-WN-11; amendments AM-NFR-WN-4, AM-NFR-WN-11).
//
// A graph is derived from exactly one CollisionWorld. The world, the agent and the link tables stay
// private in one own property, `internals`, which carries a module-private stamp. Every function
// that takes a graph reads it through readGraph and throws a literal message for anything that
// buildNavGraph did not build. `links` never uses `this`.

import type { Capsule, Vec3 } from '../sim-core/index';
import { COLLISION_CONFIG, groundHeight, isCapsuleClear } from '../world-collision/index';
import type { CollisionWorld } from '../world-collision/index';
import { NAV_CONFIG, at, fail, failAt, isBounded, readOwn } from './nav-config';
import { canWalk, prepareEnd } from './walk-trace';

export interface NavNode {
  /** Integer, equal to its index in the node array. */
  readonly id: number;
  /** Feet centre on an authored floor, in open space. */
  readonly pos: Vec3;
  /** Label from maps, passed through unchanged. */
  readonly region: string;
}

export interface NavLink {
  readonly to: number;
  /** Straight 3D distance. */
  readonly cost: number;
}

export interface NavGraph {
  readonly nodes: readonly NavNode[];
  /** Empty for an invalid id. */
  links(id: number): readonly NavLink[];
}

export interface NavBuildOptions {
  readonly agent: Capsule;
  readonly stepHeight: number;
  readonly maxLinkDist: number;
}

/** What a graph keeps privately. Not part of the NavGraph interface and not exported from the barrel. */
export interface GraphInternals {
  readonly stamp: object;
  readonly world: CollisionWorld;
  readonly agent: Capsule;
  readonly stepHeight: number;
  readonly maxLinkDist: number;
  readonly nodes: readonly NavNode[];
  readonly lists: readonly (readonly NavLink[])[];
  /** Prefix sums of the list lengths: entry k of list u has flat index offsets[u] + k. */
  readonly offsets: readonly number[];
  /** Component label per node. */
  readonly component: readonly number[];
}

const GRAPH_STAMP = Object.freeze({ kind: 'nav-graph' });
const EMPTY_LINKS: readonly NavLink[] = Object.freeze([]);

/** The graph's private record, or undefined for anything that buildNavGraph did not build. */
export function readGraph(g: unknown): GraphInternals | undefined {
  const internals = readOwn(g, 'internals');
  // The one cast of the directory: the stamp identity proves the record's shape.
  return readOwn(internals, 'stamp') === GRAPH_STAMP ? (internals as GraphInternals) : undefined;
}

/** Accept form of the id gate: an integer in [0, count). Any other value, a string included, fails. */
export function isNodeId(id: unknown, count: number): boolean {
  return typeof id === 'number' && Number.isInteger(id) && id >= 0 && id < count;
}

function isValidAgent(radius: number, height: number): boolean {
  return (
    radius >= COLLISION_CONFIG.MIN_CAPSULE_RADIUS &&
    radius <= COLLISION_CONFIG.MAX_COORDINATE &&
    height <= COLLISION_CONFIG.MAX_COORDINATE &&
    height >= 2 * radius
  );
}

/** Accept form for three coordinates. */
export function isPointBounded(x: unknown, y: unknown, z: unknown): boolean {
  const max = COLLISION_CONFIG.MAX_COORDINATE;
  return isBounded(x, max) && isBounded(y, max) && isBounded(z, max);
}

function distSq(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

function readNode(raw: unknown, index: number, agent: Capsule, world: CollisionWorld): NavNode {
  const pos = readOwn(raw, 'pos');
  const x = readOwn(pos, 'x');
  const y = readOwn(pos, 'y');
  const z = readOwn(pos, 'z');
  const region = readOwn(raw, 'region');
  if (
    readOwn(raw, 'id') !== index ||
    typeof region !== 'string' ||
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof z !== 'number' ||
    !isPointBounded(x, y, z)
  ) {
    failAt('buildNavGraph: node is not valid', index);
  }
  const feet: Vec3 = Object.freeze({ x, y, z });
  if (!isCapsuleClear(world, feet, agent)) failAt('buildNavGraph: node is not valid', index);
  const probe = COLLISION_CONFIG.GROUND_PROBE;
  const ground = groundHeight(world, feet, agent, probe, probe);
  if (ground === null || Math.abs(ground - y) > probe + COLLISION_CONFIG.CONTACT_EPS) {
    failAt('buildNavGraph: node is not valid', index);
  }
  return Object.freeze({ id: index, pos: feet, region });
}

export function buildNavGraph(
  nodes: readonly NavNode[],
  world: CollisionWorld,
  opts: NavBuildOptions,
): NavGraph {
  // 1. Options and world.
  const max = COLLISION_CONFIG.MAX_COORDINATE;
  const stepHeight = readOwn(opts, 'stepHeight');
  const maxLinkDist = readOwn(opts, 'maxLinkDist');
  const agentRaw = readOwn(opts, 'agent');
  const radius = readOwn(agentRaw, 'radius');
  const height = readOwn(agentRaw, 'height');
  if (readOwn(world, 'solids') === undefined || readOwn(world, 'bounds') === undefined) {
    fail('buildNavGraph: world is not a collision world');
  }
  if (typeof stepHeight !== 'number' || !(isBounded(stepHeight, max) && stepHeight >= 0)) {
    fail('buildNavGraph: stepHeight is not a finite number in range');
  }
  if (typeof radius !== 'number' || typeof height !== 'number' || !isValidAgent(radius, height)) {
    fail('buildNavGraph: agent is not a valid capsule');
  }
  if (typeof maxLinkDist !== 'number' || !(Number.isFinite(maxLinkDist) && maxLinkDist > 0)) {
    fail('buildNavGraph: maxLinkDist is not a finite number above zero');
  }
  const agent: Capsule = Object.freeze({ radius, height });

  // 2. Node count, then 3. node validity in ascending index order.
  const count = readOwn(nodes, 'length');
  if (!(typeof count === 'number' && Number.isInteger(count) && count >= 0)) {
    fail('buildNavGraph: nodes is not a list');
  }
  if (!(count <= NAV_CONFIG.MAX_NODES)) failAt('buildNavGraph: too many nodes', count);
  const list: NavNode[] = [];
  for (let i = 0; i < count; i += 1) {
    list.push(readNode(readOwn(nodes, '' + i), i, agent, world));
  }

  // 4. Count every candidate pair (3-D, inclusive, no early exit) so the integer is exact.
  const limitSq = maxLinkDist * maxLinkDist;
  let pairs = 0;
  for (let i = 0; i < count; i += 1) {
    const a = at(list, i);
    for (let j = i + 1; j < count; j += 1) {
      if (distSq(a.pos, at(list, j).pos) <= limitSq) pairs += 1;
    }
  }
  if (!(pairs <= NAV_CONFIG.MAX_CANDIDATE_PAIRS)) {
    failAt('buildNavGraph: too many candidate pairs', pairs);
  }

  // 5. Links: a pair is linked when the trace succeeds in both directions.
  const lists: NavLink[][] = [];
  for (let i = 0; i < count; i += 1) lists.push([]);
  for (let i = 0; i < count; i += 1) {
    const a = at(list, i);
    for (let j = i + 1; j < count; j += 1) {
      const b = at(list, j);
      const d2 = distSq(a.pos, b.pos);
      if (!(d2 <= limitSq)) continue;
      if (!canWalk(world, agent, stepHeight, a.pos, b.pos)) continue;
      if (!canWalk(world, agent, stepHeight, b.pos, a.pos)) continue;
      const cost = Math.sqrt(d2);
      at(lists, i).push(Object.freeze({ to: j, cost }));
      at(lists, j).push(Object.freeze({ to: i, cost }));
    }
  }
  // Lists are already ascending by `to`: node k receives its lower neighbours while the outer loop
  // is below k, then its higher neighbours in ascending order.

  // 6. Connected components (breadth first, ascending ids) and flat offsets.
  const component: number[] = [];
  for (let i = 0; i < count; i += 1) component.push(-1);
  let label = 0;
  for (let start = 0; start < count; start += 1) {
    if (at(component, start) >= 0) continue;
    const queue: number[] = [start];
    component[start] = label;
    for (let head = 0; head < queue.length; head += 1) {
      for (const link of at(lists, at(queue, head))) {
        if (at(component, link.to) < 0) {
          component[link.to] = label;
          queue.push(link.to);
        }
      }
    }
    label += 1;
  }
  const offsets: number[] = [0];
  for (let i = 0; i < count; i += 1) offsets.push(at(offsets, i) + at(lists, i).length);

  // 7. Freeze and seal.
  const frozenNodes: readonly NavNode[] = Object.freeze(list);
  const frozenLists: readonly (readonly NavLink[])[] = Object.freeze(
    lists.map((l) => Object.freeze(l)),
  );
  const internals: GraphInternals = Object.freeze({
    stamp: GRAPH_STAMP,
    world,
    agent,
    stepHeight,
    maxLinkDist,
    nodes: frozenNodes,
    lists: frozenLists,
    offsets: Object.freeze(offsets),
    component: Object.freeze(component),
  });
  const links = (id: number): readonly NavLink[] =>
    isNodeId(id, count) ? at(frozenLists, id) : EMPTY_LINKS;
  return Object.freeze({ nodes: frozenNodes, links, internals });
}

/**
 * The nearest node reachable from the end point, among the NEAREST_NODE_TRIES nearest within the
 * link range, by a departing trace (the walker starts at p) or an arriving trace (the walker ends
 * at p). -1 when nothing is reachable. The end point is dropped to the floor first.
 */
export function nearestNodeDir(
  gi: GraphInternals,
  p: Vec3,
  direction: 'depart' | 'arrive',
): number {
  const end = prepareEnd(gi.world, gi.agent, gi.stepHeight, p);
  if (end === null) return -1;
  const limitSq = gi.maxLinkDist * gi.maxLinkDist;
  const ids: number[] = [];
  const dists: number[] = [];
  for (const node of gi.nodes) {
    const d2 = distSq(end, node.pos);
    if (!(d2 <= limitSq)) continue;
    // Insert before the first strictly larger distance, so ties keep the lower id first.
    let slot = ids.length;
    while (slot > 0 && at(dists, slot - 1) > d2) slot -= 1;
    if (slot >= NAV_CONFIG.NEAREST_NODE_TRIES) continue;
    ids.splice(slot, 0, node.id);
    dists.splice(slot, 0, d2);
    if (ids.length > NAV_CONFIG.NEAREST_NODE_TRIES) {
      ids.pop();
      dists.pop();
    }
  }
  for (const id of ids) {
    const target = at(gi.nodes, id).pos;
    const ok =
      direction === 'depart'
        ? canWalk(gi.world, gi.agent, gi.stepHeight, end, target)
        : canWalk(gi.world, gi.agent, gi.stepHeight, target, end);
    if (ok) return id;
  }
  return -1;
}

export function nearestNode(g: NavGraph, p: Vec3): number {
  const gi = readGraph(g);
  if (gi === undefined) fail('nearestNode: g was not built by buildNavGraph');
  const px = p.x;
  const py = p.y;
  const pz = p.z;
  if (!isPointBounded(px, py, pz)) fail('nearestNode: p is not a bounded finite point');
  // One read: the judged numbers go on as a frozen literal (AM-DSN-WN-1).
  return nearestNodeDir(gi, Object.freeze({ x: px, y: py, z: pz }), 'depart');
}

export function isConnected(g: NavGraph, a: number, b: number): boolean {
  const gi = readGraph(g);
  if (gi === undefined) fail('isConnected: g was not built by buildNavGraph');
  const n = gi.nodes.length;
  if (!isNodeId(a, n) || !isNodeId(b, n)) return false;
  if (a === b) return true;
  return at(gi.component, a) === at(gi.component, b);
}
