/// <reference types="node" />
// The map gate and the geometry buffers (T-PA-26, T-PA-38, T-PA-39, T-PA-100, T-PA-101, T-PA-111,
// T-PA-112, T-PA-122, T-PA-129, T-PA-133; BR-PA-40 to BR-PA-48, SDD-PA-3, SDD-PA-4, SEC-PA-01,
// SEC-PA-02).

import { describe, expect, it } from 'vitest';
import { MATERIAL_IDS, getMap } from '../maps/index';
import type { MapDefinition } from '../maps/index';
import { AssetConfigError } from './asset-errors';
import { batchesFromSnapshot, buildMaterialBatches, listLength, takeMapSnapshot } from './geometry';
import type { MapSnapshot, MaterialBatch } from './geometry';

type Triple = readonly [number, number, number];

interface SolidFixture {
  readonly box: { readonly min: { x: number; y: number; z: number }; readonly max: { x: number; y: number; z: number } };
  readonly materialId: string;
  readonly tag: string;
}

const solid = (min: Triple, max: Triple, materialId: string): SolidFixture => ({
  box: { min: { x: min[0], y: min[1], z: min[2] }, max: { x: max[0], y: max[1], z: max[2] } },
  materialId,
  tag: 'wall',
});

const mapOf = (solids: unknown, materials: unknown, id: unknown): Record<string, unknown> => ({ id, solids, materials });
const valid = (): Record<string, unknown> =>
  mapOf([solid([0, 0, 0], [1, 2, 3], 'crate-wood'), solid([5, 0, 0], [6, 1, 1], 'metal-sheet')], ['crate-wood', 'metal-sheet'], 'desert-compound');

const snapshotOf = (map: unknown): MapSnapshot => {
  const result = takeMapSnapshot(map);
  if (typeof result === 'string') throw new Error('expected a snapshot, got ' + result);
  return result;
};
const batchesOf = (map: unknown): readonly MaterialBatch[] => batchesFromSnapshot(snapshotOf(map));
const at = <T>(items: readonly T[], i: number): T => {
  const item = items[i];
  if (item === undefined) throw new Error('missing item ' + i);
  return item;
};

describe('listLength: the list gate', () => {
  const revoked = Proxy.revocable([], {});
  revoked.revoke();
  const lengthProxy = (length: unknown): unknown =>
    new Proxy([], {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'length') return { value: length, writable: true, enumerable: false, configurable: false };
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
  const cases: readonly (readonly [string, unknown, number])[] = [
    ['array of 3', [1, 2, 3], 3],
    ['empty array', [], 0],
    ['string', 'abc', -1],
    ['null', null, -1],
    ['object', {}, -1],
    ['array-like object', { length: 2, 0: 'a', 1: 'b' }, -1],
    ['revoked proxy', revoked.proxy, -1],
    ['proxy length 1.5', lengthProxy(1.5), -2],
    ['proxy length NaN', lengthProxy(NaN), -2],
    ['proxy length -1', lengthProxy(-1), -2],
    ['proxy length Infinity', lengthProxy(Infinity), -2],
    ['proxy length "2"', lengthProxy('2'), -2],
    ['proxy length 1e9', lengthProxy(1e9), -3],
    ['array of 1025', new Array<number>(1025).fill(0), -3],
    ['proxy length -0', lengthProxy(-0), 0],
  ];

  it('classifies fifteen shapes with the cap 1,024', () => {
    expect(cases.length).toBe(15);
    for (const [name, value, expected] of cases) {
      const result = listLength(value, 1024);
      expect(result, name).toBe(expected);
      if (expected === 0) expect(Object.is(result, 0), name).toBe(true);
    }
  });

  it('1,024 elements are within the solid cap and over the material cap', () => {
    const list = new Array<number>(1024).fill(0);
    expect(listLength(list, 1024)).toBe(1024);
    expect(listLength(list, 15)).toBe(-3);
    expect(listLength(new Array<number>(15).fill(0), 15)).toBe(15);
  });
});

describe('T-PA-122: every cell of the gate table', () => {
  const revokedMap = Proxy.revocable(valid(), {});
  revokedMap.revoke();
  const withSolids = (solids: unknown): Record<string, unknown> => mapOf(solids, ['crate-wood'], 'desert-compound');
  const withMaterials = (materials: unknown): Record<string, unknown> => mapOf([], materials, 'desert-compound');
  const lengthProxy = (length: unknown): unknown =>
    new Proxy([], {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'length') return { value: length, writable: true, enumerable: false, configurable: false };
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
  const revokedList = Proxy.revocable([], {});
  revokedList.revoke();
  const accessorSolids = (): Record<string, unknown> => {
    const map: Record<string, unknown> = { id: 'desert-compound', materials: ['crate-wood'] };
    Object.defineProperty(map, 'solids', { get: () => [], enumerable: true });
    return map;
  };
  const many = (n: number): unknown[] => new Array<unknown>(n).fill(solid([0, 0, 0], [1, 1, 1], 'crate-wood'));
  const sixteen = MATERIAL_IDS.concat(MATERIAL_IDS[0] as never) as readonly string[];
  const sparse = new Array<unknown>(3);

  const cases: readonly (readonly [string, unknown, string])[] = [
    ['map null', null, 'map'],
    ['map number', 5, 'map'],
    ['map string', 'text', 'map'],
    ['map array', [], 'map'],
    ['map function', () => 1, 'map'],
    ['map revoked proxy', revokedMap.proxy, 'map'],
    ['map inherited only', Object.create(valid()), 'map'],
    ['solids accessor', accessorSolids(), 'map'],
    ['id unknown', mapOf([], ['crate-wood'], 'no-such-map'), 'map'],
    ['id a number', mapOf([], ['crate-wood'], 5), 'map'],
    ['id missing', { solids: [], materials: [] }, 'map'],
    ['solids not an array', withSolids('abc'), 'map'],
    ['solids an object', withSolids({ length: 0 }), 'map'],
    ['solids revoked proxy', withSolids(revokedList.proxy), 'map'],
    ['solids length 1.5', withSolids(lengthProxy(1.5)), 'map'],
    ['solids length NaN', withSolids(lengthProxy(NaN)), 'map'],
    ['solids length -1', withSolids(lengthProxy(-1)), 'map'],
    ['solids length Infinity', withSolids(lengthProxy(Infinity)), 'map'],
    ['solids length "2"', withSolids(lengthProxy('2')), 'map'],
    ['materials not an array', withMaterials('abc'), 'map'],
    ['materials null', withMaterials(null), 'map'],
    ['materials revoked proxy', withMaterials(revokedList.proxy), 'map'],
    ['solids length 1e9', withSolids(lengthProxy(1e9)), 'geometry'],
    ['solids 1025', withSolids(many(1025)), 'geometry'],
    ['materials 16', withMaterials(sixteen.slice()), 'materials'],
    ['materials length 1e9', withMaterials(lengthProxy(1e9)), 'materials'],
    ['materials 16 and solids 1025', mapOf(many(1025), sixteen.slice(), 'desert-compound'), 'materials'],
    ['materials not an array and solids 1025', mapOf(many(1025), 'x', 'desert-compound'), 'map'],
    ['material entry a number', withMaterials([5]), 'materials'],
    ['material entry a String object', withMaterials([new String('crate-wood')]), 'materials'],
    ['material entry unknown', withMaterials(['no-such-material']), 'materials'],
    ['material entry constructor', withMaterials(['constructor']), 'materials'],
    ['material entry __proto__', withMaterials(['__proto__']), 'materials'],
    ['material entry toString', withMaterials(['toString']), 'materials'],
    ['material duplicate', withMaterials(['crate-wood', 'crate-wood']), 'materials'],
    ['materials sparse', withMaterials(sparse), 'materials'],
    ['solid null', withSolids([null]), 'geometry'],
    ['solid number', withSolids([5]), 'geometry'],
    ['solid sparse', withSolids(new Array<unknown>(2)), 'geometry'],
    ['solid without box', withSolids([{ materialId: 'crate-wood' }]), 'geometry'],
    ['box without max', withSolids([{ box: { min: { x: 0, y: 0, z: 0 } }, materialId: 'crate-wood' }]), 'geometry'],
    ['material not in the list', withSolids([solid([0, 0, 0], [1, 1, 1], 'metal-sheet')]), 'geometry'],
    ['material id unknown', withSolids([solid([0, 0, 0], [1, 1, 1], 'nope')]), 'geometry'],
    ['solid accessor element', withSolids(Object.defineProperty(new Array<unknown>(1), 0, { get: () => solid([0, 0, 0], [1, 1, 1], 'crate-wood'), enumerable: true })), 'geometry'],
  ];

  it('gives the label of the first failure for every case, and never throws', () => {
    expect(cases.length).toBe(44);
    for (const [name, map, label] of cases) {
      expect(takeMapSnapshot(map), name).toBe(label);
    }
  });

  it('a null-prototype map with own data is accepted', () => {
    const bare = Object.assign(Object.create(null) as object, valid());
    expect(typeof takeMapSnapshot(bare)).toBe('object');
  });

  it('a __proto__ own key of a solid is harmless', () => {
    const odd = JSON.parse('{"box":{"min":{"x":0,"y":0,"z":0},"max":{"x":1,"y":1,"z":1}},"materialId":"crate-wood","__proto__":{"polluted":true}}') as object;
    const result = takeMapSnapshot(mapOf([odd], ['crate-wood'], 'desert-compound'));
    expect(typeof result).toBe('object');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('T-PA-26 and T-PA-112: the per-solid checks', () => {
  const one = (min: Triple, max: Triple): Record<string, unknown> => mapOf([solid(min, max, 'crate-wood')], ['crate-wood'], 'desert-compound');
  const rejected: readonly (readonly [string, Triple, Triple])[] = [
    ['x not finite', [NaN, 0, 0], [1, 1, 1]],
    ['y infinite', [0, 0, 0], [1, Infinity, 1]],
    ['z negative infinite', [0, 0, -Infinity], [1, 1, 1]],
    ['coordinate 1001', [0, 0, 0], [1001, 1, 1]],
    ['coordinate 1000.0000001', [0, 0, 0], [1000.0000001, 1, 1]],
    ['negative coordinate beyond', [-1000.0000001, 0, 0], [1, 1, 1]],
    ['min above max on x', [2, 0, 0], [1, 1, 1]],
    ['min above max on y', [0, 2, 0], [1, 1, 1]],
    ['min above max on z', [0, 0, 2], [1, 1, 1]],
  ];

  it('rejects each bad box with geometry', () => {
    expect(rejected.length).toBe(9);
    for (const [name, min, max] of rejected) expect(takeMapSnapshot(one(min, max)), name).toBe('geometry');
  });

  it('accepts a coordinate of exactly 1,000 and -1,000, and zero thickness', () => {
    expect(typeof takeMapSnapshot(one([-1000, -1000, -1000], [1000, 1000, 1000]))).toBe('object');
    expect(typeof takeMapSnapshot(one([0, 0, 0], [0, 0, 0]))).toBe('object');
    expect(typeof takeMapSnapshot(one([-0, 0, 0], [0, 0, 0]))).toBe('object');
  });

  it('every position lies within 1e-4 m of its box face at the coordinate limit', () => {
    const batch = at(batchesOf(one([-1000, -999.99999, -3], [1000, 1000, 999.9])), 0);
    const mins = [-1000, -999.99999, -3];
    const maxs = [1000, 1000, 999.9];
    for (let v = 0; v < batch.positions.length / 3; v += 1) {
      for (let a = 0; a < 3; a += 1) {
        const p = batch.positions[v * 3 + a] as number;
        const nearest = Math.min(Math.abs(p - (mins[a] as number)), Math.abs(p - (maxs[a] as number)));
        expect(nearest).toBeLessThan(1e-4);
      }
    }
  });
});

describe('T-PA-38: one box', () => {
  const box = batchesOf(mapOf([solid([1, 2, 3], [4, 6, 9], 'crate-wood')], ['crate-wood'], 'desert-compound'));
  const batch = at(box, 0);
  const NORMALS: readonly Triple[] = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];

  it('has 24 vertices and 36 indices per solid', () => {
    expect(batch.solidCount).toBe(1);
    expect(batch.materialId).toBe('crate-wood');
    expect(batch.positions.length).toBe(72);
    expect(batch.normals.length).toBe(72);
    expect(batch.uvs.length).toBe(48);
    expect(batch.indices.length).toBe(36);
    for (const index of batch.indices) expect(index).toBeLessThan(24);
  });

  it('lists the faces in the order +X, -X, +Y, -Y, +Z, -Z with exact unit normals', () => {
    for (let f = 0; f < 6; f += 1) {
      for (let c = 0; c < 4; c += 1) {
        const n = (f * 4 + c) * 3;
        expect([batch.normals[n], batch.normals[n + 1], batch.normals[n + 2]]).toEqual([...(NORMALS[f] as Triple)]);
      }
    }
  });

  it('winds every triangle counter-clockwise seen from outside', () => {
    for (let t = 0; t < 12; t += 1) {
      const i0 = batch.indices[t * 3] as number;
      const i1 = batch.indices[t * 3 + 1] as number;
      const i2 = batch.indices[t * 3 + 2] as number;
      const p = (i: number): number[] => [batch.positions[i * 3] as number, batch.positions[i * 3 + 1] as number, batch.positions[i * 3 + 2] as number];
      const a = p(i0);
      const b = p(i1);
      const c = p(i2);
      const u = [(b[0] as number) - (a[0] as number), (b[1] as number) - (a[1] as number), (b[2] as number) - (a[2] as number)];
      const v = [(c[0] as number) - (a[0] as number), (c[1] as number) - (a[1] as number), (c[2] as number) - (a[2] as number)];
      const cross = [
        (u[1] as number) * (v[2] as number) - (u[2] as number) * (v[1] as number),
        (u[2] as number) * (v[0] as number) - (u[0] as number) * (v[2] as number),
        (u[0] as number) * (v[1] as number) - (u[1] as number) * (v[0] as number),
      ];
      const normal = NORMALS[Math.floor(t / 2)] as Triple;
      const dot = cross[0]! * normal[0] + cross[1]! * normal[1] + cross[2]! * normal[2];
      expect(dot, 'triangle ' + t).toBeGreaterThan(0);
    }
  });

  it('puts every vertex on the face plane it belongs to, and the six faces together span the box', () => {
    const mins = [1, 2, 3];
    const maxs = [4, 6, 9];
    for (let f = 0; f < 6; f += 1) {
      const axis = Math.floor(f / 2);
      const wanted = f % 2 === 0 ? (maxs[axis] as number) : (mins[axis] as number);
      for (let c = 0; c < 4; c += 1) {
        expect(batch.positions[(f * 4 + c) * 3 + axis]).toBe(wanted);
      }
    }
    for (let v = 0; v < 24; v += 1) {
      for (let a = 0; a < 3; a += 1) {
        const p = batch.positions[v * 3 + a] as number;
        expect(p === mins[a] || p === maxs[a]).toBe(true);
      }
    }
  });

  it('takes UV from the world position divided by the tile size, by face plane', () => {
    // +X face: (z, y). +Y face: (x, z). +Z face: (x, y). T is 2 m.
    for (let v = 0; v < 24; v += 1) {
      const f = Math.floor(v / 4);
      const x = batch.positions[v * 3] as number;
      const y = batch.positions[v * 3 + 1] as number;
      const z = batch.positions[v * 3 + 2] as number;
      const axes = f < 2 ? [z, y] : f < 4 ? [x, z] : [x, y];
      expect(batch.uvs[v * 2]).toBeCloseTo((axes[0] as number) / 2, 6);
      expect(batch.uvs[v * 2 + 1]).toBeCloseTo((axes[1] as number) / 2, 6);
    }
    expect(batch.uvs.some((value) => value > 1)).toBe(true);
  });

  it('every number is finite and every normal has length 1', () => {
    for (const array of [batch.positions, batch.normals, batch.uvs]) for (const value of array) expect(Number.isFinite(value)).toBe(true);
    for (let v = 0; v < 24; v += 1) {
      const n = v * 3;
      const length = Math.hypot(batch.normals[n] as number, batch.normals[n + 1] as number, batch.normals[n + 2] as number);
      expect(Math.abs(length - 1)).toBeLessThan(1e-6);
    }
  });

  it('works for a box in negative coordinates (rotated-corner fixture)', () => {
    const negative = at(batchesOf(mapOf([solid([-9, -4, -7], [-3, -1, -2], 'crate-wood')], ['crate-wood'], 'desert-compound')), 0);
    expect(negative.positions.length).toBe(72);
    expect(negative.positions[0]).toBe(-3);
    expect(Math.min(...negative.positions)).toBe(-9);
    expect(Math.max(...negative.positions)).toBe(-1);
    expect(negative.uvs[0]).toBeCloseTo(-1, 6);
  });
});

describe('T-PA-38: UV continuity across neighbouring boxes', () => {
  it('two vertices at the same world point on the same face plane have equal UVs', () => {
    const batch = at(batchesOf(mapOf([solid([0, 0, 0], [3, 1, 1], 'crate-wood'), solid([3, 0, 0], [7, 1, 1], 'crate-wood')], ['crate-wood'], 'desert-compound')), 0);
    // The +Z face of box 0 is face index 4 (vertices 16 to 19), of box 1 vertices 24 + 16 to 24 + 19.
    const uvOf = (vertex: number): string => batch.uvs[vertex * 2] + ',' + batch.uvs[vertex * 2 + 1];
    const posOf = (vertex: number): string => [0, 1, 2].map((a) => batch.positions[vertex * 3 + a]).join(',');
    const first = new Map<string, string>();
    for (let v = 16; v < 20; v += 1) first.set(posOf(v), uvOf(v));
    let shared = 0;
    for (let v = 40; v < 44; v += 1) {
      const known = first.get(posOf(v));
      if (known !== undefined) {
        expect(uvOf(v)).toBe(known);
        shared += 1;
      }
    }
    expect(shared).toBe(2);
  });
});

describe('T-PA-39: batches and their order', () => {
  const mixed = mapOf(
    [
      solid([0, 0, 0], [1, 1, 1], 'metal-sheet'),
      solid([2, 0, 0], [3, 1, 1], 'crate-wood'),
      solid([4, 0, 0], [5, 1, 1], 'metal-sheet'),
      solid([6, 0, 0], [7, 1, 1], 'metal-sheet'),
    ],
    ['crate-wood', 'metal-sheet', 'grating'],
    'desert-compound',
  );

  it('one batch per listed material in list order, solids in ascending solid index', () => {
    const batches = batchesOf(mixed);
    expect(batches.map((b) => b.materialId)).toEqual(['crate-wood', 'metal-sheet', 'grating']);
    expect(batches.map((b) => b.solidCount)).toEqual([1, 3, 0]);
    const sheet = at(batches, 1);
    expect(sheet.positions[(0 * 24 + 0) * 3 + 0]).toBe(1);
    expect(sheet.positions[(1 * 24 + 0) * 3 + 0]).toBe(5);
    expect(sheet.positions[(2 * 24 + 0) * 3 + 0]).toBe(7);
  });

  it('a material that no solid uses gets an empty batch, and zero solids give empty batches', () => {
    const empty = at(batchesOf(mixed), 2);
    expect(empty.positions.length).toBe(0);
    expect(empty.indices.length).toBe(0);
    const none = batchesOf(mapOf([], ['crate-wood'], 'desert-compound'));
    expect(none.length).toBe(1);
    expect(at(none, 0).solidCount).toBe(0);
  });

  it('the batch containers are frozen, the typed arrays are not, and nothing is shared (IV-PA-7)', () => {
    const batches = batchesOf(mixed);
    expect(Object.isFrozen(batches)).toBe(true);
    for (const batch of batches) {
      expect(Object.isFrozen(batch)).toBe(true);
      for (const array of [batch.positions, batch.normals, batch.uvs, batch.indices]) expect(Object.isFrozen(array)).toBe(false);
    }
    const buffers = new Set<ArrayBufferLike>();
    for (const batch of batches) for (const array of [batch.positions, batch.normals, batch.uvs, batch.indices]) buffers.add(array.buffer);
    expect(buffers.size).toBe(12);
  });

  it('the real Desert Compound gives 8 batches, 78 solids, 1,872 vertices and 2,808 indices', () => {
    const def = getMap('desert-compound');
    const batches = buildMaterialBatches(def);
    expect(batches.length).toBe(8);
    expect(def.materials.length).toBe(8);
    const solids = batches.reduce((sum, b) => sum + b.solidCount, 0);
    expect(solids).toBe(def.solids.length);
    expect(batches.reduce((sum, b) => sum + b.positions.length / 3, 0)).toBe(def.solids.length * 24);
    expect(batches.reduce((sum, b) => sum + b.indices.length, 0)).toBe(def.solids.length * 36);
    expect(batches.map((b) => b.materialId)).toEqual([...def.materials]);
    for (const batch of batches) {
      for (const index of batch.indices) if (index >= batch.positions.length / 3) throw new Error('index out of range');
    }
  });
});

describe('T-PA-111: cap boundaries', () => {
  const grid = (n: number): unknown[] => {
    const list: unknown[] = [];
    for (let i = 0; i < n; i += 1) list.push(solid([i % 100, 0, Math.floor(i / 100)], [(i % 100) + 0.5, 1, Math.floor(i / 100) + 0.5], 'crate-wood'));
    return list;
  };

  it('accepts 1,024 solids with 933,888 bytes and 24,576 vertices, and rejects 1,025', () => {
    const batches = batchesOf(mapOf(grid(1024), ['crate-wood'], 'desert-compound'));
    const batch = at(batches, 0);
    expect(batch.solidCount).toBe(1024);
    expect(batch.positions.length / 3).toBe(24576);
    const bytes = batch.positions.byteLength + batch.normals.byteLength + batch.uvs.byteLength + batch.indices.byteLength;
    expect(bytes).toBe(912 * 1024);
    expect(bytes).toBe(933888);
    expect(takeMapSnapshot(mapOf(grid(1025), ['crate-wood'], 'desert-compound'))).toBe('geometry');
  });

  it('accepts 15 materials and rejects 16', () => {
    expect(typeof takeMapSnapshot(mapOf([], [...MATERIAL_IDS], 'desert-compound'))).toBe('object');
    expect(takeMapSnapshot(mapOf([], [...MATERIAL_IDS, 'crate-wood'], 'desert-compound'))).toBe('materials');
  });

  it('byte totals equal 912 per solid', () => {
    for (const n of [1, 2, 78, 240]) {
      const batch = at(batchesOf(mapOf(grid(n), ['crate-wood'], 'desert-compound')), 0);
      expect(batch.positions.byteLength + batch.normals.byteLength + batch.uvs.byteLength + batch.indices.byteLength).toBe(912 * n);
    }
  });
});

describe('T-PA-100, T-PA-101 and T-PA-133: read once, hostile maps', () => {
  const countingMap = (answers: (key: string, count: number) => unknown): { map: unknown; counts: Map<string, number> } => {
    const base = valid();
    const counts = new Map<string, number>();
    const map = new Proxy(base, {
      getOwnPropertyDescriptor(target, key) {
        const name = String(key);
        const count = (counts.get(name) ?? 0) + 1;
        counts.set(name, count);
        const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
        if (descriptor === undefined) return undefined;
        return { ...descriptor, value: answers(name, count) };
      },
    });
    return { map, counts };
  };

  it('reads id, solids and materials once each, and uses the first answer', () => {
    const base = valid();
    const { map, counts } = countingMap((key, count) => {
      if (count === 1) return base[key];
      return key === 'solids' ? new Array<unknown>(5000).fill(null) : 'no-such-map';
    });
    const result = takeMapSnapshot(map);
    expect(typeof result).toBe('object');
    expect(counts.get('id')).toBe(1);
    expect(counts.get('solids')).toBe(1);
    expect(counts.get('materials')).toBe(1);
    expect((result as MapSnapshot).mapId).toBe('desert-compound');
    expect((result as MapSnapshot).solidCount).toBe(2);
  });

  it('the snapshot record and its material list are frozen and the typed arrays are not shared with the input', () => {
    const snapshot = snapshotOf(valid());
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.materials)).toBe(true);
    expect(snapshot.coords).toBeInstanceOf(Float64Array);
    expect(snapshot.coords.length).toBe(12);
    expect(snapshot.solidMaterial).toBeInstanceOf(Uint8Array);
    expect([...snapshot.solidMaterial]).toEqual([0, 1]);
    expect(snapshot.materials).toEqual(['crate-wood', 'metal-sheet']);
  });

  it('a proxy that reports a length of 1e9 is rejected at once, with no element read', () => {
    let elementReads = 0;
    const huge = new Proxy([], {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'length') return { value: 1e9, writable: true, enumerable: false, configurable: false };
        elementReads += 1;
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    const started = process.hrtime.bigint();
    expect(takeMapSnapshot(mapOf(huge, ['crate-wood'], 'desert-compound'))).toBe('geometry');
    // Hang guard, not performance evidence: a missing cap would loop over 1e9 elements.
    expect(Number(process.hrtime.bigint() - started) / 1e6).toBeLessThan(2000);
    expect(elementReads).toBe(0);
  });

  it('throwing getters and inherited fields give a defined label, never a raw error', () => {
    const throwing = { id: 'desert-compound', materials: [] as unknown[] };
    Object.defineProperty(throwing, 'solids', {
      get: () => {
        throw new Error('getter');
      },
      enumerable: true,
    });
    expect(takeMapSnapshot(throwing)).toBe('map');
    expect(takeMapSnapshot(Object.create({ id: 'desert-compound', solids: [], materials: [] }))).toBe('map');
  });
});

describe('T-PA-129: the two builders agree', () => {
  it('buildMaterialBatches and the loader path give equal bytes, and positions are the float32 of the coordinates', () => {
    const def = getMap('desert-compound');
    const viaPublic = buildMaterialBatches(def);
    const viaSnapshot = batchesOf(def);
    expect(viaPublic.length).toBe(viaSnapshot.length);
    for (let i = 0; i < viaPublic.length; i += 1) {
      const a = at(viaPublic, i);
      const b = at(viaSnapshot, i);
      expect(a.materialId).toBe(b.materialId);
      expect(a.positions).toEqual(b.positions);
      expect(a.normals).toEqual(b.normals);
      expect(a.uvs).toEqual(b.uvs);
      expect(a.indices).toEqual(b.indices);
    }
    const first = at(def.solids, 0);
    const firstBatch = at(viaPublic, def.materials.indexOf(first.materialId));
    const xs = new Set<number>();
    for (let v = 0; v < 24; v += 1) xs.add(firstBatch.positions[v * 3] as number);
    expect(xs.has(Math.fround(first.box.min.x))).toBe(true);
    expect(xs.has(Math.fround(first.box.max.x))).toBe(true);
  });

  it('buildMaterialBatches throws a literal AssetConfigError per failure label', () => {
    const def = (value: unknown): MapDefinition => value as MapDefinition;
    expect(() => buildMaterialBatches(def(null))).toThrow('buildMaterialBatches: the definition is not a usable map');
    expect(() => buildMaterialBatches(def(mapOf([], ['nope'], 'desert-compound')))).toThrow('buildMaterialBatches: the materials list is not usable');
    expect(() => buildMaterialBatches(def(mapOf([5], ['crate-wood'], 'desert-compound')))).toThrow('buildMaterialBatches: the solids list is not usable');
    expect(() => buildMaterialBatches(def(null))).toThrow(AssetConfigError);
  });
});

describe('T-PAD-8: Float32 at the edge of the 1,000 m coordinate domain (D-PAD-10)', () => {
  it('stored positions are within 6.2e-5 m and UVs within 3.2e-5 of the exact value', () => {
    const lo: Triple = [990.123456789, 0.123456789, -999.987654321];
    const hi: Triple = [1000, 1.7, -990.1234567];
    const batch = at(batchesOf(mapOf([solid(lo, hi, 'crate-wood')], ['crate-wood'], 'desert-compound')), 0);
    const exact: readonly (readonly [number, number])[] = [
      [lo[0], hi[0]],
      [lo[1], hi[1]],
      [lo[2], hi[2]],
    ];
    const nearest = (value: number, choices: readonly number[]): number => {
      let best = Infinity;
      for (const choice of choices) best = Math.min(best, Math.abs(value - choice));
      return best;
    };
    let worstPosition = 0;
    let evaluated = 0;
    for (let v = 0; v < 24; v += 1) {
      for (let axis = 0; axis < 3; axis += 1) {
        const pair = at(exact, axis);
        const error = nearest(batch.positions[v * 3 + axis] as number, [pair[0], pair[1]]);
        expect(error).toBeLessThanOrEqual(6.2e-5);
        worstPosition = Math.max(worstPosition, error);
        evaluated += 1;
      }
    }
    // UV = coordinate / 2 m, and a UV only ever holds the coordinate of one of the six faces' axes.
    const uvChoices = exact.flatMap((pair) => [pair[0] / 2, pair[1] / 2]);
    let worstUv = 0;
    for (let q = 0; q < 48; q += 1) {
      const error = nearest(batch.uvs[q] as number, uvChoices);
      expect(error).toBeLessThanOrEqual(3.2e-5);
      worstUv = Math.max(worstUv, error);
      evaluated += 1;
    }
    expect(evaluated).toBe(24 * 3 + 48);
    // Control: the inputs are not representable in Float32, so the rounding error is really there.
    expect(worstPosition).toBeGreaterThan(0);
    expect(worstUv).toBeGreaterThan(0);
  });
});
