// Layout metric and the flag-flip guard (T-MP-91, T-MP-92; rules BR-MP-M5, BR-MP-M7, BR-MP-M9;
// business logic model 4.6.1 and 4.6.3).
//
// Why this file exists. With the pass-1 pin tests edited, a flip of the shipping constant with a
// re-skin of Desert Compound passed every test on disk. T-MP-91 iterates over the catalog, so the
// day a second map becomes available it must meet the indoor roof ratio (M5) and the layout score
// (M7) or the test fails. In pass 1 it evaluates zero maps, so fixture controls prove that both
// evaluators can fail and can pass. The metric and every helper stay inside this file (a helper
// file in a core directory counts as product code at 0 percent).
//
// Not implemented here: "a content test file for the id evaluated at least one case" (BR-MP-M9).
// The unit cannot list its own test files from a core test without a node import. Pass 2 adds the
// Map 2 content tests (T-MP-44 to T-MP-47) and their pin edits in the same change; this file
// asserts the two numeric rules and an empty validator report for the second map.

import { describe, expect, it } from 'vitest';
import { DESERT_COMPOUND } from './desert-compound';
import { MAP_LIMITS } from './map-config';
import type { MapDefinition, SolidDef, SolidTag } from './map-types';
import { MAP_CATALOG, getMap, mapCount } from './catalog';
import { validateMap } from './validate';

const CELL_M = 2;
const BAND_MIN = 0.3;
const BAND_MAX = 1.8;
const WINDOW = 3;
const THRESHOLD = 0.25;
const COUNTING: readonly SolidTag[] = ['wall', 'cover', 'prop', 'stairs', 'platform', 'terrain'];

interface Layout {
  readonly bounds: MapDefinition['bounds'];
  readonly solids: readonly SolidDef[];
}

interface Score {
  readonly score: number;
  readonly raw: number;
  /** Cells compared at the identity pose (the full domain). */
  readonly cells: number;
  readonly maps: number;
}

function domainCells(a: Layout, b: Layout): number {
  const span = (l: Layout): number =>
    Math.min(l.bounds.max.x - l.bounds.min.x, l.bounds.max.z - l.bounds.min.z);
  return Math.floor(Math.min(span(a), span(b)) / CELL_M);
}

/** N by N occupancy of a layout, row i along x, column k along z, 2 m cells centred on its bounds. */
function occupancy(layout: Layout, n: number): Uint8Array {
  const cx = (layout.bounds.min.x + layout.bounds.max.x) / 2;
  const cz = (layout.bounds.min.z + layout.bounds.max.z) / 2;
  const half = (n * CELL_M) / 2;
  const grid = new Uint8Array(n * n);
  for (const s of layout.solids) {
    if (!COUNTING.includes(s.tag)) continue;
    if (!(s.box.min.y < BAND_MAX && s.box.max.y > BAND_MIN)) continue;
    for (let i = 0; i < n; i += 1) {
      const x0 = cx - half + i * CELL_M;
      if (!(s.box.min.x < x0 + CELL_M && s.box.max.x > x0)) continue;
      for (let k = 0; k < n; k += 1) {
        const z0 = cz - half + k * CELL_M;
        if (s.box.min.z < z0 + CELL_M && s.box.max.z > z0) grid[i * n + k] = 1;
      }
    }
  }
  return grid;
}

function rotate(g: Uint8Array, n: number): Uint8Array {
  const out = new Uint8Array(n * n);
  for (let i = 0; i < n; i += 1) {
    for (let k = 0; k < n; k += 1) out[i * n + k] = g[k * n + (n - 1 - i)] ?? 0;
  }
  return out;
}

function mirror(g: Uint8Array, n: number): Uint8Array {
  const out = new Uint8Array(n * n);
  for (let i = 0; i < n; i += 1) {
    for (let k = 0; k < n; k += 1) out[i * n + k] = g[(n - 1 - i) * n + k] ?? 0;
  }
  return out;
}

/** Difference of two grids with b moved by (dx, dz) cells; only overlapping cells count. */
function difference(a: Uint8Array, b: Uint8Array, n: number, dx: number, dz: number): number {
  let compared = 0;
  let differing = 0;
  for (let i = 0; i < n; i += 1) {
    const bi = i + dx;
    if (bi < 0 || bi >= n) continue;
    for (let k = 0; k < n; k += 1) {
      const bk = k + dz;
      if (bk < 0 || bk >= n) continue;
      compared += 1;
      if (a[i * n + k] !== b[bi * n + bk]) differing += 1;
    }
  }
  return compared === 0 ? 1 : differing / compared;
}

/** BR-MP-M7: minimum difference over 8 symmetries of b and shifts of at most 3 cells. */
function layoutScore(a: Layout, b: Layout): Score {
  const n = domainCells(a, b);
  const ga = occupancy(a, n);
  const gb = occupancy(b, n);
  let best = 1;
  let pose = gb;
  for (let r = 0; r < 4; r += 1) {
    for (const g of [pose, mirror(pose, n)]) {
      for (let dx = -WINDOW; dx <= WINDOW; dx += 1) {
        for (let dz = -WINDOW; dz <= WINDOW; dz += 1) best = Math.min(best, difference(ga, g, n, dx, dz));
      }
    }
    pose = rotate(pose, n);
  }
  return { score: best, raw: difference(ga, gb, n, 0, 0), cells: n * n, maps: 2 };
}

/** Share of 1.0 m cell centres inside the bounds that lie in a roof footprint (same form as T-MP-35). */
function roofRatio(layout: Layout, shift: number): number {
  const { bounds, solids } = layout;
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

type Transform = (x: number, z: number) => readonly [number, number];

/** The same layout with every solid moved by a point map (boxes stay boxes for quarter turns, mirrors, shifts). */
function transformed(layout: Layout, map: Transform): Layout {
  const solids = layout.solids.map((s) => {
    const [ax, az] = map(s.box.min.x, s.box.min.z);
    const [bx, bz] = map(s.box.max.x, s.box.max.z);
    return {
      ...s,
      box: {
        min: { x: Math.min(ax, bx), y: s.box.min.y, z: Math.min(az, bz) },
        max: { x: Math.max(ax, bx), y: s.box.max.y, z: Math.max(az, bz) },
      },
    };
  });
  return { bounds: layout.bounds, solids };
}

const CENTRE = {
  x: (DESERT_COMPOUND.bounds.min.x + DESERT_COMPOUND.bounds.max.x) / 2,
  z: (DESERT_COMPOUND.bounds.min.z + DESERT_COMPOUND.bounds.max.z) / 2,
};
const MAP_ONE: Layout = { bounds: DESERT_COMPOUND.bounds, solids: DESERT_COMPOUND.solids };

const reskin: Layout = {
  bounds: MAP_ONE.bounds,
  solids: MAP_ONE.solids.map((s) => ({ ...s, materialId: 'crate-wood' })),
};
const rotated = transformed(MAP_ONE, (x, z) => [CENTRE.x - (z - CENTRE.z), CENTRE.z + (x - CENTRE.x)]);
const mirrored = transformed(MAP_ONE, (x, z) => [2 * CENTRE.x - x, z]);
const shifted = (metres: number): Layout => transformed(MAP_ONE, (x, z) => [x + metres, z]);

/** A container lattice: 4 m blocks, 1 to 3 m tall, on a 6 m pitch, over the whole domain. */
function lattice(): Layout {
  const solids: SolidDef[] = [];
  for (let i = 0; i < 10; i += 1) {
    for (let k = 0; k < 10; k += 1) {
      const x0 = -30 + i * 6;
      const z0 = -30 + k * 6;
      solids.push({
        box: { min: { x: x0, y: 0, z: z0 }, max: { x: x0 + 4, y: 2.4, z: z0 + 4 } },
        materialId: 'crate-wood',
        tag: 'cover',
      });
    }
  }
  return { bounds: MAP_ONE.bounds, solids };
}

/** One roof over the whole bounds, 3 m up. */
const FULL_ROOF: SolidDef = {
  box: {
    min: { x: DESERT_COMPOUND.bounds.min.x, y: 3, z: DESERT_COMPOUND.bounds.min.z },
    max: { x: DESERT_COMPOUND.bounds.max.x, y: 3.3, z: DESERT_COMPOUND.bounds.max.z },
  },
  materialId: 'adobe-roof',
  tag: 'roof',
};

describe('T-MP-92: the layout metric and its controls (BR-MP-M7)', () => {
  it('self, re-skin, a quarter turn, a mirror and a 6 m shift all score 0, and the raw value is above 0 where the pose differs', () => {
    const controls: readonly (readonly [string, Layout])[] = [
      ['self', MAP_ONE],
      ['re-skin', reskin],
      ['rotation', rotated],
      ['mirror', mirrored],
      ['6 m shift', shifted(6)],
    ];
    let evaluated = 0;
    for (const [name, layout] of controls) {
      const result = layoutScore(MAP_ONE, layout);
      evaluated += 1;
      expect(result.score, name).toBe(0);
      expect(result.maps).toBe(2);
      expect(result.cells).toBe(1024);
    }
    expect(evaluated).toBe(5);
    // The pose differs without the symmetry search, so the controls are not trivially equal.
    expect(layoutScore(MAP_ONE, rotated).raw).toBeGreaterThan(0.1);
    expect(layoutScore(MAP_ONE, mirrored).raw).toBeGreaterThan(0.1);
    expect(layoutScore(MAP_ONE, shifted(6)).raw).toBeGreaterThan(0.1);
  });

  it('a container lattice scores at least 0.25 and has a higher occupancy than Map 1', () => {
    const dense = lattice();
    const result = layoutScore(MAP_ONE, dense);
    const filled = (l: Layout): number => occupancy(l, 32).reduce((sum, c) => sum + c, 0);
    expect(filled(dense)).toBeGreaterThan(filled(MAP_ONE));
    expect(result.cells).toBe(1024);
    expect(result.score).toBeGreaterThanOrEqual(THRESHOLD);
  });

  it('a shift beyond the 3-cell window is a stated limit: 10 m scores above 0 and is not caught by the window', () => {
    const result = layoutScore(MAP_ONE, shifted(10));
    expect(result.score).toBeGreaterThan(0);
    expect(result.score).toBeCloseTo(0.274, 2);
  });

  it('three small crates added to Map 1 stay far below the threshold', () => {
    const crate = (x: number, z: number): SolidDef => ({
      box: { min: { x, y: 0, z }, max: { x: x + 1, y: 1, z: z + 1 } },
      materialId: 'crate-wood',
      tag: 'prop',
    });
    const plus: Layout = { bounds: MAP_ONE.bounds, solids: [...MAP_ONE.solids, crate(-29, -29), crate(29.5, -29), crate(-29, 29.5)] };
    const result = layoutScore(MAP_ONE, plus);
    expect(result.score).toBeLessThan(THRESHOLD);
  });

  it('floor, boundary and roof solids never count as occupied', () => {
    const only = (tag: SolidTag): Layout => ({
      bounds: MAP_ONE.bounds,
      solids: [{ box: { min: { x: -10, y: 0, z: -10 }, max: { x: 10, y: 1, z: 10 } }, materialId: 'crate-wood', tag }],
    });
    for (const tag of ['floor', 'boundary', 'roof'] as const) {
      expect(occupancy(only(tag), 32).reduce((s, c) => s + c, 0), tag).toBe(0);
    }
    for (const tag of COUNTING) {
      expect(occupancy(only(tag), 32).reduce((s, c) => s + c, 0), tag).toBeGreaterThan(0);
    }
  });

  it('the height band is strict: a box ending at 0.3 or starting at 1.8 does not count', () => {
    const slab = (y0: number, y1: number): Layout => ({
      bounds: MAP_ONE.bounds,
      solids: [{ box: { min: { x: -10, y: y0, z: -10 }, max: { x: 10, y: y1, z: 10 } }, materialId: 'crate-wood', tag: 'wall' }],
    });
    const count = (l: Layout): number => occupancy(l, 32).reduce((s, c) => s + c, 0);
    expect(count(slab(0, 0.3))).toBe(0);
    expect(count(slab(1.8, 3))).toBe(0);
    expect(count(slab(0, 0.31))).toBeGreaterThan(0);
    expect(count(slab(1.79, 3))).toBeGreaterThan(0);
  });
});

/** The two rules of the flip guard on one candidate: the indoor roof ratio at two shifts and the layout score. */
function gate(candidate: Layout): { readonly indoor: boolean; readonly different: boolean } {
  const indoor = [0, 0.5].every((shift) => roofRatio(candidate, shift) >= MAP_LIMITS.INDOOR_MIN_ROOF_RATIO);
  return { indoor, different: layoutScore(MAP_ONE, candidate).score >= THRESHOLD };
}

describe('T-MP-91: the flag-flip guard (BR-MP-M9)', () => {
  it('controls: a re-skin of Map 1 fails both rules, an open dense lattice fails the indoor rule only, a roofed lattice passes both', () => {
    expect(gate(reskin)).toEqual({ indoor: false, different: false });
    expect(gate(lattice())).toEqual({ indoor: false, different: true });
    const hall: Layout = { bounds: MAP_ONE.bounds, solids: [...lattice().solids, FULL_ROOF] };
    expect(gate(hall)).toEqual({ indoor: true, different: true });
    expect(roofRatio(hall, 0)).toBeGreaterThanOrEqual(MAP_LIMITS.INDOOR_MIN_ROOF_RATIO);
    expect(roofRatio(MAP_ONE, 0)).toBeLessThan(MAP_LIMITS.OUTDOOR_MAX_ROOF_RATIO);
  });

  it('every available catalog entry other than Desert Compound meets the indoor ratio, the layout score and an empty report', () => {
    let evaluated = 0;
    for (const entry of MAP_CATALOG) {
      if (!entry.availability.available || entry.id === 'desert-compound') continue;
      const def = getMap(entry.id);
      evaluated += 1;
      const verdict = gate({ bounds: def.bounds, solids: def.solids });
      expect(verdict.indoor, entry.id + ' indoor roof ratio').toBe(true);
      expect(verdict.different, entry.id + ' layout score').toBe(true);
      const report = validateMap(def);
      expect(report.violations, entry.id).toEqual([]);
      expect(report.stats.skipped, entry.id).toEqual([]);
    }
    // Pass 1 evaluates no map. A flip adds one and the loop above then has to pass for it.
    expect(evaluated).toBe(mapCount() - 1);
  }, 60000);
});
