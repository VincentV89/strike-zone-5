// Step G1, data: the one place that reads the caller's definition (business logic model 4.3;
// rules BR-MP-V2, V3, V6, V10, V11; decisions SDD-MP-3, SDD-MP-11, SDD-MP-12; amendments
// AM-NFR-MP-1, 2, 3, 6).
//
// Every field of the caller's object is read once, through readOwn, into a fresh frozen MapView.
// Each list length is checked against its cap before the first loop over that list. A hole, an
// accessor, a proxy trap or a prototype value reads as undefined and makes the item invalid. The
// later steps see the view only, so a hostile object cannot answer differently on a second read.
//
// Report order is the order of VIOLATION_CODES, then ascending index (SDD-MP-12). The index of a
// bot spawn follows the player spawns (combined index), so one number names one spawn.

import type { Aabb, Vec3 } from '../sim-core/index';
import { COLLISION_CONFIG } from '../world-collision/index';
import {
  EMPTY_VIEW,
  MAP_LIMITS,
  UNIT_BOX,
  ZERO_POINT,
  isBounded,
  isLabel,
  readOwn,
  tagOf,
} from './map-config';
import type {
  Accumulator,
  LandmarkView,
  MapView,
  NodeView,
  SolidView,
  SpawnView,
} from './map-config';
import { MATERIAL_IDS, SOLID_TAGS, isMapId } from './map-types';
import type { LandmarkKind, MapId, MaterialId, SolidTag, ViolationCode } from './map-types';

function readNumber(source: unknown, key: string): number | null {
  const v = readOwn(source, key);
  return typeof v === 'number' && isBounded(v, MAP_LIMITS.MAX_MAP_COORDINATE) ? v : null;
}

function readPoint(source: unknown): Vec3 | null {
  const x = readNumber(source, 'x');
  const y = readNumber(source, 'y');
  const z = readNumber(source, 'z');
  if (x === null || y === null || z === null) return null;
  return Object.freeze({ x, y, z });
}

function readBox(source: unknown): Aabb | null {
  const min = readPoint(readOwn(source, 'min'));
  const max = readPoint(readOwn(source, 'max'));
  if (min === null || max === null) return null;
  return Object.freeze({ min, max });
}

/** Every side is at least `need` (this also implies min below max). */
function sidesAtLeast(box: Aabb, need: number): boolean {
  return (
    box.max.x - box.min.x >= need && box.max.y - box.min.y >= need && box.max.z - box.min.z >= need
  );
}

function matchTag(value: unknown): SolidTag | null {
  for (const tag of SOLID_TAGS) {
    if (value === tag) return tag;
  }
  return null;
}

function matchMaterial(value: unknown): MaterialId | null {
  for (const id of MATERIAL_IDS) {
    if (value === id) return id;
  }
  return null;
}

function matchKind(value: unknown): LandmarkKind | null {
  if (value === 'corridor') return 'corridor';
  if (value === 'courtyard') return 'courtyard';
  if (value === 'elevated') return 'elevated';
  return null;
}

/** Length of a real array, or -1. A sparse array of length 4e9 reads in one step. */
function listLength(list: unknown): number {
  const n = readOwn(list, 'length');
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : -1;
}

interface RawList {
  /** A real array within the cap. */
  readonly ok: boolean;
  /** A real array of any length. */
  readonly isList: boolean;
  /** The length read, or 0 when the value is not a list. */
  readonly length: number;
  readonly items: readonly unknown[];
}

/** Applies the cap before the loop. An over-cap or non-list value gives no items. */
function readList(list: unknown, cap: number): RawList {
  const length = listLength(list);
  if (length < 0) return { ok: false, isList: false, length: 0, items: [] };
  if (length > cap) return { ok: false, isList: true, length, items: [] };
  const items: unknown[] = [];
  for (let i = 0; i < length; i += 1) items.push(readOwn(list, '' + i));
  return { ok: true, isList: true, length, items };
}

function isColour(v: unknown): boolean {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAP_LIMITS.MAX_SUN_COLOR;
}

function isIntensity(v: unknown): boolean {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1000;
}

function lightingOk(raw: unknown): boolean {
  const dir = readPoint(readOwn(raw, 'sunDirection'));
  if (dir === null) return false;
  // A unit vector within 1e-6 in length has a squared length within 2e-6 of 1 (no square root here).
  const lenSq = dir.x * dir.x + dir.y * dir.y + dir.z * dir.z;
  if (!(Math.abs(lenSq - 1) <= 2 * MAP_LIMITS.FACING_TOLERANCE)) return false;
  if (!isIntensity(readOwn(raw, 'sunIntensity'))) return false;
  if (!isIntensity(readOwn(raw, 'ambientIntensity'))) return false;
  if (!isColour(readOwn(raw, 'sunColor')) || !isColour(readOwn(raw, 'skyColor'))) return false;
  if (!isColour(readOwn(raw, 'groundColor')) || !isColour(readOwn(raw, 'backgroundColor'))) {
    return false;
  }
  const fog = readOwn(raw, 'fog');
  const near = readOwn(fog, 'near');
  const far = readOwn(fog, 'far');
  if (!isColour(readOwn(fog, 'color'))) return false;
  return (
    typeof near === 'number' &&
    typeof far === 'number' &&
    Number.isFinite(near) &&
    Number.isFinite(far) &&
    near >= 0 &&
    near < far
  );
}

/** Printable ASCII, 1 to 40 characters. */
function displayNameOk(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const length = value.length;
  if (length < 1 || length > MAP_LIMITS.DISPLAY_NAME_MAX_LENGTH) return false;
  for (let i = 0; i < length; i += 1) {
    const c = value.charCodeAt(i);
    if (c < 32 || c > 126) return false;
  }
  return true;
}

function boundsOk(box: Aabb | null): box is Aabb {
  if (box === null) return false;
  const sx = box.max.x - box.min.x;
  const sy = box.max.y - box.min.y;
  const sz = box.max.z - box.min.z;
  return (
    sx > 0 &&
    sy > 0 &&
    sz > 0 &&
    sx <= MAP_LIMITS.MAX_BOUNDS_EXTENT_XZ &&
    sz <= MAP_LIMITS.MAX_BOUNDS_EXTENT_XZ &&
    sy <= MAP_LIMITS.MAX_BOUNDS_EXTENT_Y
  );
}

function readSolid(item: unknown): SolidView {
  const box = readBox(readOwn(item, 'box'));
  const tag = matchTag(readOwn(item, 'tag'));
  const material = matchMaterial(readOwn(item, 'materialId'));
  const need = COLLISION_CONFIG.MIN_SOLID_EXTENT - COLLISION_CONFIG.CONTACT_EPS;
  const ok = box !== null && sidesAtLeast(box, need);
  return Object.freeze({ ok, box: ok && box !== null ? box : UNIT_BOX, tag, material });
}

function readSpawn(item: unknown): SpawnView {
  const id = readOwn(item, 'id');
  const pos = readPoint(readOwn(item, 'pos'));
  const facing = readPoint(readOwn(item, 'facing'));
  if (!isLabel(id) || pos === null || facing === null || typeof id !== 'string') {
    return Object.freeze({ ok: false, id: '', pos: ZERO_POINT, facing: ZERO_POINT });
  }
  return Object.freeze({ ok: true, id, pos, facing });
}

function readNode(item: unknown, index: number): NodeView {
  const id = readOwn(item, 'id');
  const pos = readPoint(readOwn(item, 'pos'));
  const region = readOwn(item, 'region');
  if (id !== index || pos === null || !isLabel(region) || typeof region !== 'string') {
    return Object.freeze({ ok: false, id: index, pos: ZERO_POINT, region: '' });
  }
  return Object.freeze({ ok: true, id: index, pos, region });
}

function readLandmark(item: unknown): LandmarkView {
  const bad: LandmarkView = Object.freeze({
    ok: false,
    kind: null,
    id: '',
    box: UNIT_BOX,
    axis: null,
    level: 0,
  });
  const kind = matchKind(readOwn(item, 'kind'));
  const id = readOwn(item, 'id');
  const box = readBox(readOwn(item, 'box'));
  if (kind === null || !isLabel(id) || typeof id !== 'string' || box === null) return bad;
  if (!(box.min.x < box.max.x && box.min.y < box.max.y && box.min.z < box.max.z)) return bad;
  let axis: 'x' | 'z' | null = null;
  let level = 0;
  if (kind === 'corridor') {
    const a = readOwn(item, 'axis');
    if (a === 'x') axis = 'x';
    else if (a === 'z') axis = 'z';
    else return bad;
  }
  if (kind === 'elevated') {
    const l = readNumber(item, 'level');
    if (l === null) return bad;
    level = l;
  }
  return Object.freeze({ ok: true, kind, id, box, axis, level });
}

/** True when every id of `listed` is used once and every used id is listed. */
function materialsMatch(listed: readonly MaterialId[], used: readonly MaterialId[]): boolean {
  if (listed.length !== used.length) return false;
  for (const id of used) {
    let count = 0;
    for (const l of listed) {
      if (l === id) count += 1;
    }
    if (count !== 1) return false;
  }
  return true;
}

function addAll(acc: Accumulator, code: ViolationCode, indices: readonly number[]): void {
  for (const i of indices) acc.add(code, i);
}

/**
 * Reads the caller's definition once, reports the G1 violations to the accumulator and returns the
 * frozen view. A value that is not an object (null, a function, an array) gives def-shape and the
 * empty view.
 */
export function readView(def: unknown, acc: Accumulator): MapView {
  if (typeof def !== 'object' || def === null || typeof readOwn(def, 'length') === 'number') {
    acc.add('def-shape');
    return EMPTY_VIEW;
  }

  let shape = false;
  const mapIdRaw = readOwn(def, 'id');
  const mapId: MapId | null = isMapId(mapIdRaw) ? mapIdRaw : null;
  if (!displayNameOk(readOwn(def, 'displayName'))) shape = true;

  const boundsRaw = readBox(readOwn(def, 'bounds'));
  const boundsGood = boundsOk(boundsRaw);

  const solidsRaw = readOwn(def, 'solids');
  const solidList = readList(solidsRaw, MAP_LIMITS.MAX_SOLIDS);
  const playerList = readList(readOwn(def, 'playerSpawns'), MAP_LIMITS.MAX_PLAYER_SPAWNS);
  const botList = readList(readOwn(def, 'botSpawns'), MAP_LIMITS.MAX_BOT_SPAWNS);
  const nodeList = readList(readOwn(def, 'navNodes'), MAP_LIMITS.MAX_NODE_LIST);
  const landmarksRaw = readOwn(def, 'landmarks');
  const landmarkList =
    landmarksRaw === undefined
      ? { ok: true, isList: true, length: 0, items: [] as readonly unknown[] }
      : readList(landmarksRaw, MAP_LIMITS.MAX_LANDMARKS);
  const materialList = readList(readOwn(def, 'materials'), MAP_LIMITS.MAX_MATERIALS);

  // A value that is not a real array, or is over its cap, is def-shape and is treated as empty.
  // The solid list reports solid-budget when it is a real array of a bad size.
  const solidsIsArray = solidList.isList;
  if (!solidsIsArray) shape = true;
  if (!playerList.ok || !botList.ok || !nodeList.ok || !landmarkList.ok || !materialList.ok) {
    shape = true;
  }
  const solidBudget = solidsIsArray && (!solidList.ok || solidList.length < 1);

  const solids: SolidView[] = [];
  const solidBad: number[] = [];
  const tagBad: number[] = [];
  const materialBad: number[] = [];
  const used: MaterialId[] = [];
  for (let i = 0; i < solidList.items.length; i += 1) {
    const s = readSolid(solidList.items[i]);
    solids.push(s);
    if (!s.ok) solidBad.push(i);
    if (tagOf(s) === null) tagBad.push(i);
    if (s.material === null) {
      materialBad.push(i);
    } else if (!used.includes(s.material)) {
      used.push(s.material);
    }
  }

  const listed: MaterialId[] = [];
  let listedUnknown = false;
  for (const raw of materialList.items) {
    const m = matchMaterial(raw);
    if (m === null) listedUnknown = true;
    else listed.push(m);
  }
  const mismatch =
    materialList.ok && !listedUnknown && solidList.ok && !materialsMatch(listed, used);

  const lightingBad = !lightingOk(readOwn(def, 'lighting'));

  const players: SpawnView[] = [];
  for (const raw of playerList.items) players.push(readSpawn(raw));
  const bots: SpawnView[] = [];
  for (const raw of botList.items) bots.push(readSpawn(raw));
  const spawnBad: number[] = [];
  const spawnDup: number[] = [];
  const all: SpawnView[] = [...players, ...bots];
  for (let i = 0; i < all.length; i += 1) {
    const a = all[i];
    if (a === undefined) continue;
    if (!a.ok) spawnBad.push(i);
    for (let j = 0; j < i && a.ok; j += 1) {
      const b = all[j];
      if (b !== undefined && b.ok && b.id === a.id) {
        spawnDup.push(i);
        break;
      }
    }
  }

  const nodes: NodeView[] = [];
  const nodeBad: number[] = [];
  for (let i = 0; i < nodeList.items.length; i += 1) {
    const n = readNode(nodeList.items[i], i);
    nodes.push(n);
    if (!n.ok) nodeBad.push(i);
  }

  const landmarks: LandmarkView[] = [];
  for (const raw of landmarkList.items) landmarks.push(readLandmark(raw));

  // Report in the order of VIOLATION_CODES, then ascending index.
  if (shape) acc.add('def-shape');
  if (mapId === null) acc.add('id-unknown');
  if (!boundsGood) acc.add('bounds-invalid');
  if (solidBudget) acc.add('solid-budget');
  addAll(acc, 'solid-invalid', solidBad);
  addAll(acc, 'solid-tag-unknown', tagBad);
  addAll(acc, 'material-unknown', materialBad);
  if (listedUnknown) acc.add('material-unknown');
  if (mismatch) acc.add('materials-mismatch');
  if (lightingBad) acc.add('lighting-invalid');
  addAll(acc, 'spawn-invalid', spawnBad);
  addAll(acc, 'spawn-id-duplicate', spawnDup);
  addAll(acc, 'node-invalid', nodeBad);

  const count = (list: RawList): number => (list.length > 0 ? list.length : 0);
  return Object.freeze({
    isObject: true,
    mapId,
    bounds: boundsGood && boundsRaw !== null ? boundsRaw : UNIT_BOX,
    solids: Object.freeze(solids),
    playerSpawns: Object.freeze(players),
    botSpawns: Object.freeze(bots),
    nodes: Object.freeze(nodes),
    landmarks: Object.freeze(landmarks),
    counts: Object.freeze({
      solids: count(solidList),
      playerSpawns: count(playerList),
      botSpawns: count(botList),
      nodes: count(nodeList),
    }),
  });
}
