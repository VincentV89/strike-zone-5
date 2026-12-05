// Scenario tests of navigation at the designed size (T-WN-25 steering oracle, T-WN-26, T-WN-27,
// T-WN-29, T-WN-30 ring and tree, T-WN-31, T-WN-33 seed sweep, T-WN-38 replay, T-WN-46 graph part,
// T-WN-47 (a), (c), (d), T-WN-54, T-WN-59, T-WN-60).

import { describe, expect, it } from 'vitest';
import type { Aabb, Capsule, Rng, Vec3 } from '../sim-core/index';
import { InvariantError, createRng } from '../sim-core/index';
import {
  COLLISION_CONFIG,
  createCollisionWorld,
  hasLineOfSight,
  isCapsuleClear,
  moveCapsule,
  raycast,
} from '../world-collision/index';
import type { CollisionWorld } from '../world-collision/index';
import {
  buildNavGraph,
  findFlankPath,
  findPath,
  isConnected,
  nearestNode,
  sharedLengthFraction,
} from './index';
import type { NavBuildOptions, NavGraph, NavNode, NavPath } from './index';
import { NAV_CONFIG } from './nav-config';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const AGENT: Capsule = NAV_CONFIG.DEFAULT_AGENT;
const OPTS: NavBuildOptions = {
  agent: AGENT,
  stepHeight: COLLISION_CONFIG.STEP_HEIGHT,
  maxLinkDist: 10,
};
const BOUNDS = box(-60, -1, -60, 60, 10, 60);
const FLOOR = box(-60, -1, -60, 60, 0, 60);
const node = (id: number, x: number, y: number, z: number): NavNode => ({ id, pos: v(x, y, z), region: 'r' });
const world = (...solids: Aabb[]): CollisionWorld => createCollisionWorld([FLOOR, ...solids], BOUNDS);
const message = (run: () => unknown): string => {
  try {
    run();
  } catch (e) {
    expect(e).toBeInstanceOf(InvariantError);
    return (e as Error).message;
  }
  return 'no throw';
};

function stubRng(script: readonly number[]): Rng & { readonly calls: number[] } {
  const calls: number[] = [];
  const base = createRng(1);
  return {
    calls,
    next: () => base.next(),
    nextInt: (n: number) => {
      calls.push(n);
      return script[(calls.length - 1) % script.length] ?? 0;
    },
    nextGaussian: () => base.nextGaussian(),
    fork: (label: string) => base.fork(label),
  };
}

// Steers a kinematic capsule along the waypoints with moveCapsule at 4.5 m/s. Returns the number of
// waypoints reached within 1 m and the number of ticks that ended overlapping a solid.
function steer(w: CollisionWorld, path: NavPath): { reached: number; overlaps: number } {
  let pos = path.waypoints[0] ?? v(0, 0, 0);
  let grounded = true;
  let reached = 0;
  let overlaps = 0;
  for (const target of path.waypoints.slice(1)) {
    for (let tick = 0; tick < 900; tick += 1) {
      const dx = target.x - pos.x;
      const dz = target.z - pos.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.15) break;
      const vy = grounded ? 0 : -COLLISION_CONFIG.KINEMATIC_FALL_SPEED;
      const r = moveCapsule(w, pos, v((dx / len) * 4.5, vy, (dz / len) * 4.5), AGENT, 1 / 60, {
        stepHeight: COLLISION_CONFIG.STEP_HEIGHT,
      });
      pos = r.pos;
      grounded = r.grounded;
      if (!isCapsuleClear(w, pos, AGENT)) overlaps += 1;
    }
    if (Math.hypot(target.x - pos.x, target.z - pos.z) < 1) reached += 1;
  }
  return { reached, overlaps };
}

describe('T-WN-25: a path with level changes is walkable by a steered capsule', () => {
  const w = world(box(2, 0, -10, 6, 0.4, 10), box(8, 0, -10, 12, 0.3, 10));
  const nodes = [node(0, 0, 0, 0), node(1, 4, 0.4, 0), node(2, 10, 0.3, 0), node(3, 14, 0, 0)];
  const g = buildNavGraph(nodes, w, { ...OPTS, maxLinkDist: 6.5 });

  it('reaches every waypoint within 1 m without overlap', () => {
    const path = findPath(g, v(-1, 0, 0), v(15, 0, 0));
    expect(path).not.toBeNull();
    if (path === null) return;
    expect(path.nodes).toEqual([0, 1, 2, 3]);
    const out = steer(w, path);
    expect(out.reached).toBe(path.waypoints.length - 1);
    expect(out.overlaps).toBe(0);
  });
});

describe('T-WN-26: ties and different goals', () => {
  const walls = world(box(-0.25, 0, -30, 0.25, 3, -12), box(-0.25, 0, -6, 0.25, 3, 6), box(-0.25, 0, 12, 0.25, 3, 30));
  const points: [number, number][] = [[-8, -9], [-8, 0], [-8, 9], [0, -9], [0, 9], [8, -9], [8, 0], [8, 9]];
  const g = buildNavGraph(points.map(([x, z], i) => node(i, x, 0, z)), walls, OPTS);

  it('an equal-cost tie gives the same route on 100 calls', () => {
    // From (-8, -9) to (8, 9) the two doors give routes of equal length by symmetry.
    const first = findPath(g, v(-8, 0, 0), v(8, 0, 0));
    expect(first).not.toBeNull();
    for (let i = 0; i < 100; i += 1) expect(findPath(g, v(-8, 0, 0), v(8, 0, 0))).toEqual(first);
  });

  it('different goals give different paths', () => {
    const a = findPath(g, v(-8, 0, 0), v(8, 0, 9));
    const b = findPath(g, v(-8, 0, 0), v(8, 0, -9));
    expect(a?.nodes).not.toEqual(b?.nodes);
    expect(a?.goalNode).not.toBe(b?.goalNode);
  });
});

describe('T-WN-27: a fixture map with 20 spawns', () => {
  const solids: Aabb[] = [
    box(-4.5, 0, -0.5, -3.5, 3, 0.5),
    box(3.5, 0, 7.5, 4.5, 3, 8.5),
    box(-12.5, 0, -8.5, -11.5, 3, -7.5),
    // an enclosure around the island node at (24, 0)
    box(20.5, 0, -3.5, 21.5, 3, 3.5),
    box(26.5, 0, -3.5, 27.5, 3, 3.5),
    box(20.5, 0, -3.5, 27.5, 3, -2.5),
    box(20.5, 0, 2.5, 27.5, 3, 3.5),
  ];
  const w = world(...solids);
  const nodes: NavNode[] = [];
  for (const x of [-16, -8, 0, 8, 16]) {
    for (const z of [-12, -4, 4, 12]) nodes.push(node(nodes.length, x, 0, z));
  }
  nodes.push(node(20, 24, 0, 0));
  const g = buildNavGraph(nodes, w, { ...OPTS, maxLinkDist: 12 });

  it('every pair of spawns is connected and has a path', () => {
    let pairs = 0;
    for (let i = 0; i < 20; i += 1) {
      for (let j = 0; j < 20; j += 1) {
        expect(isConnected(g, i, j), i + '-' + j).toBe(true);
        const from = nodes[i]?.pos ?? v(0, 0, 0);
        const to = nodes[j]?.pos ?? v(0, 0, 0);
        const path = findPath(g, from, to);
        expect(path, i + '-' + j).not.toBeNull();
        pairs += 1;
      }
    }
    expect(pairs).toBe(400);
  });

  it('the island node is not connected and has no path', () => {
    for (let i = 0; i < 20; i += 1) expect(isConnected(g, i, 20)).toBe(false);
    expect(findPath(g, v(0, 0, 0), v(24, 0, 0))).toBeNull();
    expect(nearestNode(g, v(24, 0, 0))).toBe(20);
  });
});

describe('T-WN-29: a one-node graph', () => {
  const g = buildNavGraph([node(0, 0, 0, 0)], world(), OPTS);

  it('both ends on the node give a one-node path, the node is connected to itself, no flank exists', () => {
    const path = findPath(g, v(1, 0, 1), v(-1, 0, -1));
    expect(path?.nodes).toEqual([0]);
    expect(isConnected(g, 0, 0)).toBe(true);
    expect(isConnected(g, 0, 1)).toBe(false);
    const rng = stubRng([0]);
    expect(findFlankPath(g, v(1, 0, 1), v(-1, 0, -1), path as NavPath, rng)).toBeNull();
    expect(rng.calls.length).toBe(0);
  });
});

describe('T-WN-30 and T-WN-31: ring with two corridors, a tree, and the detour cap', () => {
  const twoDoors = (doorZ: number): { g: NavGraph; w: CollisionWorld } => {
    const w = world(
      box(-0.25, 0, -60, 0.25, 3, -1),
      box(-0.25, 0, 1, 0.25, 3, doorZ - 1),
      box(-0.25, 0, doorZ + 1, 0.25, 3, 60),
    );
    const g = buildNavGraph(
      [node(0, -8, 0, 0), node(1, 0, 0, 0), node(2, 8, 0, 0), node(3, -8, 0, doorZ), node(4, 0, 0, doorZ), node(5, 8, 0, doorZ)],
      w,
      { ...OPTS, maxLinkDist: 15 },
    );
    return { g, w };
  };

  it('a ring: the flank shares under half with the direct route and is simple', () => {
    const { g } = twoDoors(10);
    const from = v(-8, 0, 0);
    const to = v(8, 0, 0);
    const direct = findPath(g, from, to) as NavPath;
    expect(direct.nodes).toEqual([0, 1, 2]);
    const flank = findFlankPath(g, from, to, direct, stubRng([0]));
    // The door node at z = 10 is within the link range of both ends, so the flank is three nodes.
    expect(flank?.nodes).toEqual([0, 4, 2]);
    expect(flank?.nodes.includes(1)).toBe(false);
    expect(sharedLengthFraction(g, flank as NavPath, direct)).toBe(0);
    expect(new Set(flank?.nodes).size).toBe(flank?.nodes.length);
    expect(flank?.length ?? Infinity).toBeLessThanOrEqual(NAV_CONFIG.FLANK_MAX_DETOUR * direct.length);
  });

  it('a candidate over the detour cap is dropped: the far door gives null', () => {
    const { g } = twoDoors(14);
    const from = v(-8, 0, 0);
    const to = v(8, 0, 0);
    const direct = findPath(g, from, to) as NavPath;
    // The far route is 14 + 8 + 8 + 14 = 44 m, over 2.5 times the 16 m direct route.
    const rng = stubRng([0]);
    expect(findFlankPath(g, from, to, direct, rng)).toBeNull();
    expect(rng.calls.length).toBe(0);
  });

  it('a tree gives null', () => {
    const w = world();
    const star = buildNavGraph([node(0, 0, 0, 0), node(1, 6, 0, 0), node(2, -6, 0, 0), node(3, 0, 0, 6)], w, {
      ...OPTS,
      maxLinkDist: 6.5,
    });
    const from = v(6, 0, 0);
    const to = v(-6, 0, 0);
    const direct = findPath(star, from, to) as NavPath;
    expect(direct.nodes).toEqual([1, 0, 2]);
    expect(findFlankPath(star, from, to, direct, stubRng([0]))).toBeNull();
  });
});

describe('T-WN-33: every pool member is returned for some seed', () => {
  it('a sweep over seeds 0 to 63 returns every pool member at least once', () => {
    // Three doors, so several routes qualify.
    const w = world(
      box(-0.25, 0, -60, 0.25, 3, -11),
      box(-0.25, 0, -9, 0.25, 3, -1),
      box(-0.25, 0, 1, 0.25, 3, 9),
      box(-0.25, 0, 11, 0.25, 3, 60),
    );
    const rows: [number, number][] = [];
    for (const z of [0, 10, -10]) rows.push([-8, z], [0, z], [8, z]);
    const g = buildNavGraph(rows.map(([x, z], i) => node(i, x, 0, z)), w, { ...OPTS, maxLinkDist: 15 });
    const from = v(-8, 0, 0);
    const to = v(8, 0, 0);
    const direct = findPath(g, from, to) as NavPath;
    expect(direct.nodes).toEqual([0, 1, 2]);
    const probe = stubRng([0]);
    findFlankPath(g, from, to, direct, probe);
    const poolSize = probe.calls[0] ?? 0;
    expect(poolSize).toBeGreaterThan(1);
    const seen = new Set<string>();
    for (let seed = 0; seed < 64; seed += 1) {
      const route = findFlankPath(g, from, to, direct, createRng(seed));
      expect(route).not.toBeNull();
      seen.add((route?.nodes ?? []).join(','));
    }
    expect(seen.size).toBe(poolSize);
  });
});

describe('T-WN-38: replay', () => {
  const w = world(box(-0.25, 0, -30, 0.25, 3, -12), box(-0.25, 0, -6, 0.25, 3, 6), box(-0.25, 0, 12, 0.25, 3, 30));
  const points: [number, number][] = [[-8, -9], [-8, 0], [-8, 9], [0, -9], [0, 9], [8, -9], [8, 0], [8, 9]];
  const build = (): NavGraph => buildNavGraph(points.map(([x, z], i) => node(i, x, 0, z)), w, OPTS);

  function run(g: NavGraph): unknown {
    const moves: Vec3[] = [];
    let pos = v(-8, 0, 0);
    for (let tick = 0; tick < 600; tick += 1) {
      const heading = Math.floor(tick / 50) * 0.7;
      pos = moveCapsule(w, pos, v(Math.cos(heading) * 5, 0, Math.sin(heading) * 5), AGENT, 1 / 60, {
        stepHeight: COLLISION_CONFIG.STEP_HEIGHT,
      }).pos;
      moves.push(pos);
    }
    const rng = createRng(5);
    const rays: unknown[] = [];
    for (let i = 0; i < 200; i += 1) {
      const origin = v(rng.next() * 30 - 15, 1.65, rng.next() * 30 - 15);
      const target = v(rng.next() * 30 - 15, 1.65, rng.next() * 30 - 15);
      rays.push(raycast(w, origin, v(target.x - origin.x, 0.01, target.z - origin.z), 40), hasLineOfSight(w, origin, target));
    }
    const paths: unknown[] = [];
    for (let i = 0; i < 50; i += 1) {
      const a = points[i % points.length] ?? [0, 0];
      const b = points[(i * 3 + 1) % points.length] ?? [0, 0];
      paths.push(findPath(g, v(a[0], 0, a[1]), v(b[0], 0, b[1])));
    }
    return { moves, rays, paths };
  }

  it('10 s of movement, 200 rays and 50 path queries run twice give deep-equal results', () => {
    const g = build();
    const first = run(g);
    expect(run(g)).toEqual(first);
    const second = build();
    expect(run(second)).toEqual(first);
    expect(second.nodes).toEqual(g.nodes);
    for (let i = 0; i < g.nodes.length; i += 1) expect(second.links(i)).toEqual(g.links(i));
    const out = first as { paths: unknown[]; rays: unknown[] };
    expect(out.paths.filter((p) => p !== null).length).toBeGreaterThan(30);
    expect(out.rays.length).toBe(400);
  });
});

describe('T-WN-46: stacked stairs in the graph', () => {
  function stairs(extra: number): NavGraph {
    const solids: Aabb[] = [];
    const nodes: NavNode[] = [node(0, 1, 0, 0)];
    let top = 0;
    for (let i = 0; i < 6; i += 1) {
      top += 0.4;
      // The second tread is higher by `extra`, so its riser is 0.4 + extra.
      const here = i === 1 ? top + extra : top;
      solids.push(box(2 + i * 3, 0, -10, 5 + i * 3, here, 10));
      nodes.push(node(i + 1, 3.5 + i * 3, here, 0));
      top = here;
    }
    return buildNavGraph(nodes, world(...solids), { ...OPTS, maxLinkDist: 3.4 });
  }

  it('every pair of adjacent treads is linked, in both directions', () => {
    const g = stairs(0);
    for (let i = 0; i < 6; i += 1) {
      expect(g.links(i).some((l) => l.to === i + 1), 'up ' + i).toBe(true);
      expect(g.links(i + 1).some((l) => l.to === i), 'down ' + i).toBe(true);
    }
  });

  it('a tread 0.4 m plus 2e-6 m higher is not linked to the one below it', () => {
    const g = stairs(2e-6);
    expect(g.links(1).some((l) => l.to === 2)).toBe(false);
    expect(g.links(2).some((l) => l.to === 1)).toBe(false);
    expect(g.links(2).some((l) => l.to === 3)).toBe(true);
  });
});

describe('T-WN-47: end legs, parts (a), (c) and (d)', () => {
  it('(a) a goal on a 0.3 m platform with the nearest node on the lower floor is reached', () => {
    const w = world(box(4, 0, -3, 8, 0.3, 3));
    const g = buildNavGraph([node(0, 0, 0, 0)], w, OPTS);
    const to = v(6, 0.3, 0);
    const path = findPath(g, v(-2, 0, 0), to);
    expect(path?.nodes).toEqual([0]);
    expect(path?.waypoints[2]).toEqual(to);
  });

  it('(c) a start 1.0 m above the floor first drops to the ground point', () => {
    const w = world();
    const g = buildNavGraph([node(0, 0, 0, 0), node(1, 6, 0, 0)], w, OPTS);
    const from = v(-1, 1.0, 0);
    const path = findPath(g, from, v(7, 0, 0));
    expect(path?.waypoints[0]).toEqual(from);
    expect(path?.nodes).toEqual([0, 1]);
    // Beyond ENDPOINT_DROP_MAX there is no floor in range.
    expect(findPath(g, v(-1, NAV_CONFIG.ENDPOINT_DROP_MAX + 0.1, 0), v(7, 0, 0))).toBeNull();
  });

  it('(d) a start whose column to the floor is blocked by a ledge gives null and nearestNode -1', () => {
    // A shelf at 0.4 to 0.5 m with a lid at 1.2 m: the pose on the shelf is not clear, so the floor
    // is the only support, and the shelf blocks the column.
    const w = world(box(-3, 0.4, -1, -1, 0.5, 1), box(-3, 1.2, -1, -1, 1.4, 1));
    const g = buildNavGraph([node(0, 0, 0, 0)], w, OPTS);
    expect(nearestNode(g, v(-2, 0.8, 0))).toBe(-1);
    expect(findPath(g, v(-2, 0.8, 0), v(0, 0, 0))).toBeNull();
    expect(nearestNode(g, v(3, 0, 3))).toBe(0);
  });
});

describe('T-WN-54: minimum agent radius', () => {
  it('0.049 throws and 0.05 passes for the agent of buildNavGraph', () => {
    const w = world();
    expect(() => buildNavGraph([], w, { ...OPTS, agent: { radius: 0.049, height: 1.8 } })).toThrow(InvariantError);
    expect(() => buildNavGraph([], w, { ...OPTS, agent: { radius: 0.05, height: 1.8 } })).not.toThrow();
  });
});

describe('T-WN-60: hostile node data', () => {
  const w = world();
  const good = node(0, 0, 0, 0);

  it('an accessor, an inherited field, a missing field, a getter at an index and a revoked proxy are rejected', () => {
    const accessor = { id: 0, region: 'r', get pos() { return v(0, 0, 0); } } as unknown as NavNode;
    const inherited = Object.create(good) as NavNode;
    const missing = { id: 0, region: 'r' } as unknown as NavNode;
    const revoked = Proxy.revocable(good, {});
    revoked.revoke();
    for (const bad of [accessor, inherited, missing, revoked.proxy]) {
      expect(message(() => buildNavGraph([bad], w, OPTS))).toBe('buildNavGraph: node is not valid: 0');
    }
    const getterList: NavNode[] = [];
    Object.defineProperty(getterList, '0', { get: () => good, enumerable: true });
    // Defining index 0 makes the length 1, and the getter reads as undefined.
    expect(getterList.length).toBe(1);
    expect(message(() => buildNavGraph(getterList, w, OPTS))).toBe('buildNavGraph: node is not valid: 0');
    expect(buildNavGraph([good], w, OPTS).nodes.length).toBe(1);
  });
});

describe('T-WN-59: flank cost on a 1,024-node ring with chords', () => {
  it('returns within the timeout for a direct route of 600 edges, using chords in both directions', () => {
    const big = createCollisionWorld([box(-400, -1, -400, 400, 0, 400)], box(-400, -1, -400, 400, 10, 400));
    const count = NAV_CONFIG.MAX_NODES;
    const radius = (count * 2) / (2 * Math.PI);
    const nodes: NavNode[] = [];
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * 2 * Math.PI;
      nodes.push(node(i, Math.cos(angle) * radius, 0, Math.sin(angle) * radius));
    }
    // Neighbours at one and two steps are linked (about 2 m and 4 m): 2,048 candidate pairs.
    const g = buildNavGraph(nodes, big, { ...OPTS, maxLinkDist: 4.1 });
    expect(g.links(0).length).toBe(4);
    const route = Array.from({ length: 601 }, (_, i) => i);
    const first = nodes[0]?.pos ?? v(0, 0, 0);
    const last = nodes[600]?.pos ?? v(0, 0, 0);
    const direct: NavPath = {
      nodes: route,
      waypoints: route.map((id) => nodes[id]?.pos ?? first),
      length: 0,
      startNode: 0,
      goalNode: 600,
    };
    const rng = stubRng([0]);
    const flank = findFlankPath(g, first, last, direct, rng);
    expect(rng.calls.length).toBe(1);
    expect(flank).not.toBeNull();
    expect(sharedLengthFraction(g, flank as NavPath, direct)).toBeLessThan(NAV_CONFIG.FLANK_MAX_SHARED_FRACTION);
  }, 2000);
});

// A flank at the designed size (RW-WN-2, T-WN-73): about 110 nodes, walls with gaps. The oracle uses
// only the public graph: shortest route over the links that are not edges of the direct route. When
// it finds a route inside the detour cap, findFlankPath must return a flank (G2) that is simple,
// within the cap and shares under half with the direct route (G1).
describe('T-WN-73: real-size flank properties', () => {
  function field(): { g: NavGraph; nodes: NavNode[] } {
    const solids: Aabb[] = [];
    // Four wall rows with two gaps each, so most pairs have two approaches.
    for (const z of [-24, -8, 8, 24]) {
      solids.push(box(-50, 0, z - 0.5, -30, 3, z + 0.5), box(-22, 0, z - 0.5, 22, 3, z + 0.5), box(30, 0, z - 0.5, 50, 3, z + 0.5));
    }
    const w = world(...solids);
    const nodes: NavNode[] = [];
    for (let i = 0; i < 12; i += 1) {
      for (let j = 0; j < 10; j += 1) {
        const x = i * 8 - 44;
        const z = j * 6.4 - 28.8;
        const onWall = solids.some((s) => x > s.min.x - 1 && x < s.max.x + 1 && z > s.min.z - 1 && z < s.max.z + 1);
        if (!onWall) nodes.push(node(nodes.length, x, 0, z));
      }
    }
    return { g: buildNavGraph(nodes, w, { ...OPTS, maxLinkDist: 10 }), nodes };
  }

  // Dijkstra over node ids without the undirected edges listed in `banned` (keys "a:b" with a < b).
  function shortestWithout(g: NavGraph, s: number, t: number, banned: ReadonlySet<string>): number {
    const dist = new Array<number>(g.nodes.length).fill(Infinity);
    const done = new Array<boolean>(g.nodes.length).fill(false);
    dist[s] = 0;
    for (;;) {
      let u = -1;
      for (let k = 0; k < dist.length; k += 1) if (!done[k] && (u < 0 || (dist[k] as number) < (dist[u] as number))) u = k;
      if (u < 0 || !Number.isFinite(dist[u] as number)) break;
      done[u] = true;
      for (const link of g.links(u)) {
        if (banned.has(Math.min(u, link.to) + ':' + Math.max(u, link.to))) continue;
        const next = (dist[u] as number) + link.cost;
        if (next < (dist[link.to] as number)) dist[link.to] = next;
      }
    }
    return dist[t] as number;
  }

  it('is non-null whenever an edge-disjoint route fits the cap, and every result meets the rules', () => {
    const { g, nodes } = field();
    expect(nodes.length).toBeGreaterThanOrEqual(100);
    expect(nodes.length).toBeLessThanOrEqual(125);
    const rng = createRng(2026);
    let pairs = 0;
    let oracleYes = 0;
    let oracleNo = 0;
    let maxShared = 0;
    for (let attempt = 0; attempt < 4000 && pairs < 150; attempt += 1) {
      const a = nodes[Math.floor(rng.next() * nodes.length)] as NavNode;
      const b = nodes[Math.floor(rng.next() * nodes.length)] as NavNode;
      const d = findPath(g, a.pos, b.pos);
      if (d === null || d.nodes.length < 3) continue;
      pairs += 1;
      const banned = new Set<string>();
      for (let i = 1; i < d.nodes.length; i += 1) {
        const p = d.nodes[i - 1] as number;
        const q = d.nodes[i] as number;
        banned.add(Math.min(p, q) + ':' + Math.max(p, q));
      }
      let directNodeLength = 0;
      for (let i = 1; i < d.nodes.length; i += 1) {
        directNodeLength += g.links(d.nodes[i - 1] as number).find((l) => l.to === d.nodes[i])?.cost ?? 0;
      }
      const alt = shortestWithout(g, d.startNode, d.goalNode, banned);
      const flank = findFlankPath(g, a.pos, b.pos, d, createRng(attempt));
      if (alt <= NAV_CONFIG.FLANK_MAX_DETOUR * directNodeLength) {
        oracleYes += 1;
        expect(flank, 'an edge-disjoint route of length ' + alt + ' exists').not.toBeNull();
      } else {
        oracleNo += 1;
      }
      if (flank !== null) {
        const shared = sharedLengthFraction(g, flank, d);
        maxShared = Math.max(maxShared, shared);
        expect(shared).toBeLessThan(NAV_CONFIG.FLANK_MAX_SHARED_FRACTION);
        expect(new Set(flank.nodes).size).toBe(flank.nodes.length);
        expect(flank.startNode).toBe(d.startNode);
        expect(flank.goalNode).toBe(d.goalNode);
      }
    }
    expect(pairs).toBe(150);
    expect(oracleYes).toBeGreaterThan(30);
    expect(oracleYes + oracleNo).toBe(150);
    expect(maxShared).toBeLessThan(0.5);
  }, 60000);

  it('two flanks of one round differ when the first is passed as avoid (req-ai-flank AC2)', () => {
    const { g, nodes } = field();
    const rng = createRng(99);
    let tried = 0;
    let differed = 0;
    let repeatedWithoutAvoid = 0;
    for (let attempt = 0; attempt < 600 && tried < 40; attempt += 1) {
      const a = nodes[Math.floor(rng.next() * nodes.length)] as NavNode;
      const b = nodes[Math.floor(rng.next() * nodes.length)] as NavNode;
      const d = findPath(g, a.pos, b.pos);
      if (d === null || d.nodes.length < 3) continue;
      const first = findFlankPath(g, a.pos, b.pos, d, createRng(attempt));
      if (first === null) continue;
      tried += 1;
      // Control: without `avoid` the second draw may repeat the first route (the hazard of AC2).
      const control = findFlankPath(g, a.pos, b.pos, d, createRng(attempt + 100000));
      if (control !== null && control.nodes.join(',') === first.nodes.join(',')) repeatedWithoutAvoid += 1;
      const second = findFlankPath(g, a.pos, b.pos, d, createRng(attempt + 100000), [first]);
      if (second !== null) {
        expect(second.nodes.join(',')).not.toBe(first.nodes.join(','));
        differed += 1;
      }
    }
    expect(tried).toBeGreaterThanOrEqual(20);
    expect(differed).toBeGreaterThanOrEqual(10);
    // The control shows the test can fail: without `avoid` some pairs repeat their first flank.
    expect(repeatedWithoutAvoid).toBeGreaterThan(0);
  }, 60000);
});
