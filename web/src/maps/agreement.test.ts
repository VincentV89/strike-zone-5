// Agreement of the validator with the lower unit (T-MP-81, T-MP-82; decision SDD-MP-6).
//
// A map that validateMap accepts must be a map that buildNavGraph accepts. The validator repeats
// the lower unit's expressions exactly, and these tests prove it at the boundary values: a pair
// of nodes whose squared distance is a hair above 100 while the square-root form says 10, the
// pair-budget edge at 4,095, 4,096 and 4,097 pairs, and node poses at the clearance and support
// edges. Each test asserts that fixtures on both sides of a boundary were evaluated.

import { describe, expect, it } from 'vitest';
import { InvariantError, createRng } from '../sim-core/index';
import { NAV_CONFIG } from '../navigation/index';
import { DESERT_COMPOUND } from './desert-compound';
import type { MapDefinition, MapIntegrityReport } from './map-types';
import { validateMap } from './validate';
import { buildMapNavGraph, buildWorld } from './world';

interface Pt {
  x: number;
  y: number;
  z: number;
}
interface Box {
  min: Pt;
  max: Pt;
}
interface Solid {
  box: Box;
  materialId: string;
  tag: string;
}

const mk = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Box => ({
  min: { x: x0, y: y0, z: z0 },
  max: { x: x1, y: y1, z: z1 },
});

/** A 40 m square map with a floor, boundary walls and the given extra solids and nodes. */
function arena(nodes: readonly Pt[], extra: readonly Solid[] = []): MapDefinition {
  const lighting = (JSON.parse(JSON.stringify(DESERT_COMPOUND)) as { lighting: unknown }).lighting;
  const solids: Solid[] = [
    { box: mk(-20, -1, -20, 20, 0, 20), materialId: 'sand-ground', tag: 'floor' },
    { box: mk(-20, 0, -20, 20, 4, -19.5), materialId: 'compound-wall', tag: 'boundary' },
    { box: mk(-20, 0, 19.5, 20, 4, 20), materialId: 'compound-wall', tag: 'boundary' },
    { box: mk(-20, 0, -19.5, -19.5, 4, 19.5), materialId: 'compound-wall', tag: 'boundary' },
    { box: mk(19.5, 0, -19.5, 20, 4, 19.5), materialId: 'compound-wall', tag: 'boundary' },
    ...extra,
  ];
  const materials = ['sand-ground', 'compound-wall', ...extra.map((s) => s.materialId)].filter((m, i, a) => a.indexOf(m) === i);
  return {
    id: 'desert-compound',
    displayName: 'Arena',
    solids,
    bounds: mk(-20, -1, -20, 20, 12, 20),
    playerSpawns: [],
    botSpawns: [],
    navNodes: nodes.map((pos, i) => ({ id: i, pos, region: 'r' + (i % 6) })),
    lighting,
    materials,
  } as unknown as MapDefinition;
}

const codesOf = (r: MapIntegrityReport): string[] => r.violations.map((v) => v.code);

/** The exact expression of buildNavGraph: x, y, z order, squared, inclusive, no square root. */
function pairsByOracle(nodes: readonly Pt[]): number {
  const limitSq = 10 * 10;
  let pairs = 0;
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = nodes[i] as Pt;
      const b = nodes[j] as Pt;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const dz = a.z - b.z;
      if (dx * dx + dy * dy + dz * dz <= limitSq) pairs += 1;
    }
  }
  return pairs;
}

function lowerUnitRejects(def: MapDefinition): string | null {
  try {
    buildMapNavGraph(def, buildWorld(def));
    return null;
  } catch (error) {
    if (error instanceof InvariantError) return error.message;
    throw error;
  }
}

describe('T-MP-81 (a): candidate pairs equal the oracle', () => {
  it('for 200 seeded node sets on a clear floor', () => {
    const rng = createRng(81);
    let evaluated = 0;
    for (let k = 0; k < 200; k += 1) {
      const n = 3 + Math.floor(rng.next() * 40);
      const nodes: Pt[] = [];
      for (let i = 0; i < n; i += 1) nodes.push({ x: (rng.next() - 0.5) * 36, y: 0, z: (rng.next() - 0.5) * 36 });
      const report = validateMap(arena(nodes));
      expect(report.stats.candidatePairs).toBe(pairsByOracle(nodes));
      evaluated += 1;
    }
    expect(evaluated).toBe(200);
  });

  it('for the shipped map', () => {
    const report = validateMap(DESERT_COMPOUND);
    const nodes = DESERT_COMPOUND.navNodes.map((n) => n.pos);
    expect(report.stats.candidatePairs).toBe(pairsByOracle(nodes));
  });
});

describe('T-MP-81 (b): boundary fixtures', () => {
  it('exactly 10 m apart on an axis counts as a pair', () => {
    const report = validateMap(arena([{ x: -5, y: 0, z: 0 }, { x: 5, y: 0, z: 0 }]));
    expect(report.stats.candidatePairs).toBe(1);
  });

  it('a pair whose squared distance is above 100 while its square root rounds to 10 is not a pair', () => {
    // sqrt rounds correctly, so no pair with a squared distance at or below 100 has a root above 10.
    // The other direction exists: a squared distance a hair above 100 whose root rounds to 10.
    const rng = createRng(8181);
    const above: Pt[][] = [];
    for (let i = 0; i < 200000 && above.length < 3; i += 1) {
      const angle = rng.next() * Math.PI * 2;
      const a: Pt = { x: -6 + rng.next() * 0.001, y: 0, z: (rng.next() - 0.5) * 4 };
      const b: Pt = { x: a.x + 10 * Math.cos(angle), y: 0, z: a.z + 10 * Math.sin(angle) };
      if (Math.abs(b.x) > 18 || Math.abs(b.z) > 18) continue;
      const d2 = (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y) + (a.z - b.z) * (a.z - b.z);
      if (d2 > 100 && Math.sqrt(d2) <= 10) above.push([a, b]);
    }
    // The fixtures exist, so the check below cannot pass without being able to fail.
    expect(above.length).toBe(3);
    for (const pair of above) {
      expect(pairsByOracle(pair)).toBe(0);
      expect(validateMap(arena(pair)).stats.candidatePairs).toBe(0);
      expect(lowerUnitRejects(arena(pair))).toBeNull();
    }
  }, 30000);
});

describe('T-MP-81 (c): the pair budget', () => {
  // 91 nodes on a line 0.05 m apart (4,095 mutual pairs) and one more node whose distance to the
  // line's end decides how many pairs it adds.
  const line: Pt[] = Array.from({ length: 91 }, (_, i) => ({ x: -18 + i * 0.05, y: 0, z: 0 }));
  function withExtra(extraX: number): Pt[] {
    return [...line, { x: extraX, y: 0, z: 0 }];
  }
  function findExtra(added: number): Pt[] {
    for (let x = -3.6; x <= -3.0; x += 0.005) {
      const nodes = withExtra(x);
      if (pairsByOracle(nodes) === 4095 + added) return nodes;
    }
    throw new Error('no fixture with the wanted pair count');
  }

  it('4,095, 4,096 and 4,097 pairs: pair-budget exactly when buildNavGraph rejects', () => {
    const cases: readonly (readonly [number, Pt[]])[] = [
      [4095, line.concat([{ x: 15, y: 0, z: 0 }])],
      [4096, findExtra(1)],
      [4097, findExtra(2)],
    ];
    const outcomes: boolean[] = [];
    for (const [pairs, nodes] of cases) {
      expect(pairsByOracle(nodes)).toBe(pairs);
      const def = arena(nodes);
      const report = validateMap(def);
      const rejected = lowerUnitRejects(def);
      expect(codesOf(report).includes('pair-budget')).toBe(rejected !== null);
      expect(report.stats.candidatePairs).toBe(pairs);
      outcomes.push(rejected !== null);
    }
    expect(NAV_CONFIG.MAX_CANDIDATE_PAIRS).toBe(4096);
    expect(outcomes).toEqual([false, false, true]);
  }, 30000);
});

describe('T-MP-82: node predicate agreement', () => {
  const wall: Solid = { box: mk(5, 0, -5, 6, 3, 5), materialId: 'adobe-wall', tag: 'wall' };
  const R = 0.35;
  const yOffsets = [0, 0.02, 0.02 + 1e-6, 0.02 + 2e-6, -0.02, -0.02 - 2e-6, 0.4];
  const overlaps = [null, 0, 1e-9, 1e-3];

  it('node-blocked or node-unsupported exactly when buildNavGraph throws, for at least 20 cases', () => {
    let evaluated = 0;
    let accepted = 0;
    let rejected = 0;
    for (const dy of yOffsets) {
      for (const overlap of overlaps) {
        const x = overlap === null ? 0 : 5 - R + overlap;
        const def = arena([{ x, y: dy, z: 0 }], overlap === null ? [] : [wall]);
        const report = validateMap(def);
        const flagged = codesOf(report).some((c) => c === 'node-blocked' || c === 'node-unsupported');
        const thrown = lowerUnitRejects(def) !== null;
        expect(flagged).toBe(thrown);
        evaluated += 1;
        if (thrown) rejected += 1;
        else accepted += 1;
      }
    }
    expect(evaluated).toBeGreaterThanOrEqual(20);
    expect(accepted).toBeGreaterThanOrEqual(1);
    expect(rejected).toBeGreaterThanOrEqual(1);
  });
});
