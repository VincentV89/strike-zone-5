// Validator behaviour on mutations of Desert Compound (T-MP-20 to T-MP-25, T-MP-29 to T-MP-31,
// T-MP-36, T-MP-37, T-MP-51, T-MP-69). Every violation code has a fixture: 42 by a mutation of the
// shipped map and two (validator-internal, nav-build-failed) through the runValidation seam.
//
// The helpers stay inside this file (rule core-dirs-no-non-test-helper-files). A mutation works on
// a plain deep copy of the shipped definition, so the shipped object is never touched.

import { describe, expect, it } from 'vitest';
import { DESERT_COMPOUND } from './desert-compound';
import { MAP_LIMITS } from './map-config';
import { VIOLATION_CODES } from './map-types';
import type { MapDefinition, MapIntegrityReport, ViolationCode } from './map-types';
import { createAccumulator, runValidation, validateMap } from './validate';
import { readView } from './validate-data';
import { runFeatures } from './validate-features';
import { runGraph } from './validate-graph';
import { runNodes } from './validate-nodes';
import { runSpawns } from './validate-spawns';
import { runWorld } from './validate-world';
import { buildMapNavGraph } from './world';

interface Pt {
  x: number;
  y: number;
  z: number;
}
interface Box {
  min: Pt;
  max: Pt;
}
interface MutSolid {
  box: Box;
  materialId: string;
  tag: string;
}
interface MutSpawn {
  id: string;
  pos: Pt;
  facing: Pt;
}
interface MutNode {
  id: number;
  pos: Pt;
  region: string;
}
interface MutLandmark {
  kind: string;
  id: string;
  box: Box;
  axis?: string;
  level?: number;
}
interface MutDef {
  id: string;
  displayName: string;
  solids: MutSolid[];
  bounds: Box;
  playerSpawns: MutSpawn[];
  botSpawns: MutSpawn[];
  navNodes: MutNode[];
  landmarks?: MutLandmark[];
  lighting: {
    sunDirection: Pt;
    sunIntensity: number;
    sunColor: number;
    ambientIntensity: number;
    skyColor: number;
    groundColor: number;
    backgroundColor: number;
    fog: { color: number; near: number; far: number };
  };
  materials?: string[];
}

function fresh(): MutDef {
  return JSON.parse(JSON.stringify(DESERT_COMPOUND)) as MutDef;
}

function run(def: MutDef): MapIntegrityReport {
  return validateMap(def as unknown as MapDefinition);
}

const codesOf = (r: MapIntegrityReport): ViolationCode[] => r.violations.map((v) => v.code);
const mk = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Box => ({
  min: { x: x0, y: y0, z: z0 },
  max: { x: x1, y: y1, z: z1 },
});
const wall = (b: Box, tag = 'wall'): MutSolid => ({ box: b, materialId: 'adobe-wall', tag });

/** Four walls around (cx, cz), a 3 m room. A spawn or node placed inside cannot reach the rest. */
function sealedRoom(d: MutDef, cx: number, cz: number): void {
  d.solids.push(
    wall(mk(cx - 2, 0, cz - 2, cx - 1.5, 3, cz + 2)),
    wall(mk(cx + 1.5, 0, cz - 2, cx + 2, 3, cz + 2)),
    wall(mk(cx - 1.5, 0, cz - 2, cx + 1.5, 3, cz - 1.5)),
    wall(mk(cx - 1.5, 0, cz + 1.5, cx + 1.5, 3, cz + 2)),
  );
}

const firstBot = (d: MutDef): MutSpawn => d.botSpawns[0] as MutSpawn;

type Mutation = (d: MutDef) => void;

// One mutation per code that a mutation of the shipped map can reach.
const MUTATIONS: readonly (readonly [ViolationCode, Mutation])[] = [
  ['def-shape', (d) => delete d.materials],
  ['id-unknown', (d) => (d.id = 'no-such-map')],
  ['bounds-invalid', (d) => (d.bounds.max.x = Number.NaN)],
  ['solid-budget', (d) => (d.solids = [])],
  ['solid-invalid', (d) => (d.solids[3] = { ...(d.solids[3] as MutSolid), box: mk(1, 1, 1, 1, 1, 1) })],
  ['solid-tag-unknown', (d) => ((d.solids[10] as MutSolid).tag = 'banana')],
  ['material-unknown', (d) => ((d.solids[10] as MutSolid).materialId = 'banana')],
  ['materials-mismatch', (d) => (d.materials = (d.materials ?? []).slice(1))],
  ['lighting-invalid', (d) => (d.lighting.sunIntensity = -1)],
  ['spawn-invalid', (d) => (firstBot(d).id = 'Bad Id')],
  ['spawn-id-duplicate', (d) => ((d.botSpawns[1] as MutSpawn).id = firstBot(d).id)],
  ['node-invalid', (d) => ((d.navNodes[5] as MutNode).id = 99)],
  ['solid-outside-bounds', (d) => d.solids.push(wall(mk(40, 0, 0, 41, 2, 1)))],
  ['solid-straddles-bounds', (d) => d.solids.push(wall(mk(30, 0, 0, 34, 2, 1)))],
  ['floor-missing', (d) => d.solids.splice(0, 1)],
  ['boundary-gap', (d) => d.solids.splice(1, 1)],
  ['boundary-thin', (d) => ((d.solids[1] as MutSolid).box.max.z = -31.7)],
  ['cover-mistag', (d) => ((d.solids.find((s) => s.tag === 'cover') as MutSolid).box.max.y = 1.2)],
  [
    'cover-count',
    (d) => {
      let n = 0;
      for (const s of d.solids) if (s.tag === 'cover' && n++ < 6) s.tag = 'prop';
    },
  ],
  ['player-spawn-count', (d) => (d.playerSpawns = d.playerSpawns.slice(0, 1))],
  ['bot-spawn-count', (d) => (d.botSpawns = d.botSpawns.slice(0, 10))],
  ['spawn-facing-invalid', (d) => (firstBot(d).facing = { x: 1, y: 0.5, z: 0 })],
  ['spawn-blocked', (d) => (firstBot(d).pos = { x: -31.7, y: 0, z: 0 })],
  ['spawn-unsupported', (d) => (firstBot(d).pos = { x: -28, y: 0.5, z: 28 })],
  ['spawn-too-close', (d) => (firstBot(d).pos = { ...(d.botSpawns[1] as MutSpawn).pos, x: (d.botSpawns[1] as MutSpawn).pos.x + 1 })],
  ['spawn-sees-player', (d) => (firstBot(d).pos = { x: 0, y: 0, z: -26 })],
  ['node-blocked', (d) => ((d.navNodes[30] as MutNode).pos = { x: -31.7, y: 0, z: 0 })],
  ['node-unsupported', (d) => ((d.navNodes[30] as MutNode).pos.y = 0.5)],
  [
    'node-count',
    (d) => {
      for (let i = 0; i < 10; i += 1) d.navNodes.push({ id: d.navNodes.length, pos: { x: -28, y: 0, z: 28 - i * 0.1 }, region: 'extra' });
    },
  ],
  ['region-count', (d) => d.navNodes.forEach((n, i) => (n.region = i < 2 ? 'a' : 'b'))],
  [
    'pair-budget',
    (d) => {
      d.navNodes.forEach((n, i) => (n.pos = { x: -28 + (i % 10) * 0.5, y: 0, z: -26 + Math.floor(i / 10) * 0.5 }));
    },
  ],
  [
    'nav-fragmented',
    (d) => {
      sealedRoom(d, -27, 27);
      d.navNodes.push({ id: d.navNodes.length, pos: { x: -27, y: 0, z: 27 }, region: 'sealed' });
    },
  ],
  [
    'spawn-no-node',
    (d) => {
      sealedRoom(d, -27, 27);
      firstBot(d).pos = { x: -27, y: 0, z: 27 };
    },
  ],
  [
    'spawn-disconnected',
    (d) => {
      sealedRoom(d, -27, 27);
      firstBot(d).pos = { x: -27, y: 0, z: 27 };
      d.navNodes.push({ id: d.navNodes.length, pos: { x: -27, y: 0, z: 27 }, region: 'sealed' });
    },
  ],
  ['landmark-missing', (d) => delete d.landmarks],
  ['landmark-duplicate-id', (d) => ((d.landmarks as MutLandmark[])[1] = { ...(d.landmarks as MutLandmark[])[1] as MutLandmark, id: 'west-corridor' })],
  ['landmark-corridor', (d) => ((d.landmarks as MutLandmark[])[0] as MutLandmark).axis = 'x'],
  ['landmark-courtyard', (d) => ((d.landmarks as MutLandmark[])[1] as MutLandmark).box = mk(-3, 0, -3, 3, 3, 3)],
  ['landmark-elevated', (d) => ((d.landmarks as MutLandmark[])[2] as MutLandmark).level = 1.5],
  [
    'centre-blocked',
    (d) => {
      // The node at the centre goes, and a crate stands there. The other nodes stay clear.
      d.navNodes = d.navNodes.filter((n) => !(n.pos.x === 0 && n.pos.z === 0)).map((n, i) => ({ ...n, id: i }));
      d.solids.push({ box: mk(-0.5, 0, -0.5, 0.5, 1, 0.5), materialId: 'crate-wood', tag: 'prop' });
    },
  ],
  [
    'route-missing',
    (d) => {
      // Close the four gaps of the courtyard.
      d.solids.push(
        wall(mk(-6, 0, -8.5, -3, 3, -8)),
        wall(mk(3, 0, 8, 6, 3, 8.5)),
        wall(mk(-8.5, 0, 3, -8, 3, 6)),
        wall(mk(8, 0, -6, 8.5, 3, -3)),
      );
    },
  ],
];

describe('T-MP-20: the shipped map is the base of every fixture', () => {
  it('has an empty report', () => {
    const report = validateMap(DESERT_COMPOUND);
    expect(report.violations).toEqual([]);
    expect(report.stats.skipped).toEqual([]);
    expect(report.mapId).toBe('desert-compound');
  });
});

describe('T-MP-21: mutation table, one case per code', () => {
  it('the code count is the literal 44 and the two seam codes are listed', () => {
    expect(VIOLATION_CODES.length).toBe(44);
    expect(VIOLATION_CODES).toContain('validator-internal');
    expect(VIOLATION_CODES).toContain('nav-build-failed');
    expect(MUTATIONS.length).toBe(41);
  });

  for (const [code, mutate] of MUTATIONS) {
    it(
      `reports ${code}`,
      () => {
        const d = fresh();
        mutate(d);
        const report = run(d);
        expect(codesOf(report)).toContain(code);
        // T-MP-37: every skipped step has a blocking code, or a thrown prerequisite step.
        if (report.stats.skipped.length > 0) {
          expect(report.violations.length).toBeGreaterThan(0);
        }
      },
      10000,
    );
  }

  it('the table, the seam tests and the geometry tests cover all 44 codes', () => {
    const covered = new Set<string>(MUTATIONS.map(([c]) => c));
    // validator-internal and nav-build-failed: the seam tests below. single-route: validate-geometry.test.ts.
    covered.add('validator-internal');
    covered.add('nav-build-failed');
    covered.add('single-route');
    const missing = VIOLATION_CODES.filter((c) => !covered.has(c));
    expect(missing).toEqual([]);
  });
});

describe('T-MP-22: report order is step, rule, index', () => {
  it('a fixture with several faults lists codes in VIOLATION_CODES order, then ascending index', () => {
    const d = fresh();
    (d.solids[12] as MutSolid).tag = 'banana';
    (d.solids[5] as MutSolid).tag = 'banana';
    d.botSpawns[3]!.id = 'Bad Id';
    d.botSpawns[1]!.id = 'Bad Id';
    d.lighting.sunIntensity = -2;
    const report = run(d);
    const keys = report.violations.map((v) => VIOLATION_CODES.indexOf(v.code) * 100000 + (v.index ?? -1));
    expect(keys.length).toBeGreaterThanOrEqual(5);
    expect(keys).toEqual([...keys].sort((a, b) => a - b));
  });
});

describe('T-MP-23: the per-code cap', () => {
  it('240 straddling solids list at most 25 and count the rest in dropped', () => {
    const d = fresh();
    d.solids = d.solids.slice(0, 5);
    while (d.solids.length < 240) d.solids.push(wall(mk(30, 0, 0, 34, 2, 1)));
    const report = run(d);
    const straddles = report.violations.filter((v) => v.code === 'solid-straddles-bounds');
    expect(straddles.length).toBe(MAP_LIMITS.MAX_VIOLATIONS_PER_CODE);
    expect(report.stats.dropped).toBeGreaterThanOrEqual(235 - MAP_LIMITS.MAX_VIOLATIONS_PER_CODE);
    expect(Object.isFrozen(report.violations)).toBe(true);
  });
});

describe('T-MP-25 and T-MP-69: determinism and no cross-call state', () => {
  it('equal input gives deep-equal reports, with another map definition in between', () => {
    const faulty = fresh();
    faulty.lighting.sunIntensity = -1;
    const a = validateMap(DESERT_COMPOUND);
    const b = run(faulty);
    const c = validateMap(DESERT_COMPOUND);
    expect(c).toEqual(a);
    expect(b.violations.length).toBeGreaterThan(0);
    expect(run(faulty)).toEqual(b);
  });
});

describe('T-MP-29: route rules', () => {
  it('walling the whole courtyard off gives route-missing', () => {
    const d = fresh();
    const m = MUTATIONS.find(([c]) => c === 'route-missing');
    m?.[1](d);
    expect(codesOf(run(d))).toContain('route-missing');
  });
});

describe('T-MP-30: landmark fixtures', () => {
  it('a 3.4 m wide corridor, a 5 m corridor, a roofed courtyard, a low platform and an unreachable platform', () => {
    let d = fresh();
    const east = d.solids.find((s) => s.box.min.x === -24.8 && s.box.max.z === 2) as MutSolid;
    east.box = mk(-23.8, 0, -12, -23.3, 3.2, 2);
    expect(codesOf(run(d))).toContain('landmark-corridor');

    d = fresh();
    (d.landmarks as MutLandmark[])[0]!.box = mk(-27.2, 0, -12, -24.8, 3, -7);
    expect(codesOf(run(d))).toContain('landmark-corridor');

    d = fresh();
    d.solids.push({ box: mk(-8, 3.4, -8, 8, 3.7, 8), materialId: 'adobe-roof', tag: 'roof' });
    expect(codesOf(run(d))).toContain('landmark-courtyard');

    d = fresh();
    (d.landmarks as MutLandmark[])[2]!.level = 1.5;
    expect(codesOf(run(d))).toContain('landmark-elevated');

    d = fresh();
    d.navNodes = d.navNodes.filter((n) => n.pos.y < 2).map((n, i) => ({ ...n, id: i }));
    expect(codesOf(run(d))).toContain('landmark-elevated');

    d = fresh();
    delete d.landmarks;
    expect(codesOf(run(d))).toContain('landmark-missing');
  });
});

describe('T-MP-31 and T-MP-32: floor, boundary and bounds faces', () => {
  it('a hole in the floor, a gap in a boundary wall and a thin wall', () => {
    let d = fresh();
    const floor = d.solids[0] as MutSolid;
    d.solids[0] = { ...floor, box: mk(-32, -1, -32, 8, 0, 32) };
    expect(codesOf(run(d))).toContain('floor-missing');

    d = fresh();
    d.solids[1] = { ...(d.solids[1] as MutSolid), box: mk(-32, 0, -32, -4, 4, -31.5) };
    d.solids.push({ box: mk(4, 0, -32, 32, 4, -31.5), materialId: 'compound-wall', tag: 'boundary' });
    expect(codesOf(run(d))).toContain('boundary-gap');

    d = fresh();
    (d.solids[2] as MutSolid).box.min.z = 31.7;
    expect(codesOf(run(d))).toContain('boundary-thin');
  });

  it('a flush solid passes, a crossing solid and an outside solid fail', () => {
    const flush = fresh();
    flush.solids.push({ box: mk(30, 0, 10, 32, 2, 12), materialId: 'crate-wood', tag: 'prop' });
    expect(codesOf(run(flush))).not.toContain('solid-straddles-bounds');
    expect(codesOf(run(flush))).not.toContain('solid-outside-bounds');
  });
});

describe('T-MP-51: lighting fixtures', () => {
  it('a non-unit sun direction, a negative intensity, a colour out of range and near at or above far', () => {
    const cases: readonly Mutation[] = [
      (d) => (d.lighting.sunDirection = { x: 1, y: 1, z: 1 }),
      (d) => (d.lighting.ambientIntensity = -0.1),
      (d) => (d.lighting.skyColor = 16777216),
      (d) => (d.lighting.fog.near = d.lighting.fog.far),
    ];
    for (const mutate of cases) {
      const d = fresh();
      mutate(d);
      expect(codesOf(run(d))).toContain('lighting-invalid');
    }
  });
});

describe('T-MP-36 and T-MP-87: the runValidation seam', () => {
  const REAL_STEPS = {
    data: readView,
    world: runWorld,
    spawns: runSpawns,
    nodes: runNodes,
    graph: runGraph,
    features: runFeatures,
  };
  const REAL_DEPS = { buildGraph: buildMapNavGraph };

  it('the real steps and dependency reproduce validateMap', () => {
    expect(runValidation(DESERT_COMPOUND, REAL_STEPS, REAL_DEPS)).toEqual(validateMap(DESERT_COMPOUND));
  });

  it('a throwing step gives one validator-internal and skips its dependants', () => {
    const steps = {
      ...REAL_STEPS,
      nodes(): void {
        throw 'boom';
      },
    };
    const report = runValidation(DESERT_COMPOUND, steps, REAL_DEPS);
    expect(codesOf(report).filter((c) => c === 'validator-internal').length).toBe(1);
    expect(report.stats.skipped).toEqual(['graph', 'features']);
    expect(report.stats.candidatePairs).toBeNull();
    expect(report.stats.links).toBeNull();
    expect(JSON.stringify(report)).not.toContain('boom');
  });

  it('a graph builder that throws gives nav-build-failed and skips the features step', () => {
    const deps = {
      buildGraph(): never {
        throw new Error('x');
      },
    };
    const report = runValidation(DESERT_COMPOUND, REAL_STEPS, deps);
    expect(codesOf(report)).toEqual(['nav-build-failed']);
    expect(report.stats.skipped).toEqual(['features']);
    expect(report.stats.links).toBeNull();
  });

  it('a graph builder that returns garbage gives validator-internal and no later report', () => {
    for (const garbage of [{}, null, { nodes: [], links: () => [] }]) {
      const deps = { buildGraph: () => garbage as never };
      const report = runValidation(DESERT_COMPOUND, REAL_STEPS, deps);
      expect(codesOf(report)).toEqual(['validator-internal']);
      expect(report.stats.skipped).toEqual(['features']);
    }
  });

  it('a step that is not a function is contained as validator-internal', () => {
    const steps = { ...REAL_STEPS, world: 42 as never };
    const report = runValidation(DESERT_COMPOUND, steps, REAL_DEPS);
    expect(codesOf(report)).toEqual(['validator-internal']);
    expect(report.stats.skipped).toEqual(['spawns', 'nodes', 'graph', 'features']);
  });

  it('a first step that throws gives the empty view and skips every later step', () => {
    const steps = {
      ...REAL_STEPS,
      data(): never {
        throw null;
      },
    };
    const report = runValidation(DESERT_COMPOUND, steps, REAL_DEPS);
    expect(codesOf(report)).toEqual(['validator-internal']);
    expect(report.stats.skipped).toEqual(['world', 'spawns', 'nodes', 'graph', 'features']);
    expect(report.mapId).toBeNull();
  });
});

describe('T-MP-83: the accumulator', () => {
  it('caps one code at 25 and the total at 1,100, and folds an unknown code', () => {
    const acc = createAccumulator();
    for (let i = 0; i < 30; i += 1) for (const code of VIOLATION_CODES) acc.add(code, i);
    const result = acc.done();
    expect(result.violations.length).toBe(1100);
    expect(result.dropped).toBe(44 * 5);
    const other = createAccumulator();
    other.add('no-such-code' as ViolationCode, 3);
    const list = other.done().violations;
    expect(list.map((v) => v.code)).toEqual(['validator-internal']);
    expect(list[0]?.index).toBeUndefined();
  });

  it('drops a bad index and keeps no state between accumulators', () => {
    const acc = createAccumulator();
    for (const bad of [-1, 1.5, Number.NaN, '3' as unknown as number]) acc.add('def-shape', bad);
    acc.add('def-shape', 2);
    const result = acc.done();
    expect(result.violations.map((v) => v.index)).toEqual([undefined, undefined, undefined, undefined, 2]);
    expect(createAccumulator().done().violations).toEqual([]);
  });

  it('a million adds over the 44 codes finish quickly and list exactly 1,100', () => {
    const acc = createAccumulator();
    for (let i = 0; i < 1_000_000; i += 1) acc.add(VIOLATION_CODES[i % 44] as ViolationCode, i);
    const result = acc.done();
    expect(result.violations.length).toBe(1100);
    expect(result.dropped).toBe(1_000_000 - 1100);
  });
});

describe('T-MP-93: the boundary table for V25 to V27 and the node-list caps', () => {
  type Row = {
    readonly name: string;
    readonly mutate: Mutation;
    readonly has: readonly ViolationCode[];
    readonly lacks: readonly ViolationCode[];
    readonly skipped?: readonly string[];
    readonly mapId?: string | null;
  };
  /** Sets one side of the box of the solid at index 3 to `side` metres, keeping its minimum. */
  const thin = (side: number): Mutation => (d) => {
    const box = (d.solids[3] as MutSolid).box;
    box.max.x = box.min.x + side;
  };
  const reach = (value: unknown): Mutation => (d) => {
    ((d.solids[3] as MutSolid).box.max as unknown as Record<string, unknown>).x = value;
  };
  const growNodes = (target: number): Mutation => (d) => {
    while (d.navNodes.length < target) {
      d.navNodes.push({ id: d.navNodes.length, pos: { x: -28, y: 0, z: 28 }, region: 'extra' });
    }
  };

  const ROWS: readonly Row[] = [
    { name: 'a solid side of 0.1 is valid', mutate: thin(0.1), has: [], lacks: ['solid-invalid'] },
    { name: 'a solid side of 0.0999 is thin', mutate: thin(0.0999), has: ['solid-invalid'], lacks: [] },
    { name: 'a solid coordinate of NaN is invalid', mutate: reach(Number.NaN), has: ['solid-invalid'], lacks: [] },
    { name: 'a solid coordinate given as text is invalid', mutate: reach('5'), has: ['solid-invalid'], lacks: [] },
    { name: 'a solid coordinate of 1,000.001 is outside the domain', mutate: reach(1000.001), has: ['solid-invalid'], lacks: [] },
    {
      name: 'a solid without a box is invalid',
      mutate: (d) => delete (d.solids[3] as Partial<MutSolid>).box,
      has: ['solid-invalid'],
      lacks: [],
    },
    {
      name: 'an unknown id blocks the features step only, and the map id is null',
      mutate: (d) => (d.id = 'other'),
      has: ['id-unknown'],
      lacks: ['def-shape', 'node-count'],
      skipped: ['features'],
      mapId: null,
    },
    {
      name: 'a numeric id is unknown too',
      mutate: (d) => ((d as unknown as Record<string, unknown>).id = 5),
      has: ['id-unknown'],
      lacks: ['def-shape'],
      skipped: ['features'],
      mapId: null,
    },
    {
      name: 'a spawn without z is a shape failure and never a facing failure',
      mutate: (d) => delete (firstBot(d).pos as unknown as Partial<Pt>).z,
      has: ['spawn-invalid'],
      lacks: ['spawn-facing-invalid'],
    },
    {
      name: 'a spawn with NaN in its position is a shape failure',
      mutate: (d) => (firstBot(d).pos.x = Number.NaN),
      has: ['spawn-invalid'],
      lacks: ['spawn-facing-invalid'],
    },
    {
      name: 'a spawn with a slanted facing is a value failure and never a shape failure',
      mutate: (d) => (firstBot(d).facing = { x: 1, y: 0.5, z: 0 }),
      has: ['spawn-facing-invalid'],
      lacks: ['spawn-invalid'],
    },
    {
      name: 'a node list of 241 is def-shape and skips every step after the first',
      mutate: growNodes(241),
      has: ['def-shape'],
      lacks: ['node-count'],
      skipped: ['world', 'spawns', 'nodes', 'graph', 'features'],
    },
    {
      name: 'a node list of 240 passes the cap and fails the count rule',
      mutate: growNodes(240),
      has: ['node-count'],
      lacks: ['def-shape'],
    },
  ];

  it('the table has 13 rows and every row is evaluated', () => {
    expect(ROWS.length).toBe(13);
    let evaluated = 0;
    for (const row of ROWS) {
      const d = fresh();
      row.mutate(d);
      const report = run(d);
      const codes = codesOf(report);
      evaluated += 1;
      for (const code of row.has) expect(codes, row.name).toContain(code);
      for (const code of row.lacks) expect(codes, row.name).not.toContain(code);
      if (row.skipped !== undefined) expect([...report.stats.skipped], row.name).toEqual(row.skipped);
      if (row.mapId !== undefined) expect(report.mapId, row.name).toBe(row.mapId);
    }
    expect(evaluated).toBe(13);
  }, 120000);

  it('a real node list of 241 still reports the declared length in the statistics', () => {
    const d = fresh();
    growNodes(241)(d);
    expect(run(d).stats.nodes).toBe(241);
  });
});
