// Builders and the typed freeze (T-MP-66, T-MP-67, T-MP-85, SDD-MP-8, SDD-MP-13).

import { describe, expect, it } from 'vitest';
import {
  block,
  box,
  building,
  finalizeNodes,
  freezeDefinition,
  materialsOf,
  nodeSeed,
  pt,
  round3,
  solid,
  spawn,
  staircase,
  terrainMound,
  wallRun,
} from './builders';
import { DESERT_COMPOUND } from './desert-compound';
import { MAP_LIMITS } from './map-config';
import { MATERIAL_IDS } from './map-types';
import type { MapDefinition } from './map-types';
import { validateMap } from './validate';

const HOSTILE_NUMBERS: readonly unknown[] = [
  Number.NaN,
  Infinity,
  -Infinity,
  -1,
  0,
  1e9,
  1e308,
  '7',
  null,
  undefined,
  {},
  [],
];
const num = (v: unknown): number => v as number;

describe('builders output', () => {
  it('solid and block make frozen, positioned solids', () => {
    const s = solid('wall', 'adobe-wall', 0, 0, 0, 1, 2, 3);
    expect(s.box).toEqual({ min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 2, z: 3 } });
    expect(Object.isFrozen(s) && Object.isFrozen(s.box) && Object.isFrozen(s.box.min)).toBe(true);
    const b = block('cover', 'crate-wood', 10, 1, 20, 2, 3, 4);
    expect(b.box).toEqual({ min: { x: 9, y: 1, z: 18 }, max: { x: 11, y: 4, z: 22 } });
    expect(box(0, 0, 0, 1, 1, 1).max).toEqual(pt(1, 1, 1));
  });

  it('wallRun leaves gaps at the given ranges and pieces keep the thickness', () => {
    const pieces = wallRun('wall', 'adobe-wall', 'x', 5, 0.5, 0, 20, 0, 3, [
      [4, 6],
      [10, 12],
    ]);
    expect(pieces.map((s) => [s.box.min.x, s.box.max.x])).toEqual([
      [0, 4],
      [6, 10],
      [12, 20],
    ]);
    expect(pieces.every((s) => s.box.min.z === 5 && s.box.max.z === 5.5)).toBe(true);
    const along = wallRun('wall', 'adobe-wall', 'z', 1, 0.5, 0, 10, 0, 3, []);
    expect(along.length).toBe(1);
    expect(along[0]?.box).toEqual({ min: { x: 1, y: 0, z: 0 }, max: { x: 1.5, y: 3, z: 10 } });
  });

  it('staircase stacks layers one riser thick, each top one tread, with exact heights', () => {
    const layers = staircase('stone-trim', 'z', 1, 0, 2, -8, 0, 8, 0.35);
    expect(layers.length).toBe(8);
    expect(layers.map((l) => l.box.max.y)).toEqual([0.35, 0.7, 1.05, 1.4, 1.75, 2.1, 2.45, 2.8]);
    expect(layers.every((l) => l.box.max.y - l.box.min.y <= 0.35 + 1e-9)).toBe(true);
    expect(layers[7]?.box.min.z).toBe(-1);
    expect(layers.every((l) => l.tag === 'stairs' && l.box.max.z === 0)).toBe(true);
    const down = staircase('stone-trim', 'x', -1, 0, 2, 0, 4, 4, 0.3);
    expect(down.map((l) => l.box.max.x)).toEqual([4, 3, 2, 1]);
  });

  it('terrainMound narrows each layer and stays within 0.3 m layers', () => {
    const layers = terrainMound('dune-sand', 0, 0, 4, 3, 3, 0.3, 0.8);
    expect(layers.map((l) => l.box.max.y)).toEqual([0.3, 0.6, 0.9]);
    expect(layers.map((l) => l.box.max.x)).toEqual([4, 3.2, 2.4]);
    expect(layers.every((l) => l.tag === 'terrain')).toBe(true);
  });

  it('building makes four walls, a door gap in the chosen wall and a roof', () => {
    const parts = building('adobe-wall', 'adobe-roof', 0, 0, 10, 8, 3.4, 0.5, 's', 4, 6);
    expect(parts.filter((s) => s.tag === 'wall').length).toBe(5);
    const roof = parts.filter((s) => s.tag === 'roof');
    expect(roof.length).toBe(1);
    expect(roof[0]?.box.min.y).toBe(3.4);
    const south = parts.filter((s) => s.tag === 'wall' && s.box.max.z === 0.5);
    expect(south.map((s) => [s.box.min.x, s.box.max.x])).toEqual([
      [0, 4],
      [6, 10],
    ]);
  });

  it('finalizeNodes assigns id = index and spawn makes a horizontal unit facing', () => {
    const nodes = finalizeNodes([nodeSeed('a', 0, 0, 0), nodeSeed('b', 1, 0, 1)]);
    expect(nodes.map((n) => n.id)).toEqual([0, 1]);
    expect(Object.isFrozen(nodes)).toBe(true);
    const s = spawn('s', 0, 0, 0, 3, 4);
    expect(s.facing.y).toBe(0);
    expect(Math.abs(Math.hypot(s.facing.x, s.facing.z) - 1)).toBeLessThan(1e-12);
    expect(spawn('t', 1, 0, 1, 1, 1).facing).toEqual({ x: 0, y: 0, z: 1 });
  });

  it('materialsOf lists each used id once, in vocabulary order', () => {
    const list = materialsOf([
      solid('wall', 'crate-wood', 0, 0, 0, 1, 1, 1),
      solid('wall', 'sand-ground', 0, 0, 0, 1, 1, 1),
      solid('wall', 'crate-wood', 0, 0, 0, 1, 1, 1),
    ]);
    expect(list).toEqual(['sand-ground', 'crate-wood']);
    expect(list.every((m) => MATERIAL_IDS.includes(m))).toBe(true);
  });

  it('round3 keeps authored heights exact', () => {
    expect(round3(7 * 0.35)).toBe(2.45);
    expect(round3(8 * 0.35)).toBe(2.8);
  });
});

describe('T-MP-85: builders are total', () => {
  it('no hostile numeric argument throws, hangs or exceeds 240 items', () => {
    let evaluated = 0;
    for (const v of HOSTILE_NUMBERS) {
      const n = num(v);
      const results = [
        wallRun('wall', 'adobe-wall', 'x', n, n, n, n, n, n, [[n, n]]),
        staircase('stone-trim', 'z', 1, n, n, n, n, n, n),
        staircase('stone-trim', 'x', -1, n, n, n, n, n, n),
        terrainMound('dune-sand', n, n, n, n, n, n, n),
        building('adobe-wall', 'adobe-roof', n, n, n, n, n, n, 's', n, n),
        [block('cover', 'crate-wood', n, n, n, n, n, n), solid('wall', 'adobe-wall', n, n, n, n, n, n)],
      ];
      for (const list of results) {
        evaluated += 1;
        expect(list.length).toBeLessThanOrEqual(MAP_LIMITS.MAX_BUILDER_ITEMS);
      }
      expect(spawn('a', n, n, n, n, n).facing.y).toBe(0);
      expect(finalizeNodes([nodeSeed('a', n, n, n)]).length).toBe(1);
    }
    expect(evaluated).toBe(HOSTILE_NUMBERS.length * 6);
  });

  it('a count of 1e9 gives at most 240 layers and the definition built from it is validated, not thrown', () => {
    const layers = staircase('stone-trim', 'z', 1, 0, 1, 0, 10, 1e9, 0.1);
    expect(layers.length).toBe(MAP_LIMITS.MAX_BUILDER_ITEMS);
    const def = { ...DESERT_COMPOUND, solids: [...layers] } as unknown as MapDefinition;
    expect(Array.isArray(validateMap(def).violations)).toBe(true);
  });
});

describe('T-MP-66 and T-MP-67: freeze', () => {
  /** Iterative walk over own keys. Test code may use Object.keys. */
  function walk(root: unknown): { visited: number; unfrozen: number } {
    const stack: unknown[] = [root];
    const seen: unknown[] = [];
    let unfrozen = 0;
    while (stack.length > 0) {
      const item = stack.pop();
      if (typeof item !== 'object' || item === null || seen.includes(item)) continue;
      seen.push(item);
      if (!Object.isFrozen(item)) unfrozen += 1;
      for (const key of Object.keys(item)) stack.push((item as Record<string, unknown>)[key]);
    }
    return { visited: seen.length, unfrozen };
  }

  it('every object inside the shipped map is frozen, and the walk visited them all', () => {
    const r = walk(DESERT_COMPOUND);
    // Four objects per solid (box, min, max, solid) and two per node, at the least.
    expect(r.visited).toBeGreaterThanOrEqual(4 * DESERT_COMPOUND.solids.length + 2 * DESERT_COMPOUND.navNodes.length);
    expect(r.unfrozen).toBe(0);
    expect(() => {
      (DESERT_COMPOUND.solids[0] as { tag: string }).tag = 'prop';
    }).toThrow();
  });

  it('a box object shared by two solids is frozen twice without effect, and freezing twice is a no-op', () => {
    const shared = { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } };
    const plain = {
      id: 'desert-compound',
      displayName: 'X',
      solids: [
        { box: shared, materialId: 'sand-ground', tag: 'floor' },
        { box: shared, materialId: 'sand-ground', tag: 'floor' },
      ],
      bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } },
      playerSpawns: [{ id: 'p', pos: { x: 0, y: 0, z: 0 }, facing: { x: 0, y: 0, z: 1 } }],
      botSpawns: [],
      navNodes: [{ id: 0, pos: { x: 0, y: 0, z: 0 }, region: 'r' }],
      landmarks: [
        { kind: 'courtyard', id: 'c', box: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } } },
      ],
      lighting: {
        sunDirection: { x: 0, y: -1, z: 0 },
        sunIntensity: 1,
        sunColor: 0,
        ambientIntensity: 1,
        skyColor: 0,
        groundColor: 0,
        backgroundColor: 0,
        fog: { color: 0, near: 0, far: 1 },
      },
      materials: ['sand-ground'],
    } as unknown as MapDefinition;
    const once = freezeDefinition(plain);
    const twice = freezeDefinition(once);
    expect(twice).toBe(once);
    expect(walk(once).unfrozen).toBe(0);
  });
});
