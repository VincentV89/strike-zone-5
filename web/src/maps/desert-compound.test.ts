// Content rules of Desert Compound (T-MP-35, T-MP-40 to T-MP-43, T-MP-49, T-MP-50, T-MP-70;
// rules BR-MP-M1 to M4). The map must pass the validator and must also meet the story criteria that
// the validator does not encode: cover count, outdoor roof ratio, terrain with a node on it, the
// spawn counts and the walk along the boundary.

import { describe, expect, it } from 'vitest';
import { NAV_CONFIG, findPath, isConnected } from '../navigation/index';
import {
  COLLISION_CONFIG,
  hasLineOfSight,
  isCapsuleClear,
  moveCapsule,
} from '../world-collision/index';
import { DESERT_COMPOUND } from './desert-compound';
import { MAP_LIMITS, MAP_NAV } from './map-config';
import { MATERIAL_IDS } from './map-types';
import type { MapDefinition, MapId, SolidDef } from './map-types';
import { validateMap } from './validate';
import { buildMapRuntime } from './world';

const def: MapDefinition = DESERT_COMPOUND;
const runtime = buildMapRuntime(def);

/** Share of 1.0 m cell centres inside the bounds that lie in the footprint of any roof solid (FD-MP-28). */
function roofRatio(solids: readonly SolidDef[], bounds: MapDefinition['bounds'], shift = 0): number {
  const nx = Math.floor(bounds.max.x - bounds.min.x);
  const nz = Math.floor(bounds.max.z - bounds.min.z);
  let inside = 0;
  let total = 0;
  for (let i = 0; i < nx; i += 1) {
    for (let k = 0; k < nz; k += 1) {
      const x = bounds.min.x + 0.5 + shift + i;
      const z = bounds.min.z + 0.5 + shift + k;
      total += 1;
      for (const s of solids) {
        if (s.tag === 'roof' && x >= s.box.min.x && x <= s.box.max.x && z >= s.box.min.z && z <= s.box.max.z) {
          inside += 1;
          break;
        }
      }
    }
  }
  return inside / total;
}

describe('T-MP-35: the roof ratio metric', () => {
  const bounds = { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 5, z: 10 } };
  const roof = (x0: number, x1: number): SolidDef => ({
    box: { min: { x: x0, y: 3, z: 0 }, max: { x: x1, y: 3.3, z: 10 } },
    materialId: 'adobe-roof',
    tag: 'roof',
  });

  it('two overlapping roofs covering 85 percent in union count 0.85, not the sum', () => {
    expect(roofRatio([roof(0, 6), roof(2, 17)], bounds)).toBeCloseTo(0.85, 6);
  });

  it('one roof covering 70 percent gives 0.70, and a shifted sample origin moves it by at most 0.1', () => {
    expect(roofRatio([roof(0, 14)], bounds)).toBeCloseTo(0.7, 6);
    expect(Math.abs(roofRatio([roof(0, 14)], bounds, 0.5) - 0.7)).toBeLessThanOrEqual(0.1);
  });
});

describe('T-MP-40: Desert Compound is a valid outdoor compound', () => {
  it('has an empty validator report and the three landmark kinds', () => {
    const report = validateMap(def);
    expect(report.violations).toEqual([]);
    const kinds = (def.landmarks ?? []).map((l) => l.kind).sort();
    expect(kinds).toEqual(['corridor', 'courtyard', 'elevated']);
  }, 30000);

  it('has at least 10 solids that pass the cover test (design target 12)', () => {
    const report = validateMap(def);
    expect(report.stats.coverSolids).toBeGreaterThanOrEqual(12);
  }, 30000);

  it('has a roof ratio of at most 0.35 and no roof over a courtyard cell', () => {
    for (const shift of [0, 0.5]) {
      expect(roofRatio(def.solids, def.bounds, shift)).toBeLessThanOrEqual(MAP_LIMITS.OUTDOOR_MAX_ROOF_RATIO);
    }
    const courtyard = (def.landmarks ?? []).find((l) => l.kind === 'courtyard');
    expect(courtyard).toBeDefined();
    for (const s of def.solids) {
      if (s.tag !== 'roof' || courtyard === undefined) continue;
      const apart =
        s.box.max.x < courtyard.box.min.x ||
        s.box.min.x > courtyard.box.max.x ||
        s.box.max.z < courtyard.box.min.z ||
        s.box.min.z > courtyard.box.max.z;
      expect(apart).toBe(true);
    }
  });

  it('has a terrain solid with its top in [0.3, 1.2] and a node standing on it, in the main component', () => {
    const terrain = def.solids.filter(
      (s) =>
        s.tag === 'terrain' &&
        s.box.max.y >= MAP_LIMITS.TERRAIN_MIN_TOP - 1e-9 &&
        s.box.max.y <= MAP_LIMITS.TERRAIN_MAX_TOP + 1e-9,
    );
    expect(terrain.length).toBeGreaterThanOrEqual(1);
    const on = def.navNodes.filter((n) =>
      terrain.some(
        (s) =>
          Math.abs(n.pos.y - s.box.max.y) <= 0.02 &&
          n.pos.x >= s.box.min.x &&
          n.pos.x <= s.box.max.x &&
          n.pos.z >= s.box.min.z &&
          n.pos.z <= s.box.max.z,
      ),
    );
    expect(on.length).toBeGreaterThanOrEqual(1);
    for (const n of on) expect(isConnected(runtime.graph, 0, n.id)).toBe(true);
  });

  it('keeps every stair layer and mound layer within its thickness limit', () => {
    let checked = 0;
    for (const s of def.solids) {
      const thick = s.box.max.y - s.box.min.y;
      if (s.tag === 'stairs') {
        expect(thick).toBeLessThanOrEqual(0.35 + 1e-9);
        checked += 1;
      }
      if (s.tag === 'terrain') {
        expect(thick).toBeLessThanOrEqual(0.3 + 1e-9);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(8);
  });
});

describe('T-MP-41: spawns', () => {
  it('has at least 20 bot spawns and 2 player spawns, all 2.0 m or more apart, none in a solid', () => {
    expect(def.botSpawns.length).toBeGreaterThanOrEqual(20);
    expect(def.playerSpawns.length).toBeGreaterThanOrEqual(2);
    const all = [...def.playerSpawns, ...def.botSpawns];
    for (let i = 0; i < all.length; i += 1) {
      const a = all[i]!;
      expect(isCapsuleClear(runtime.world, a.pos, MAP_NAV.AGENT)).toBe(true);
      for (let j = 0; j < i; j += 1) {
        const b = all[j]!;
        const d2 = (a.pos.x - b.pos.x) ** 2 + (a.pos.y - b.pos.y) ** 2 + (a.pos.z - b.pos.z) ** 2;
        expect(d2).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it('every bot spawn is hidden from every player spawn at the four pairs of heights', () => {
    const heights = NAV_CONFIG.HIDE_SAMPLE_HEIGHTS;
    let checked = 0;
    for (const bot of def.botSpawns) {
      for (const player of def.playerSpawns) {
        for (const ha of heights) {
          for (const hb of heights) {
            const from = { x: bot.pos.x, y: bot.pos.y + ha, z: bot.pos.z };
            const to = { x: player.pos.x, y: player.pos.y + hb, z: player.pos.z };
            expect(hasLineOfSight(runtime.world, from, to)).toBe(false);
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBe(def.botSpawns.length * def.playerSpawns.length * 4);
  });

  it('the first 20 and the last 20 bot spawns each satisfy the spacing rule', () => {
    for (const subset of [def.botSpawns.slice(0, 20), def.botSpawns.slice(-20)]) {
      expect(subset.length).toBe(20);
      for (let i = 0; i < subset.length; i += 1) {
        for (let j = 0; j < i; j += 1) {
          const a = subset[i]!.pos;
          const b = subset[j]!.pos;
          expect((a.x - b.x) ** 2 + (a.z - b.z) ** 2).toBeGreaterThanOrEqual(4);
        }
      }
    }
  });

  it('both player spawns are in the south yard, and every spawn faces horizontally', () => {
    for (const p of def.playerSpawns) expect(p.pos.z).toBeLessThan(-22.5);
    for (const s of [...def.playerSpawns, ...def.botSpawns]) {
      expect(s.facing.y).toBe(0);
      expect(Math.abs(Math.hypot(s.facing.x, s.facing.z) - 1)).toBeLessThanOrEqual(MAP_LIMITS.FACING_TOLERANCE);
    }
  });
});

describe('T-MP-42: the boundary walk (logic model 4.4)', () => {
  it('from 3 starts by 8 headings, 600 ticks at 7.5 m/s end inside the shrunk bounds in open space', () => {
    const starts = [...def.playerSpawns.map((s) => s.pos), { x: 0, y: 0, z: 0 }];
    expect(starts.length).toBe(3);
    const headings = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [Math.SQRT1_2, Math.SQRT1_2],
      [-Math.SQRT1_2, Math.SQRT1_2],
      [Math.SQRT1_2, -Math.SQRT1_2],
      [-Math.SQRT1_2, -Math.SQRT1_2],
    ] as const;
    const r = MAP_NAV.AGENT.radius;
    let walks = 0;
    for (const start of starts) {
      for (const [hx, hz] of headings) {
        let pos = { ...start };
        let grounded = true;
        for (let tick = 0; tick < 600; tick += 1) {
          const vel = { x: hx * 7.5, y: grounded ? 0 : -COLLISION_CONFIG.KINEMATIC_FALL_SPEED, z: hz * 7.5 };
          const opts = { stepHeight: COLLISION_CONFIG.STEP_HEIGHT };
          const result = moveCapsule(runtime.world, pos, vel, MAP_NAV.AGENT, 1 / 60, opts);
          pos = { ...result.pos };
          grounded = result.grounded;
        }
        walks += 1;
        expect(pos.x).toBeGreaterThanOrEqual(def.bounds.min.x + r - 1e-6);
        expect(pos.x).toBeLessThanOrEqual(def.bounds.max.x - r + 1e-6);
        expect(pos.z).toBeGreaterThanOrEqual(def.bounds.min.z + r - 1e-6);
        expect(pos.z).toBeLessThanOrEqual(def.bounds.max.z - r + 1e-6);
        expect(isCapsuleClear(runtime.world, pos, MAP_NAV.AGENT)).toBe(true);
      }
    }
    expect(walks).toBe(24);
  }, 30000);
});

describe('T-MP-43: spawn paths', () => {
  it('findPath for every ordered pair of spawns is non-null and every waypoint is capsule-clear', () => {
    const all = [...def.playerSpawns, ...def.botSpawns];
    let paths = 0;
    for (const a of all) {
      for (const b of all) {
        if (a === b) continue;
        const path = findPath(runtime.graph, a.pos, b.pos);
        expect(path).not.toBeNull();
        for (const w of path?.waypoints ?? []) expect(isCapsuleClear(runtime.world, w, MAP_NAV.AGENT)).toBe(true);
        paths += 1;
      }
    }
    expect(paths).toBe(all.length * (all.length - 1));
  }, 30000);
});

describe('T-MP-49: materials', () => {
  const OWN: readonly string[] = MATERIAL_IDS.slice(0, 8);

  it('uses only the 8 desert ids, and materials is the set the solids use', () => {
    const used = new Set<string>(def.solids.map((s) => s.materialId));
    for (const id of used) expect(OWN).toContain(id);
    expect(new Set<string>(def.materials)).toEqual(used);
    expect([...def.materials]).toEqual(MATERIAL_IDS.filter((m) => used.has(m)));
  });

  it('no id or display name matches a name of the forbidden-term list (assembled from fragments)', () => {
    const j = (...p: string[]): string => p.join('');
    const needles = [j('counter', '-strike'), j('de', '_dust'), j('cs', 'go'), j('inf', 'erno'), j('mir', 'age')];
    const landmarkIds = (def.landmarks ?? []).map((l) => l.id);
    const texts = [def.displayName, ...def.materials, ...landmarkIds, ...def.navNodes.map((n) => n.region)];
    expect(texts.length).toBeGreaterThan(100);
    for (const text of texts) for (const needle of needles) expect(text.toLowerCase()).not.toContain(needle);
  });

  it('is the map of its own id', () => {
    const id: MapId = def.id;
    expect(id).toBe('desert-compound');
  });
});

describe('T-MP-50 and T-MP-70: content budget', () => {
  it('has 60 to 120 nodes, at most 800 candidate pairs and at most 240 solids', () => {
    const report = validateMap(def);
    expect(def.navNodes.length).toBeGreaterThanOrEqual(MAP_LIMITS.MIN_NODES);
    expect(def.navNodes.length).toBeLessThanOrEqual(MAP_LIMITS.MAX_NODES);
    expect(report.stats.candidatePairs).not.toBeNull();
    expect(report.stats.candidatePairs as number).toBeLessThanOrEqual(MAP_LIMITS.MAX_SHIPPED_PAIRS);
    expect(def.solids.length).toBeLessThanOrEqual(MAP_LIMITS.MAX_SOLIDS);
    expect(report.stats.regions as number).toBeGreaterThanOrEqual(MAP_LIMITS.MIN_REGIONS);
  }, 30000);
});
