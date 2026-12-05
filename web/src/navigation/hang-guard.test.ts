// Hang guards (T-WN-41, rule BR-WN-C2). These are not performance evidence: each test shows only
// that a realistic batch of calls finishes inside a generous per-test timeout. A synchronous
// infinite loop is not interrupted by the test timeout and is caught by the row deadline of
// verify, which fails a local row. Budgets of the design (buildNavGraph 1.0 s at 120 nodes,
// findPath 1 ms median, findFlankPath 5 ms) are hypotheses until the manual script MS-WN-1 records a run.

import { describe, expect, it } from 'vitest';
import type { Aabb, Vec3 } from '../sim-core/index';
import { createRng } from '../sim-core/index';
import { COLLISION_CONFIG, createCollisionWorld } from '../world-collision/index';
import type { NavBuildOptions, NavNode, NavPath } from './index';
import { buildNavGraph, findFlankPath, findPath, nearestNode, nodesHiddenFrom } from './index';
import { NAV_CONFIG } from './nav-config';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const OPTS: NavBuildOptions = {
  agent: NAV_CONFIG.DEFAULT_AGENT,
  stepHeight: COLLISION_CONFIG.STEP_HEIGHT,
  maxLinkDist: NAV_CONFIG.DEFAULT_MAX_LINK_DIST,
};

// About 120 nodes on a 100 m field with 60 scattered boxes: the planning size of a map.
function field(): { world: ReturnType<typeof createCollisionWorld>; nodes: NavNode[] } {
  const rng = createRng(12);
  const solids: Aabb[] = [box(-60, -1, -60, 60, 0, 60)];
  for (let i = 0; i < 60; i += 1) {
    const x = rng.next() * 100 - 50;
    const z = rng.next() * 100 - 50;
    solids.push(box(x, 0, z, x + 1 + rng.next() * 4, 0.5 + rng.next() * 3, z + 1 + rng.next() * 4));
  }
  const world = createCollisionWorld(solids, box(-60, -1, -60, 60, 10, 60));
  const nodes: NavNode[] = [];
  for (let i = 0; i < 11; i += 1) {
    for (let j = 0; j < 11; j += 1) {
      const x = i * 9 - 45;
      const z = j * 9 - 45;
      const blocked = solids.some((b) => b.max.y > 0.05 && x > b.min.x - 1 && x < b.max.x + 1 && z > b.min.z - 1 && z < b.max.z + 1);
      if (!blocked) nodes.push({ id: nodes.length, pos: v(x, 0, z), region: 'f' });
    }
  }
  return { world, nodes };
}

describe('hang guards at about 120 nodes and 60 solids', () => {
  const { world, nodes } = field();
  const g = buildNavGraph(nodes, world, { ...OPTS, maxLinkDist: 12 });

  it('builds the graph and has a usable number of nodes and links', () => {
    expect(nodes.length).toBeGreaterThan(60);
    let links = 0;
    for (const n of g.nodes) links += g.links(n.id).length;
    expect(links).toBeGreaterThan(nodes.length);
  }, 60000);

  it('finishes 500 findPath, 500 nearestNode and 100 findFlankPath calls', () => {
    const rng = createRng(3);
    let found = 0;
    for (let i = 0; i < 500; i += 1) {
      const a = g.nodes[Math.floor(rng.next() * g.nodes.length)];
      const b = g.nodes[Math.floor(rng.next() * g.nodes.length)];
      if (a === undefined || b === undefined) continue;
      nearestNode(g, a.pos);
      const p = findPath(g, a.pos, b.pos);
      if (p === null) continue;
      found += 1;
      if (i < 100 && p.nodes.length >= 3) {
        // Only the duration matters here: whether a flank exists depends on the random field.
        findFlankPath(g, a.pos, b.pos, p as NavPath, createRng(i));
      }
    }
    expect(found).toBeGreaterThan(100);
  }, 60000);

  it('finishes 300 nodesHiddenFrom calls', () => {
    const rng = createRng(9);
    let total = 0;
    for (let i = 0; i < 300; i += 1) {
      const attacker = v(rng.next() * 100 - 50, 1.65, rng.next() * 100 - 50);
      total += nodesHiddenFrom(g, world, attacker, v(0, 0, 0), 80).length;
    }
    expect(total).toBeGreaterThan(0);
  }, 60000);
});

// T-WND-5 (SEC-WN-05, AM-DSN-WN-2): a 1,000,000-entry node list and a sparse list of length
// 4,000,000,000 are rejected at the length gate, before any entry is read. Not performance
// evidence: it only shows the call returns inside the 2 s per-test timeout (about 0.5 ms measured
// under the stand-in). A synchronous infinite loop is not interrupted by this timeout.
describe('hang guard: oversized path lists (T-WND-5)', () => {
  const { world, nodes } = field();
  const g = buildNavGraph(nodes, world, { ...OPTS, maxLinkDist: 12 });
  const a = g.nodes[0];
  const b = g.nodes[g.nodes.length - 1];

  it('rejects a 1,000,000-entry direct.nodes and a sparse 4,000,000,000-entry list', () => {
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    if (a === undefined || b === undefined) return;
    const path: NavPath = {
      nodes: [a.id, b.id],
      waypoints: [a.pos, b.pos],
      length: 1,
      startNode: a.id,
      goalNode: b.id,
    };
    const huge: number[] = new Array(1_000_000).fill(0);
    const sparse: number[] = [];
    sparse.length = 4_000_000_000;
    let rejected = 0;
    for (const list of [huge, sparse]) {
      try {
        findFlankPath(g, a.pos, b.pos, { ...path, nodes: list }, createRng(1));
      } catch (e) {
        expect((e as Error).message).toBe('findFlankPath: direct is not a valid path');
        rejected += 1;
      }
    }
    expect(rejected).toBe(2);
  }, 2000);
});
