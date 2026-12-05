// Scene input gate and scene plan (business-logic-model-renderer sections 4.3 and 4.4,
// BR-RN-06 to BR-RN-17; AM-NFR-RN-8, AM-SDD-RN-7; security-design-renderer GT-RN-4).
//
// `checkSceneInput` is the only check on the typed arrays that reach the GPU: an index past the
// vertex count or a non-finite position would give driver warnings or a black frame without any
// exception. Order is fixed so the longest scan (36,864 indices) runs last and only on data that
// already passed every cap and kind test. `planScene` is pure and deterministic and returns a
// deep frozen plan that holds no reference to its input. Every read goes through readProp and is
// judged by an accept form, and a missing element reads as bad (`?? bad`), so a short or
// detached view fails and never passes.

import type { Aabb, Vec3 } from '../sim-core/index';
import { ASSET_CONFIG } from '../assets/index';
import { RENDERER_CONFIG, isFiniteNumber, lengthOf, readAt, readProp } from './renderer-config';

export type SceneInputCode =
  | 'map-mismatch'
  | 'material-count'
  | 'material-order'
  | 'batch-shape'
  | 'batch-counts'
  | 'batch-index'
  | 'batch-finite'
  | 'texture-surface';

/** The four repairs of the design plus `bounds` (an additive entry, recorded as a deviation). */
export type PlanRepair = 'sun-direction' | 'intensity' | 'colour' | 'fog' | 'bounds';

export interface ShadowFit {
  /**
   * The `up` reference of the shadow camera's lookAt. Three.js derives the camera basis from it,
   * so the frustum below is only correct when the shadow camera uses this exact vector.
   */
  readonly reference: Vec3;
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  readonly top: number;
  readonly near: number;
  readonly far: number;
  readonly widthM: number;
  readonly heightM: number;
}

export interface PlannedBatch {
  /** Index in LoadedAssets.geometry and LoadedAssets.textures. */
  readonly index: number;
  readonly materialId: string;
  readonly solidCount: number;
  readonly vertexCount: number;
  readonly indexCount: number;
}

export interface ScenePlan {
  readonly mapId: string;
  readonly batches: readonly PlannedBatch[];
  readonly sun: {
    readonly colour: number;
    readonly intensity: number;
    readonly forward: Vec3;
    readonly position: Vec3;
    readonly target: Vec3;
    readonly shadow: ShadowFit;
  };
  readonly hemisphere: { readonly sky: number; readonly ground: number; readonly intensity: number };
  readonly background: number;
  readonly fog: { readonly colour: number; readonly near: number; readonly far: number } | null;
  readonly cameraFar: number;
  readonly initialEye: Vec3;
  readonly repairs: readonly PlanRepair[];
}

// ---------------------------------------------------------------------------------------------
// Asset gate
// ---------------------------------------------------------------------------------------------

function isPlainBuffer(view: unknown): boolean {
  const buffer = readProp(view, 'buffer');
  return buffer instanceof ArrayBuffer && readProp(buffer, 'resizable') !== true;
}

/** Kind, length and count test of one batch. Returns the first failing code or 'ok'. */
function checkBatchShape(batch: unknown, solidCount: number): SceneInputCode | 'ok' {
  const positions = readProp(batch, 'positions');
  const normals = readProp(batch, 'normals');
  const uvs = readProp(batch, 'uvs');
  const indices = readProp(batch, 'indices');
  if (!(positions instanceof Float32Array) || !(normals instanceof Float32Array)) return 'batch-shape';
  if (!(uvs instanceof Float32Array) || !(indices instanceof Uint32Array)) return 'batch-shape';
  if (!isPlainBuffer(positions) || !isPlainBuffer(normals) || !isPlainBuffer(uvs) || !isPlainBuffer(indices)) {
    return 'batch-shape';
  }
  if (positions.length % 3 !== 0) return 'batch-shape';
  const vertices = positions.length / 3;
  if (normals.length !== positions.length || uvs.length !== 2 * vertices || indices.length % 3 !== 0) {
    return 'batch-shape';
  }
  if (vertices !== ASSET_CONFIG.VERTICES_PER_SOLID * solidCount) return 'batch-counts';
  if (indices.length !== ASSET_CONFIG.INDICES_PER_SOLID * solidCount) return 'batch-counts';
  return 'ok';
}

/** The two linear scans of one batch whose kinds and lengths already passed. */
function checkBatchScan(batch: unknown, solidCount: number): SceneInputCode | 'ok' {
  const positions = readProp(batch, 'positions');
  const indices = readProp(batch, 'indices');
  if (!(positions instanceof Float32Array) || !(indices instanceof Uint32Array)) return 'batch-shape';
  const vertices = ASSET_CONFIG.VERTICES_PER_SOLID * solidCount;
  const indexTotal = indices.length;
  for (let k = 0; k < indexTotal; k += 1) {
    if (!((indices[k] ?? vertices) < vertices)) return 'batch-index';
  }
  const positionTotal = positions.length;
  for (let k = 0; k < positionTotal; k += 1) {
    if (!Number.isFinite(positions[k] ?? Number.NaN)) return 'batch-finite';
  }
  return 'ok';
}

function solidCountOf(batch: unknown): number {
  const value = readProp(batch, 'solidCount');
  const ok = typeof value === 'number' && Number.isInteger(value) && value >= 0;
  return ok && value <= ASSET_CONFIG.MAX_GEOMETRY_SOLIDS ? value : -1;
}

/**
 * The first failing code of the closed list, or 'ok'. Never throws, for any input including null,
 * wrong types, shared or resizable buffers, plain arrays and typed arrays of the wrong length.
 * Order: map id, list sizes (caps first), material order, per-batch solid counts and their sum,
 * kinds and lengths, the two scans, texture surfaces.
 */
export function checkSceneInput(map: unknown, assets: unknown): SceneInputCode | 'ok' {
  const mapId = readProp(map, 'id');
  if (typeof mapId !== 'string' || mapId !== readProp(assets, 'mapId')) return 'map-mismatch';
  const materials = readProp(map, 'materials');
  const geometry = readProp(assets, 'geometry');
  const textures = readProp(assets, 'textures');
  const count = lengthOf(materials);
  if (count < 0 || count > ASSET_CONFIG.MAX_MATERIALS) return 'material-count';
  if (lengthOf(geometry) !== count || lengthOf(textures) !== count) return 'material-count';
  if (!Array.isArray(materials) || !Array.isArray(geometry) || !Array.isArray(textures)) return 'material-count';
  for (let i = 0; i < count; i += 1) {
    const id = readAt(materials, i);
    if (typeof id !== 'string') return 'material-order';
    if (readProp(readAt(geometry, i), 'materialId') !== id) return 'material-order';
    if (readProp(readAt(textures, i), 'id') !== id) return 'material-order';
  }
  const solidTotal = lengthOf(readProp(map, 'solids'));
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    const solidCount = solidCountOf(readAt(geometry, i));
    if (solidCount < 0) return 'batch-counts';
    sum += solidCount;
  }
  if (solidTotal < 0 || sum !== solidTotal) return 'batch-counts';
  for (let i = 0; i < count; i += 1) {
    const code = checkBatchShape(readAt(geometry, i), solidCountOf(readAt(geometry, i)));
    if (code !== 'ok') return code;
  }
  for (let i = 0; i < count; i += 1) {
    const code = checkBatchScan(readAt(geometry, i), solidCountOf(readAt(geometry, i)));
    if (code !== 'ok') return code;
  }
  for (let i = 0; i < count; i += 1) {
    const surface = readProp(readAt(textures, i), 'surface');
    if (typeof surface !== 'object' || surface === null) return 'texture-surface';
  }
  return 'ok';
}

// ---------------------------------------------------------------------------------------------
// Scene plan
// ---------------------------------------------------------------------------------------------

function freezeVec(x: number, y: number, z: number): Vec3 {
  return Object.freeze({ x, y, z });
}

function colourOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffff ? value : null;
}

function intensityOf(value: unknown): number | null {
  return isFiniteNumber(value) && value >= 0 && value <= RENDERER_CONFIG.INTENSITY_MAX ? value : null;
}

/** A unit vector from three components, or null for a non-finite, zero or tiny vector. */
function unitDirection(x: unknown, y: unknown, z: unknown): Vec3 | null {
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) return null;
  const largest = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
  if (!(largest > 0)) return null;
  const sx = x / largest;
  const sy = y / largest;
  const sz = z / largest;
  const scaled = Math.sqrt(sx * sx + sy * sy + sz * sz);
  if (!(largest * scaled >= 1e-6)) return null;
  return freezeVec(sx / scaled, sy / scaled, sz / scaled);
}

function readVec(value: unknown): { x: number; y: number; z: number } | null {
  const x = readProp(value, 'x');
  const y = readProp(value, 'y');
  const z = readProp(value, 'z');
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) return null;
  return { x, y, z };
}

/** The map bounds when both corners are finite, ordered and within the map limit, else null. */
function readBounds(map: unknown): Aabb | null {
  const bounds = readProp(map, 'bounds');
  const min = readVec(readProp(bounds, 'min'));
  const max = readVec(readProp(bounds, 'max'));
  if (min === null || max === null) return null;
  if (!(min.x <= max.x && min.y <= max.y && min.z <= max.z)) return null;
  const limit = ASSET_CONFIG.MAX_COORDINATE;
  const inside = (v: number): boolean => v >= -limit && v <= limit;
  if (!inside(min.x) || !inside(min.y) || !inside(min.z)) return null;
  if (!inside(max.x) || !inside(max.y) || !inside(max.z)) return null;
  return Object.freeze({ min: freezeVec(min.x, min.y, min.z), max: freezeVec(max.x, max.y, max.z) });
}

/** The fog values when `near` and `far` are finite with 0 <= near < far, else null. */
function readFog(raw: unknown): { near: number; far: number; colour: number | null } | null {
  const near = readProp(raw, 'near');
  const far = readProp(raw, 'far');
  if (!isFiniteNumber(near) || !isFiniteNumber(far) || !(near >= 0) || !(near < far)) return null;
  return { near, far, colour: colourOf(readProp(raw, 'color')) };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return freezeVec(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
}

function halfDiagonalOf(bounds: Aabb): number {
  const dx = bounds.max.x - bounds.min.x;
  const dy = bounds.max.y - bounds.min.y;
  const dz = bounds.max.z - bounds.min.z;
  return 0.5 * Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function centreOf(bounds: Aabb): Vec3 {
  return freezeVec(
    (bounds.min.x + bounds.max.x) / 2,
    (bounds.min.y + bounds.max.y) / 2,
    (bounds.min.z + bounds.max.z) / 2,
  );
}

/**
 * The basis of a light that looks along the unit vector `forward`, as Three.js `lookAt` builds
 * it: the reference is (0, 1, 0), or (0, 0, 1) when the light is within about 8 degrees of
 * vertical; right is the normalised cross of forward and the reference; up is right crossed with
 * forward.
 */
export function lightBasis(forward: Vec3): { reference: Vec3; right: Vec3; up: Vec3 } {
  const reference = Math.abs(forward.y) > 0.99 ? freezeVec(0, 0, 1) : freezeVec(0, 1, 0);
  const across = cross(forward, reference);
  const length = Math.sqrt(dot(across, across));
  const right = freezeVec(across.x / length, across.y / length, across.z / length);
  return { reference, right, up: cross(right, forward) };
}

/**
 * The orthographic frustum of the sun's shadow camera for a unit light direction: the 8 corners
 * of the bounds, relative to the centre, projected onto the light basis (right, up, forward),
 * plus a margin. Near and far are measured from the light position, which is `lightDistance`
 * behind the centre along `forward`. `forward` must be a unit vector (planScene guarantees it).
 *
 * Deviation CG-D2: the functional design puts the light exactly one half diagonal behind the
 * centre. Every corner of the bounds is one half diagonal from the centre, so a sun direction
 * along a box diagonal puts a corner on the light and its depth (0) falls below the 0.1 near
 * floor, which breaks BR-RN-13 (all 8 corners inside the frustum). The light sits one margin
 * further back instead; every corner then has a depth of at least one margin.
 */
export function fitShadow(bounds: Aabb, forward: Vec3): ShadowFit {
  const margin = RENDERER_CONFIG.SHADOW_MARGIN_M;
  const half = halfDiagonalOf(bounds);
  const centre = centreOf(bounds);
  const { reference, right, up } = lightBasis(forward);
  let minR = Infinity;
  let maxR = -Infinity;
  let minU = Infinity;
  let maxU = -Infinity;
  let minF = Infinity;
  let maxF = -Infinity;
  for (let corner = 0; corner < 8; corner += 1) {
    const point = freezeVec(
      ((corner & 1) === 0 ? bounds.min.x : bounds.max.x) - centre.x,
      ((corner & 2) === 0 ? bounds.min.y : bounds.max.y) - centre.y,
      ((corner & 4) === 0 ? bounds.min.z : bounds.max.z) - centre.z,
    );
    const pr = dot(point, right);
    const pu = dot(point, up);
    const pf = dot(point, forward);
    minR = Math.min(minR, pr);
    maxR = Math.max(maxR, pr);
    minU = Math.min(minU, pu);
    maxU = Math.max(maxU, pu);
    minF = Math.min(minF, pf);
    maxF = Math.max(maxF, pf);
  }
  const left = minR - margin;
  const rightEdge = maxR + margin;
  const bottom = minU - margin;
  const top = maxU + margin;
  return Object.freeze({
    reference,
    left,
    right: rightEdge,
    bottom,
    top,
    near: Math.max(0.1, half + minF),
    far: half + margin + maxF + margin,
    widthM: rightEdge - left,
    heightM: top - bottom,
  });
}

/** Size of one shadow texel in metres for a shadow map edge in pixels. */
export function texelSizeM(fit: ShadowFit, shadowMapSize: number): number {
  return Math.max(fit.widthM, fit.heightM) / shadowMapSize;
}

function plannedBatches(geometry: unknown): readonly PlannedBatch[] {
  const batches: PlannedBatch[] = [];
  const count = lengthOf(geometry);
  for (let i = 0; i < count; i += 1) {
    const batch = readAt(geometry, i);
    const solidCount = solidCountOf(batch);
    const materialId = readProp(batch, 'materialId');
    if (solidCount > 0 && typeof materialId === 'string') {
      batches.push(
        Object.freeze({
          index: i,
          materialId,
          solidCount,
          vertexCount: ASSET_CONFIG.VERTICES_PER_SOLID * solidCount,
          indexCount: ASSET_CONFIG.INDICES_PER_SOLID * solidCount,
        }),
      );
    }
  }
  return Object.freeze(batches);
}

/**
 * The plan for a map and its gated assets. Deterministic; the result is deep frozen and holds
 * no reference to either input. Unusable lighting values are repaired and listed in `repairs`
 * (never a NaN in any output number). Call checkSceneInput first: an unusable asset set gives an
 * empty batch list here, not an error.
 */
export function planScene(map: unknown, assets: unknown): ScenePlan {
  const mapId = readProp(map, 'id');
  const read = readBounds(map);
  const bounds = read ?? RENDERER_CONFIG.DEFAULT_BOUNDS;
  const lighting = readProp(map, 'lighting');
  const rawSun = readProp(lighting, 'sunDirection');
  const direction = unitDirection(readProp(rawSun, 'x'), readProp(rawSun, 'y'), readProp(rawSun, 'z'));
  const fallback = RENDERER_CONFIG.DEFAULT_SUN_DIRECTION;
  const forward = direction ?? unitDirection(fallback.x, fallback.y, fallback.z) ?? freezeVec(0, -1, 0);
  const sunIntensity = intensityOf(readProp(lighting, 'sunIntensity'));
  const ambientIntensity = intensityOf(readProp(lighting, 'ambientIntensity'));
  const colours = [
    colourOf(readProp(lighting, 'sunColor')),
    colourOf(readProp(lighting, 'skyColor')),
    colourOf(readProp(lighting, 'groundColor')),
    colourOf(readProp(lighting, 'backgroundColor')),
  ];
  const fog = readFog(readProp(lighting, 'fog'));
  const dflt = RENDERER_CONFIG.DEFAULT_COLOUR;
  const repairs: PlanRepair[] = [];
  if (direction === null) repairs.push('sun-direction');
  if (sunIntensity === null || ambientIntensity === null) repairs.push('intensity');
  if (colours.some((c) => c === null) || (fog !== null && fog.colour === null)) repairs.push('colour');
  if (fog === null) repairs.push('fog');
  if (read === null) repairs.push('bounds');
  const half = halfDiagonalOf(bounds);
  const centre = centreOf(bounds);
  const diagonal = 2 * half;
  const behind = half + RENDERER_CONFIG.SHADOW_MARGIN_M;
  const scale = RENDERER_CONFIG.LIGHT_UNIT_SCALE;
  return Object.freeze({
    mapId: typeof mapId === 'string' ? mapId : '',
    batches: plannedBatches(readProp(assets, 'geometry')),
    sun: Object.freeze({
      colour: colours[0] ?? dflt,
      intensity: (sunIntensity ?? 0) * scale,
      forward,
      position: freezeVec(centre.x - forward.x * behind, centre.y - forward.y * behind, centre.z - forward.z * behind),
      target: centre,
      shadow: fitShadow(bounds, forward),
    }),
    hemisphere: Object.freeze({
      sky: colours[1] ?? dflt,
      ground: colours[2] ?? dflt,
      intensity: (ambientIntensity ?? 0) * scale,
    }),
    background: colours[3] ?? dflt,
    fog: fog === null ? null : Object.freeze({ colour: fog.colour ?? dflt, near: fog.near, far: fog.far }),
    cameraFar: Math.max(
      RENDERER_CONFIG.FAR_MIN_M,
      Math.min(RENDERER_CONFIG.FAR_MAX_M, diagonal + RENDERER_CONFIG.FAR_MARGIN_M),
    ),
    initialEye: centre,
    repairs: Object.freeze(repairs),
  });
}
