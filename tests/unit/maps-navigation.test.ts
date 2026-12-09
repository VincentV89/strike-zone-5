import { describe, expect, it } from 'vitest';
import { getMapDefinition, MAP_IDS } from '../../src/maps/index';
import {
  buildMapRuntime,
  inRect,
  MIN_SPAWN_PATH_DISTANCE,
  type MapRuntime,
} from '../../src/maps/runtime';
import { fitsAt } from '../../src/physics/characterMover';
import { MinHeap } from '../../src/navigation/binaryHeap';
import { NavGraph } from '../../src/navigation/navGraph';
import { isWalkable, smoothPath } from '../../src/navigation/buildNavGraph';
import { distanceXZ } from '../../src/core/math';

const runtimes = new Map<string, MapRuntime>();
const rt = (id: 'desert' | 'warehouse') => {
  let r = runtimes.get(id);
  if (!r) {
    r = buildMapRuntime(getMapDefinition(id));
    runtimes.set(id, r);
  }
  return r;
};

describe('MinHeap', () => {
  it('pops in priority order', () => {
    const h = new MinHeap();
    [5, 1, 4, 2, 3].forEach((k) => h.push(k, k));
    const out: number[] = [];
    while (h.size) out.push(h.pop());
    expect(out).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('NavGraph search', () => {
  const line = new NavGraph(
    [0, 1, 2, 3].map((i) => ({
      id: i,
      pos: { x: i, y: 0, z: 0 },
      neighbors: [] as number[],
      costs: [] as number[],
    })),
  );
  for (let i = 0; i < 3; i++) {
    line.nodes[i]?.neighbors.push(i + 1);
    line.nodes[i]?.costs.push(1);
    line.nodes[i + 1]?.neighbors.push(i);
    line.nodes[i + 1]?.costs.push(1);
  }
  it('finds paths, honours blocked nodes and computes distances', () => {
    expect(line.findPath(0, 3)).toEqual([0, 1, 2, 3]);
    expect(line.findPath(0, 0)).toEqual([0]);
    expect(line.findPath(0, 3, { blocked: (id) => id === 2 })).toBeNull();
    expect(line.findPath(-1, 3)).toBeNull();
    expect(Array.from(line.dijkstra(0))).toEqual([0, 1, 2, 3]);
    expect(line.pathLength([0, 1, 2])).toBe(2);
    expect(line.nearest({ x: 2.2, y: 0, z: 0 })).toBe(2);
    expect(() => line.node(99)).toThrow();
  });
});

describe.each(MAP_IDS)('map %s', (id) => {
  it('provides ≥ 20 bot spawns, each ≥ 25 m path distance from the player spawn and ≥ 2 m apart, none in a collider', () => {
    const r = rt(id);
    expect(r.botSpawns.length).toBeGreaterThanOrEqual(20);
    for (const s of r.botSpawns) {
      const node = r.nav.nearest(s);
      expect(r.spawnDistances[node]).toBeGreaterThanOrEqual(MIN_SPAWN_PATH_DISTANCE);
      expect(fitsAt(r.world, s, 0.35, 1.8)).toBe(true);
      for (const o of r.botSpawns) if (o !== s) expect(distanceXZ(o, s)).toBeGreaterThanOrEqual(2);
    }
  });

  it('nav graph is fully connected and edges are walkable / unobstructed', () => {
    const r = rt(id);
    const dist = r.nav.dijkstra(0);
    expect(Array.from(dist).every(Number.isFinite)).toBe(true);
    let checked = 0;
    for (const n of r.nav.nodes) {
      for (const nb of n.neighbors) {
        if (nb < n.id) continue;
        const m = r.nav.node(nb);
        const a = { x: n.pos.x, y: n.pos.y + 1.0, z: n.pos.z };
        const b = { x: m.pos.x, y: m.pos.y + 1.0, z: m.pos.z };
        expect(r.world.lineOfSight(a, b)).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('player spawn is valid and nav reaches an elevated position ≥ 2 m', () => {
    const r = rt(id);
    const def = r.def;
    expect(fitsAt(r.world, def.playerSpawn.pos, 0.35, 1.8)).toBe(true);
    const elevated = r.nav.nodes.filter((n) => n.pos.y >= 2);
    expect(elevated.length).toBeGreaterThan(0);
    expect(elevated.some((n) => Number.isFinite(r.spawnDistances[n.id] as number))).toBe(true);
  });

  it('has at least 3 distinct routes between the spawn areas', () => {
    const r = rt(id);
    const { routeBand, routeGates } = r.def.features;
    expect(routeGates.length).toBeGreaterThanOrEqual(3);
    const goal = r.nav.nearest(r.botSpawns[0] as never);
    for (const gate of routeGates) {
      const blocked = (nid: number) => {
        const p = r.nav.node(nid).pos;
        return inRect(p, routeBand) && !inRect(p, gate.allowed);
      };
      const path = r.nav.findPath(r.playerSpawnNode, goal, { blocked });
      expect(path, `route via ${gate.name}`).not.toBeNull();
    }
  });

  it('every corridor is no wider than 3 m', () => {
    const r = rt(id);
    for (const c of r.def.features.corridors) {
      const dir = c.acrossAxis === 'x' ? { x: 1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 };
      const neg = { x: -dir.x, y: 0, z: -dir.z };
      const a = r.world.raycast(c.center, dir, 10);
      const b = r.world.raycast(c.center, neg, 10);
      expect(a && b).toBeTruthy();
      expect((a?.distance ?? 99) + (b?.distance ?? 99)).toBeLessThanOrEqual(3);
    }
  });

  it('every enterable building interior is reachable', () => {
    const r = rt(id);
    for (const b of r.def.features.buildings) {
      const inside = r.nav.nodes.filter((n) => n.pos.y === 0 && inRect(n.pos, b.interior));
      expect(inside.length, b.name).toBeGreaterThan(3);
    }
  });

  it('smoothed paths stay walkable', () => {
    const r = rt(id);
    const path = r.nav.findPath(r.playerSpawnNode, r.nav.nearest(r.botSpawns[3] as never));
    expect(path).not.toBeNull();
    const pts = smoothPath(r.world, r.nav, path as number[]);
    let prev = r.nav.node(r.playerSpawnNode).pos;
    for (const p of pts) {
      if (Math.abs(p.y - prev.y) < 0.3) expect(isWalkable(r.world, prev, p, 0.4)).toBe(true);
      prev = p;
    }
  });
});

describe('map-specific content', () => {
  it('Desert Compound: ≥ 2 buildings, a courtyard, a corridor, 3 routes', () => {
    const f = getMapDefinition('desert').features;
    expect(f.buildings.length).toBeGreaterThanOrEqual(2);
    expect(f.courtyards.length).toBeGreaterThanOrEqual(1);
    expect(f.corridors.length).toBeGreaterThanOrEqual(1);
    expect(getMapDefinition('desert').sightRange).toBe(70);
  });

  it('Industrial Warehouse: ≥ 6 containers, a 15 m open area free of geometry', () => {
    const def = getMapDefinition('warehouse');
    expect(
      def.boxes.filter((b) => b.material.startsWith('container')).length,
    ).toBeGreaterThanOrEqual(6);
    const area = def.features.openAreas[0]?.area;
    expect(area).toBeDefined();
    if (!area) return;
    expect(area.maxX - area.minX).toBeGreaterThanOrEqual(15);
    expect(area.maxZ - area.minZ).toBeGreaterThanOrEqual(15);
    const intrudes = def.boxes.some(
      (b) =>
        !b.visualOnly &&
        b.min.x < area.maxX &&
        b.max.x > area.minX &&
        b.min.z < area.maxZ &&
        b.max.z > area.minZ,
    );
    expect(intrudes).toBe(false);
    expect(def.sightRange).toBe(50);
  });
});
