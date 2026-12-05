/// <reference types="node" />
// The loader (T-PA-01, T-PA-04 to T-PA-17, T-PA-20 to T-PA-25, T-PA-27, T-PA-102, T-PA-106 to
// T-PA-109, T-PA-117, T-PA-119 to T-PA-120, T-PA-124 to T-PA-127, T-PA-131 to T-PA-133; BR-PA-01,
// BR-PA-04 to BR-PA-17, SEC-PA-06 to SEC-PA-08, SDD-PA-1, 2, 6, 10, 12, 14).
//
// Every port is a stub defined in this file. The unit has no sim-core edge, so the Rng is a small
// counter-based generator with a pure fork. Helpers are not shared through a non-test file.

import { describe, expect, it, vi } from 'vitest';
import { MATERIAL_IDS } from '../maps/index';
import type { MapDefinition } from '../maps/index';
import { QUALITY_PROFILES } from '../quality-profile/index';
import type { AssetRng } from './asset-config';
import { AssetConfigError, AssetLoadError } from './asset-errors';
import type { ProgressLabel } from './asset-errors';
import { AssetLoader } from './asset-loader';
import type { AssetLoaderOptions, LoadedAssets, ProgressFn, SurfacePort } from './asset-loader';
import { AUDIO_RECIPES } from './audio-recipes';

// ---- stubs ----

function mix32(x: number): number {
  let h = x >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

interface RngLog {
  forks: string[];
  draws: number;
}

function makeRng(key: number, log: RngLog | null): AssetRng {
  let a = mix32(key);
  let b = mix32(key ^ 0x9e3779b9);
  let c = mix32(key + 0x7f4a7c15);
  let d = 1;
  const next32 = (): number => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };
  for (let i = 0; i < 12; i += 1) next32();
  return {
    next(): number {
      if (log !== null) log.draws += 1;
      return next32() / 4294967296;
    },
    fork(label: string): AssetRng {
      if (log !== null) log.forks.push(label);
      let h = key >>> 0;
      for (let i = 0; i < label.length; i += 1) h = mix32(h ^ (label.charCodeAt(i) + Math.imul(i, 0x9e3779b1)));
      return makeRng(h, log);
    },
  };
}

/** A fork that depends on how many forks happened before it: the documented hazard of SDD-PA-13. */
function makeConsumingRng(key: number): AssetRng {
  let forks = 0;
  return {
    next: (): number => 0.5,
    fork(label: string): AssetRng {
      forks += 1;
      let h = key >>> 0;
      for (let i = 0; i < label.length; i += 1) h = mix32(h ^ (label.charCodeAt(i) + Math.imul(i, 0x9e3779b1)));
      return makeRng(h + forks, null);
    },
  };
}

function fnv32(bytes: Uint8ClampedArray): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    h ^= bytes[i] as number;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

interface SurfaceLog {
  created: { edge: number; pixels: Uint8ClampedArray; hashAtCreate: number }[];
}

function makeSurfaces(log: SurfaceLog): SurfacePort<string> {
  return {
    create(edge: number, rgba: Uint8ClampedArray): string {
      log.created.push({ edge, pixels: rgba, hashAtCreate: fnv32(rgba) });
      return 'surface-' + log.created.length;
    },
  };
}

interface Progress {
  calls: [number, number, string][];
}
const recorder = (progress: Progress): ((done: number, total: number, label: string) => void) => {
  return (done, total, label) => {
    progress.calls.push([done, total, label]);
  };
};

type Fixture = Record<string, unknown>;
const solid = (x: number, materialId: string): Fixture => ({
  box: { min: { x, y: 0, z: 0 }, max: { x: x + 1, y: 1, z: 1 } },
  materialId,
  tag: 'wall',
});
const mapOf = (materials: readonly string[], solids: readonly unknown[]): MapDefinition =>
  ({ id: 'desert-compound', solids, materials }) as unknown as MapDefinition;
const mapWith = (materials: readonly string[]): MapDefinition => mapOf(materials, materials.map((m, i) => solid(i * 2, m)));
const MAP3 = (): MapDefinition => mapWith(['sand-ground', 'adobe-wall', 'crate-wood']);

interface Setup {
  readonly loader: AssetLoader<string>;
  readonly rngLog: RngLog;
  readonly surfaceLog: SurfaceLog;
}
function setup(quality: unknown, extra: Partial<AssetLoaderOptions<string>>): Setup {
  const rngLog: RngLog = { forks: [], draws: 0 };
  const surfaceLog: SurfaceLog = { created: [] };
  const options = {
    quality,
    rng: makeRng(7, rngLog),
    surfaces: makeSurfaces(surfaceLog),
    ...extra,
  } as unknown as AssetLoaderOptions<string>;
  return { loader: new AssetLoader<string>(options), rngLog, surfaceLog };
}
const plain = (): Setup => setup(QUALITY_PROFILES.medium, {});

async function rejection(promise: Promise<unknown>): Promise<AssetLoadError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AssetLoadError);
    return error as AssetLoadError;
  }
  throw new Error('expected the load to reject');
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
};

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: unknown): void;
}
function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// ---- construction ----

describe('T-PA-01 and T-PA-102: the constructor', () => {
  const okRng = (): AssetRng => makeRng(1, null);
  const okSurfaces = (): SurfacePort<string> => ({ create: () => 'x' });
  const build = (options: unknown): AssetLoader<string> => new AssetLoader<string>(options as AssetLoaderOptions<string>);

  it('accepts a valid option object, with and without quality and yieldToHost', () => {
    expect(() => build({ quality: QUALITY_PROFILES.low, rng: okRng(), surfaces: okSurfaces() })).not.toThrow();
    expect(() => build({ rng: okRng(), surfaces: okSurfaces() })).not.toThrow();
    expect(() => build({ quality: null, rng: okRng(), surfaces: okSurfaces(), yieldToHost: () => Promise.resolve() })).not.toThrow();
    expect(() => build({ rng: okRng(), surfaces: okSurfaces(), yieldToHost: undefined })).not.toThrow();
  });

  it('throws AssetConfigError with its own literal for every malformed shape', () => {
    const rows: readonly (readonly [string, unknown, string])[] = [
      ['null', null, 'AssetLoader: options must be an object'],
      ['undefined', undefined, 'AssetLoader: options must be an object'],
      ['number', 5, 'AssetLoader: options must be an object'],
      ['string', 'opts', 'AssetLoader: options must be an object'],
      ['no rng', { surfaces: okSurfaces() }, 'AssetLoader: rng must have next and fork functions'],
      ['rng null', { rng: null, surfaces: okSurfaces() }, 'AssetLoader: rng must have next and fork functions'],
      ['rng without fork', { rng: { next: () => 0 }, surfaces: okSurfaces() }, 'AssetLoader: rng must have next and fork functions'],
      ['rng without next', { rng: { fork: () => ({}) }, surfaces: okSurfaces() }, 'AssetLoader: rng must have next and fork functions'],
      ['rng next not a function', { rng: { next: 1, fork: () => ({}) }, surfaces: okSurfaces() }, 'AssetLoader: rng must have next and fork functions'],
      ['no surfaces', { rng: okRng() }, 'AssetLoader: surfaces must have a create function'],
      ['surfaces without create', { rng: okRng(), surfaces: {} }, 'AssetLoader: surfaces must have a create function'],
      ['surfaces create not a function', { rng: okRng(), surfaces: { create: 5 } }, 'AssetLoader: surfaces must have a create function'],
      ['yield a string', { rng: okRng(), surfaces: okSurfaces(), yieldToHost: 'later' }, 'AssetLoader: yieldToHost must be a function when given'],
      ['yield null', { rng: okRng(), surfaces: okSurfaces(), yieldToHost: null }, 'AssetLoader: yieldToHost must be a function when given'],
    ];
    expect(rows.length).toBe(14);
    for (const [name, options, message] of rows) {
      let caught: unknown;
      try {
        build(options);
      } catch (error) {
        caught = error;
      }
      expect(caught, name).toBeInstanceOf(AssetConfigError);
      expect((caught as Error).message, name).toBe(message);
    }
  });

  it('a throwing getter on rng, surfaces or yieldToHost gives AssetConfigError, never the getter error', () => {
    for (const key of ['rng', 'surfaces', 'yieldToHost']) {
      const options: Record<string, unknown> = { rng: okRng(), surfaces: okSurfaces() };
      Object.defineProperty(options, key, {
        get: () => {
          throw new TypeError('getter of ' + key);
        },
        enumerable: true,
      });
      let caught: unknown;
      try {
        build(options);
      } catch (error) {
        caught = error;
      }
      expect(caught, key).toBeInstanceOf(AssetConfigError);
      expect((caught as Error).message, key).toBe('AssetLoader: the options could not be read');
    }
  });

  it('a throwing getter on a member of rng or surfaces gives AssetConfigError', () => {
    const rng = { fork: () => ({}) };
    Object.defineProperty(rng, 'next', {
      get: () => {
        throw new Error('next getter');
      },
    });
    expect(() => build({ rng, surfaces: okSurfaces() })).toThrow(AssetConfigError);
  });

  it('a revoked proxy as options gives AssetConfigError', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(() => build(revoked.proxy)).toThrow(AssetConfigError);
  });

  it('a throwing quality getter is not an error at construction and not at load: medium edge, getter never invoked', async () => {
    let calls = 0;
    const options: Record<string, unknown> = { rng: okRng(), surfaces: okSurfaces() };
    Object.defineProperty(options, 'quality', {
      get: () => {
        calls += 1;
        throw new Error('quality getter');
      },
      enumerable: true,
    });
    const loader = build(options);
    const result = await loader.load(MAP3(), () => undefined);
    expect(result.qualityId).toBe('medium');
    expect(result.textureEdge).toBe(256);
    expect(calls).toBe(0);
  });

  it('quality is read at each load from the retained options', async () => {
    const options = { quality: QUALITY_PROFILES.low, rng: okRng(), surfaces: okSurfaces() };
    const loader = build(options);
    expect((await loader.load(mapWith(['grating']), () => undefined)).textureEdge).toBe(128);
    options.quality = QUALITY_PROFILES.high;
    expect((await loader.load(mapWith(['grating']), () => undefined)).textureEdge).toBe(256);
  });

  it('a later change of rng on the caller object has no effect', async () => {
    const log: RngLog = { forks: [], draws: 0 };
    const options = { quality: QUALITY_PROFILES.low, rng: makeRng(1, log), surfaces: okSurfaces() } as { rng: AssetRng } & Record<string, unknown>;
    const loader = build(options);
    options.rng = makeRng(2, null);
    await loader.load(mapWith(['grating']), () => undefined);
    expect(log.forks).toEqual(['texture:grating']);
  });
});

// ---- result shape ----

describe('T-PA-04 and T-PA-05: the result', () => {
  it('holds mapId, qualityId, textureEdge, textures, geometry and audio, aligned with the materials', async () => {
    const { loader } = plain();
    const map = MAP3();
    const result = await loader.load(map, () => undefined);
    expect(Object.keys(result).sort()).toEqual(['audio', 'audioProblems', 'geometry', 'mapId', 'qualityId', 'textureEdge', 'textures']);
    expect(result.mapId).toBe('desert-compound');
    expect(result.qualityId).toBe('medium');
    expect(result.textureEdge).toBe(256);
    expect(result.textures.map((t) => t.id)).toEqual([...map.materials]);
    expect(result.geometry.map((g) => g.materialId)).toEqual([...map.materials]);
    for (const texture of result.textures) {
      expect(Object.keys(texture).sort()).toEqual(['edge', 'id', 'surface']);
      expect(texture.edge).toBe(result.textureEdge);
      expect(typeof texture.surface).toBe('string');
    }
    for (const batch of result.geometry) {
      expect(Object.keys(batch).sort()).toEqual(['indices', 'materialId', 'normals', 'positions', 'solidCount', 'uvs']);
      expect(batch.solidCount).toBe(1);
    }
    expect(result.audio).toBe(AUDIO_RECIPES);
    expect(result.audio.length).toBe(11);
    // T-PAD-1, success branch: the shipped table passes its validator, so there is no problem.
    expect(result.audioProblems).toEqual([]);
    expect(Object.isFrozen(result.audioProblems)).toBe(true);
  });

  it('freezes the containers and leaves the typed arrays unfrozen', async () => {
    const { loader } = plain();
    const result = await loader.load(MAP3(), () => undefined);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.textures)).toBe(true);
    expect(Object.isFrozen(result.geometry)).toBe(true);
    expect(Object.isFrozen(result.audio)).toBe(true);
    for (const texture of result.textures) expect(Object.isFrozen(texture)).toBe(true);
    for (const batch of result.geometry) {
      expect(Object.isFrozen(batch)).toBe(true);
      for (const array of [batch.positions, batch.normals, batch.uvs, batch.indices]) expect(Object.isFrozen(array)).toBe(false);
    }
  });

  it('a 1,024-solid load does not throw when the containers are frozen (SDD-PA-10)', async () => {
    const solids: unknown[] = [];
    for (let i = 0; i < 1024; i += 1) solids.push(solid(i % 500, 'grating'));
    const { loader } = setup(QUALITY_PROFILES.low, {});
    const result = await loader.load(mapOf(['grating'], solids), () => undefined);
    expect(result.geometry[0]?.solidCount).toBe(1024);
  });
});

// ---- progress ----

describe('T-PA-06 and T-PA-07: progress', () => {
  it('total is materials + 2 for 0, 1, 8 and 15 materials, with total + 1 calls', async () => {
    for (const count of [0, 1, 8, 15]) {
      const progress: Progress = { calls: [] };
      const { loader } = setup(QUALITY_PROFILES.low, {});
      await loader.load(mapWith(MATERIAL_IDS.slice(0, count)), recorder(progress));
      expect(progress.calls.length, 'count ' + count).toBe(count + 3);
      for (const call of progress.calls) expect(call[1]).toBe(count + 2);
      expect(progress.calls[progress.calls.length - 1]?.[0]).toBe(count + 2);
    }
  });

  it('is the exact sequence (0, start), (1, geometry), the textures in order, (total, audio-recipes)', async () => {
    const progress: Progress = { calls: [] };
    const { loader } = plain();
    await loader.load(MAP3(), recorder(progress));
    expect(progress.calls).toEqual([
      [0, 5, 'start'],
      [1, 5, 'geometry'],
      [2, 5, 'texture:sand-ground'],
      [3, 5, 'texture:adobe-wall'],
      [4, 5, 'texture:crate-wood'],
      [5, 5, 'audio-recipes'],
    ]);
    const one: Progress = { calls: [] };
    await plain().loader.load(mapWith(['grating']), recorder(one));
    expect(one.calls).toEqual([
      [0, 3, 'start'],
      [1, 3, 'geometry'],
      [2, 3, 'texture:grating'],
      [3, 3, 'audio-recipes'],
    ]);
  });

  it('done rises by exactly 1 per call and never exceeds total', async () => {
    const progress: Progress = { calls: [] };
    await plain().loader.load(mapWith(MATERIAL_IDS.slice(0, 15)), recorder(progress));
    let previous = -1;
    for (const [done, total] of progress.calls) {
      expect(done).toBe(previous + 1);
      expect(done).toBeLessThanOrEqual(total);
      previous = done;
    }
  });

  it('a map with zero solids and one with an unused material load', async () => {
    const empty = await plain().loader.load(mapOf(['grating', 'rust-plate'], []), () => undefined);
    expect(empty.textures.length).toBe(2);
    expect(empty.geometry.map((g) => g.solidCount)).toEqual([0, 0]);
    const unused = await plain().loader.load(mapOf(['grating', 'rust-plate'], [solid(0, 'grating')]), () => undefined);
    expect(unused.geometry.map((g) => g.solidCount)).toEqual([1, 0]);
    expect(unused.textures.length).toBe(2);
  });
});

describe('T-PA-08: the order of work', () => {
  it('a map that fails the geometry gate causes no surface creation and no draw', async () => {
    const { loader, surfaceLog, rngLog } = plain();
    const bad = mapOf(['crate-wood'], [solid(0, 'metal-sheet')]);
    const error = await rejection(loader.load(bad, () => undefined));
    expect(error.assetLabel).toBe('geometry');
    expect(surfaceLog.created.length).toBe(0);
    expect(rngLog.draws).toBe(0);
    expect(rngLog.forks.length).toBe(0);
  });
});

describe('T-PA-09: a slow asset gates the load', () => {
  it('stays pending while a surface creation is pending, then finishes with done equal to total', async () => {
    const gates: Deferred<string>[] = [];
    const surfaces: SurfacePort<string> = {
      create: () => {
        const gate = deferred<string>();
        gates.push(gate);
        return gate.promise;
      },
    };
    const progress: Progress = { calls: [] };
    const loader = new AssetLoader<string>({ quality: QUALITY_PROFILES.low, rng: makeRng(1, null), surfaces });
    let settled = false;
    const run = loader.load(MAP3(), recorder(progress)).then((value) => {
      settled = true;
      return value;
    });
    await flush();
    expect(settled).toBe(false);
    expect(gates.length).toBe(1);
    expect(progress.calls.map((c) => c[0])).toEqual([0, 1]);
    gates[0]?.resolve('first');
    await flush();
    expect(settled).toBe(false);
    expect(gates.length).toBe(2);
    expect(progress.calls.map((c) => c[0])).toEqual([0, 1, 2]);
    gates[1]?.resolve('second');
    await flush();
    gates[2]?.resolve('third');
    const result = await run;
    expect(settled).toBe(true);
    expect(result.textures.map((t) => t.surface)).toEqual(['first', 'second', 'third']);
    expect(progress.calls[progress.calls.length - 1]).toEqual([5, 5, 'audio-recipes']);
  });
});

describe('T-PA-10 and T-PA-11: yieldToHost', () => {
  it('is awaited after geometry and after each texture (M + 1), and not after the audio step', async () => {
    const order: string[] = [];
    const progress: Progress = { calls: [] };
    const { loader } = setup(QUALITY_PROFILES.low, {
      yieldToHost: () => {
        order.push('yield@' + progress.calls.length);
        return Promise.resolve();
      },
    });
    await loader.load(MAP3(), recorder(progress));
    expect(order).toEqual(['yield@2', 'yield@3', 'yield@4', 'yield@5']);
    expect(order.length).toBe(3 + 1);
  });

  it('is called 0 times when the map fails the gate', async () => {
    let calls = 0;
    const { loader } = setup(QUALITY_PROFILES.low, {
      yieldToHost: () => {
        calls += 1;
        return Promise.resolve();
      },
    });
    await rejection(loader.load(mapOf(['grating'], [5]), () => undefined));
    expect(calls).toBe(0);
  });

  it('the default is an already resolved promise', async () => {
    const { loader } = plain();
    await expect(loader.load(MAP3(), () => undefined)).resolves.toBeDefined();
  });
});

// ---- yield faults, re-entrancy, no-cancel and the progress type (T-PAD-2, 3, 4, 6) ----

describe('T-PAD-2: yield faults, each after proof that the faulted yield was reached', () => {
  it('maps the faulted yield to its label and lets non-promise results through', async () => {
    const rows: readonly (readonly [string, number, () => unknown, string | null])[] = [
      ['sync throw on the first yield', 1, () => { throw new Error('first'); }, 'geometry'],
      ['rejection on the third yield', 3, () => Promise.reject(new Error('third')), 'texture:adobe-wall'],
      ['undefined result on the second yield', 2, () => undefined, null],
      ['rejecting thenable on the first yield', 1, () => ({ then: (_ok: unknown, no: (e: unknown) => void): void => no(new Error('thenable')) }), 'geometry'],
    ];
    let sites = 0;
    for (const [name, at, fault, label] of rows) {
      let calls = 0;
      const { loader } = setup(QUALITY_PROFILES.low, {
        yieldToHost: (() => {
          calls += 1;
          return calls === at ? fault() : Promise.resolve();
        }) as never,
      });
      if (label === null) {
        await expect(loader.load(MAP3(), () => undefined), name).resolves.toBeDefined();
      } else {
        const error = await rejection(loader.load(MAP3(), () => undefined));
        expect(error.assetLabel, name).toBe(label);
      }
      expect(calls, name + ': the faulted yield was reached').toBeGreaterThanOrEqual(at);
      sites += 1;
    }
    expect(sites).toBe(4);
  });
});

describe('T-PAD-3: a load started inside onProgress', () => {
  it('completes and equals a solo load in texture count, geometry and pixels', async () => {
    const inner = setup(QUALITY_PROFILES.low, {});
    const solo = setup(QUALITY_PROFILES.low, {});
    const started: Promise<LoadedAssets<string>>[] = [];
    let calls = 0;
    const outer = await inner.loader.load(MAP3(), () => {
      calls += 1;
      if (calls === 2) started.push(inner.loader.load(MAP3(), () => undefined));
    });
    expect(started.length, 'the nested load was started').toBe(1);
    const nestedResult = await Promise.all(started).then((all) => all[0] as LoadedAssets<string>);
    const soloResult = await solo.loader.load(MAP3(), () => undefined);
    for (const result of [outer, nestedResult]) {
      expect(result.textures.length).toBe(soloResult.textures.length);
      expect(result.geometry.length).toBe(soloResult.geometry.length);
      for (let i = 0; i < result.geometry.length; i += 1) {
        expect(result.geometry[i]?.positions).toEqual(soloResult.geometry[i]?.positions);
        expect(result.geometry[i]?.indices).toEqual(soloResult.geometry[i]?.indices);
      }
    }
    const hashes = inner.surfaceLog.created.map((c) => c.hashAtCreate);
    expect(hashes.length).toBe(6);
    expect(new Set(hashes).size).toBe(3);
  });
});

describe('T-PAD-4: there is no cancel, so a host that gave up still gets progress (OB-DSN-PA-1)', () => {
  it('progress calls continue after another promise settled first, and the load still resolves', async () => {
    const gates: Deferred<string>[] = [];
    let creates = 0;
    const surfaces: SurfacePort<string> = {
      create: () => {
        creates += 1;
        if (creates < 3) return 'quick';
        const gate = deferred<string>();
        gates.push(gate);
        return gate.promise;
      },
    };
    const progress: Progress = { calls: [] };
    const loader = new AssetLoader<string>({ quality: QUALITY_PROFILES.low, rng: makeRng(1, null), surfaces });
    const run = loader.load(MAP3(), recorder(progress));
    await flush();
    expect(creates, 'the stall on the third texture was reached').toBe(3);
    expect(gates.length).toBe(1);
    const winner = await Promise.race([run.then(() => 'load'), Promise.resolve('gave up')]);
    expect(winner).toBe('gave up');
    const callsWhenGivenUp = progress.calls.length;
    expect(callsWhenGivenUp).toBe(4);
    gates[0]?.resolve('late');
    const result = await run;
    expect(progress.calls.length).toBeGreaterThan(callsWhenGivenUp);
    expect(progress.calls.length).toBe(6);
    expect(result.textures.map((t) => t.surface)).toEqual(['quick', 'quick', 'late']);
  });
});

describe('T-PAD-6: the progress callback type', () => {
  it('accepts a callback typed with string and one typed with ProgressLabel (checked by tsc)', async () => {
    const wide: (done: number, total: number, label: string) => void = () => undefined;
    const narrow: (done: number, total: number, label: ProgressLabel) => void = () => undefined;
    const fns: readonly ProgressFn[] = [wide, narrow];
    for (const fn of fns) await expect(plain().loader.load(MAP3(), fn)).resolves.toBeDefined();
    expect(fns.length).toBe(2);
  });
});

// ---- determinism, concurrency, reuse ----

describe('T-PA-12, T-PA-13 and T-PA-15: determinism, concurrency and reuse', () => {
  const same = (a: LoadedAssets<string>, b: LoadedAssets<string>): void => {
    expect(a.geometry.length).toBe(b.geometry.length);
    for (let i = 0; i < a.geometry.length; i += 1) {
      expect(a.geometry[i]?.positions).toEqual(b.geometry[i]?.positions);
      expect(a.geometry[i]?.uvs).toEqual(b.geometry[i]?.uvs);
      expect(a.geometry[i]?.indices).toEqual(b.geometry[i]?.indices);
    }
  };

  it('two loads of the same map with the same stream key give byte-identical pixels and geometry', async () => {
    const first = setup(QUALITY_PROFILES.low, {});
    const second = setup(QUALITY_PROFILES.low, {});
    const a = await first.loader.load(MAP3(), () => undefined);
    const b = await second.loader.load(MAP3(), () => undefined);
    same(a, b);
    expect(first.surfaceLog.created.map((c) => c.hashAtCreate)).toEqual(second.surfaceLog.created.map((c) => c.hashAtCreate));
    expect(first.surfaceLog.created.length).toBe(3);
  });

  it('one loader loading twice gives equal results', async () => {
    const { loader, surfaceLog } = setup(QUALITY_PROFILES.low, {});
    const a = await loader.load(MAP3(), () => undefined);
    const b = await loader.load(MAP3(), () => undefined);
    same(a, b);
    expect(surfaceLog.created.slice(0, 3).map((c) => c.hashAtCreate)).toEqual(surfaceLog.created.slice(3).map((c) => c.hashAtCreate));
  });

  it('two loads started together both resolve, are independent and equal', async () => {
    const { loader, surfaceLog } = setup(QUALITY_PROFILES.low, {});
    const p1: Progress = { calls: [] };
    const p2: Progress = { calls: [] };
    const [a, b] = await Promise.all([loader.load(MAP3(), recorder(p1)), loader.load(MAP3(), recorder(p2))]);
    same(a, b);
    expect(p1.calls.length).toBe(6);
    expect(p2.calls).toEqual(p1.calls);
    expect(surfaceLog.created.length).toBe(6);
    const hashes = surfaceLog.created.map((c) => c.hashAtCreate);
    expect(new Set(hashes).size).toBe(3);
    expect(a.textures[0]?.surface).not.toBe(b.textures[0]?.surface);
  });

  it('after a failed load the same loader loads a valid map normally', async () => {
    const { loader } = setup(QUALITY_PROFILES.low, {});
    await rejection(loader.load(mapOf(['grating'], [null]), () => undefined));
    const fresh = setup(QUALITY_PROFILES.low, {});
    same(await loader.load(MAP3(), () => undefined), await fresh.loader.load(MAP3(), () => undefined));
  });
});

describe('T-PA-131: the fork purity contract', () => {
  const checkForkPurity = (factory: () => AssetRng): boolean => {
    const rng = factory();
    const first = rng.fork('x');
    const before = [first.next(), first.next(), first.next()];
    rng.fork('y');
    rng.fork('z');
    const again = rng.fork('x');
    const after = [again.next(), again.next(), again.next()];
    return before.every((value, i) => value === after[i]);
  };

  it('the checker is true for the pure stub and false for the consuming stub', () => {
    expect(checkForkPurity(() => makeRng(5, null))).toBe(true);
    expect(checkForkPurity(() => makeConsumingRng(5))).toBe(false);
  });

  it('two concurrent loads on one pure rng equal each other and a solo load', async () => {
    const run = async (shared: AssetRng, count: number): Promise<number[][]> => {
      const log: SurfaceLog = { created: [] };
      const loader = new AssetLoader<string>({ quality: QUALITY_PROFILES.low, rng: shared, surfaces: makeSurfaces(log) });
      await Promise.all(Array.from({ length: count }, () => loader.load(MAP3(), () => undefined)));
      const per = log.created.map((c) => c.hashAtCreate);
      return count === 1 ? [per] : [per.filter((_, i) => i % 2 === 0), per.filter((_, i) => i % 2 === 1)];
    };
    const [solo] = await run(makeRng(3, null), 1);
    const both = await run(makeRng(3, null), 2);
    expect(both[0]).toEqual(solo);
    expect(both[1]).toEqual(solo);
  });

  it('with a consuming fork the loads differ (the documented hazard, not a unit defect)', async () => {
    const log: SurfaceLog = { created: [] };
    const loader = new AssetLoader<string>({ quality: QUALITY_PROFILES.low, rng: makeConsumingRng(3), surfaces: makeSurfaces(log) });
    await loader.load(mapWith(['grating']), () => undefined);
    await loader.load(mapWith(['grating']), () => undefined);
    expect(log.created[0]?.hashAtCreate).not.toBe(log.created[1]?.hashAtCreate);
  });
});

// ---- the argument gate ----

describe('T-PA-16 and T-PA-17: bad maps give one label each', () => {
  const lengthProxy = (length: unknown): unknown =>
    new Proxy([], {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'length') return { value: length, writable: true, enumerable: false, configurable: false };
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
  const revoked = Proxy.revocable({ id: 'desert-compound', solids: [], materials: [] }, {});
  revoked.revoke();
  const accessorMap = (): unknown => {
    const map: Record<string, unknown> = { id: 'desert-compound', materials: [] };
    Object.defineProperty(map, 'solids', { get: () => [], enumerable: true });
    return map;
  };
  const rows: readonly (readonly [string, unknown, string])[] = [
    ['null', null, 'map'],
    ['number', 5, 'map'],
    ['string', 'map', 'map'],
    ['array', [], 'map'],
    ['function', () => 1, 'map'],
    ['revoked proxy', revoked.proxy, 'map'],
    ['no arrays', { id: 'desert-compound' }, 'map'],
    ['solids not an array', { id: 'desert-compound', solids: {}, materials: [] }, 'map'],
    ['materials not an array', { id: 'desert-compound', solids: [], materials: 'x' }, 'map'],
    ['id outside MAP_IDS', { id: 'nowhere', solids: [], materials: [] }, 'map'],
    ['accessor solids', accessorMap(), 'map'],
    ['inherited fields only', Object.create({ id: 'desert-compound', solids: [], materials: [] }), 'map'],
    ['materials duplicate', { id: 'desert-compound', solids: [], materials: ['grating', 'grating'] }, 'materials'],
    ['materials unknown id', { id: 'desert-compound', solids: [], materials: ['nope'] }, 'materials'],
    ['materials 16 entries', { id: 'desert-compound', solids: [], materials: [...MATERIAL_IDS, 'grating'] }, 'materials'],
    ['materials non-string', { id: 'desert-compound', solids: [], materials: [5] }, 'materials'],
    ['materials constructor', { id: 'desert-compound', solids: [], materials: ['constructor'] }, 'materials'],
    ['solids length 1e9', { id: 'desert-compound', solids: lengthProxy(1e9), materials: [] }, 'geometry'],
    ['solid not an object', { id: 'desert-compound', solids: [3], materials: ['grating'] }, 'geometry'],
  ];

  it('rejects each with AssetLoadError, the expected label, zero surfaces and zero draws', async () => {
    expect(rows.length).toBe(19);
    for (const [name, map, label] of rows) {
      const { loader, surfaceLog, rngLog } = plain();
      const error = await rejection(loader.load(map as MapDefinition, () => undefined));
      expect(error.assetLabel, name).toBe(label);
      expect(surfaceLog.created.length, name).toBe(0);
      expect(rngLog.draws, name).toBe(0);
    }
  });

  it('a hostile map never throws synchronously from load', () => {
    const { loader } = plain();
    for (const [, map] of rows) {
      let promise: Promise<unknown> | undefined;
      expect(() => {
        promise = loader.load(map as MapDefinition, () => undefined);
      }).not.toThrow();
      promise?.catch(() => undefined);
    }
  });
});

describe('T-PA-26: geometry rejection through load', () => {
  const one = (min: number[], max: number[], material: string): MapDefinition =>
    mapOf(['crate-wood'], [{ box: { min: { x: min[0], y: min[1], z: min[2] }, max: { x: max[0], y: max[1], z: max[2] } }, materialId: material, tag: 'wall' }]);
  const rows: readonly (readonly [string, MapDefinition])[] = [
    ['NaN coordinate', one([NaN, 0, 0], [1, 1, 1], 'crate-wood')],
    ['coordinate 1001', one([0, 0, 0], [1001, 1, 1], 'crate-wood')],
    ['min above max on x', one([2, 0, 0], [1, 1, 1], 'crate-wood')],
    ['min above max on y', one([0, 2, 0], [1, 1, 1], 'crate-wood')],
    ['min above max on z', one([0, 0, 2], [1, 1, 1], 'crate-wood')],
    ['missing box', mapOf(['crate-wood'], [{ materialId: 'crate-wood' }])],
    ['unknown material', one([0, 0, 0], [1, 1, 1], 'nope')],
    ['1,025 solids', mapOf(['crate-wood'], new Array<unknown>(1025).fill(solid(0, 'crate-wood')))],
    ['non-object solid', mapOf(['crate-wood'], ['x'])],
  ];

  it('rejects each case with geometry', async () => {
    expect(rows.length).toBe(9);
    for (const [name, map] of rows) {
      const error = await rejection(plain().loader.load(map, () => undefined));
      expect(error.assetLabel, name).toBe('geometry');
    }
  });

  it('accepts the boundaries: exactly 1,000, zero thickness and 1,024 solids', async () => {
    await expect(plain().loader.load(one([-1000, 0, 0], [1000, 1, 1], 'crate-wood'), () => undefined)).resolves.toBeDefined();
    await expect(plain().loader.load(one([0, 0, 0], [0, 0, 0], 'crate-wood'), () => undefined)).resolves.toBeDefined();
    const many = mapOf(['crate-wood'], new Array<unknown>(1024).fill(solid(0, 'crate-wood')));
    await expect(setup(QUALITY_PROFILES.low, {}).loader.load(many, () => undefined)).resolves.toBeDefined();
  });
});

describe('T-PA-127: the quality corpus', () => {
  it('hostile quality values give the medium edge and qualityId medium, and the real ids give theirs', async () => {
    const getterQuality = { get id(): string { return 'low'; } };
    const revoked = Proxy.revocable({ id: 'low' }, {});
    revoked.revoke();
    const hostile: unknown[] = [null, undefined, 5, {}, { id: 'constructor' }, { id: '__proto__' }, Object.create({ id: 'low' }), getterQuality, revoked.proxy];
    for (const quality of hostile) {
      const result = await setup(quality, {}).loader.load(mapWith(['grating']), () => undefined);
      expect(result.textureEdge).toBe(256);
      expect(result.qualityId).toBe('medium');
    }
    const low = await setup({ id: 'low' }, {}).loader.load(mapWith(['grating']), () => undefined);
    expect([low.textureEdge, low.qualityId]).toEqual([128, 'low']);
    const high = await setup({ id: 'high' }, {}).loader.load(mapWith(['grating']), () => undefined);
    expect([high.textureEdge, high.qualityId]).toEqual([256, 'high']);
    const medium = await setup({ id: 'medium' }, {}).loader.load(mapWith(['grating']), () => undefined);
    expect([medium.textureEdge, medium.qualityId]).toEqual([256, 'medium']);
  });
});

// ---- failures ----

describe('T-PA-18 and T-PA-20 to T-PA-25: failures map to labels', () => {
  const secret = ['distinct', 'ive-', 'failure-text'].join('');

  it('a surface port that throws on the third texture rejects texture:<third id> with no later progress', async () => {
    let n = 0;
    const progress: Progress = { calls: [] };
    const { loader } = setup(QUALITY_PROFILES.low, {
      surfaces: {
        create: () => {
          n += 1;
          if (n === 3) throw new Error(secret);
          return 'ok';
        },
      },
    });
    const map = mapWith(['sand-ground', 'adobe-wall', 'crate-wood', 'grating']);
    const error = await rejection(loader.load(map, recorder(progress)));
    expect(error.assetLabel).toBe('texture:crate-wood');
    expect(error.message).toBe('Asset failed to load: texture:crate-wood');
    expect(error.message).not.toContain(secret);
    expect((error.cause as Error).message).toBe(secret);
    expect(progress.calls.map((c) => c[2])).toEqual(['start', 'geometry', 'texture:sand-ground', 'texture:adobe-wall']);
    expect(n).toBe(3);
  });

  it('a surface port that rejects asynchronously rejects with the texture label', async () => {
    const { loader } = setup(QUALITY_PROFILES.low, { surfaces: { create: () => Promise.reject(new Error(secret)) } });
    const error = await rejection(loader.load(MAP3(), () => undefined));
    expect(error.assetLabel).toBe('texture:sand-ground');
  });

  it('an rng whose fork throws, or whose next throws, rejects with the texture label', async () => {
    const forkThrows: AssetRng = {
      next: () => 0.5,
      fork: () => {
        throw new Error(secret);
      },
    };
    const nextThrows: AssetRng = {
      next: () => 0.5,
      fork: () => ({
        next: () => {
          throw new Error(secret);
        },
        fork: () => forkThrows,
      }),
    };
    for (const rng of [forkThrows, nextThrows]) {
      const { loader } = setup(QUALITY_PROFILES.low, { rng });
      const error = await rejection(loader.load(MAP3(), () => undefined));
      expect(error.assetLabel).toBe('texture:sand-ground');
      expect(error.message).not.toContain(secret);
    }
  });

  it('T-PA-23: draws outside [0, 1) reject texture:<id>; 0 and 0.9999999 are accepted', async () => {
    const stream = (value: unknown): AssetRng => {
      const child: AssetRng = { next: () => value as number, fork: () => child };
      return { next: () => 0.5, fork: () => child };
    };
    const bad: unknown[] = [NaN, 1, -0.1, '0.5', undefined, Infinity];
    for (const value of bad) {
      const { loader } = setup(QUALITY_PROFILES.low, { rng: stream(value) });
      const error = await rejection(loader.load(MAP3(), () => undefined));
      expect(error.assetLabel, String(value)).toBe('texture:sand-ground');
    }
    for (const value of [0, 0.9999999]) {
      const { loader } = setup(QUALITY_PROFILES.low, { rng: stream(value) });
      await expect(loader.load(MAP3(), () => undefined)).resolves.toBeDefined();
    }
  });

  it('T-PA-128: a child stream without next and fork rejects texture:<id>', async () => {
    const children: unknown[] = [undefined, null, 5, { next: () => 0.5 }, { fork: () => ({}) }];
    for (const child of children) {
      const { loader } = setup(QUALITY_PROFILES.low, { rng: { next: () => 0.5, fork: () => child as AssetRng } });
      const error = await rejection(loader.load(MAP3(), () => undefined));
      expect(error.assetLabel).toBe('texture:sand-ground');
      expect(error.cause).toBeInstanceOf(AssetConfigError);
    }
  });

  it('T-PA-24 and T-PA-107: onProgress throwing at call index n rejects progress-callback with n + 1 calls', async () => {
    const total = 5;
    for (let n = 0; n <= total; n += 1) {
      let count = 0;
      const { loader, surfaceLog } = plain();
      const error = await rejection(
        loader.load(MAP3(), () => {
          count += 1;
          if (count === n + 1) throw new Error(secret);
        }),
      );
      expect(error.assetLabel, 'index ' + n).toBe('progress-callback');
      expect(count, 'index ' + n).toBe(n + 1);
      expect(error.message).not.toContain(secret);
      if (n === 0) expect(surfaceLog.created.length).toBe(0);
    }
  });

  it('an onProgress that is not a function rejects progress-callback with zero surfaces and zero draws', async () => {
    for (const bad of [undefined, null, 5, 'fn', {}]) {
      const { loader, surfaceLog, rngLog } = plain();
      const error = await rejection(loader.load(MAP3(), bad as never));
      expect(error.assetLabel).toBe('progress-callback');
      expect(error.cause).toBeInstanceOf(AssetConfigError);
      expect(surfaceLog.created.length).toBe(0);
      expect(rngLog.draws).toBe(0);
    }
  });

  it('T-PA-25 and T-PA-108: yieldToHost values and failures', async () => {
    const thenable = { then: (): never => { throw new Error(secret); } };
    const succeed: unknown[] = [undefined, 5, null];
    for (const value of succeed) {
      const { loader } = setup(QUALITY_PROFILES.low, { yieldToHost: (() => value) as never });
      await expect(loader.load(MAP3(), () => undefined)).resolves.toBeDefined();
    }
    const failing: readonly (readonly [string, () => unknown])[] = [
      ['thenable that throws', () => thenable],
      ['rejected promise', () => Promise.reject(new Error(secret))],
      ['synchronous throw', () => { throw new Error(secret); }],
    ];
    for (const [name, produce] of failing) {
      const { loader } = setup(QUALITY_PROFILES.low, { yieldToHost: produce as never });
      const error = await rejection(loader.load(MAP3(), () => undefined));
      expect(error.assetLabel, name).toBe('geometry');
    }
  });

  it('a yield that fails after a texture carries that texture label', async () => {
    let calls = 0;
    const { loader } = setup(QUALITY_PROFILES.low, {
      yieldToHost: () => {
        calls += 1;
        return calls === 3 ? Promise.reject(new Error(secret)) : Promise.resolve();
      },
    });
    const error = await rejection(loader.load(MAP3(), () => undefined));
    expect(error.assetLabel).toBe('texture:adobe-wall');
  });
});

describe('T-PA-106: the value of onProgress is never read', () => {
  it('a returned proxy, a thenable with a throwing then getter and a handled rejected promise have no effect', async () => {
    let traps = 0;
    const counting = new Proxy(
      {},
      {
        get(): undefined {
          traps += 1;
          return undefined;
        },
        has(): boolean {
          traps += 1;
          return false;
        },
        getPrototypeOf(): null {
          traps += 1;
          return null;
        },
      },
    );
    let thenReads = 0;
    const thenable = {
      get then(): never {
        thenReads += 1;
        throw new Error('then read');
      },
    };
    const handled = Promise.reject(new Error('handled'));
    handled.catch(() => undefined);
    const returns: unknown[] = [counting, thenable, handled];
    for (const value of returns) {
      const { loader } = plain();
      const result = await loader.load(MAP3(), (() => value) as never);
      expect(result.textures.length).toBe(3);
    }
    expect(traps).toBe(0);
    expect(thenReads).toBe(0);
  });
});

describe('T-PA-119: a forged label cannot choose the rejection label', () => {
  const forged = (): AssetLoadError => new AssetLoadError('texture:crate-wood', 'forged');
  const values: readonly (readonly [string, () => unknown])[] = [
    ['forged AssetLoadError', forged],
    ['plain Error', () => new Error('plain')],
    ['string', () => 'text'],
    ['undefined', () => undefined],
  ];

  it('an onProgress that throws any of them gives progress-callback with the thrown value as cause', async () => {
    let sites = 0;
    for (const [name, make] of values) {
      const thrown = make();
      const { loader } = plain();
      const error = await rejection(
        loader.load(MAP3(), () => {
          throw thrown;
        }),
      );
      expect(error.assetLabel, name).toBe('progress-callback');
      expect(error.cause).toBe(thrown);
      sites += 1;
    }
    expect(sites).toBe(4);
  });

  it('a surface port, an rng and a yield that throw them give the label of their own step', async () => {
    let sites = 0;
    for (const [name, make] of values) {
      const thrown = make();
      const throwIt = (): never => {
        throw thrown;
      };
      const surfaceCase = await rejection(setup(QUALITY_PROFILES.low, { surfaces: { create: throwIt } }).loader.load(MAP3(), () => undefined));
      expect([name, surfaceCase.assetLabel]).toEqual([name, 'texture:sand-ground']);
      expect(surfaceCase.cause).toBe(thrown);
      const rngCase = await rejection(setup(QUALITY_PROFILES.low, { rng: { next: () => 0.5, fork: throwIt } }).loader.load(MAP3(), () => undefined));
      expect([name, rngCase.assetLabel]).toEqual([name, 'texture:sand-ground']);
      const yieldCase = await rejection(setup(QUALITY_PROFILES.low, { yieldToHost: throwIt }).loader.load(MAP3(), () => undefined));
      expect([name, yieldCase.assetLabel]).toEqual([name, 'geometry']);
      sites += 3;
    }
    expect(sites).toBe(12);
  });
});

describe('T-PA-120: concurrent loads that fail at different steps keep their own label', () => {
  it('two loads gated on separate promises reject with their own label and cause', async () => {
    const gates: Deferred<string>[] = [];
    const surfaces: SurfacePort<string> = {
      create: () => {
        const gate = deferred<string>();
        gates.push(gate);
        return gate.promise;
      },
    };
    const loader = new AssetLoader<string>({ quality: QUALITY_PROFILES.low, rng: makeRng(1, null), surfaces });
    const a = loader.load(mapWith(['sand-ground', 'crate-wood']), () => undefined);
    const b = loader.load(mapWith(['adobe-wall', 'grating']), () => undefined);
    const ea = rejection(a);
    const eb = rejection(b);
    await flush();
    expect(gates.length).toBe(2);
    const bCause = new Error('b failed');
    const aCause = new Error('a failed');
    gates[0]?.resolve('a first');
    gates[1]?.reject(bCause);
    await flush();
    expect(gates.length).toBe(3);
    gates[2]?.reject(aCause);
    const [errorA, errorB] = await Promise.all([ea, eb]);
    expect(errorB.assetLabel).toBe('texture:adobe-wall');
    expect(errorB.cause).toBe(bCause);
    expect(errorA.assetLabel).toBe('texture:crate-wood');
    expect(errorA.cause).toBe(aCause);
  });
});

describe('T-PA-125: the surface result gate', () => {
  it('null and undefined fail texture:<id>; a falsy but valid value is stored', async () => {
    for (const value of [null, undefined]) {
      const { loader } = setup(QUALITY_PROFILES.low, { surfaces: { create: () => value as never } });
      const error = await rejection(loader.load(MAP3(), () => undefined));
      expect(error.assetLabel).toBe('texture:sand-ground');
    }
    const zero = new AssetLoader<number>({ quality: QUALITY_PROFILES.low, rng: makeRng(1, null), surfaces: { create: () => 0 } });
    const result = await zero.load(mapWith(['grating']), () => undefined);
    expect(result.textures[0]?.surface).toBe(0);
  });
});

describe('T-PA-126: after the first failure nothing more happens, and the loader is reusable', () => {
  interface Counts {
    creates: number;
    forks: number;
    progress: number;
    yields: number;
  }
  const instrument = (failAt: { site: string; index: number }): { counts: Counts; options: Partial<AssetLoaderOptions<string>>; progress: () => void } => {
    const counts: Counts = { creates: 0, forks: 0, progress: 0, yields: 0 };
    const inner = makeRng(7, null);
    const options: Partial<AssetLoaderOptions<string>> = {
      rng: {
        next: () => inner.next(),
        fork: (label: string) => {
          counts.forks += 1;
          return inner.fork(label);
        },
      },
      surfaces: {
        create: () => {
          counts.creates += 1;
          if (failAt.site === 'create' && counts.creates === failAt.index + 1) throw new Error('create');
          return 'surface';
        },
      },
      yieldToHost: () => {
        counts.yields += 1;
        if (failAt.site === 'yield' && counts.yields === failAt.index + 1) return Promise.reject(new Error('yield'));
        return Promise.resolve();
      },
    };
    return {
      counts,
      options,
      progress: () => {
        counts.progress += 1;
        if (failAt.site === 'progress' && counts.progress === failAt.index + 1) throw new Error('progress');
      },
    };
  };

  it('holds at every progress index, every texture and every yield', async () => {
    let sites = 0;
    const plan: { site: string; count: number }[] = [
      { site: 'progress', count: 6 },
      { site: 'create', count: 3 },
      { site: 'yield', count: 4 },
    ];
    for (const { site, count } of plan) {
      for (let index = 0; index < count; index += 1) {
        const { counts, options, progress } = instrument({ site, index });
        const { loader } = setup(QUALITY_PROFILES.low, options);
        await rejection(loader.load(MAP3(), progress));
        const snapshot = { ...counts };
        await flush();
        expect({ ...counts }, site + ' ' + index).toEqual(snapshot);
        const again = await loader.load(MAP3(), () => undefined);
        expect(again.textures.length).toBe(3);
        sites += 1;
      }
    }
    expect(sites).toBe(13);
  });
});

describe('T-PA-109: buffers', () => {
  it('each create call gets a distinct array of length 4 * edge * edge, and nothing is rewritten after the call', async () => {
    const { loader, surfaceLog } = setup(QUALITY_PROFILES.low, {});
    await loader.load(MAP3(), () => undefined);
    expect(surfaceLog.created.length).toBe(3);
    const arrays = new Set(surfaceLog.created.map((c) => c.pixels));
    expect(arrays.size).toBe(3);
    for (const entry of surfaceLog.created) {
      expect(entry.pixels.length).toBe(4 * entry.edge * entry.edge);
      expect(fnv32(entry.pixels)).toBe(entry.hashAtCreate);
    }
  });

  it('two loads, also concurrent, return arrays that are not the same objects, and mutating one result leaves the other', async () => {
    const { loader } = setup(QUALITY_PROFILES.low, {});
    const [a, b] = await Promise.all([loader.load(MAP3(), () => undefined), loader.load(MAP3(), () => undefined)]);
    const first = a.geometry[0];
    const second = b.geometry[0];
    expect(first?.positions).not.toBe(second?.positions);
    expect(first?.positions.buffer).not.toBe(second?.positions.buffer);
    const before = Array.from(second?.positions ?? []);
    first?.positions.fill(123);
    expect(Array.from(second?.positions ?? [])).toEqual(before);
  });
});

describe('T-PA-27: no console, no network', () => {
  it('success and failure paths call no console method and no fetch', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
    const fetchStub = vi.fn(() => {
      throw new Error('fetch must not be called');
    });
    const original = (globalThis as { fetch?: unknown }).fetch;
    (globalThis as { fetch?: unknown }).fetch = fetchStub;
    try {
      await plain().loader.load(MAP3(), () => undefined);
      await rejection(plain().loader.load(mapOf(['grating'], [7]), () => undefined));
      await rejection(setup(QUALITY_PROFILES.low, { surfaces: { create: () => Promise.reject(new Error('x')) } }).loader.load(MAP3(), () => undefined));
      await rejection(plain().loader.load(MAP3(), (() => {
        throw new Error('x');
      }) as never));
    } finally {
      (globalThis as { fetch?: unknown }).fetch = original;
      for (const spy of spies) spy.mockRestore();
    }
    expect(fetchStub).not.toHaveBeenCalled();
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect(spies.length).toBe(6);
  });
});

describe('T-PA-117: hang guards (labelled as such, not performance evidence)', () => {
  const elapsedMs = (start: bigint): number => Number(process.hrtime.bigint() - start) / 1e6;

  it('a 1,024-solid, 15-material map loads with stub ports within 2 s', async () => {
    const solids: unknown[] = [];
    for (let i = 0; i < 1024; i += 1) solids.push(solid(i % 900, MATERIAL_IDS[i % 15] as string));
    const { loader } = setup(QUALITY_PROFILES.low, {});
    const start = process.hrtime.bigint();
    const result = await loader.load(mapOf([...MATERIAL_IDS], solids), () => undefined);
    expect(result.textures.length).toBe(15);
    expect(elapsedMs(start)).toBeLessThan(2000);
  });

  it('200 hostile-input rejections take less than 2 s', async () => {
    const { loader } = plain();
    const start = process.hrtime.bigint();
    for (let i = 0; i < 200; i += 1) {
      await rejection(loader.load((i % 2 === 0 ? null : { id: 'desert-compound', solids: [i], materials: ['grating'] }) as never, () => undefined));
    }
    expect(elapsedMs(start)).toBeLessThan(2000);
  });
});

describe('T-PA-133: snapshot facts', () => {
  it('each map field is read once per load and the first answer is used', async () => {
    const base = mapWith(['sand-ground', 'adobe-wall']) as unknown as Record<string, unknown>;
    const counts = new Map<string, number>();
    const proxy = new Proxy(base, {
      getOwnPropertyDescriptor(target, key) {
        const name = String(key);
        const count = (counts.get(name) ?? 0) + 1;
        counts.set(name, count);
        const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
        if (descriptor === undefined || count === 1) return descriptor;
        return { ...descriptor, value: name === 'id' ? 'industrial-warehouse' : [] };
      },
    });
    const result = await plain().loader.load(proxy as unknown as MapDefinition, () => undefined);
    expect(result.mapId).toBe('desert-compound');
    expect(result.textures.length).toBe(2);
    for (const key of ['id', 'solids', 'materials']) expect(counts.get(key), key).toBe(1);
  });

  it('no typed array of the snapshot is reachable from the result', async () => {
    const result = await plain().loader.load(MAP3(), () => undefined);
    const seen = new Set<unknown>();
    for (const batch of result.geometry) for (const array of [batch.positions, batch.normals, batch.uvs, batch.indices]) seen.add(array);
    expect(seen.size).toBe(12);
    for (const array of seen) expect(array instanceof Float64Array || array instanceof Uint8Array).toBe(false);
  });
});
