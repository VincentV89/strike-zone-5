// Argument table of navigation (T-WN-52, T-WN-55, T-WN-56, T-WN-66 to T-WN-69), graph provenance
// (T-WN-67) and the barrel (T-WN-40).

import { describe, expect, it } from 'vitest';
import type { Aabb, Rng, Vec3 } from '../sim-core/index';
import { InvariantError, createRng } from '../sim-core/index';
import { COLLISION_CONFIG, createCollisionWorld } from '../world-collision/index';
import * as barrel from './index';
import type { NavBuildOptions, NavGraph, NavNode, NavPath } from './index';
import { NAV_CONFIG } from './nav-config';

const {
  buildNavGraph,
  findFlankPath,
  findPath,
  isConnected,
  nearestNode,
  nodesHiddenFrom,
  sharedLengthFraction,
} = barrel;

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const OPTS: NavBuildOptions = {
  agent: NAV_CONFIG.DEFAULT_AGENT,
  stepHeight: COLLISION_CONFIG.STEP_HEIGHT,
  maxLinkDist: 10,
};
const MAX = COLLISION_CONFIG.MAX_COORDINATE;
const BOUNDS = box(-60, -1, -60, 60, 10, 60);
const world = createCollisionWorld([box(-60, -1, -60, 60, 0, 60)], BOUNDS);
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const node = (id: number, x: number, z: number): NavNode => ({ id, pos: v(x, 0, z), region: 'r' });
const graph = buildNavGraph([node(0, -4, 0), node(1, 0, 0), node(2, 4, 0), node(3, 0, 6)], world, OPTS);
const A = v(-4, 0, 0);
const B = v(4, 0, 0);
const direct = findPath(graph, A, B) as NavPath;
const rng: Rng = createRng(1);
const message = (run: () => unknown): string => {
  try {
    run();
  } catch (e) {
    expect(e).toBeInstanceOf(InvariantError);
    return (e as Error).message;
  }
  return 'no throw';
};

describe('graph provenance (T-WN-67, SDD-WN-11)', () => {
  const impostors: [string, unknown][] = [
    ['literal graph', { nodes: graph.nodes, links: graph.links }],
    ['null', null],
    ['number', 5],
    ['undefined', undefined],
    ['internals without the stamp', { nodes: [], links: () => [], internals: { stamp: {} } }],
  ];

  it('every graph-taking function rejects a value that buildNavGraph did not build, with its own literal', () => {
    for (const [label, bad] of impostors) {
      const g = bad as NavGraph;
      expect(message(() => nearestNode(g, A)), label).toBe('nearestNode: g was not built by buildNavGraph');
      expect(message(() => findPath(g, A, B)), label).toBe('findPath: g was not built by buildNavGraph');
      expect(message(() => findFlankPath(g, A, B, direct, rng)), label).toBe('findFlankPath: g was not built by buildNavGraph');
      expect(message(() => nodesHiddenFrom(g, world, v(0, 1.65, 3), A, 5)), label).toBe('nodesHiddenFrom: g was not built by buildNavGraph');
      expect(message(() => isConnected(g, 0, 1)), label).toBe('isConnected: g was not built by buildNavGraph');
      expect(message(() => sharedLengthFraction(g, direct, direct)), label).toBe('sharedLengthFraction: g was not built by buildNavGraph');
    }
  });

  it('accepts a spread copy of a real graph, which is documented as out of scope (RR-WN-3)', () => {
    const copy = { ...graph } as NavGraph;
    expect(isConnected(copy, 0, 2)).toBe(true);
  });

  it('works with a detached links function', () => {
    const { links } = graph;
    expect(links(1).length).toBeGreaterThan(0);
  });
});

describe('argument table: coordinates and scalars of navigation (T-WN-55)', () => {
  const bad = [NaN, Infinity, -Infinity, MAX + 1, -MAX - 1];
  const at = (axis: 'x' | 'y' | 'z', value: number): Vec3 => ({ ...{ x: 0, y: 0, z: 0 }, [axis]: value });
  const axes: ('x' | 'y' | 'z')[] = ['x', 'y', 'z'];

  it('throws InvariantError for a bad coordinate of every point argument', () => {
    let cells = 0;
    for (const axis of axes) {
      for (const value of bad) {
        const p = at(axis, value);
        expect(() => nearestNode(graph, p)).toThrow(InvariantError);
        expect(() => findPath(graph, p, B)).toThrow(InvariantError);
        expect(() => findPath(graph, A, p)).toThrow(InvariantError);
        expect(() => findFlankPath(graph, p, B, direct, rng)).toThrow(InvariantError);
        expect(() => findFlankPath(graph, A, p, direct, rng)).toThrow(InvariantError);
        expect(() => nodesHiddenFrom(graph, world, p, A, 5)).toThrow(InvariantError);
        expect(() => nodesHiddenFrom(graph, world, A, p, 5)).toThrow(InvariantError);
        cells += 7;
      }
    }
    expect(cells).toBe(105);
  });

  it('accepts negative, zero and limit coordinates as valid input', () => {
    for (const value of [-5, 0, -0, MAX, -MAX]) {
      expect(() => nearestNode(graph, v(value, 0, 0))).not.toThrow();
      expect(() => findPath(graph, v(0, value, 0), v(0, 0, value))).not.toThrow();
    }
  });

  it('nodesHiddenFrom.radius: NaN, infinities, negative and zero give an empty array', () => {
    for (const radius of [NaN, Infinity, -Infinity, -2, 0]) {
      expect(nodesHiddenFrom(graph, world, v(0, 1.65, 3), A, radius), String(radius)).toEqual([]);
    }
  });

  it('isConnected and links: ids outside the id gate give false and an empty list (T-WN-52)', () => {
    const corpus: unknown[] = [
      '__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', 'length', '0', '1', -1, 4, 1.5, NaN,
      Infinity, -Infinity, null, undefined, true, {}, [], 1n,
    ];
    for (const id of corpus) {
      expect(isConnected(graph, id as number, 0), String(id)).toBe(false);
      expect(isConnected(graph, 0, id as number), String(id)).toBe(false);
      expect(graph.links(id as number).length, String(id)).toBe(0);
    }
    expect(corpus.length).toBe(20);
  });

  it('sharedLengthFraction throws for an id outside the id gate', () => {
    const path = (nodes: unknown[]): NavPath => ({ nodes: nodes as number[], waypoints: [], length: 0, startNode: 0, goalNode: 0 });
    for (const id of ['__proto__', 'constructor', '0', -1, 4, 1.5, NaN, null]) {
      expect(() => sharedLengthFraction(graph, path([0, id]), path([0, 1])), String(id)).toThrow(InvariantError);
      expect(() => sharedLengthFraction(graph, path([0, 1]), path([id, 1])), String(id)).toThrow(InvariantError);
    }
  });
});

describe('check order and sentinels (T-WN-66)', () => {
  it('provenance comes first, then the points in argument order', () => {
    expect(message(() => findPath({} as NavGraph, v(NaN, 0, 0), B))).toBe('findPath: g was not built by buildNavGraph');
    expect(message(() => findPath(graph, v(NaN, 0, 0), v(NaN, 0, 0)))).toBe('findPath: from is not a bounded finite point');
    expect(message(() => nodesHiddenFrom(graph, createCollisionWorld([], BOUNDS), v(NaN, 0, 0), A, NaN))).toBe(
      'nodesHiddenFrom: world is not the world the graph was built from',
    );
  });

  it('a bad point is a throw even when the result would be null or empty', () => {
    expect(message(() => findPath(graph, v(NaN, 0, 0), v(0, 0, 0)))).toContain('findPath');
    expect(message(() => nodesHiddenFrom(graph, world, v(NaN, 1, 0), A, 0))).toContain('attacker');
  });
});

describe('results are deep-frozen and never alias the caller (T-WN-56, T-WN-68)', () => {
  function walk(value: unknown, label: string): number {
    let count = 0;
    const seen: unknown[] = [];
    const visit = (x: unknown): void => {
      if (typeof x !== 'object' || x === null || seen.includes(x)) return;
      seen.push(x);
      count += 1;
      expect(Object.isFrozen(x), label).toBe(true);
      for (const key of Object.getOwnPropertyNames(x)) visit((x as Record<string, unknown>)[key]);
    };
    visit(value);
    return count;
  }

  it('freezes every object reachable from each result type, one case per result type', () => {
    const flank = findFlankPath(graph, A, B, direct, rng);
    const hidden = nodesHiddenFrom(graph, world, v(0, 1.65, 3), A, 20);
    const results: [string, unknown][] = [
      ['NavGraph', graph],
      ['NavPath', direct],
      ['flank NavPath or null', flank ?? direct],
      ['hidden list', hidden],
      ['links list', graph.links(1)],
    ];
    for (const [label, value] of results) expect(walk(value, label), label).toBeGreaterThan(0);
    expect(results.length).toBe(5);
  });

  it('copies from and to into the path: mutating the caller object later changes nothing', () => {
    const from = { x: -4, y: 0, z: 0 };
    const p = findPath(graph, from, B) as NavPath;
    const before = JSON.stringify(p);
    from.x = 99;
    expect(JSON.stringify(p)).toBe(before);
    expect(p.waypoints[0]).not.toBe(from);
  });
});

describe('barrel (T-WN-40)', () => {
  it('exports exactly the pinned value names', () => {
    expect(Object.getOwnPropertyNames(barrel).sort()).toEqual(
      [
        'NAV_CONFIG',
        'buildNavGraph',
        'findFlankPath',
        'findPath',
        'isConnected',
        'nearestNode',
        'nodesHiddenFrom',
        'sharedLengthFraction',
      ].sort(),
    );
  });

  it('exposes the five types and keeps the internals out', () => {
    const g: barrel.NavGraph = graph;
    const n: barrel.NavNode | undefined = g.nodes[0];
    const l: barrel.NavLink | undefined = g.links(0)[0];
    const p: barrel.NavPath = direct;
    const o: barrel.NavBuildOptions = OPTS;
    expect([n, l, p, o].length).toBe(4);
    for (const name of ['fail', 'failAt', 'at', 'readOwn', 'isBounded', 'readGraph', 'canWalk', 'heapPush']) {
      expect(Object.getOwnPropertyNames(barrel), name).not.toContain(name);
    }
  });

  it('does not expose the private internals property through the NavGraph type, but the property exists', () => {
    expect(Object.getOwnPropertyNames(graph).sort()).toEqual(['internals', 'links', 'nodes']);
  });
});
