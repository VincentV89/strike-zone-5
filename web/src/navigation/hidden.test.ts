// nodesHiddenFrom (T-WN-36, T-WN-44; rules BR-WN-H1 to H3, BR-WN-L4).

import { describe, expect, it } from 'vitest';
import type { Aabb, Vec3 } from '../sim-core/index';
import { InvariantError } from '../sim-core/index';
import { COLLISION_CONFIG, createCollisionWorld } from '../world-collision/index';
import type { NavBuildOptions, NavNode } from './index';
import { buildNavGraph, nodesHiddenFrom } from './index';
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
const node = (id: number, x: number, z: number): NavNode => ({ id, pos: v(x, 0, z), region: 'r' });
const message = (run: () => unknown): string => {
  try {
    run();
  } catch (e) {
    expect(e).toBeInstanceOf(InvariantError);
    return (e as Error).message;
  }
  return 'no throw';
};

// A tall wall at x = 0 (z -8 to 8), a 1.2 m crate at z = 20 and a 0.5 m crate at z = -20, both at x = 0.
const world = createCollisionWorld(
  [FLOOR, box(-0.25, 0, -8, 0.25, 3, 8), box(-0.5, 0, 19, 0.5, 1.2, 21), box(-0.5, 0, -21, 0.5, 0.5, -19)],
  BOUNDS,
);
const nodes: NavNode[] = [
  node(0, 4, 0), // behind the tall wall
  node(1, 4, 3), // behind the tall wall, nearer to z = 3
  node(2, -4, 0), // in the open, same side as the attacker
  node(3, 4, 20), // behind the 1.2 m crate: hidden at 0.9 m, visible at 1.65 m
  node(4, 4, -20), // behind the 0.5 m crate: visible
  node(5, 4, 16), // past the end of the tall wall: visible
];
const g = buildNavGraph(nodes, world, OPTS);
const ATTACKER = v(-8, 1.65, 0);
const ids = (list: readonly NavNode[]): number[] => list.map((n) => n.id);

describe('nodesHiddenFrom: which nodes are hidden (BR-WN-H2)', () => {
  it('hides a node behind a tall wall and shows one in the open or past the wall', () => {
    const hidden = ids(nodesHiddenFrom(g, world, ATTACKER, v(0, 0, 0), 50));
    expect(hidden).toContain(0);
    expect(hidden).toContain(1);
    expect(hidden).not.toContain(2);
    expect(hidden).not.toContain(5);
  });

  it('needs both sample heights hidden: a 1.2 m crate hides 0.9 m but not 1.65 m, so the node stays visible', () => {
    const fromCrate = v(-8, 1.65, 20);
    expect(ids(nodesHiddenFrom(g, world, fromCrate, v(0, 0, 20), 30))).not.toContain(3);
    const fromLow = v(-8, 1.65, -20);
    expect(ids(nodesHiddenFrom(g, world, fromLow, v(0, 0, -20), 30))).not.toContain(4);
  });

  it('uses the sample heights of the config', () => {
    expect(NAV_CONFIG.HIDE_SAMPLE_HEIGHTS).toEqual([0.9, 1.65]);
  });

  it('only tests nodes within radius of center, and orders by distance to center, ties by id (BR-WN-H3)', () => {
    const near = ids(nodesHiddenFrom(g, world, ATTACKER, v(4, 0, 3), 3.5));
    expect(near).toEqual([1, 0]);
    const all = ids(nodesHiddenFrom(g, world, ATTACKER, v(4, 0, 0), 50));
    expect(all.indexOf(0)).toBeLessThan(all.indexOf(1));
    expect(ids(nodesHiddenFrom(g, world, ATTACKER, v(4, 0, 0), 0.5))).toEqual([0]);
  });

  it('returns a fresh frozen array each time', () => {
    const a = nodesHiddenFrom(g, world, ATTACKER, v(0, 0, 0), 50);
    const b = nodesHiddenFrom(g, world, ATTACKER, v(0, 0, 0), 50);
    expect(a).not.toBe(b);
    expect(a).toEqual(b);
    expect(Object.isFrozen(a)).toBe(true);
    expect(a[0]).toBe(g.nodes[a[0]?.id ?? 0]);
  });
});

describe('nodesHiddenFrom: sentinel results and throws (BR-WN-H1, T-WN-44, T-WN-66)', () => {
  it('returns an empty array for a radius that is not finite and positive', () => {
    for (const radius of [NaN, Infinity, -Infinity, -1, 0, -0]) {
      expect(nodesHiddenFrom(g, world, ATTACKER, v(0, 0, 0), radius), String(radius)).toEqual([]);
    }
  });

  it('returns an empty array for an attacker on or inside a solid, and for a feet-level point on the floor', () => {
    expect(nodesHiddenFrom(g, world, v(0, 1, 0), v(0, 0, 0), 50)).toEqual([]);
    expect(nodesHiddenFrom(g, world, v(-8, 0, 0), v(0, 0, 0), 50)).toEqual([]);
  });

  it('throws when the world is not the object the graph was built from, even if it is equal', () => {
    const copy = createCollisionWorld(world.solids.slice(), world.bounds);
    expect(message(() => nodesHiddenFrom(g, copy, ATTACKER, v(0, 0, 0), 5))).toBe(
      'nodesHiddenFrom: world is not the world the graph was built from',
    );
  });

  it('throws for a non-finite or out-of-range attacker or center', () => {
    for (const bad of [v(NaN, 1, 0), v(0, Infinity, 0), v(COLLISION_CONFIG.MAX_COORDINATE + 1, 1, 0)]) {
      expect(message(() => nodesHiddenFrom(g, world, bad, v(0, 0, 0), 5))).toBe(
        'nodesHiddenFrom: attacker is not a bounded finite point',
      );
      expect(message(() => nodesHiddenFrom(g, world, ATTACKER, bad, 5))).toBe(
        'nodesHiddenFrom: center is not a bounded finite point',
      );
    }
  });

  it('throws before it returns the sentinel: a bad attacker with radius NaN is a throw', () => {
    expect(message(() => nodesHiddenFrom(g, world, v(NaN, 0, 0), v(0, 0, 0), NaN))).toBe(
      'nodesHiddenFrom: attacker is not a bounded finite point',
    );
  });

  it('gives an empty array on an empty graph', () => {
    const empty = buildNavGraph([], world, OPTS);
    expect(nodesHiddenFrom(empty, world, ATTACKER, v(0, 0, 0), 50)).toEqual([]);
  });
});
