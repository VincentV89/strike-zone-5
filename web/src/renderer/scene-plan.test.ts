// T-RN-07 to T-RN-10 (asset gate), T-RN-15 to T-RN-21 (scene plan), T-RN-111 to T-RN-114 and
// T-RN-129 (typed-array kind corpus, order, hang guard). The gate and the plan run over the real
// Desert Compound map and its real procedural batches (the surface port is a fake that returns a
// plain object). Status: written, run only under a Bun stand-in.

import { beforeAll, describe, expect, it } from 'vitest';
import { ASSET_CONFIG, ASSET_RNG_SEED, AssetLoader } from '../assets/index';
import { getMap } from '../maps/index';
import { QUALITY_PROFILES } from '../quality-profile/index';
import { createRng } from '../sim-core/index';
import type { Vec3 } from '../sim-core/index';
import { RENDERER_CONFIG } from './renderer-config';
import { checkSceneInput, fitShadow, lightBasis, planScene, texelSizeM } from './scene-plan';
import type { SceneInputCode } from './scene-plan';

const MAP = getMap('desert-compound');
let ASSETS: ReturnType<typeof copyAssets>;

function copyAssets(real: {
  mapId: string;
  geometry: readonly unknown[];
  textures: readonly unknown[];
}): { mapId: string; geometry: unknown[]; textures: unknown[] } {
  return { mapId: real.mapId, geometry: [...real.geometry], textures: [...real.textures] };
}

beforeAll(async () => {
  const loader = new AssetLoader({
    quality: QUALITY_PROFILES.medium,
    rng: createRng(ASSET_RNG_SEED).fork('assets'),
    surfaces: { create: (edge: number) => ({ edge }) },
  });
  ASSETS = copyAssets(await loader.load(MAP, () => undefined));
});

function patchBatch(index: number, patch: Record<string, unknown>) {
  return {
    ...ASSETS,
    geometry: ASSETS.geometry.map((batch, i) => (i === index ? { ...(batch as object), ...patch } : batch)),
  };
}

function batchOf(index: number): { solidCount: number; positions: Float32Array; indices: Uint32Array; normals: Float32Array; uvs: Float32Array } {
  return ASSETS.geometry[index] as ReturnType<typeof batchOf>;
}

function deepFrozen(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return true;
  return Object.isFrozen(value) && Object.values(value).every(deepFrozen);
}

function everyNumberFinite(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || value === null) return true;
  return Object.values(value).every(everyNumberFinite);
}

describe('checkSceneInput (BR-RN-06, T-RN-07 to T-RN-10)', () => {
  it('accepts the real map with its real assets', () => {
    expect(checkSceneInput(MAP, ASSETS)).toBe('ok');
    expect(ASSETS.geometry.length).toBe(MAP.materials.length);
  });

  it('map-mismatch', () => {
    expect(checkSceneInput(MAP, { ...ASSETS, mapId: 'industrial-warehouse' })).toBe('map-mismatch');
    expect(checkSceneInput({ ...MAP, id: 5 }, ASSETS)).toBe('map-mismatch');
    expect(checkSceneInput(null, ASSETS)).toBe('map-mismatch');
    expect(checkSceneInput(MAP, null)).toBe('map-mismatch');
  });

  it('material-count', () => {
    expect(checkSceneInput(MAP, { ...ASSETS, geometry: ASSETS.geometry.slice(1) })).toBe('material-count');
    expect(checkSceneInput(MAP, { ...ASSETS, textures: [...ASSETS.textures, ASSETS.textures[0]] })).toBe('material-count');
    const sixteen = Array.from({ length: 16 }, () => 'sand-ground');
    const big = { ...MAP, materials: sixteen };
    const bigAssets = {
      ...ASSETS,
      geometry: sixteen.map(() => ASSETS.geometry[0]),
      textures: sixteen.map(() => ASSETS.textures[0]),
    };
    expect(sixteen.length).toBeGreaterThan(ASSET_CONFIG.MAX_MATERIALS);
    expect(checkSceneInput(big, bigAssets)).toBe('material-count');
    const huge = new Proxy([], {
      get(target, key) {
        return key === 'length' ? 1e9 : Reflect.get(target, key);
      },
    });
    expect(checkSceneInput({ ...MAP, materials: huge }, { ...ASSETS, geometry: huge, textures: huge })).toBe('material-count');
    expect(checkSceneInput({ ...MAP, materials: 'x' }, ASSETS)).toBe('material-count');
  });

  it('material-order', () => {
    const swapped = { ...ASSETS, geometry: [...ASSETS.geometry] };
    swapped.geometry[0] = ASSETS.geometry[1];
    swapped.geometry[1] = ASSETS.geometry[0];
    expect(checkSceneInput(MAP, swapped)).toBe('material-order');
    const textures = [...ASSETS.textures];
    textures[2] = { ...(textures[2] as object), id: 'steel-beam' };
    expect(checkSceneInput(MAP, { ...ASSETS, textures })).toBe('material-order');
    expect(checkSceneInput({ ...MAP, materials: [5, ...MAP.materials.slice(1)] }, ASSETS)).toBe('material-order');
  });

  it('batch-counts', () => {
    const real = batchOf(0).solidCount;
    expect(checkSceneInput(MAP, patchBatch(0, { solidCount: real + 1 }))).toBe('batch-counts');
    for (const bad of [-1, 1.5, ASSET_CONFIG.MAX_GEOMETRY_SOLIDS + 1, '3', null, Number.NaN]) {
      expect(checkSceneInput(MAP, patchBatch(0, { solidCount: bad }))).toBe('batch-counts');
    }
    expect(checkSceneInput({ ...MAP, solids: undefined }, ASSETS)).toBe('batch-counts');
    expect(checkSceneInput({ ...MAP, solids: MAP.solids.slice(1) }, ASSETS)).toBe('batch-counts');
    expect(checkSceneInput({ ...MAP, solids: [...MAP.solids, MAP.solids[0]] }, ASSETS)).toBe('batch-counts');
  });

  it('batch-shape and batch-counts for kinds and lengths (T-RN-129)', () => {
    const b = batchOf(0);
    const resizable = Reflect.construct(ArrayBuffer, [b.positions.byteLength, { maxByteLength: b.positions.byteLength * 2 }]);
    const shared = new SharedArrayBuffer(b.positions.byteLength);
    const corpus: Array<[string, Record<string, unknown>, SceneInputCode]> = [
      ['plain array positions', { positions: Array.from(b.positions) }, 'batch-shape'],
      ['Int32Array indices', { indices: new Int32Array(b.indices) }, 'batch-shape'],
      ['Float64Array normals', { normals: new Float64Array(b.normals) }, 'batch-shape'],
      ['shared buffer', { positions: new Float32Array(shared) }, 'batch-shape'],
      ['resizable buffer', { positions: new Float32Array(resizable) }, 'batch-shape'],
      ['positions not a multiple of 3', { positions: b.positions.subarray(0, b.positions.length - 1) }, 'batch-shape'],
      ['short normals', { normals: b.normals.subarray(0, b.normals.length - 3) }, 'batch-shape'],
      ['short uvs', { uvs: b.uvs.subarray(0, b.uvs.length - 2) }, 'batch-shape'],
      ['indices not a multiple of 3', { indices: b.indices.subarray(0, b.indices.length - 1) }, 'batch-shape'],
      ['one vertex too many', { positions: new Float32Array(b.positions.length + 3), normals: new Float32Array(b.positions.length + 3), uvs: new Float32Array(b.uvs.length + 2) }, 'batch-counts'],
      ['one triangle too many', { indices: new Uint32Array(b.indices.length + 3) }, 'batch-counts'],
      ['missing positions', { positions: undefined }, 'batch-shape'],
      ['null indices', { indices: null }, 'batch-shape'],
    ];
    for (const [name, patch, expected] of corpus) {
      expect(checkSceneInput(MAP, patchBatch(0, patch)), name).toBe(expected);
    }
    expect(corpus.length).toBe(13);
  });

  it('batch-index and batch-finite are the last two scans', () => {
    const b = batchOf(0);
    const vertices = ASSET_CONFIG.VERTICES_PER_SOLID * b.solidCount;
    for (const bad of [vertices, vertices + 1, 0xffffffff]) {
      const indices = new Uint32Array(b.indices);
      indices[indices.length - 1] = bad;
      expect(checkSceneInput(MAP, patchBatch(0, { indices }))).toBe('batch-index');
    }
    const lastOk = new Uint32Array(b.indices);
    lastOk[0] = vertices - 1;
    expect(checkSceneInput(MAP, patchBatch(0, { indices: lastOk }))).toBe('ok');
    for (const bad of [Number.NaN, Infinity, -Infinity, 1e39]) {
      const positions = new Float32Array(b.positions);
      positions[positions.length - 1] = bad;
      expect(checkSceneInput(MAP, patchBatch(0, { positions }))).toBe('batch-finite');
    }
  });

  it('checks the index scan before the finite scan and shape before both', () => {
    const b = batchOf(0);
    const positions = new Float32Array(b.positions);
    positions[0] = Number.NaN;
    const indices = new Uint32Array(b.indices);
    indices[0] = 0xffffffff;
    expect(checkSceneInput(MAP, patchBatch(0, { positions, indices }))).toBe('batch-index');
    expect(checkSceneInput(MAP, patchBatch(0, { positions, indices, uvs: new Float32Array(1) }))).toBe('batch-shape');
  });

  it('texture-surface', () => {
    for (const bad of [null, undefined, 5, 'canvas']) {
      const textures = [...ASSETS.textures];
      textures[3] = { ...(textures[3] as object), surface: bad };
      expect(checkSceneInput(MAP, { ...ASSETS, textures })).toBe('texture-surface');
    }
  });

  it('never throws for a hostile corpus (T-RN-10)', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const revokedList = Proxy.revocable([], {});
    revokedList.revoke();
    const trap = new Proxy({}, { get() { throw new Error('trap'); } });
    const hostile: unknown[] = [null, undefined, 0, 'x', [], {}, () => 1, revoked.proxy, revokedList.proxy, trap, Symbol('s')];
    let calls = 0;
    for (const a of hostile) {
      for (const b of hostile) {
        expect(() => checkSceneInput(a, b)).not.toThrow();
        calls += 1;
      }
    }
    expect(calls).toBe(hostile.length * hostile.length);
    const hostileBatches = { ...ASSETS, geometry: ASSETS.geometry.map(() => revoked.proxy) };
    expect(checkSceneInput(MAP, hostileBatches)).toBe('material-order');
    const hostileMaterials = { ...MAP, materials: revokedList.proxy };
    expect(checkSceneInput(hostileMaterials, ASSETS)).toBe('material-count');
  });

  it('is a hang guard, not a performance figure: 100 gate calls on the real map in 2 s', () => {
    for (let i = 0; i < 100; i += 1) expect(checkSceneInput(MAP, ASSETS)).toBe('ok');
  }, 2000);
});

describe('planScene (BR-RN-10 to BR-RN-17, T-RN-15 to T-RN-21)', () => {
  const plan = () => planScene(MAP, ASSETS);

  it('has one entry per batch with solids, in order, and the solid counts add up', () => {
    const p = plan();
    expect(p.mapId).toBe(MAP.id);
    expect(p.batches.length).toBe(8);
    expect(p.batches.reduce((sum, entry) => sum + entry.solidCount, 0)).toBe(MAP.solids.length);
    let previous = -1;
    for (const entry of p.batches) {
      expect(entry.index).toBeGreaterThan(previous);
      previous = entry.index;
      expect(entry.materialId).toBe(MAP.materials[entry.index]);
      expect(entry.vertexCount).toBe(ASSET_CONFIG.VERTICES_PER_SOLID * entry.solidCount);
      expect(entry.indexCount).toBe(ASSET_CONFIG.INDICES_PER_SOLID * entry.solidCount);
    }
  });

  it('skips an empty batch without an error', () => {
    const emptied = patchBatch(2, { solidCount: 0 });
    const p = planScene(MAP, emptied);
    expect(p.batches.some((entry) => entry.index === 2)).toBe(false);
    expect(p.batches.length).toBe(7);
  });

  it('passes colours through and scales intensities by pi (T-RN-16)', () => {
    const p = plan();
    expect(RENDERER_CONFIG.LIGHT_UNIT_SCALE).toBe(Math.PI);
    const l = MAP.lighting;
    expect(p.sun.colour).toBe(l.sunColor);
    expect(p.sun.intensity).toBe(l.sunIntensity * Math.PI);
    expect(p.hemisphere.sky).toBe(l.skyColor);
    expect(p.hemisphere.ground).toBe(l.groundColor);
    expect(p.hemisphere.intensity).toBe(l.ambientIntensity * Math.PI);
    expect(p.background).toBe(l.backgroundColor);
    expect(p.fog).toEqual({ colour: l.fog.color, near: l.fog.near, far: l.fog.far });
    expect(p.repairs).toEqual([]);
  });

  it('puts the sun one half diagonal plus one margin behind the centre (T-RN-18, CG-D2)', () => {
    const p = plan();
    const b = MAP.bounds;
    const centre = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, z: (b.min.z + b.max.z) / 2 };
    const half = 0.5 * Math.hypot(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z);
    expect(Math.abs(Math.hypot(p.sun.forward.x, p.sun.forward.y, p.sun.forward.z) - 1)).toBeLessThan(1e-12);
    expect(p.sun.target).toEqual(centre);
    const behind = half + RENDERER_CONFIG.SHADOW_MARGIN_M;
    expect(p.sun.position.x).toBeCloseTo(centre.x - p.sun.forward.x * behind, 9);
    expect(p.sun.position.y).toBeCloseTo(centre.y - p.sun.forward.y * behind, 9);
    expect(p.sun.position.z).toBeCloseTo(centre.z - p.sun.forward.z * behind, 9);
    expect(p.initialEye).toEqual(centre);
    const dir = MAP.lighting.sunDirection;
    const length = Math.hypot(dir.x, dir.y, dir.z);
    expect(p.sun.forward.x).toBeCloseTo(dir.x / length, 12);
    expect(p.sun.forward.y).toBeCloseTo(dir.y / length, 12);
    expect(p.sun.forward.z).toBeCloseTo(dir.z / length, 12);
  });

  it('sets the camera far plane from the diagonal, not from the fog (BR-RN-16)', () => {
    const b = MAP.bounds;
    const diagonal = Math.hypot(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z);
    expect(plan().cameraFar).toBeCloseTo(Math.max(10, Math.min(2000, diagonal + 1)), 9);
    const tiny = planScene({ ...MAP, bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } } }, ASSETS);
    expect(tiny.cameraFar).toBe(RENDERER_CONFIG.FAR_MIN_M);
    const huge = planScene({ ...MAP, bounds: { min: { x: -1000, y: -1000, z: -1000 }, max: { x: 1000, y: 1000, z: 1000 } } }, ASSETS);
    expect(huge.cameraFar).toBe(RENDERER_CONFIG.FAR_MAX_M);
    const shortFog = planScene({ ...MAP, lighting: { ...MAP.lighting, fog: { color: 0, near: 1, far: 2 } } }, ASSETS);
    expect(shortFog.cameraFar).toBe(plan().cameraFar);
  });

  it('repairs a bad sun direction with the default and never gives a NaN (T-RN-17)', () => {
    const bad: unknown[] = [
      { x: 0, y: 0, z: 0 },
      { x: Number.NaN, y: -1, z: 0 },
      { x: Infinity, y: 0, z: 0 },
      { x: 1e-9, y: 1e-9, z: 1e-9 },
      { x: '1', y: 0, z: 0 },
      null,
      undefined,
      5,
    ];
    for (const direction of bad) {
      const p = planScene({ ...MAP, lighting: { ...MAP.lighting, sunDirection: direction } }, ASSETS);
      expect(p.repairs).toContain('sun-direction');
      expect(everyNumberFinite(p)).toBe(true);
      expect(Math.abs(Math.hypot(p.sun.forward.x, p.sun.forward.y, p.sun.forward.z) - 1)).toBeLessThan(1e-12);
      expect(p.sun.forward.y).toBeLessThan(0);
    }
    const huge = planScene({ ...MAP, lighting: { ...MAP.lighting, sunDirection: { x: 1e200, y: -1e200, z: 0 } } }, ASSETS);
    expect(huge.repairs).not.toContain('sun-direction');
    expect(huge.sun.forward.x).toBeCloseTo(Math.SQRT1_2, 12);
  });

  it('repairs intensities, colours, fog and bounds and lists each repair once', () => {
    const l = MAP.lighting;
    const p1 = planScene({ ...MAP, lighting: { ...l, sunIntensity: -1, ambientIntensity: Number.NaN } }, ASSETS);
    expect(p1.repairs).toEqual(['intensity']);
    expect(p1.sun.intensity).toBe(0);
    expect(p1.hemisphere.intensity).toBe(0);
    const p2 = planScene({ ...MAP, lighting: { ...l, sunIntensity: RENDERER_CONFIG.INTENSITY_MAX + 1 } }, ASSETS);
    expect(p2.sun.intensity).toBe(0);
    const p3 = planScene({ ...MAP, lighting: { ...l, sunColor: -1, skyColor: 1.5, groundColor: 0x1000000, backgroundColor: 'red' } }, ASSETS);
    expect(p3.repairs).toEqual(['colour']);
    for (const c of [p3.sun.colour, p3.hemisphere.sky, p3.hemisphere.ground, p3.background]) {
      expect(c).toBe(RENDERER_CONFIG.DEFAULT_COLOUR);
    }
    for (const fog of [undefined, null, { color: 0, near: 50, far: 50 }, { color: 0, near: -1, far: 10 }, { color: 0, near: Number.NaN, far: 10 }]) {
      const p = planScene({ ...MAP, lighting: { ...l, fog } }, ASSETS);
      expect(p.fog).toBeNull();
      expect(p.repairs).toEqual(['fog']);
    }
    const p4 = planScene({ ...MAP, bounds: { min: { x: 5, y: 0, z: 0 }, max: { x: -5, y: 1, z: 1 } } }, ASSETS);
    expect(p4.repairs).toEqual(['bounds']);
    expect(everyNumberFinite(p4)).toBe(true);
  });

  it('is deterministic, deep frozen and holds no reference to its input (T-RN-21)', () => {
    const a = plan();
    const b = plan();
    expect(a).toEqual(b);
    expect(deepFrozen(a)).toBe(true);
    expect(a.sun.target).not.toBe(MAP.bounds.min);
    const live = { ...MAP, lighting: { ...MAP.lighting, sunDirection: { x: -0.5, y: -0.8, z: -0.3 } } };
    const before = planScene(live, ASSETS);
    live.lighting.sunDirection.x = 9;
    expect(planScene({ ...MAP, lighting: { ...MAP.lighting, sunDirection: { x: -0.5, y: -0.8, z: -0.3 } } }, ASSETS)).toEqual(before);
  });
});

describe('light basis and shadow fit (BR-RN-13, T-RN-19, T-RN-20)', () => {
  const b = MAP.bounds;
  const centre: Vec3 = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, z: (b.min.z + b.max.z) / 2 };
  const half = 0.5 * Math.hypot(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z);
  const dot = (p: Vec3, q: Vec3): number => p.x * q.x + p.y * q.y + p.z * q.z;
  const cross = (p: Vec3, q: Vec3): Vec3 => ({ x: p.y * q.z - p.z * q.y, y: p.z * q.x - p.x * q.z, z: p.x * q.y - p.y * q.x });

  function directions(): Vec3[] {
    const out: Vec3[] = [];
    for (let az = 0; az < 360; az += 15) {
      for (const el of [-89.9, -85, -68, -51, -34, -17, -5, -1, 0, 1, 5, 17, 34, 51, 68, 85, 89.9]) {
        const a = (az * Math.PI) / 180;
        const e = (el * Math.PI) / 180;
        out.push({ x: Math.cos(e) * Math.sin(a), y: Math.sin(e), z: Math.cos(e) * Math.cos(a) });
      }
    }
    out.push({ x: 0, y: -1, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
    return out;
  }

  it('builds an orthonormal right-handed basis, with the reference three.js lookAt uses', () => {
    let evaluated = 0;
    for (const f of directions()) {
      const { reference, right, up } = lightBasis(f);
      expect(Math.abs(Math.hypot(right.x, right.y, right.z) - 1)).toBeLessThan(1e-12);
      expect(Math.abs(Math.hypot(up.x, up.y, up.z) - 1)).toBeLessThan(1e-9);
      expect(Math.abs(dot(right, up))).toBeLessThan(1e-9);
      expect(Math.abs(dot(right, f))).toBeLessThan(1e-9);
      expect(Math.abs(dot(up, f))).toBeLessThan(1e-9);
      const handed = cross(right, up);
      expect(Math.abs(handed.x + f.x) + Math.abs(handed.y + f.y) + Math.abs(handed.z + f.z)).toBeLessThan(1e-9);
      expect(reference).toEqual(Math.abs(f.y) > 0.99 ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 });
      evaluated += 1;
    }
    expect(evaluated).toBeGreaterThanOrEqual(200);
  });

  it('contains all 8 corners of the bounds for at least 200 sun directions', () => {
    let evaluated = 0;
    for (const f of directions()) {
      const fit = fitShadow(b, f);
      const { right, up } = lightBasis(f);
      expect(fit.near).toBeGreaterThanOrEqual(0.1);
      expect(fit.far).toBeGreaterThan(fit.near);
      let minDepth = Infinity;
      let maxDepth = -Infinity;
      for (let corner = 0; corner < 8; corner += 1) {
        const p: Vec3 = {
          x: ((corner & 1) === 0 ? b.min.x : b.max.x) - centre.x,
          y: ((corner & 2) === 0 ? b.min.y : b.max.y) - centre.y,
          z: ((corner & 4) === 0 ? b.min.z : b.max.z) - centre.z,
        };
        const depth = half + RENDERER_CONFIG.SHADOW_MARGIN_M + dot(p, f);
        expect(dot(p, right)).toBeGreaterThanOrEqual(fit.left);
        expect(dot(p, right)).toBeLessThanOrEqual(fit.right);
        expect(dot(p, up)).toBeGreaterThanOrEqual(fit.bottom);
        expect(dot(p, up)).toBeLessThanOrEqual(fit.top);
        expect(depth).toBeGreaterThanOrEqual(fit.near);
        expect(depth).toBeLessThanOrEqual(fit.far);
        minDepth = Math.min(minDepth, depth);
        maxDepth = Math.max(maxDepth, depth);
      }
      // The planes sit exactly one margin outside the nearest and farthest corner (the near
      // plane only rises to its 0.1 floor).
      expect(fit.far).toBeCloseTo(maxDepth + RENDERER_CONFIG.SHADOW_MARGIN_M, 9);
      const rawNear = minDepth - RENDERER_CONFIG.SHADOW_MARGIN_M;
      expect(fit.near).toBeCloseTo(Math.max(0.1, rawNear), 9);
      expect(fit.widthM).toBeCloseTo(fit.right - fit.left, 9);
      expect(fit.heightM).toBeCloseTo(fit.top - fit.bottom, 9);
      evaluated += 1;
    }
    expect(evaluated).toBeGreaterThanOrEqual(200);
  });

  it('gives the recorded design figures for Map 1 and for a straight-down sun (T-RN-20)', () => {
    const p = planScene(MAP, ASSETS);
    const fit = p.sun.shadow;
    expect(fit.widthM).toBeGreaterThan(89.7);
    expect(fit.widthM).toBeLessThan(89.9);
    expect(fit.heightM).toBeGreaterThan(80.5);
    expect(fit.heightM).toBeLessThan(80.7);
    expect(texelSizeM(fit, 512) * 100).toBeCloseTo(17.5, 0);
    expect(texelSizeM(fit, 1024) * 100).toBeCloseTo(8.8, 0);
    expect(texelSizeM(fit, 2048) * 100).toBeCloseTo(4.4, 0);
    const down = fitShadow(b, { x: 0, y: -1, z: 0 });
    expect(down.widthM).toBeCloseTo(66, 6);
    expect(down.heightM).toBeCloseTo(66, 6);
    expect(down.reference).toEqual({ x: 0, y: 0, z: 1 });
  });
});
