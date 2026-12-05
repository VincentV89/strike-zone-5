// buildNavGraph, nearestNode, isConnected (T-WN-22 to T-WN-24, T-WN-27 to T-WN-29, T-WN-37, T-WN-41,
// T-WN-47, T-WN-53, T-WN-54, T-WN-71; rules BR-WN-G1 to G7, N1 to N3).

import { describe, expect, it } from 'vitest';
import type { Aabb, Capsule, Vec3 } from '../sim-core/index';
import { InvariantError, distance } from '../sim-core/index';
import { COLLISION_CONFIG, createCollisionWorld, moveCapsule } from '../world-collision/index';
import type { CollisionWorld } from '../world-collision/index';
import { buildNavGraph, isConnected, nearestNode } from './index';
import type { NavBuildOptions, NavNode } from './index';
import { NAV_CONFIG } from './nav-config';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const AGENT: Capsule = NAV_CONFIG.DEFAULT_AGENT;
const OPTS: NavBuildOptions = { agent: AGENT, stepHeight: COLLISION_CONFIG.STEP_HEIGHT, maxLinkDist: 10 };
const BOUNDS = box(-60, -1, -60, 60, 10, 60);
const FLOOR = box(-60, -1, -60, 60, 0, 60);
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const node = (id: number, x: number, y: number, z: number): NavNode => ({ id, pos: v(x, y, z), region: 'r' + id });

// Two rooms separated by a wall at x = 0 with two doors, at z in [-12, -6] and [6, 12].
function rooms(): CollisionWorld {
  return createCollisionWorld(
    [FLOOR, box(-0.25, 0, -30, 0.25, 3, -12), box(-0.25, 0, -6, 0.25, 3, 6), box(-0.25, 0, 12, 0.25, 3, 30)],
    BOUNDS,
  );
}
function roomNodes(): NavNode[] {
  const pts: [number, number][] = [
    [-8, -9], [-8, 0], [-8, 9], [0, -9], [0, 9], [8, -9], [8, 0], [8, 9], [-3, 0], [3, 0],
  ];
  return pts.map(([x, z], i) => node(i, x, 0, z));
}
const message = (run: () => unknown): string => {
  try {
    run();
  } catch (e) {
    expect(e).toBeInstanceOf(InvariantError);
    return (e as Error).message;
  }
  return 'no throw';
};

describe('buildNavGraph: links (BR-WN-G3, G4, T-WN-24)', () => {
  const world = rooms();
  const g = buildNavGraph(roomNodes(), world, OPTS);

  it('keeps the nodes, ids equal to indices, and the region labels unchanged', () => {
    expect(g.nodes.length).toBe(10);
    g.nodes.forEach((n, i) => {
      expect(n.id).toBe(i);
      expect(n.region).toBe('r' + i);
    });
  });

  it('links are symmetric with equal cost, sorted by to, and cost is the straight 3D distance', () => {
    let entries = 0;
    for (const n of g.nodes) {
      const list = g.links(n.id);
      for (let k = 0; k < list.length; k += 1) {
        const link = list[k];
        expect(link).toBeDefined();
        if (link === undefined) continue;
        entries += 1;
        if (k > 0) expect(link.to).toBeGreaterThan(list[k - 1]?.to ?? -1);
        const back = g.links(link.to).find((l) => l.to === n.id);
        expect(back?.cost).toBe(link.cost);
        expect(link.cost).toBeCloseTo(distance(n.pos, g.nodes[link.to]?.pos ?? n.pos), 12);
      }
    }
    expect(entries).toBeGreaterThan(20);
  });

  it('does not link through a wall, although the distance is within range', () => {
    // Nodes 8 (x = -3) and 9 (x = 3) are 6 m apart with the wall between them.
    expect(g.links(8).some((l) => l.to === 9)).toBe(false);
    expect(g.links(8).some((l) => l.to === 1)).toBe(true);
  });

  it('links through a door and not beyond the link range', () => {
    expect(g.links(3).some((l) => l.to === 0)).toBe(true);
    expect(g.links(3).some((l) => l.to === 5)).toBe(true);
    expect(g.links(1).some((l) => l.to === 6)).toBe(false);
  });

  it('is frozen, deterministic, and compared by nodes and links only (T-WN-71)', () => {
    const again = buildNavGraph(roomNodes(), world, OPTS);
    expect(Object.isFrozen(g) && Object.isFrozen(g.nodes) && Object.isFrozen(g.links(1))).toBe(true);
    expect(again.nodes).toEqual(g.nodes);
    for (let i = 0; i < g.nodes.length; i += 1) expect(again.links(i)).toEqual(g.links(i));
    // Each build creates its own links function, so two graph objects are never the same value.
    expect(again.links === g.links).toBe(false);
  });

  it('returns an empty frozen list for an invalid id and works detached', () => {
    for (const id of [-1, 10, 1.5, NaN, Infinity, '0', null, undefined, {}]) {
      const list = g.links(id as unknown as number);
      expect(list.length, String(id)).toBe(0);
      expect(Object.isFrozen(list)).toBe(true);
    }
    const { links } = g;
    expect(links(1).length).toBeGreaterThan(0);
  });
});

describe('buildNavGraph: walkability on stairs and drops (BR-WN-G3, T-WN-24, T-WN-37)', () => {
  const world = createCollisionWorld(
    [FLOOR, box(2, 0, -10, 6, 0.4, 10), box(-6, 0, -10, -2, 0.5, -5), box(8, 0, -10, 12, 0.3, 10), box(14, 0, -10, 20, 1.0, 10)],
    BOUNDS,
  );
  // Node 0 on the floor, 1 on the 0.4 m block, 2 on the 0.5 m part, 3 on the 0.3 m block, 4 on the 1.0 m block.
  const nodes = [node(0, 0, 0, 0), node(1, 4, 0.4, 0), node(2, -4, 0.5, -8), node(3, 10, 0.3, 0), node(4, 17, 1.0, 0)];
  const g = buildNavGraph(nodes, world, { ...OPTS, maxLinkDist: 9 });

  it('links a 0.4 m riser built as one box, in both directions', () => {
    expect(g.links(0).some((l) => l.to === 1)).toBe(true);
    expect(g.links(1).some((l) => l.to === 0)).toBe(true);
  });

  it('does not link a 0.5 m riser or a 1.0 m drop', () => {
    expect(g.links(0).some((l) => l.to === 2)).toBe(false);
    expect(g.links(3).some((l) => l.to === 4)).toBe(false);
  });

  it('links a 0.1 m height change (0.4 to 0.3) and every link is realisable by moveCapsule steering (T-WN-37)', () => {
    expect(g.links(1).some((l) => l.to === 3)).toBe(true);
    let realised = 0;
    for (const n of g.nodes) {
      for (const link of g.links(n.id)) {
        const target = g.nodes[link.to];
        if (target === undefined) continue;
        let pos: Vec3 = n.pos;
        for (let f = 0; f < 600; f += 1) {
          const dx = target.pos.x - pos.x;
          const dz = target.pos.z - pos.z;
          const len = Math.hypot(dx, dz);
          if (len < 0.15) break;
          const r = moveCapsule(world, pos, v((dx / len) * 4, 0, (dz / len) * 4), AGENT, 1 / 60, {
            stepHeight: COLLISION_CONFIG.STEP_HEIGHT,
          });
          pos = r.pos;
        }
        expect(Math.hypot(target.pos.x - pos.x, target.pos.z - pos.z), n.id + '->' + link.to).toBeLessThan(0.2);
        expect(Math.abs(pos.y - target.pos.y)).toBeLessThan(0.05);
        realised += 1;
      }
    }
    expect(realised).toBeGreaterThan(2);
  });
});

describe('buildNavGraph: components and isConnected (BR-WN-G5, T-WN-27, T-WN-29)', () => {
  const walled = createCollisionWorld([FLOOR, box(-0.25, 0, -60, 0.25, 3, 60)], BOUNDS);
  const g = buildNavGraph([node(0, -4, 0, 0), node(1, -8, 0, 3), node(2, 4, 0, 0), node(3, 8, 0, 3)], walled, OPTS);

  it('joins nodes of one side and separates the sides', () => {
    expect(isConnected(g, 0, 1)).toBe(true);
    expect(isConnected(g, 2, 3)).toBe(true);
    expect(isConnected(g, 0, 2)).toBe(false);
    expect(isConnected(g, 3, 1)).toBe(false);
    expect(isConnected(g, 2, 2)).toBe(true);
  });

  it('gives false for every invalid id and never throws', () => {
    const bad: unknown[] = [-1, 4, 1.5, NaN, Infinity, -Infinity, '0', null, undefined, {}, '__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', 'length'];
    for (const id of bad) {
      expect(isConnected(g, id as number, 0), String(id)).toBe(false);
      expect(isConnected(g, 0, id as number), String(id)).toBe(false);
    }
    expect(bad.length).toBe(16);
  });

  it('gives an empty graph for no nodes (BR-WN-G6)', () => {
    const empty = buildNavGraph([], walled, OPTS);
    expect(empty.nodes.length).toBe(0);
    expect(isConnected(empty, 0, 0)).toBe(false);
    expect(nearestNode(empty, v(1, 0, 1))).toBe(-1);
  });
});

describe('buildNavGraph: rejected input (BR-WN-G1, G2, T-WN-22, T-WN-23)', () => {
  const world = rooms();

  it('rejects a node inside a solid, outside the bounds, floating, or with no authored floor, naming only the index', () => {
    const inWall = [node(0, 0, 0, 0)];
    expect(message(() => buildNavGraph(inWall, world, OPTS))).toBe('buildNavGraph: node is not valid: 0');
    const outside = [node(0, -8, 0, 0), node(1, 80, 0, 0)];
    expect(message(() => buildNavGraph(outside, world, OPTS))).toBe('buildNavGraph: node is not valid: 1');
    const floating = [node(0, -8, 0.5, 0)];
    expect(message(() => buildNavGraph(floating, world, OPTS))).toBe('buildNavGraph: node is not valid: 0');
    const noFloor = createCollisionWorld([box(-0.25, 0, -30, 0.25, 3, -12)], BOUNDS);
    expect(message(() => buildNavGraph([node(0, -8, 0, 0)], noFloor, OPTS))).toBe('buildNavGraph: node is not valid: 0');
  });

  it('accepts a node whose feet stand within GROUND_PROBE of the floor', () => {
    expect(() => buildNavGraph([node(0, -8, COLLISION_CONFIG.GROUND_PROBE, 0)], world, OPTS)).not.toThrow();
    expect(() => buildNavGraph([node(0, -8, COLLISION_CONFIG.GROUND_PROBE * 2, 0)], world, OPTS)).toThrow(InvariantError);
  });

  it('rejects an id that is not equal to the index, non-finite positions and a non-string region', () => {
    expect(message(() => buildNavGraph([node(1, -8, 0, 0)], world, OPTS))).toBe('buildNavGraph: node is not valid: 0');
    for (const bad of [NaN, Infinity, COLLISION_CONFIG.MAX_COORDINATE + 1]) {
      expect(message(() => buildNavGraph([node(0, bad, 0, 0)], world, OPTS))).toBe('buildNavGraph: node is not valid: 0');
    }
    const noRegion = { id: 0, pos: v(-8, 0, 0), region: 5 } as unknown as NavNode;
    expect(message(() => buildNavGraph([noRegion], world, OPTS))).toBe('buildNavGraph: node is not valid: 0');
  });

  it('rejects bad options, an invalid agent and a non-list', () => {
    const bad: [string, NavBuildOptions][] = [
      ['stepHeight', { ...OPTS, stepHeight: -1 }],
      ['stepHeight', { ...OPTS, stepHeight: NaN }],
      ['stepHeight', { ...OPTS, stepHeight: COLLISION_CONFIG.MAX_COORDINATE + 1 }],
      ['maxLinkDist', { ...OPTS, maxLinkDist: 0 }],
      ['maxLinkDist', { ...OPTS, maxLinkDist: -3 }],
      ['maxLinkDist', { ...OPTS, maxLinkDist: NaN }],
      ['maxLinkDist', { ...OPTS, maxLinkDist: Infinity }],
      ['agent', { ...OPTS, agent: { radius: 0.01, height: 1.8 } }],
      ['agent', { ...OPTS, agent: { radius: 0.35, height: 0.5 } }],
      ['agent', { ...OPTS, agent: { radius: NaN, height: 1.8 } }],
    ];
    for (const [name, opts] of bad) {
      expect(message(() => buildNavGraph([], world, opts)), name).toContain('buildNavGraph: ' + name);
    }
    expect(message(() => buildNavGraph({ length: 1 } as unknown as NavNode[], world, OPTS))).toBe(
      'buildNavGraph: nodes is not a list',
    );
    expect(message(() => buildNavGraph([], { solids: [] } as unknown as CollisionWorld, OPTS))).toBe(
      'buildNavGraph: world is not a collision world',
    );
  });

  it('checks the options before the node count, and the node count before node validity (AM-NFR-WN-11)', () => {
    const many: NavNode[] = [];
    for (let i = 0; i <= NAV_CONFIG.MAX_NODES; i += 1) many.push(node(i, 0, 0, 0));
    expect(message(() => buildNavGraph(many, world, OPTS))).toBe('buildNavGraph: too many nodes: 1025');
    expect(message(() => buildNavGraph(many, world, { ...OPTS, stepHeight: -1 }))).toContain('stepHeight');
  });
});

describe('buildNavGraph: work caps (T-WN-41, T-WN-53, T-WN-54)', () => {
  const big = createCollisionWorld([box(-400, -1, -400, 400, 0, 400)], box(-400, -1, -400, 400, 10, 400));
  const grid = (n: number, spacing: number): NavNode[] => {
    const out: NavNode[] = [];
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < n; j += 1) out.push(node(out.length, i * spacing - 120, 0, j * spacing - 120));
    }
    return out;
  };
  const wide = { ...OPTS, maxLinkDist: 15 };

  it('builds 1,024 nodes in a 32 by 32 grid at 8 m with a 15 m range (3,906 candidate pairs)', () => {
    const g = buildNavGraph(grid(32, 8), big, wide);
    expect(g.nodes.length).toBe(NAV_CONFIG.MAX_NODES);
    expect(isConnected(g, 0, 1023)).toBe(true);
    expect(g.links(500).length).toBe(8);
  }, 60000);

  it('rejects the dense grid by the pair cap with the exact count, and 33 by 33 by the node cap first', () => {
    expect(message(() => buildNavGraph(grid(32, 1), big, wide))).toBe('buildNavGraph: too many candidate pairs: 230526');
    expect(message(() => buildNavGraph(grid(33, 8), big, wide))).toBe('buildNavGraph: too many nodes: 1089');
  }, 60000);

  it('reports a node error before a pair-count error', () => {
    const nodes = grid(32, 1);
    nodes[5] = node(5, 0, 7, 0);
    expect(message(() => buildNavGraph(nodes, big, wide))).toBe('buildNavGraph: node is not valid: 5');
  }, 60000);
});

describe('nearestNode (BR-WN-N1 to N3, T-WN-28, T-WN-47)', () => {
  const world = rooms();
  const g = buildNavGraph(roomNodes(), world, OPTS);

  it('returns the nearest node that can be reached, not one behind a wall', () => {
    // 1 m left of the wall at z = 0, the node behind the wall (9) is nearer than 8 (x = -3) only when walls are ignored.
    expect(nearestNode(g, v(-1.2, 0, 0))).toBe(8);
    expect(nearestNode(g, v(1.2, 0, 0))).toBe(9);
  });

  it('returns -1 when nothing is reachable within the range or the point has no floor', () => {
    expect(nearestNode(g, v(50, 0, 50))).toBe(-1);
    const floorless = createCollisionWorld([box(-0.25, 0, -30, 0.25, 3, -12)], BOUNDS);
    const h = buildNavGraph([], floorless, OPTS);
    expect(nearestNode(h, v(-8, 0, 0))).toBe(-1);
  });

  it('drops a point above the floor, up to ENDPOINT_DROP_MAX, and not further (D-WN-18)', () => {
    expect(nearestNode(g, v(-8, 1.0, 1))).toBe(1);
    expect(nearestNode(g, v(-8, NAV_CONFIG.ENDPOINT_DROP_MAX - 0.1, 1))).toBe(1);
    expect(nearestNode(g, v(-8, NAV_CONFIG.ENDPOINT_DROP_MAX + 0.5, 1))).toBe(-1);
  });

  it('gives -1 for a point whose column to the floor is blocked', () => {
    const covered = createCollisionWorld([FLOOR, box(-9, 0.8, -1.5, -7, 1.0, 1.5)], BOUNDS);
    const h = buildNavGraph([node(0, -8, 0, 6)], covered, OPTS);
    // A point above the thin shelf lands on the shelf top, which has no node within a trace.
    expect(nearestNode(h, v(-8, 1.5, 0))).toBe(-1);
  });

  it('uses a departing trace: a start on a 0.4 m block reaches the node on the floor below', () => {
    const w = createCollisionWorld([FLOOR, box(2, 0, -10, 6, 0.4, 10)], BOUNDS);
    const h = buildNavGraph([node(0, 0, 0, 0)], w, OPTS);
    expect(nearestNode(h, v(2.5, 0.4, 0))).toBe(0);
  });
});

// Empty world, floorless world and reach (RW-WN-5, T-WN-78).
describe('empty world and reach (T-WN-78)', () => {
  it('an empty world with no nodes builds an empty graph, and every query answers with a sentinel', () => {
    const empty = createCollisionWorld([], BOUNDS);
    const g = buildNavGraph([], empty, OPTS);
    expect(g.nodes.length).toBe(0);
    expect(g.links(0)).toEqual([]);
    expect(nearestNode(g, v(0, 0, 0))).toBe(-1);
    expect(isConnected(g, 0, 0)).toBe(false);
  });

  it('a node in a world without an authored floor throws, naming the index only', () => {
    const noFloor = createCollisionWorld([box(5, 0, 5, 6, 1, 6)], BOUNDS);
    expect(message(() => buildNavGraph([node(0, 0, 0, 0)], noFloor, OPTS))).toBe('buildNavGraph: node is not valid: 0');
  });

  it('nearestNode reaches as far as maxLinkDist: 9.9 m found, 10.1 m not, with link range 10 (N4)', () => {
    const w = createCollisionWorld([FLOOR], BOUNDS);
    const g = buildNavGraph([node(0, 0, 0, 0)], w, { ...OPTS, maxLinkDist: 10 });
    expect(nearestNode(g, v(9.9, 0, 0))).toBe(0);
    expect(nearestNode(g, v(10.1, 0, 0))).toBe(-1);
    // The boundary itself, on both axes, and a second range.
    expect(nearestNode(g, v(10, 0, 0))).toBe(0);
    expect(nearestNode(g, v(0, 0, -10))).toBe(0);
    const near = buildNavGraph([node(0, 0, 0, 0)], w, { ...OPTS, maxLinkDist: 5 });
    expect(nearestNode(near, v(5, 0, 0))).toBe(0);
    expect(nearestNode(near, v(5.01, 0, 0))).toBe(-1);
  });
});
