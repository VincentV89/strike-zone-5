// Validator rules on small hand-built definitions: line of sight, spacing, cover, floor, boundary
// and the two-route rule (T-MP-27, T-MP-28, T-MP-29, T-MP-33, T-MP-34, T-MP-32).
//
// A small definition reaches the later steps even when it breaks the minimum counts, because only
// the blocking codes stop a step. Each test looks for one code and ignores the count codes that a
// small definition always has. Helpers stay inside this file.

import { describe, expect, it } from 'vitest';
import { DESERT_COMPOUND } from './desert-compound';
import type { MapDefinition, MapIntegrityReport, ViolationCode } from './map-types';
import { validateMap } from './validate';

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
const solid = (tag: string, b: Box, materialId = 'adobe-wall'): Solid => ({ box: b, materialId, tag });
const p = (x: number, y: number, z: number): Pt => ({ x, y, z });

interface MicroOptions {
  readonly solids?: readonly Solid[];
  readonly players?: readonly Pt[];
  readonly bots?: readonly Pt[];
  readonly nodes?: readonly Pt[];
  /** The west face of the bounds moves out by this much. */
  readonly shift?: number;
  /** Solids placed before the boundary walls (to test the lowest-index tie-break). */
  readonly early?: readonly Solid[];
}

/** A 40 m square map: floor, four boundary walls, then the given solids. */
function micro(o: MicroOptions): MapDefinition {
  const w = -20 - (o.shift ?? 0);
  const solids: Solid[] = [
    solid('floor', mk(w, -1, -20, 20, 0, 20), 'sand-ground'),
    ...(o.early ?? []),
    solid('boundary', mk(w, 0, -20, 20, 4, -19.5), 'compound-wall'),
    solid('boundary', mk(w, 0, 19.5, 20, 4, 20), 'compound-wall'),
    solid('boundary', mk(w, 0, -19.5, w + 0.5, 4, 19.5), 'compound-wall'),
    solid('boundary', mk(19.5, 0, -19.5, 20, 4, 19.5), 'compound-wall'),
    ...(o.solids ?? []),
  ];
  const used: string[] = [];
  for (const s of solids) if (!used.includes(s.materialId)) used.push(s.materialId);
  const spawn = (id: string, pos: Pt) => ({ id, pos, facing: p(0, 0, 1) });
  const base = JSON.parse(JSON.stringify(DESERT_COMPOUND)) as { lighting: unknown };
  return {
    id: 'desert-compound',
    displayName: 'Micro',
    solids,
    bounds: mk(w, -1, -20, 20, 12, 20),
    playerSpawns: (o.players ?? [p(0, 0, -10)]).map((q, i) => spawn('p' + i, q)),
    botSpawns: (o.bots ?? [p(0, 0, 10)]).map((q, i) => spawn('b' + i, q)),
    navNodes: (o.nodes ?? []).map((q, i) => ({ id: i, pos: q, region: 'r' + (i % 6) })),
    lighting: base.lighting,
    materials: used,
  } as unknown as MapDefinition;
}

const codesOf = (r: MapIntegrityReport): ViolationCode[] => r.violations.map((v) => v.code);

describe('T-MP-27: line of sight between a bot spawn and a player spawn', () => {
  const wallAt = (y0: number, y1: number): Solid => solid('wall', mk(-6, y0, -0.5, 6, y1, 0.5));

  it('a bot with an open view of the player spawn is reported', () => {
    expect(codesOf(validateMap(micro({})))).toContain('spawn-sees-player');
  });

  it('a full wall hides it at all four pairs of sample heights', () => {
    expect(codesOf(validateMap(micro({ solids: [wallAt(0, 3)] })))).not.toContain('spawn-sees-player');
  });

  it('a low wall (visible at 1.65 m) and a floating beam (visible at 0.9 m) both fail', () => {
    expect(codesOf(validateMap(micro({ solids: [wallAt(0, 1.2)] })))).toContain('spawn-sees-player');
    expect(codesOf(validateMap(micro({ solids: [wallAt(1.0, 3)] })))).toContain('spawn-sees-player');
  });

  it('a spawn inside a solid is reported as blocked', () => {
    const report = validateMap(micro({ solids: [solid('prop', mk(-1, 0, 9, 1, 2, 11))] }));
    expect(codesOf(report)).toContain('spawn-blocked');
  });
});

describe('T-MP-28: spawn spacing is a 3-D test with no tolerance', () => {
  const spaced = (second: Pt) =>
    micro({ solids: [solid('wall', mk(-6, 0, -0.5, 6, 3, 0.5))], bots: [p(5, 0, 10), second] });

  it('exactly 2.0 m passes and 1.99 m fails', () => {
    expect(codesOf(validateMap(spaced(p(7, 0, 10))))).not.toContain('spawn-too-close');
    expect(codesOf(validateMap(spaced(p(6.99, 0, 10))))).toContain('spawn-too-close');
  });

  it('a spawn 2.8 m above another passes on distance', () => {
    expect(codesOf(validateMap(spaced(p(5, 2.8, 10))))).not.toContain('spawn-too-close');
  });
});

describe('T-MP-29: two routes to the centre', () => {
  const pillar = solid('wall', mk(-2, 0, -8, 2, 3, -4));
  // A ring of nodes around a pillar: two routes with no shared edge.
  const ring: Pt[] = [p(0, 0, -12), p(-5, 0, -9), p(-5, 0, -3), p(5, 0, -9), p(5, 0, -3), p(0, 0, 0)];
  // A single line of nodes: one route.
  const line: Pt[] = [p(0, 0, -12), p(0, 0, -6), p(0, 0, 0)];

  it('a ring gives neither route-missing nor single-route', () => {
    const codes = codesOf(validateMap(micro({ solids: [pillar], nodes: ring, players: [p(0, 0, -12)] })));
    expect(codes).not.toContain('route-missing');
    expect(codes).not.toContain('single-route');
  });

  it('a line of nodes gives single-route', () => {
    const codes = codesOf(validateMap(micro({ nodes: line, players: [p(0, 0, -12)] })));
    expect(codes).not.toContain('route-missing');
    expect(codes).toContain('single-route');
  });

  it('a wall between the spawn and the centre gives route-missing', () => {
    const codes = codesOf(
      validateMap(
        micro({ solids: [solid('wall', mk(-19, 0, -9, 19, 3, -8.5))], nodes: line, players: [p(0, 0, -12)] }),
      ),
    );
    expect(codes).toContain('route-missing');
  });
});

describe('T-MP-33: floor, terrain, stairs and low props', () => {
  const mound: Solid[] = [0, 1, 2, 3].map((i) =>
    solid('terrain', mk(8 + i * 0.8, i * 0.3, 8 + i * 0.8, 14 - i * 0.8, (i + 1) * 0.3, 14 - i * 0.8), 'dune-sand'),
  );
  const stairs: Solid[] = [0, 1, 2, 3, 4, 5].map((i) =>
    solid('stairs', mk(-12, i * 0.35, -4 + i * 0.6, -10, (i + 1) * 0.35, 0), 'stone-trim'),
  );
  const low = solid('prop', mk(-8, 0, 8, -7, 0.45, 9), 'crate-wood');

  it('valid content never gives floor-missing, for every shift of the sample origin', () => {
    for (const shift of [0, 0.5, 1.0, 1.5]) {
      const codes = codesOf(validateMap(micro({ shift, solids: [...mound, ...stairs, low] })));
      expect(codes).not.toContain('floor-missing');
    }
  });

  it('a hole in the floor is still found at every shift', () => {
    for (const shift of [0, 0.5, 1.0, 1.5]) {
      const def = micro({ shift }) as unknown as { solids: Solid[] };
      def.solids[0] = solid('floor', mk(-20 - shift, -1, -20, 20, 0, 5), 'sand-ground');
      expect(codesOf(validateMap(def as unknown as MapDefinition))).toContain('floor-missing');
    }
  });

  it('a boundary solid that overlaps a lower-index wall gives no boundary-gap', () => {
    const early = solid('wall', mk(-20, 0, -20, -19.5, 3, 20));
    expect(codesOf(validateMap(micro({ early: [early] })))).not.toContain('boundary-gap');
  });
});

describe('T-MP-34: the cover test', () => {
  const crateOnPlatform: Solid[] = [
    solid('platform', mk(-3, 0, 12, 3, 2.8, 18), 'stone-trim'),
    solid('cover', mk(-1, 2.8, 14, 1, 4.0, 16), 'crate-wood'),
  ];

  it('a 1.2 m crate on a 2.8 m platform, a floating box and a 0.4 m column are mis-tagged', () => {
    expect(codesOf(validateMap(micro({ solids: crateOnPlatform })))).toContain('cover-mistag');
    const floating = solid('cover', mk(5, 1, 5, 6, 3, 6), 'crate-wood');
    expect(codesOf(validateMap(micro({ solids: [floating] })))).toContain('cover-mistag');
    const column = solid('cover', mk(8, 0, 8, 8.4, 2.5, 8.4), 'crate-wood');
    expect(codesOf(validateMap(micro({ solids: [column] })))).toContain('cover-mistag');
  });

  it('a 1.8 m by 0.5 m box on the floor passes and counts, nine give cover-count, ten do not', () => {
    const covers = (n: number): Solid[] =>
      Array.from({ length: n }, (_, i) =>
        solid('cover', mk(-18 + i * 2, 0, -17, -17.5 + i * 2, 1.8, -15.2), 'crate-wood'),
      );
    const nine = validateMap(micro({ solids: covers(9) }));
    expect(nine.stats.coverSolids).toBe(9);
    expect(codesOf(nine)).toContain('cover-count');
    expect(codesOf(nine)).not.toContain('cover-mistag');
    const ten = validateMap(micro({ solids: covers(10) }));
    expect(ten.stats.coverSolids).toBe(10);
    expect(codesOf(ten)).not.toContain('cover-count');
  });
});
