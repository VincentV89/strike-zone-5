// The loader: one async call that turns a MapDefinition and a quality profile into textures,
// geometry buffers and the audio recipe table (BR-PA-01, BR-PA-04 to BR-PA-17, SDD-PA-1, 2, 6, 10,
// 12, 14, 16).
//
// Shape rules that the scans enforce (ST-PA-6, 7, 14, 15):
//  - every step runs through `step` (awaits the value) or `callback` (never reads the value of
//    onProgress), and every thrown value becomes AssetLoadError(label of the step, caught value);
//    there is no rethrow, so a callback cannot choose the label of the rejection;
//  - the label is an argument, never stored, so two concurrent loads cannot overwrite each other;
//  - nothing is assigned to `this` outside the constructor;
//  - the result is built once, after the last port call, so a failed load has no partial value.
// The loader makes no network request, reads no file, logs nothing and has no timer. A surface port
// or yieldToHost that never settles keeps load pending; the deadline belongs to game-runtime.
// The audio recipe table is a Should-have seam: a table that fails its validator never rejects the
// load. The problem codes go to `audioProblems` and `audio` is then an empty list (D-PAD-1).

import type { MapDefinition, MapId, MaterialId } from '../maps/index';
import type { QualityProfile } from '../quality-profile/index';
import { ASSET_CONFIG, at, textureEdgeFor } from './asset-config';
import type { AssetRng, QualityId } from './asset-config';
import { AssetLoadError, fail } from './asset-errors';
import type { AssetLabel, ProgressLabel, TextureLabel } from './asset-errors';
import { AUDIO_RECIPES, validateAudioRecipes } from './audio-recipes';
import type { AudioProblem, AudioRecipe } from './audio-recipes';
import { batchesFromSnapshot, takeMapSnapshot } from './geometry';
import type { MaterialBatch } from './geometry';
import { generateTexturePixels } from './texture-pixels';

export interface SurfacePort<S> {
  /** `rgba` has length 4 * edge * edge and is not read again by the loader after this call. */
  create(edge: number, rgba: Uint8ClampedArray): S | Promise<S>;
}

export type ProgressFn = (done: number, total: number, label: ProgressLabel) => void;

export interface AssetLoaderOptions<S> {
  readonly quality: QualityProfile;
  readonly rng: AssetRng;
  readonly surfaces: SurfacePort<S>;
  readonly yieldToHost?: () => Promise<void>;
}

export interface TextureAsset<S> {
  readonly id: MaterialId;
  readonly edge: number;
  readonly surface: Awaited<S>;
}

export interface LoadedAssets<S> {
  readonly mapId: MapId;
  readonly qualityId: QualityId;
  readonly textureEdge: number;
  /** One per entry of def.materials, same order as `geometry`. */
  readonly textures: readonly TextureAsset<S>[];
  /** One per entry of def.materials. The typed arrays are read-only by obligation (OB-PA-1). */
  readonly geometry: readonly MaterialBatch[];
  /**
   * The real recipe table when `audioProblems` is empty, else an empty frozen list, so the audio
   * engine can never be handed a table the validator refused (D-PAD-1).
   */
  readonly audio: readonly AudioRecipe[];
  /** Problem codes of the audio recipe table. Frozen. A non-empty list never rejects the load. */
  readonly audioProblems: readonly AudioProblem[];
}

/** What `audio` holds when the recipe table fails its validator. */
const NO_AUDIO: readonly AudioRecipe[] = Object.freeze([]);

interface Ports<S> {
  readonly rng: AssetRng;
  readonly surfaces: SurfacePort<S>;
  readonly yieldHost: () => Promise<void>;
}

function defaultYield(): Promise<void> {
  return Promise.resolve();
}

/** Awaits the value of `work`. A thrown or rejected value becomes AssetLoadError with this label. */
async function step<T>(label: AssetLabel, work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (caught) {
    throw new AssetLoadError(label, caught);
  }
}

/**
 * Calls `work` as a statement and never reads what it returns, so a returned proxy, thenable or
 * rejected promise has no effect. `work` must be a block-bodied arrow.
 */
function callback(label: AssetLabel, work: () => void): void {
  try {
    work();
  } catch (caught) {
    throw new AssetLoadError(label, caught);
  }
}

/**
 * Reads the three port fields once, inside one try, and judges them after it. The try only reads.
 * Only AssetConfigError can leave this function.
 */
function readOptions<S>(opts: AssetLoaderOptions<S>): Ports<S> {
  let readFailed = false;
  let isObject = false;
  let rng: AssetRng | undefined;
  let surfaces: SurfacePort<S> | undefined;
  let yieldFn: (() => Promise<void>) | undefined;
  let rngNext: unknown;
  let rngFork: unknown;
  let create: unknown;
  try {
    isObject = typeof opts === 'object' && opts !== null;
    if (isObject) {
      rng = opts.rng;
      surfaces = opts.surfaces;
      yieldFn = opts.yieldToHost;
      rngNext = typeof rng === 'object' && rng !== null ? rng.next : undefined;
      rngFork = typeof rng === 'object' && rng !== null ? rng.fork : undefined;
      create = typeof surfaces === 'object' && surfaces !== null ? surfaces.create : undefined;
    }
  } catch {
    readFailed = true;
  }
  if (readFailed) fail('AssetLoader: the options could not be read');
  if (!isObject) fail('AssetLoader: options must be an object');
  if (rng === undefined || typeof rngNext !== 'function' || typeof rngFork !== 'function') {
    fail('AssetLoader: rng must have next and fork functions');
  }
  if (surfaces === undefined || typeof create !== 'function') {
    fail('AssetLoader: surfaces must have a create function');
  }
  if (yieldFn !== undefined && typeof yieldFn !== 'function') {
    fail('AssetLoader: yieldToHost must be a function when given');
  }
  return { rng, surfaces, yieldHost: yieldFn ?? defaultYield };
}

/**
 * Validates the shipped recipe table and returns the frozen problem list. It never rejects the load:
 * the audio table belongs to a Should-have story and must not block the Must-have loading path
 * (D-PAD-1, D-PAD-2).
 */
function checkAudioTable(): readonly AudioProblem[] {
  return Object.freeze(validateAudioRecipes(AUDIO_RECIPES));
}

export class AssetLoader<S> {
  private readonly opts: unknown;
  private readonly rng: AssetRng;
  private readonly surfaces: SurfacePort<S>;
  private readonly yieldHost: () => Promise<void>;

  /** Throws only AssetConfigError. `quality` is not read here: it is read at each load. */
  constructor(opts: AssetLoaderOptions<S>) {
    const ports = readOptions(opts);
    this.opts = opts;
    this.rng = ports.rng;
    this.surfaces = ports.surfaces;
    this.yieldHost = ports.yieldHost;
  }

  /**
   * Loads everything a round needs. Never throws synchronously and rejects only with AssetLoadError.
   * Progress: (0, total, 'start'), then one call per finished step, total = materials + 2.
   */
  async load(map: MapDefinition, onProgress: ProgressFn): Promise<LoadedAssets<S>> {
    const snapshot = await step('map', () => takeMapSnapshot(map));
    if (typeof snapshot === 'string') throw new AssetLoadError(snapshot, undefined);
    const { edge, qualityId } = textureEdgeFor(this.opts);
    const total = 2 + snapshot.materials.length;
    callback('progress-callback', () => {
      if (typeof onProgress !== 'function') {
        fail('load: onProgress must be a function');
      }
      onProgress(0, total, ASSET_CONFIG.START_LABEL);
    });
    const batches = await step('geometry', () => batchesFromSnapshot(snapshot));
    callback('progress-callback', () => {
      onProgress(1, total, 'geometry');
    });
    const yieldHost = this.yieldHost;
    await step('geometry', () => yieldHost());
    const textures: TextureAsset<S>[] = [];
    for (let i = 0; i < snapshot.materials.length; i += 1) {
      const id = at(snapshot.materials, i);
      const label: TextureLabel = `texture:${id}`;
      const pixels = await step(label, () => generateTexturePixels(id, edge, this.rng));
      const surface = await step(label, async () => {
        const created = await this.surfaces.create(edge, pixels);
        if (created === undefined || created === null) {
          fail('load: the surface port returned nothing');
        }
        return created;
      });
      textures.push(Object.freeze({ id, edge, surface }));
      callback('progress-callback', () => {
        onProgress(2 + i, total, label);
      });
      await step(label, () => yieldHost());
    }
    const audioProblems = await step('audio-recipes', () => checkAudioTable());
    callback('progress-callback', () => {
      onProgress(total, total, 'audio-recipes');
    });
    return Object.freeze({
      mapId: snapshot.mapId,
      qualityId,
      textureEdge: edge,
      textures: Object.freeze(textures),
      geometry: batches,
      audio: audioProblems.length === 0 ? AUDIO_RECIPES : NO_AUDIO,
      audioProblems,
    });
  }
}
