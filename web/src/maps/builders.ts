// Total, pure builders for the map data files and the typed freeze (decisions FD-MP-1, FD-MP-17,
// SDD-MP-8, SDD-MP-13; amendments AM-SDD-MP-3, AM-NFR-MP-5).
//
// Builders never throw. A bad numeric argument gives geometry that validateMap reports, never a
// hang and never an error at module load. Every repeat count goes through buildCount and one call
// returns at most MAP_LIMITS.MAX_BUILDER_ITEMS items. No recursion, no Object.keys, no cycle
// handling: freezeDefinition walks the known shape of a definition with counted loops.
//
// Builders are not exported from the barrel.

import type { Aabb, Vec3 } from '../sim-core/index';
import type { NavNode } from '../navigation/index';
import { MAP_LIMITS, buildCount } from './map-config';
import { MATERIAL_IDS } from './map-types';
import type {
  MapDefinition,
  MaterialId,
  SolidDef,
  SolidTag,
  SpawnPoint,
} from './map-types';

/** Authored node before the id is assigned. */
export interface NodeSeed {
  readonly region: string;
  readonly pos: Vec3;
}

/** A gap in a wall run, as [from, to] along the run. */
export type Gap = readonly [number, number];

/** Rounds to three decimals so that authored heights such as 7 * 0.35 stay exact. */
export function round3(value: number): number {
  return Math.floor(value * 1000 + 0.5) / 1000;
}

export function pt(x: number, y: number, z: number): Vec3 {
  return Object.freeze({ x, y, z });
}

export function box(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
): Aabb {
  return Object.freeze({ min: pt(x0, y0, z0), max: pt(x1, y1, z1) });
}

export function solid(
  tag: SolidTag,
  materialId: MaterialId,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
): SolidDef {
  return Object.freeze({ box: box(x0, y0, z0, x1, y1, z1), materialId, tag });
}

/** A solid given by the centre of its footprint, its base height and its width, height and depth. */
export function block(
  tag: SolidTag,
  materialId: MaterialId,
  cx: number,
  baseY: number,
  cz: number,
  width: number,
  height: number,
  depth: number,
): SolidDef {
  const hw = width / 2;
  const hd = depth / 2;
  return solid(tag, materialId, cx - hw, baseY, cz - hd, cx + hw, baseY + height, cz + hd);
}

/**
 * A wall along one axis with gaps. axis 'x' runs along x and occupies z in [fixed, fixed + thickness].
 * axis 'z' runs along z and occupies x in [fixed, fixed + thickness]. Gaps are ascending and do not
 * overlap. At most 16 gaps are read.
 */
export function wallRun(
  tag: SolidTag,
  materialId: MaterialId,
  axis: 'x' | 'z',
  fixed: number,
  thickness: number,
  from: number,
  to: number,
  y0: number,
  y1: number,
  gaps: readonly Gap[],
): SolidDef[] {
  const out: SolidDef[] = [];
  const piece = (a: number, b: number): void => {
    if (axis === 'x') out.push(solid(tag, materialId, a, y0, fixed, b, y1, fixed + thickness));
    else out.push(solid(tag, materialId, fixed, y0, a, fixed + thickness, y1, b));
  };
  const count = Math.min(buildCount(gaps.length, 16), gaps.length);
  let cursor = from;
  for (let i = 0; i < count; i += 1) {
    const gap = gaps[i];
    if (gap === undefined) continue;
    if (gap[0] > cursor) piece(cursor, gap[0]);
    cursor = Math.max(cursor, gap[1]);
  }
  if (to > cursor) piece(cursor, to);
  return out;
}

/**
 * Stacked stair layers. The run ascends toward `hi` when sign is 1 and toward `lo` when sign is -1.
 * Layer i is one riser thick and covers the along range from the layer's start to the far end, so
 * each layer's top is one tread. Each layer is at most 0.35 m thick in the shipped maps.
 */
export function staircase(
  materialId: MaterialId,
  axis: 'x' | 'z',
  sign: 1 | -1,
  crossMin: number,
  crossMax: number,
  lo: number,
  hi: number,
  steps: number,
  riser: number,
): SolidDef[] {
  const out: SolidDef[] = [];
  const count = buildCount(steps, MAP_LIMITS.MAX_BUILDER_ITEMS);
  const tread = count > 0 ? (hi - lo) / count : 0;
  for (let i = 0; i < count; i += 1) {
    const a = sign === 1 ? round3(lo + i * tread) : lo;
    const b = sign === 1 ? hi : round3(hi - i * tread);
    const y0 = round3(i * riser);
    const y1 = round3((i + 1) * riser);
    if (axis === 'z') out.push(solid('stairs', materialId, crossMin, y0, a, crossMax, y1, b));
    else out.push(solid('stairs', materialId, a, y0, crossMin, b, y1, crossMax));
  }
  return out;
}

/** A mound of stacked layers, each narrower than the one below by `inset` on every side. */
export function terrainMound(
  materialId: MaterialId,
  cx: number,
  cz: number,
  halfX: number,
  halfZ: number,
  layers: number,
  layerHeight: number,
  inset: number,
): SolidDef[] {
  const out: SolidDef[] = [];
  const count = buildCount(layers, MAP_LIMITS.MAX_BUILDER_ITEMS);
  for (let i = 0; i < count; i += 1) {
    const hx = halfX - i * inset;
    const hz = halfZ - i * inset;
    out.push(
      solid(
        'terrain',
        materialId,
        cx - hx,
        round3(i * layerHeight),
        cz - hz,
        cx + hx,
        round3((i + 1) * layerHeight),
        cz + hz,
      ),
    );
  }
  return out;
}

/**
 * A hollow building: four walls, one of them with a door gap, and a roof slab. Door sides are
 * 's' (z low), 'n' (z high), 'w' (x low) and 'e' (x high). The door range is along that wall.
 */
export function building(
  wallMaterial: MaterialId,
  roofMaterial: MaterialId,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  height: number,
  thickness: number,
  doorSide: 's' | 'n' | 'w' | 'e',
  doorFrom: number,
  doorTo: number,
): SolidDef[] {
  const door: readonly Gap[] = [[doorFrom, doorTo]];
  const none: readonly Gap[] = [];
  const out: SolidDef[] = [];
  const gapOn = (side: 's' | 'n' | 'w' | 'e'): readonly Gap[] => (doorSide === side ? door : none);
  const innerFrom = z0 + thickness;
  const innerTo = z1 - thickness;
  out.push(
    ...wallRun('wall', wallMaterial, 'x', z0, thickness, x0, x1, 0, height, gapOn('s')),
    ...wallRun('wall', wallMaterial, 'x', innerTo, thickness, x0, x1, 0, height, gapOn('n')),
    ...wallRun('wall', wallMaterial, 'z', x0, thickness, innerFrom, innerTo, 0, height, gapOn('w')),
    ...wallRun('wall', wallMaterial, 'z', x1 - thickness, thickness, innerFrom, innerTo, 0, height, gapOn('e')),
  );
  out.push(solid('roof', roofMaterial, x0, height, z0, x1, height + 0.3, z1));
  return out;
}

export function nodeSeed(region: string, x: number, y: number, z: number): NodeSeed {
  return Object.freeze({ region, pos: pt(x, y, z) });
}

/** Assigns id = index. At most MAX_BUILDER_ITEMS seeds are read. */
export function finalizeNodes(seeds: readonly NodeSeed[]): readonly NavNode[] {
  const out: NavNode[] = [];
  const count = Math.min(seeds.length, MAP_LIMITS.MAX_BUILDER_ITEMS);
  for (let i = 0; i < count; i += 1) {
    const seed = seeds[i];
    if (seed === undefined) continue;
    out.push(Object.freeze({ id: out.length, pos: seed.pos, region: seed.region }));
  }
  return Object.freeze(out);
}

/** A spawn that looks from (x, z) toward (lookX, lookZ). The facing is a horizontal unit vector. */
export function spawn(
  id: string,
  x: number,
  y: number,
  z: number,
  lookX: number,
  lookZ: number,
): SpawnPoint {
  const dx = lookX - x;
  const dz = lookZ - z;
  const len = Math.sqrt(dx * dx + dz * dz);
  const facing = len > 0 ? pt(dx / len, 0, dz / len) : pt(0, 0, 1);
  return Object.freeze({ id, pos: pt(x, y, z), facing });
}

/** The material ids used by the solids, in MATERIAL_IDS order, each once. */
export function materialsOf(solids: readonly SolidDef[]): readonly MaterialId[] {
  const out: MaterialId[] = [];
  for (const id of MATERIAL_IDS) {
    for (const s of solids) {
      if (s.materialId === id) {
        out.push(id);
        break;
      }
    }
  }
  return Object.freeze(out);
}

function freezeVec(v: Vec3): void {
  Object.freeze(v);
}

function freezeBox(b: Aabb): void {
  freezeVec(b.min);
  freezeVec(b.max);
  Object.freeze(b);
}

/**
 * Freezes a definition and everything inside it. A box object shared by two solids is frozen twice
 * without effect. The walk follows the known shape with counted loops: no recursion and no key
 * enumeration.
 */
export function freezeDefinition(def: MapDefinition): MapDefinition {
  for (const s of def.solids) {
    freezeBox(s.box);
    Object.freeze(s);
  }
  Object.freeze(def.solids);
  freezeBox(def.bounds);
  for (const list of [def.playerSpawns, def.botSpawns]) {
    for (const sp of list) {
      freezeVec(sp.pos);
      freezeVec(sp.facing);
      Object.freeze(sp);
    }
    Object.freeze(list);
  }
  for (const n of def.navNodes) {
    freezeVec(n.pos);
    Object.freeze(n);
  }
  Object.freeze(def.navNodes);
  if (def.landmarks !== undefined) {
    for (const lm of def.landmarks) {
      freezeBox(lm.box);
      Object.freeze(lm);
    }
    Object.freeze(def.landmarks);
  }
  freezeVec(def.lighting.sunDirection);
  Object.freeze(def.lighting.fog);
  Object.freeze(def.lighting);
  Object.freeze(def.materials);
  return Object.freeze(def);
}
