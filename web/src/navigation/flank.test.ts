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

// One-read id lists (AM-DSN-WN-2 and AM-DSN-WN-6; T-WND-3, T-WND-4, T-WND-6, T-WND-9). The list of a
// path is read through descriptors, by index, once per entry, and its length is bounded by the node
// count. The 1,000,000-entry hang guard of T-WND-5 lives in hang-guard.test.ts.
describe('findFlankPath and sharedLengthFraction: one-read id lists (T-WND-3, 4, 6, 9)', () => {
  const rng = stubRng([0]);
  const NOT_VALID = 'findFlankPath: direct is not a valid path';
  const NOT_PATHS = 'sharedLengthFraction: a and b must be paths';
  // A proxy over a copy of the list that records every descriptor read and every get.
  function spyList(list: readonly number[], lengthAnswer: number | null): { proxy: number[]; keys: string[]; gets: string[] } {
    const keys: string[] = [];
    const gets: string[] = [];
    const proxy = new Proxy(list.slice(), {
      getOwnPropertyDescriptor(target, key) {
        keys.push(String(key));
        const d = Reflect.getOwnPropertyDescriptor(target, key);
        return key === 'length' && lengthAnswer !== null && d !== undefined ? { ...d, value: lengthAnswer } : d;
      },
      get(target, key, receiver) {
        gets.push(String(key));
        return Reflect.get(target, key, receiver);
      },
    });
    return { proxy, keys, gets };
  }

  it('rejects a list longer than the node count without reading any entry (T-WND-3)', () => {
    const n = rooms.nodes.length;
    const long = { ...direct, nodes: new Array(n + 1).fill(0) };
    expect(message(() => findFlankPath(rooms, FROM, TO, long, rng))).toBe(NOT_VALID);
    expect(message(() => sharedLengthFraction(rooms, long, direct))).toBe(NOT_PATHS);
    expect(message(() => sharedLengthFraction(rooms, direct, long))).toBe(NOT_PATHS);
    // A list exactly as long as the node count is still read.
    const exact: number[] = [];
    for (let i = 0; i < n; i += 1) exact.push(i);
    expect(sharedLengthFraction(rooms, { ...direct, nodes: exact }, { ...direct, nodes: exact })).toBeGreaterThan(0);
  });

  it('rejects hostile lengths in constant time: a proxy over [] reporting 1e9, a sparse 4e9 array (T-WND-3)', () => {
    const lying = spyList([], 1e9);
    expect(message(() => findFlankPath(rooms, FROM, TO, { ...direct, nodes: lying.proxy }, rng))).toBe(NOT_VALID);
    expect(lying.keys).toEqual(['length']);
    expect(lying.gets).toEqual([]);
    const sparse: number[] = [];
    sparse.length = 4_000_000_000;
    // No clock in a core test: a loop over 4e9 entries would end the row at its deadline.
    expect(message(() => findFlankPath(rooms, FROM, TO, { ...direct, nodes: sparse }, rng))).toBe(NOT_VALID);
    expect(message(() => sharedLengthFraction(rooms, { ...direct, nodes: sparse }, direct))).toBe(NOT_PATHS);
    for (const bad of [-1, 1.5, NaN, Infinity, '3']) {
      const odd = spyList([1, 2], bad as number);
      expect(message(() => findFlankPath(rooms, FROM, TO, { ...direct, nodes: odd.proxy }, rng)), String(bad)).toBe(NOT_VALID);
    }
  });

  it('rejects the whole hostile corpus for direct.nodes and for both lists of sharedLengthFraction (T-WND-3)', () => {
    const revokedList = Proxy.revocable([], {});
    revokedList.revoke();
    const lyingList = spyList([], 1e9);
    const sparseList: unknown[] = [];
    sparseList.length = 4_000_000_000;
    const corpus: unknown[] = [
      undefined, null, NaN, Infinity, -Infinity, 'abc', true, 10n, Object(5), {}, [1], sparseList, lyingList.proxy, revokedList.proxy,
    ];
    let cells = 0;
    corpus.forEach((bad, index) => {
      const label = 'corpus ' + index;
      // [1] is a real list of one valid id: direct fails on the end-node rule, the helper accepts it.
      if (index === 10) {
        expect(message(() => findFlankPath(rooms, FROM, TO, { ...direct, nodes: bad as number[] }, rng)), label).toBe(
          'findFlankPath: direct start and goal nodes do not match its node list',
        );
        expect(sharedLengthFraction(rooms, { ...direct, nodes: bad as number[] }, direct), label).toBe(0);
        cells += 2;
        return;
      }
      expect(message(() => findFlankPath(rooms, FROM, TO, { ...direct, nodes: bad as number[] }, rng)), label).toBe(NOT_VALID);
      expect(message(() => sharedLengthFraction(rooms, { ...direct, nodes: bad as number[] }, direct)), label).toBe(NOT_PATHS);
      expect(message(() => sharedLengthFraction(rooms, direct, { ...direct, nodes: bad as number[] })), label).toBe(NOT_PATHS);
      cells += 3;
    });
    expect(cells).toBe(41);
    // 'id' tag: an accessor entry, a string entry, id n and a negative id, in either list.
    const n = rooms.nodes.length;
    const accessorEntry: number[] = [0, 1];
    Object.defineProperty(accessorEntry, 1, { get: () => 1, enumerable: true, configurable: true });
    const badIds: [string, number[]][] = [
      ['accessor', accessorEntry],
      ['string', [0, '1' as unknown as number]],
      ['id n', [0, n]],
      ['negative', [0, -1]],
    ];
    badIds.forEach(([label, list]) => {
      expect(message(() => sharedLengthFraction(rooms, { ...direct, nodes: list }, direct)), label + ' a').toBe(
        'sharedLengthFraction: a holds an invalid node id',
      );
      expect(message(() => sharedLengthFraction(rooms, direct, { ...direct, nodes: list })), label + ' b').toBe(
        'sharedLengthFraction: b holds an invalid node id',
      );
      expect(message(() => findFlankPath(rooms, FROM, TO, { ...direct, nodes: list }, rng)), label + ' direct').toBe(
        'findFlankPath: direct holds an invalid node id',
      );
    });
    // Length n is accepted, n + 1, -1 and 1.5 are 'shape'.
    const exact: number[] = [];
    for (let i = 0; i < n; i += 1) exact.push(i);
    expect(() => sharedLengthFraction(rooms, { ...direct, nodes: exact }, direct)).not.toThrow();
    for (const answer of [n + 1, -1, 1.5]) {
      const lying = spyList(exact, answer);
      expect(message(() => sharedLengthFraction(rooms, { ...direct, nodes: lying.proxy }, direct)), 'length ' + answer).toBe(NOT_PATHS);
    }
  });

  it('pins a repeated-node direct no longer than the node count: no throw, the flank shares under half (T-WND-6)', () => {
    const first = direct.nodes[0] as number;
    const second = direct.nodes[1] as number;
    const repeated = { ...direct, nodes: [first, second, first, ...direct.nodes.slice(1)] };
    expect(repeated.nodes.length).toBeLessThanOrEqual(rooms.nodes.length);
    expect(new Set(repeated.nodes).size).toBeLessThan(repeated.nodes.length);
    let flank: NavPath | null = null;
    expect(() => {
      flank = findFlankPath(rooms, FROM, TO, repeated, stubRng([0]));
    }).not.toThrow();
    // The guard against a vacuous pass: this fixture has a qualifying route, so the result exists.
    expect(flank).not.toBeNull();
    expect(sharedLengthFraction(rooms, flank as unknown as NavPath, repeated)).toBeLessThan(NAV_CONFIG.FLANK_MAX_SHARED_FRACTION);
  });

  it('reads each entry by descriptor exactly once and never through an iterator or a plain get (T-WND-4)', () => {
    const spy = spyList(direct.nodes, null);
    const flank = findFlankPath(rooms, FROM, TO, { ...direct, nodes: spy.proxy }, stubRng([0]));
    expect(flank).not.toBeNull();
    const expected = ['length', ...direct.nodes.map((_, i) => String(i))];
    expect(spy.keys.slice().sort()).toEqual(expected.slice().sort());
    expect(spy.gets).toEqual([]);
    const spyA = spyList(direct.nodes, null);
    const spyB = spyList([1, 0, 3], null);
    sharedLengthFraction(rooms, { ...direct, nodes: spyA.proxy }, { ...direct, nodes: spyB.proxy });
    expect(spyA.keys.length).toBe(direct.nodes.length + 1);
    expect(spyB.keys.length).toBe(4);
    expect(spyA.gets.concat(spyB.gets)).toEqual([]);
  });

  it('ignores a get trap that throws or flips: the result equals the plain array (T-WND-4)', () => {
    const plain = findFlankPath(rooms, FROM, TO, direct, stubRng([0]));
    expect(plain).not.toBeNull();
    for (const mode of ['throw', 'flip'] as const) {
      const trapped = new Proxy(direct.nodes.slice(), {
        get(target, key, receiver) {
          if (mode === 'throw') throw new Error('get trap');
          return typeof key === 'string' && key !== 'length' ? 99 : Reflect.get(target, key, receiver);
        },
      });
      expect(findFlankPath(rooms, FROM, TO, { ...direct, nodes: trapped }, stubRng([0])), mode).toEqual(plain);
      expect(sharedLengthFraction(rooms, { ...direct, nodes: trapped }, direct), mode).toBeCloseTo(1, 12);
    }
  });

  it('ignores an own Symbol.iterator on the list (T-WND-4)', () => {
    const plain = findFlankPath(rooms, FROM, TO, direct, stubRng([0]));
    const nodes = direct.nodes.slice();
    Object.defineProperty(nodes, Symbol.iterator, {
      value: function* () {
        yield 99;
      },
    });
    const hacked = findFlankPath(rooms, FROM, TO, { ...direct, nodes }, stubRng([0]));
    expect(hacked).toEqual(plain);
    expect(sharedLengthFraction(rooms, { ...direct, nodes }, direct)).toBeCloseTo(1, 12);
  });

  it('gives the same result when the list changes after the call started (T-WND-4)', () => {
    // The entries are read once into a private copy: a trap that answers differently from the
    // second read of an index on cannot change the outcome.
    const counts = new Map<string, number>();
    const target = direct.nodes.slice();
    const proxy = new Proxy(target, {
      getOwnPropertyDescriptor(t, key) {
        const seen = (counts.get(String(key)) ?? 0) + 1;
        counts.set(String(key), seen);
        const d = Reflect.getOwnPropertyDescriptor(t, key);
        return seen > 1 && d !== undefined && key !== 'length' ? { ...d, value: 99 } : d;
      },
    });
    const flank = findFlankPath(rooms, FROM, TO, { ...direct, nodes: proxy }, stubRng([0]));
    expect(flank).toEqual(findFlankPath(rooms, FROM, TO, direct, stubRng([0])));
  });

  it('gates the waypoints length by one descriptor read (T-WND-9)', () => {
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    const hostile: unknown[] = [revoked.proxy, { length: 5 }, [], 'abc', null, 7];
    hostile.forEach((bad, index) => {
      expect(message(() => findFlankPath(rooms, FROM, TO, { ...direct, waypoints: bad } as unknown as NavPath, rng)), 'case ' + index).toBe(NOT_VALID);
    });
    // A length that is not an integer of at least 1, reported by a proxy: the same literal.
    const lengths: number[] = [0, -1, 1.5, NaN, Infinity];
    lengths.forEach((answer) => {
      const lying = spyList(direct.waypoints as unknown as number[], answer);
      expect(message(() => findFlankPath(rooms, FROM, TO, { ...direct, waypoints: lying.proxy as unknown as NavPath['waypoints'] } as NavPath, rng)), 'length ' + answer).toBe(NOT_VALID);
    });
    // A sparse list and an accessor end entry pass the length gate and fail the end-point rule with
    // an InvariantError, never a TypeError (design text says "not a valid path" for the sparse case;
    // the committed order gives the end-point literal, recorded as a deviation in the summary).
    const sparse: unknown[] = [];
    sparse.length = 4_000_000_000;
    expect(message(() => findFlankPath(rooms, FROM, TO, { ...direct, waypoints: sparse } as unknown as NavPath, rng))).toBe(
      'findFlankPath: from and to must equal the end waypoints of direct',
    );
    const accessorEnd: unknown[] = direct.waypoints.slice();
    Object.defineProperty(accessorEnd, accessorEnd.length - 1, { get: () => TO, enumerable: true, configurable: true });
    expect(message(() => findFlankPath(rooms, FROM, TO, { ...direct, waypoints: accessorEnd } as unknown as NavPath, rng))).toBe(
      'findFlankPath: from and to must equal the end waypoints of direct',
    );
    const spy = spyList(direct.waypoints as unknown as number[], null);
    const proxyPath = { ...direct, waypoints: spy.proxy as unknown as NavPath['waypoints'] };
    expect(findFlankPath(rooms, FROM, TO, proxyPath, stubRng([0]))).not.toBeNull();
    expect(spy.keys.filter((k) => k === 'length').length).toBe(1);
    expect(spy.keys.filter((k) => k === '0').length).toBe(1);
    expect(spy.keys.filter((k) => k === String(direct.waypoints.length - 1)).length).toBe(1);
    // A list the right length with an end that differs still reaches the end-point rule.
    const shifted = { ...direct, waypoints: [...direct.waypoints.slice(0, -1), v(8, 0, 1)] };
    expect(message(() => findFlankPath(rooms, FROM, TO, shifted, rng))).toBe(
      'findFlankPath: from and to must equal the end waypoints of direct',
    );
  });

  it('keeps the literals of the committed tests for an empty list and a bad id (T-WND-3)', () => {
    expect(message(() => findFlankPath(rooms, FROM, TO, { ...direct, nodes: [] }, rng))).toBe(NOT_VALID);
    expect(message(() => findFlankPath(rooms, FROM, TO, { ...direct, nodes: [0, 1.5] }, rng))).toBe('findFlankPath: direct holds an invalid node id');
    const holey: number[] = [0, 1, 2];
    Reflect.deleteProperty(holey, 1);
    expect(message(() => findFlankPath(rooms, FROM, TO, { ...direct, nodes: holey }, rng))).toBe(
      'findFlankPath: direct holds an invalid node id',
    );
  });
});

// The avoid parameter (RW-WN-1, AM-DSN-WN-5; T-WN-72, T-WN-74, T-WN-75, T-WND-10). The caller passes
// the flank routes it used before; none of them is a candidate, so two flanks in one round differ
// whenever a second qualifying route exists (req-ai-flank AC2).
describe('findFlankPath: the avoid parameter (T-WN-72, T-WN-74, T-WN-75, T-WND-10)', () => {
  const NOT_LIST = 'findFlankPath: avoid is not a list of at most 16 paths';
  const NOT_PATH = 'findFlankPath: avoid holds something that is not a path';
  const BAD_ID = 'findFlankPath: avoid holds an invalid node id';
  const open = createCollisionWorld([FLOOR], BOUNDS);

  it('keeps the limit of the list equal to NAV_CONFIG.MAX_AVOID, and the message names it (T-WND-10)', () => {
    expect(NAV_CONFIG.MAX_AVOID).toBe(16);
    expect(NOT_LIST).toContain(String(NAV_CONFIG.MAX_AVOID));
  });

  it('gives the committed result for an omitted, undefined and empty list (T-WN-74)', () => {
    const plain = findFlankPath(rooms, FROM, TO, direct, createRng(31));
    expect(plain).not.toBeNull();
    expect(findFlankPath(rooms, FROM, TO, direct, createRng(31), undefined)).toEqual(plain);
    expect(findFlankPath(rooms, FROM, TO, direct, createRng(31), [])).toEqual(plain);
    // Every seed: the optional argument is inert when it is empty.
    for (let seed = 0; seed < 40; seed += 1) {
      expect(findFlankPath(rooms, FROM, TO, direct, createRng(seed), [])).toEqual(
        findFlankPath(rooms, FROM, TO, direct, createRng(seed)),
      );
    }
  });

  it('excludes an avoided route in every tier: result is the best remaining qualifying route or null (T-WN-72)', () => {
    const rng = createRng(4242);
    let graphs = 0;
    let alternative = 0;
    let exhausted = 0;
    let sweptDraws = 0;
    let controlRepeats = 0;
    for (let attempt = 0; attempt < 6000 && graphs < 240; attempt += 1) {
      const count = 4 + Math.floor(rng.next() * 4);
      const nodes: NavNode[] = [];
      for (let i = 0; i < count; i += 1) nodes.push(node(i, rng.next() * 20 - 10, 0, rng.next() * 20 - 10));
      const g = buildNavGraph(nodes, open, { ...OPTS, maxLinkDist: 8 + rng.next() * 4 });
      const a = nodes[Math.floor(rng.next() * count)] as NavNode;
      const b = nodes[Math.floor(rng.next() * count)] as NavNode;
      const d = findPath(g, a.pos, b.pos);
      if (d === null || d.nodes.length < 3) continue;
      const all = qualifying(g, d);
      if (all.length === 0) continue;
      graphs += 1;
      const first = findFlankPath(g, a.pos, b.pos, d, stubRng([0])) as NavPath;
      const remaining = all.filter((r) => r.join(',') !== first.nodes.join(','));
      const draws = stubRng([0]);
      const second = findFlankPath(g, a.pos, b.pos, d, draws, [first]);
      // Every draw of the pool after removal differs from the avoided route (T-WN-72); the control
      // sweeps the pool without `avoid` and counts how often a draw returns the first route.
      const poolAfter = draws.calls[0] ?? 0;
      for (let k = 0; k < poolAfter; k += 1) {
        const other = findFlankPath(g, a.pos, b.pos, d, stubRng([k]), [first]);
        expect(other?.nodes.join(',')).not.toBe(first.nodes.join(','));
        sweptDraws += 1;
      }
      const countRng = stubRng([0]);
      findFlankPath(g, a.pos, b.pos, d, countRng);
      for (let k = 0; k < (countRng.calls[0] ?? 0); k += 1) {
        const same = findFlankPath(g, a.pos, b.pos, d, stubRng([k]));
        if (same !== null && same.nodes.join(',') === first.nodes.join(',')) controlRepeats += 1;
      }
      if (remaining.length === 0) {
        expect(second, 'nothing else qualifies').toBeNull();
        expect(draws.calls.length, 'no draw for null').toBe(0);
        exhausted += 1;
      } else {
        expect(second, 'another route qualifies: ' + remaining.length).not.toBeNull();
        expect(second?.nodes.join(',')).not.toBe(first.nodes.join(','));
        expect(remaining.some((r) => r.join(',') === (second?.nodes ?? []).join(','))).toBe(true);
        // Exactly one draw when a route is returned (T-WN-74), over a pool no larger than what remains.
        expect(draws.calls.length).toBe(1);
        expect(draws.calls[0]).toBeLessThanOrEqual(Math.min(NAV_CONFIG.FLANK_POOL_SIZE, remaining.length));
        alternative += 1;
      }
    }
    expect(graphs).toBeGreaterThanOrEqual(200);
    expect(alternative).toBeGreaterThan(20);
    expect(exhausted).toBeGreaterThan(5);
    // Both the sweep and its control evaluated something, so the claim could have failed.
    expect(sweptDraws).toBeGreaterThan(alternative);
    expect(controlRepeats).toBeGreaterThan(0);
  }, 60000);

  it('returns null without a draw once the only other route is avoided, on two doors (T-WN-72, T-WN-74)', () => {
    const first = findFlankPath(rooms, FROM, TO, direct, stubRng([0])) as NavPath;
    const rng = stubRng([0]);
    const second = findFlankPath(rooms, FROM, TO, direct, rng, [first]);
    expect(second).toBeNull();
    expect(rng.calls.length).toBe(0);
    const everything: NavPath[] = [];
    for (let k = 0; k < NAV_CONFIG.FLANK_POOL_SIZE; k += 1) {
      const route = findFlankPath(rooms, FROM, TO, direct, stubRng([k % 2]), everything);
      if (route === null) break;
      everything.push(route);
    }
    const none = stubRng([0]);
    expect(findFlankPath(rooms, FROM, TO, direct, none, everything)).toBeNull();
    expect(none.calls.length).toBe(0);
  });

  it('accepts up to 16 paths and rejects 17, with its own literal (T-WND-10)', () => {
    const sixteen = new Array(16).fill(direct);
    expect(() => findFlankPath(rooms, FROM, TO, direct, stubRng([0]), sixteen)).not.toThrow();
    expect(message(() => findFlankPath(rooms, FROM, TO, direct, stubRng([0]), new Array(17).fill(direct)))).toBe(NOT_LIST);
  });

  it('rejects a list that is not a real list of at most 16 entries (T-WND-10)', () => {
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    const lying = new Proxy([], {
      getOwnPropertyDescriptor(target, key) {
        const d = Reflect.getOwnPropertyDescriptor(target, key);
        return key === 'length' && d !== undefined ? { ...d, value: 1e9 } : d;
      },
    });
    const hostile: unknown[] = [null, 'abc', 5, { length: 1 }, lying, revoked.proxy, Object.assign([], { length: 4_000_000_000 })];
    hostile.forEach((bad, index) => {
      expect(message(() => findFlankPath(rooms, FROM, TO, direct, stubRng([0]), bad as NavPath[])), 'case ' + index).toBe(NOT_LIST);
    });
  });

  it('rejects an entry that is not a path and an entry with an invalid id (T-WND-10, T-WN-75)', () => {
    const notPaths: unknown[] = [7, null, 'x', {}, { nodes: 'abc' }, { nodes: new Array(rooms.nodes.length + 1).fill(0) }];
    notPaths.forEach((bad, index) => {
      expect(message(() => findFlankPath(rooms, FROM, TO, direct, stubRng([0]), [bad as NavPath])), 'case ' + index).toBe(NOT_PATH);
    });
    for (const id of [999, -1, 1.5, '1', NaN]) {
      expect(message(() => findFlankPath(rooms, FROM, TO, direct, stubRng([0]), [{ ...direct, nodes: [0, id as number] }])), String(id)).toBe(BAD_ID);
    }
    // A path of a bigger graph is caught only through an id outside this graph (T-WN-75).
    const bigger = buildNavGraph(
      Array.from({ length: 12 }, (_, i) => node(i, -10 + 2 * i, 0, 20)),
      open,
      OPTS,
    );
    const foreign = findPath(bigger, v(-10, 0, 20), v(12, 0, 20)) as NavPath;
    expect(Math.max(...foreign.nodes)).toBeGreaterThanOrEqual(rooms.nodes.length);
    expect(message(() => findFlankPath(rooms, FROM, TO, direct, stubRng([0]), [foreign]))).toBe(BAD_ID);
    // In-range ids from another graph are accepted: they can only exclude a route that matches.
    expect(() => findFlankPath(rooms, FROM, TO, direct, stubRng([0]), [{ ...direct, nodes: [0, 1] }])).not.toThrow();
  });

  it('reads each avoided entry once and its list by index, and ignores an iterator (T-WND-10)', () => {
    const keys: string[] = [];
    const first = findFlankPath(rooms, FROM, TO, direct, stubRng([0])) as NavPath;
    const list: NavPath[] = [first];
    const spied = new Proxy(list, {
      getOwnPropertyDescriptor(t, key) {
        keys.push(String(key));
        return Reflect.getOwnPropertyDescriptor(t, key);
      },
      get(t, key, r) {
        keys.push('get:' + String(key));
        return Reflect.get(t, key, r);
      },
    });
    const out = findFlankPath(rooms, FROM, TO, direct, stubRng([0]), spied);
    expect(keys.sort()).toEqual(['0', 'length']);
    const plain = findFlankPath(rooms, FROM, TO, direct, stubRng([0]), [first]);
    expect(out).toEqual(plain);
    Object.defineProperty(list, Symbol.iterator, {
      value: function* () {
        yield { nodes: [0] };
      },
    });
    expect(findFlankPath(rooms, FROM, TO, direct, stubRng([0]), list)).toEqual(plain);
  });

  it('throws before every sentinel return, and after the generator check (T-WND-10)', () => {
    const one = findPath(rooms, v(-8, 0, 0.5), v(-8.5, 0, -0.5)) as NavPath;
    const rng = stubRng([0]);
    // A direct path of one node would give null, but a bad avoid still throws.
    expect(message(() => findFlankPath(rooms, v(-8, 0, 0.5), v(-8.5, 0, -0.5), one, rng, [7] as unknown as NavPath[]))).toBe(NOT_PATH);
    expect(rng.calls.length).toBe(0);
    // The generator is checked first.
    expect(message(() => findFlankPath(rooms, FROM, TO, direct, {} as unknown as Rng, [7] as unknown as NavPath[]))).toBe(
      'findFlankPath: rng has no nextInt',
    );
  });
});
