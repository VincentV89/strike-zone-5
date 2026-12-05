// findFlankPath and sharedLengthFraction (T-WN-30 to T-WN-35, T-WN-48, T-WN-69; rules BR-WN-F1 to F9).

import { describe, expect, it } from 'vitest';
import type { Aabb, Rng, Vec3 } from '../sim-core/index';
import { InvariantError, createRng, distance } from '../sim-core/index';
import { COLLISION_CONFIG, createCollisionWorld } from '../world-collision/index';
import { readGraph } from './graph';
import type { NavBuildOptions, NavNode, NavPath } from './index';
import { buildNavGraph, findFlankPath, findPath, sharedLengthFraction } from './index';
import { NAV_CONFIG } from './nav-config';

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
const message = (run: () => unknown): string => {
  try {
    run();
  } catch (e) {
    expect(e).toBeInstanceOf(InvariantError);
    return (e as Error).message;
  }
  return 'no throw';
};

// A scripted generator: nextInt returns the scripted value and records its argument.
function stubRng(script: readonly unknown[]): Rng & { readonly calls: number[] } {
  const calls: number[] = [];
  const base = createRng(1);
  return {
    calls,
    next: () => base.next(),
    nextInt: (n: number) => {
      calls.push(n);
      return script[(calls.length - 1) % script.length] as number;
    },
    nextGaussian: () => base.nextGaussian(),
    fork: (label: string) => base.fork(label),
  };
}

const world = createCollisionWorld(
  [FLOOR, box(-0.25, 0, -30, 0.25, 3, -12), box(-0.25, 0, -6, 0.25, 3, 6), box(-0.25, 0, 12, 0.25, 3, 30)],
  BOUNDS,
);
const roomPoints: [number, number][] = [
  [-8, -9], [-8, 0], [-8, 9], [0, -9], [0, 9], [8, -9], [8, 0], [8, 9],
];
const rooms = buildNavGraph(roomPoints.map(([x, z], i) => node(i, x, 0, z)), world, OPTS);
const FROM = v(-8, 0, 0);
const TO = v(8, 0, 0);
const direct = findPath(rooms, FROM, TO) as NavPath;

describe('findFlankPath: two doors (BR-WN-F2, F4, T-WN-30, T-WN-32)', () => {
  it('has a direct route through one door', () => {
    expect(direct).not.toBeNull();
    expect(direct.nodes.length).toBe(5);
  });

  it('returns a route through the other door that shares nothing with the direct one', () => {
    const rng = stubRng([0]);
    const flank = findFlankPath(rooms, FROM, TO, direct, rng);
    expect(flank).not.toBeNull();
    if (flank === null) return;
    expect(sharedLengthFraction(rooms, flank, direct)).toBeLessThan(NAV_CONFIG.FLANK_MAX_SHARED_FRACTION);
    expect(flank.length).toBeLessThanOrEqual(direct.length * NAV_CONFIG.FLANK_MAX_DETOUR);
    expect(new Set(flank.nodes).size).toBe(flank.nodes.length);
    expect(flank.startNode).toBe(direct.startNode);
    expect(flank.goalNode).toBe(direct.goalNode);
    expect(flank.nodes.some((n) => (n === 3 || n === 4) && !direct.nodes.includes(n))).toBe(true);
    expect(flank.waypoints[0]).toEqual(FROM);
    expect(flank.waypoints[0]).not.toBe(FROM);
    expect(flank.waypoints[flank.waypoints.length - 1]).toEqual(TO);
  });

  it('draws exactly once with the pool size, and every pool member is chosen by its index (BR-WN-F3, F5, T-WN-33)', () => {
    const probe = stubRng([0]);
    findFlankPath(rooms, FROM, TO, direct, probe);
    expect(probe.calls.length).toBe(1);
    const poolSize = probe.calls[0] ?? 0;
    expect(poolSize).toBeGreaterThanOrEqual(1);
    expect(poolSize).toBeLessThanOrEqual(NAV_CONFIG.FLANK_POOL_SIZE);
    const routes: string[] = [];
    let previous = -Infinity;
    for (let k = 0; k < poolSize; k += 1) {
      const route = findFlankPath(rooms, FROM, TO, direct, stubRng([k]));
      expect(route).not.toBeNull();
      expect(route?.length ?? 0).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = route?.length ?? 0;
      routes.push((route?.nodes ?? []).join(','));
    }
    expect(new Set(routes).size).toBe(poolSize);
  });

  it('gives the same result for the same generator state (BR-WN-F4)', () => {
    const a = findFlankPath(rooms, FROM, TO, direct, createRng(9));
    const b = findFlankPath(rooms, FROM, TO, direct, createRng(9));
    expect(a).toEqual(b);
    expect(Object.isFrozen(a) && Object.isFrozen(a?.nodes)).toBe(true);
  });

  it('returns null without a draw when no qualifying route exists (BR-WN-F1)', () => {
    const oneDoor = createCollisionWorld([FLOOR, box(-0.25, 0, -30, 0.25, 3, -6), box(-0.25, 0, 6, 0.25, 3, 30)], BOUNDS);
    const g = buildNavGraph([node(0, -8, 0, 0), node(1, 0, 0, 0), node(2, 8, 0, 0)], oneDoor, OPTS);
    const d = findPath(g, v(-8, 0, 0), v(8, 0, 0)) as NavPath;
    const rng = stubRng([0]);
    expect(findFlankPath(g, v(-8, 0, 0), v(8, 0, 0), d, rng)).toBeNull();
    expect(rng.calls.length).toBe(0);
  });

  it('returns null without a draw for a one-node direct path', () => {
    const d = findPath(rooms, v(-8, 0, 0.5), v(-8.5, 0, -0.5)) as NavPath;
    const rng = stubRng([0]);
    expect(findFlankPath(rooms, v(-8, 0, 0.5), v(-8.5, 0, -0.5), d, rng)).toBeNull();
    expect(rng.calls.length).toBe(0);
  });
});

describe('findFlankPath: arguments (BR-WN-F9, T-WN-35, T-WN-69, SDD-WN-14)', () => {
  const rng = stubRng([0]);

  it('throws when from or to differ from the end waypoints of direct', () => {
    expect(message(() => findFlankPath(rooms, v(-8, 0, 0.001), TO, direct, rng))).toBe(
      'findFlankPath: from and to must equal the end waypoints of direct',
    );
    expect(message(() => findFlankPath(rooms, FROM, v(8, 0.5, 0), direct, rng))).toBe(
      'findFlankPath: from and to must equal the end waypoints of direct',
    );
  });

  it('throws for a direct with an invalid id or mismatching end nodes', () => {
    const badId = { ...direct, nodes: [...direct.nodes.slice(0, 2), 99] };
    expect(message(() => findFlankPath(rooms, FROM, TO, badId, rng))).toBe('findFlankPath: direct holds an invalid node id');
    const wrongStart = { ...direct, startNode: 0 };
    expect(message(() => findFlankPath(rooms, FROM, TO, wrongStart, rng))).toContain('do not match');
    const notPath = { ...direct, nodes: 'abc' } as unknown as NavPath;
    expect(message(() => findFlankPath(rooms, FROM, TO, notPath, rng))).toBe('findFlankPath: direct is not a valid path');
    expect(message(() => findFlankPath(rooms, FROM, TO, { ...direct, nodes: ['1'] } as unknown as NavPath, rng))).toBe(
      'findFlankPath: direct holds an invalid node id',
    );
  });

  it('throws for a generator without nextInt and for a draw outside the pool', () => {
    expect(message(() => findFlankPath(rooms, FROM, TO, direct, {} as unknown as Rng))).toBe('findFlankPath: rng has no nextInt');
    expect(message(() => findFlankPath(rooms, FROM, TO, direct, null as unknown as Rng))).toBe('findFlankPath: rng has no nextInt');
    for (const draw of [NaN, -1, 1.5, '1', 99, Infinity]) {
      expect(message(() => findFlankPath(rooms, FROM, TO, direct, stubRng([draw]))), String(draw)).toBe(
        'findFlankPath: rng draw out of range',
      );
    }
  });

  it('throws for bad points before it looks at anything else', () => {
    expect(message(() => findFlankPath(rooms, v(NaN, 0, 0), TO, direct, rng))).toBe('findFlankPath: from is not a bounded finite point');
    expect(message(() => findFlankPath(rooms, FROM, v(0, Infinity, 0), direct, rng))).toBe('findFlankPath: to is not a bounded finite point');
  });
});

describe('sharedLengthFraction (BR-WN-F6, T-WN-34)', () => {
  const path = (...nodes: number[]): NavPath => ({
    nodes,
    waypoints: [],
    length: 0,
    startNode: nodes[0] ?? 0,
    goalNode: nodes[nodes.length - 1] ?? 0,
  });
  const len = (a: number, b: number): number => distance(rooms.nodes[a]?.pos ?? FROM, rooms.nodes[b]?.pos ?? FROM);

  it('is 1 for identical lists, 0 for edge-disjoint lists and 0 for fewer than two nodes', () => {
    expect(sharedLengthFraction(rooms, path(1, 0, 3), path(1, 0, 3))).toBeCloseTo(1, 12);
    expect(sharedLengthFraction(rooms, path(1, 0, 3), path(1, 2, 4))).toBe(0);
    expect(sharedLengthFraction(rooms, path(1), path(1, 0, 3))).toBe(0);
    expect(sharedLengthFraction(rooms, path(), path(1, 0, 3))).toBe(0);
  });

  it('counts an edge in either direction (AM-NFR-WN-9)', () => {
    expect(sharedLengthFraction(rooms, path(3, 0, 1), path(1, 0, 3))).toBeCloseTo(1, 12);
    const half = len(1, 0) / (len(1, 0) + len(0, 3));
    expect(sharedLengthFraction(rooms, path(1, 0, 3), path(0, 1, 2))).toBeCloseTo(half, 12);
  });

  it('measures the fraction of the first list', () => {
    const f = sharedLengthFraction(rooms, path(1, 0, 3, 5), path(1, 0));
    expect(f).toBeCloseTo(len(1, 0) / (len(1, 0) + len(0, 3) + len(3, 5)), 12);
  });

  it('throws for a node id outside the graph and for a graph that is not built by buildNavGraph', () => {
    expect(message(() => sharedLengthFraction(rooms, path(1, 99), path(1, 0)))).toBe('sharedLengthFraction: a holds an invalid node id');
    expect(message(() => sharedLengthFraction(rooms, path(1, 0), path(1, -1)))).toBe('sharedLengthFraction: b holds an invalid node id');
    expect(message(() => sharedLengthFraction({ nodes: [], links: () => [] }, path(1), path(1)))).toBe(
      'sharedLengthFraction: g was not built by buildNavGraph',
    );
  });
});

// Brute force over the built graph: every simple route from s to t that meets the three conditions.
function qualifying(g: ReturnType<typeof buildNavGraph>, direct: NavPath): number[][] {
  const gi = readGraph(g);
  if (gi === undefined) throw new Error('graph');
  const s = direct.startNode;
  const t = direct.goalNode;
  const dedges = new Set<string>();
  let dlen = 0;
  for (let i = 1; i < direct.nodes.length; i += 1) {
    const a = direct.nodes[i - 1] as number;
    const b = direct.nodes[i] as number;
    dedges.add(Math.min(a, b) + ':' + Math.max(a, b));
    dlen += distance((gi.nodes[a] as NavNode).pos, (gi.nodes[b] as NavNode).pos);
  }
  const out: number[][] = [];
  const stack: number[] = [s];
  const visit = (): void => {
    const last = stack[stack.length - 1] as number;
    if (last === t) {
      let total = 0;
      let shared = 0;
      for (let i = 1; i < stack.length; i += 1) {
        const a = stack[i - 1] as number;
        const b = stack[i] as number;
        const l = distance((gi.nodes[a] as NavNode).pos, (gi.nodes[b] as NavNode).pos);
        total += l;
        if (dedges.has(Math.min(a, b) + ':' + Math.max(a, b))) shared += l;
      }
      if (total <= NAV_CONFIG.FLANK_MAX_DETOUR * dlen && shared / total < NAV_CONFIG.FLANK_MAX_SHARED_FRACTION) {
        out.push(stack.slice());
      }
      return;
    }
    for (const link of gi.lists[last] ?? []) {
      if (stack.includes(link.to)) continue;
      stack.push(link.to);
      visit();
      stack.pop();
    }
  };
  visit();
  return out;
}

describe('findFlankPath against brute force on random graphs of 4 to 7 nodes (T-WN-48, G1, G3)', () => {
  const open = createCollisionWorld([FLOOR], BOUNDS);

  it('is sound (G1) and finds a route exactly when one exists (G3)', () => {
    const rng = createRng(2025);
    let withRoute = 0;
    let withoutRoute = 0;
    let graphs = 0;
    for (let attempt = 0; attempt < 6000 && graphs < 320; attempt += 1) {
      const count = 4 + Math.floor(rng.next() * 4);
      const nodes: NavNode[] = [];
      for (let i = 0; i < count; i += 1) nodes.push(node(i, rng.next() * 20 - 10, 0, rng.next() * 20 - 10));
      const g = buildNavGraph(nodes, open, { ...OPTS, maxLinkDist: 8 + rng.next() * 4 });
      const a = nodes[Math.floor(rng.next() * count)] as NavNode;
      const b = nodes[Math.floor(rng.next() * count)] as NavNode;
      const d = findPath(g, a.pos, b.pos);
      if (d === null || d.nodes.length < 3) continue;
      graphs += 1;
      const expected = qualifying(g, d);
      const got = findFlankPath(g, a.pos, b.pos, d, stubRng([0]));
      if (expected.length === 0) {
        expect(got, 'no qualifying route').toBeNull();
        withoutRoute += 1;
      } else {
        expect(got, 'a qualifying route exists: ' + expected.length).not.toBeNull();
        expect(expected.some((r) => r.join(',') === (got?.nodes ?? []).join(','))).toBe(true);
        withRoute += 1;
      }
    }
    expect(graphs).toBeGreaterThanOrEqual(300);
    expect(withRoute).toBeGreaterThan(20);
    expect(withoutRoute).toBeGreaterThan(20);
  }, 60000);

  it('pools the shortest qualifying routes first', () => {
    const rng = createRng(77);
    let checked = 0;
    for (let attempt = 0; attempt < 300 && checked < 40; attempt += 1) {
      const nodes: NavNode[] = [];
      for (let i = 0; i < 6; i += 1) nodes.push(node(i, rng.next() * 20 - 10, 0, rng.next() * 20 - 10));
      const g = buildNavGraph(nodes, open, { ...OPTS, maxLinkDist: 11 });
      const d = findPath(g, (nodes[0] as NavNode).pos, (nodes[5] as NavNode).pos);
      if (d === null || d.nodes.length < 3) continue;
      const all = qualifying(g, d);
      if (all.length === 0) continue;
      const lengthOf = (r: readonly number[]): number => {
        let total = 0;
        for (let i = 1; i < r.length; i += 1) {
          total += distance((nodes[r[i - 1] as number] as NavNode).pos, (nodes[r[i] as number] as NavNode).pos);
        }
        return total;
      };
      const best = Math.min(...all.map(lengthOf));
      const first = findFlankPath(g, (nodes[0] as NavNode).pos, (nodes[5] as NavNode).pos, d, stubRng([0]));
      expect(lengthOf(first?.nodes ?? [])).toBeCloseTo(best, 9);
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(10);
  }, 60000);
});
