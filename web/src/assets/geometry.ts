// Map gate and geometry buffers (BR-PA-40 to BR-PA-48, SDD-PA-3, SDD-PA-4, GT-PA-3).
//
// takeMapSnapshot is the only code that reads the caller's map definition. It is total (never
// throws), checks the list caps before it reads any element, reads each field once through own-data
// descriptors, and returns either a private snapshot or one failure label. Everything after it works
// on the snapshot. Geometry is built as plain typed arrays, one batch per entry of map.materials.
//
// Array.isArray appears only in listLength (it throws on a revoked proxy).

import { MATERIAL_IDS, isMapId } from '../maps/index';
import type { MapDefinition, MapId, MaterialId } from '../maps/index';
import { ASSET_CONFIG, at, isBounded, readOwn } from './asset-config';
import { fail } from './asset-errors';

export interface MaterialBatch {
  readonly materialId: MaterialId;
  readonly solidCount: number;
  /** 3 numbers per vertex. */
  readonly positions: Float32Array;
  /** 3 numbers per vertex. */
  readonly normals: Float32Array;
  /** 2 numbers per vertex, world metres divided by TILE_METRES. */
  readonly uvs: Float32Array;
  /** 3 per triangle. */
  readonly indices: Uint32Array;
}

/**
 * Private per-call record. The record and `materials` are frozen. The two typed arrays are not
 * (a non-empty typed array cannot be frozen), and no caller can reach them.
 */
export interface MapSnapshot {
  readonly mapId: MapId;
  readonly materials: readonly MaterialId[];
  readonly solidCount: number;
  /** 6 numbers per solid: min x y z, then max x y z. */
  readonly coords: Float64Array;
  /** Per solid, an index into `materials`. */
  readonly solidMaterial: Uint8Array;
}

export type SnapshotFailure = 'map' | 'materials' | 'geometry';

interface Face {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  /** Four corners of three flags each; 0 selects the min corner and 1 the max corner on that axis. */
  readonly corners: readonly number[];
  /** Axis (0 x, 1 y, 2 z) that gives the U and the V coordinate. */
  readonly uAxis: number;
  readonly vAxis: number;
}

/** Face order +X, -X, +Y, -Y, +Z, -Z. Triangles per face are (0,1,2) and (0,2,3), counter-clockwise from outside. */
const FACES: readonly Face[] = Object.freeze([
  Object.freeze({ nx: 1, ny: 0, nz: 0, corners: Object.freeze([1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 1, 1]), uAxis: 2, vAxis: 1 }),
  Object.freeze({ nx: -1, ny: 0, nz: 0, corners: Object.freeze([0, 0, 0, 0, 0, 1, 0, 1, 1, 0, 1, 0]), uAxis: 2, vAxis: 1 }),
  Object.freeze({ nx: 0, ny: 1, nz: 0, corners: Object.freeze([0, 1, 1, 1, 1, 1, 1, 1, 0, 0, 1, 0]), uAxis: 0, vAxis: 2 }),
  Object.freeze({ nx: 0, ny: -1, nz: 0, corners: Object.freeze([0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1]), uAxis: 0, vAxis: 2 }),
  Object.freeze({ nx: 0, ny: 0, nz: 1, corners: Object.freeze([0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]), uAxis: 0, vAxis: 1 }),
  Object.freeze({ nx: 0, ny: 0, nz: -1, corners: Object.freeze([1, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 0]), uAxis: 0, vAxis: 1 }),
]);

const AXIS_KEYS: readonly string[] = Object.freeze(['x', 'y', 'z']);

/**
 * Length of a list, or a negative code: -1 not an array (also a revoked proxy), -2 malformed length
 * (not an integer, negative, NaN, an accessor), -3 over the cap. The cap is decided before any
 * element is read. The only caller of Array.isArray (ST-PA-17).
 */
export function listLength(value: unknown, cap: number): number {
  try {
    if (!Array.isArray(value)) return -1;
  } catch {
    return -1;
  }
  const length = readOwn(value, 'length');
  if (typeof length !== 'number' || !Number.isInteger(length) || length < 0) return -2;
  if (length > cap) return -3;
  return length + 0;
}

/** The table constant for a material id string, or undefined. The caller's string is never reused. */
function canonicalMaterial(raw: unknown): MaterialId | undefined {
  if (typeof raw !== 'string') return undefined;
  for (let i = 0; i < MATERIAL_IDS.length; i += 1) {
    if (MATERIAL_IDS[i] === raw) return MATERIAL_IDS[i];
  }
  return undefined;
}

function indexOfMaterial(materials: readonly MaterialId[], id: MaterialId): number {
  for (let i = 0; i < materials.length; i += 1) {
    if (materials[i] === id) return i;
  }
  return -1;
}

/** Frozen list of canonical ids in index order, or null for a non-string, an unknown id or a duplicate. */
function readMaterials(list: unknown, count: number): readonly MaterialId[] | null {
  const found: MaterialId[] = [];
  for (let i = 0; i < count; i += 1) {
    const id = canonicalMaterial(readOwn(list, String(i)));
    if (id === undefined || indexOfMaterial(found, id) >= 0) return null;
    found.push(id);
  }
  return Object.freeze(found);
}

interface SolidTables {
  readonly coords: Float64Array;
  readonly solidMaterial: Uint8Array;
}

/** Eleven own-data reads per solid, each once. Null for any malformed solid. */
function readSolids(list: unknown, count: number, materials: readonly MaterialId[]): SolidTables | null {
  const coords = new Float64Array(6 * count);
  const solidMaterial = new Uint8Array(count);
  const limit = ASSET_CONFIG.MAX_COORDINATE;
  for (let i = 0; i < count; i += 1) {
    const solid = readOwn(list, String(i));
    const box = readOwn(solid, 'box');
    const min = readOwn(box, 'min');
    const max = readOwn(box, 'max');
    const k = i * 6;
    for (let a = 0; a < 3; a += 1) {
      const lo = readOwn(min, at(AXIS_KEYS, a));
      const hi = readOwn(max, at(AXIS_KEYS, a));
      if (!isBounded(lo, limit) || !isBounded(hi, limit) || !(lo <= hi)) return null;
      coords[k + a] = lo;
      coords[k + 3 + a] = hi;
    }
    const id = canonicalMaterial(readOwn(solid, 'materialId'));
    if (id === undefined) return null;
    const owner = indexOfMaterial(materials, id);
    if (owner < 0) return null;
    solidMaterial[i] = owner;
  }
  return { coords, solidMaterial };
}

/**
 * Gate and snapshot (SDD-PA-4). Order, first failure wins: map is an object; id, solids, materials
 * read once each; id is a map id; both list lengths (not an array or a malformed length gives `map`);
 * materials over 15 gives `materials`; solids over 1,024 gives `geometry`; materials elements; solid
 * elements. Never throws.
 */
export function takeMapSnapshot(map: unknown): MapSnapshot | SnapshotFailure {
  if (typeof map !== 'object' || map === null) return 'map';
  const id = readOwn(map, 'id');
  const solids = readOwn(map, 'solids');
  const materials = readOwn(map, 'materials');
  if (!isMapId(id)) return 'map';
  const solidCount = listLength(solids, ASSET_CONFIG.MAX_GEOMETRY_SOLIDS);
  const materialCount = listLength(materials, ASSET_CONFIG.MAX_MATERIALS);
  if (solidCount === -1 || solidCount === -2 || materialCount === -1 || materialCount === -2) return 'map';
  if (materialCount === -3) return 'materials';
  if (solidCount === -3) return 'geometry';
  const ids = readMaterials(materials, materialCount);
  if (ids === null) return 'materials';
  const tables = readSolids(solids, solidCount, ids);
  if (tables === null) return 'geometry';
  return Object.freeze({
    mapId: id,
    materials: ids,
    solidCount,
    coords: tables.coords,
    solidMaterial: tables.solidMaterial,
  });
}

function corner(coords: Float64Array, k: number, flag: number, axis: number): number {
  return at(coords, k + 3 * flag + axis);
}

function pick(x: number, y: number, z: number, axis: number): number {
  if (axis === 0) return x;
  return axis === 1 ? y : z;
}

interface BatchArrays {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
}

/** Writes the 24 vertices and 36 indices of solid number `s` of a batch. `k` is the solid's offset in coords. */
function writeSolid(out: BatchArrays, coords: Float64Array, k: number, s: number): void {
  const tile = ASSET_CONFIG.TILE_METRES;
  for (let f = 0; f < 6; f += 1) {
    const face = at(FACES, f);
    for (let c = 0; c < 4; c += 1) {
      const vertex = s * 24 + f * 4 + c;
      const p = vertex * 3;
      const q = vertex * 2;
      const x = corner(coords, k, at(face.corners, c * 3), 0);
      const y = corner(coords, k, at(face.corners, c * 3 + 1), 1);
      const z = corner(coords, k, at(face.corners, c * 3 + 2), 2);
      out.positions[p] = x;
      out.positions[p + 1] = y;
      out.positions[p + 2] = z;
      out.normals[p] = face.nx;
      out.normals[p + 1] = face.ny;
      out.normals[p + 2] = face.nz;
      out.uvs[q] = pick(x, y, z, face.uAxis) / tile;
      out.uvs[q + 1] = pick(x, y, z, face.vAxis) / tile;
    }
    const first = s * 24 + f * 4;
    const t = (s * 6 + f) * 6;
    out.indices[t] = first;
    out.indices[t + 1] = first + 1;
    out.indices[t + 2] = first + 2;
    out.indices[t + 3] = first;
    out.indices[t + 4] = first + 2;
    out.indices[t + 5] = first + 3;
  }
}

function buildBatch(snapshot: MapSnapshot, m: number): MaterialBatch {
  let n = 0;
  for (let i = 0; i < snapshot.solidCount; i += 1) {
    if (snapshot.solidMaterial[i] === m) n += 1;
  }
  const out: BatchArrays = {
    positions: new Float32Array(ASSET_CONFIG.VERTICES_PER_SOLID * 3 * n),
    normals: new Float32Array(ASSET_CONFIG.VERTICES_PER_SOLID * 3 * n),
    uvs: new Float32Array(ASSET_CONFIG.VERTICES_PER_SOLID * 2 * n),
    indices: new Uint32Array(ASSET_CONFIG.INDICES_PER_SOLID * n),
  };
  let s = 0;
  for (let i = 0; i < snapshot.solidCount; i += 1) {
    if (snapshot.solidMaterial[i] === m) {
      writeSolid(out, snapshot.coords, i * 6, s);
      s += 1;
    }
  }
  return Object.freeze({
    materialId: at(snapshot.materials, m),
    solidCount: n,
    positions: out.positions,
    normals: out.normals,
    uvs: out.uvs,
    indices: out.indices,
  });
}

/** One frozen batch per snapshot material, in snapshot order. Solids follow ascending solid index. */
export function batchesFromSnapshot(snapshot: MapSnapshot): readonly MaterialBatch[] {
  const batches: MaterialBatch[] = [];
  for (let m = 0; m < snapshot.materials.length; m += 1) {
    batches.push(buildBatch(snapshot, m));
  }
  return Object.freeze(batches);
}

/**
 * Public builder for tests and tools. Runs the same gate as load and throws AssetConfigError with
 * one literal per failure label.
 */
export function buildMaterialBatches(def: MapDefinition): readonly MaterialBatch[] {
  const snapshot = takeMapSnapshot(def);
  if (snapshot === 'map') return fail('buildMaterialBatches: the definition is not a usable map');
  if (snapshot === 'materials') return fail('buildMaterialBatches: the materials list is not usable');
  if (snapshot === 'geometry') return fail('buildMaterialBatches: the solids list is not usable');
  return batchesFromSnapshot(snapshot);
}
