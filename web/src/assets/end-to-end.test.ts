// End to end on the shipped maps (T-PA-40; BR-PA-04, BR-PA-06, BR-PA-48, IV-PA-1, IV-PA-2, IV-PA-5).
//
// The loader runs with a fake surface port on every map the catalog offers, at all three quality
// ids. When Map 2 ships, the same test covers it, and an assertion keeps a catalog that offers no
// map from passing with nothing evaluated.

import { describe, expect, it } from 'vitest';
import { MAP_CATALOG, getMap } from '../maps/index';
import type { MapId } from '../maps/index';
import { QUALITY_PROFILES } from '../quality-profile/index';
import type { AssetRng } from './asset-config';
import { AssetLoader } from './asset-loader';
import { AUDIO_RECIPES } from './audio-recipes';

function mix32(x: number): number {
  let h = x >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Counter-based stub with a pure fork. No sim-core import: the unit has no edge to it. */
function makeRng(key: number): AssetRng {
  let state = mix32(key);
  return {
    next(): number {
      state = mix32(state + 0x9e3779b9);
      return state / 4294967296;
    },
    fork(label: string): AssetRng {
      let h = key >>> 0;
      for (let i = 0; i < label.length; i += 1) h = mix32(h ^ (label.charCodeAt(i) + Math.imul(i, 0x9e3779b1)));
      return makeRng(h);
    },
  };
}

const availableIds = (): MapId[] => MAP_CATALOG.filter((entry) => entry.availability.available).map((entry) => entry.id);

describe('T-PA-40: every available map at every quality', () => {
  it('at least one map is evaluated', () => {
    expect(availableIds().length).toBeGreaterThanOrEqual(1);
    expect(availableIds()).toContain('desert-compound');
  });

  it('loads with total = materials + 2, one texture and one batch per material, and a full progress list', async () => {
    let evaluated = 0;
    for (const id of availableIds()) {
      for (const quality of [QUALITY_PROFILES.low, QUALITY_PROFILES.medium, QUALITY_PROFILES.high]) {
        const def = getMap(id);
        const calls: [number, number, string][] = [];
        const edges: number[] = [];
        const loader = new AssetLoader<string>({
          quality,
          rng: makeRng(0x53545a31),
          surfaces: {
            create: (edge: number, rgba: Uint8ClampedArray): string => {
              edges.push(edge);
              expect(rgba.length).toBe(4 * edge * edge);
              return 'surface';
            },
          },
        });
        const result = await loader.load(def, (done, total, label) => {
          calls.push([done, total, label]);
        });
        const total = def.materials.length + 2;
        expect(calls.length, id + ' ' + quality.id).toBe(total + 1);
        expect(calls[0]).toEqual([0, total, 'start']);
        expect(calls[1]).toEqual([1, total, 'geometry']);
        expect(calls[calls.length - 1]).toEqual([total, total, 'audio-recipes']);
        expect(result.mapId).toBe(id);
        expect(result.qualityId).toBe(quality.id);
        expect(result.textureEdge).toBe(quality.id === 'low' ? 128 : 256);
        expect(edges).toEqual(new Array<number>(def.materials.length).fill(result.textureEdge));
        expect(result.textures.map((t) => t.id)).toEqual([...def.materials]);
        expect(result.geometry.map((g) => g.materialId)).toEqual([...def.materials]);
        expect(result.geometry.reduce((sum, g) => sum + g.solidCount, 0)).toBe(def.solids.length);
        expect(result.audio).toBe(AUDIO_RECIPES);
        evaluated += 1;
      }
    }
    expect(evaluated).toBe(availableIds().length * 3);
  });

  it('Desert Compound: 8 textures, 8 batches and a total of 10 (BR-PA-48)', async () => {
    const def = getMap('desert-compound');
    const calls: [number, number, string][] = [];
    const loader = new AssetLoader<string>({ quality: QUALITY_PROFILES.medium, rng: makeRng(1), surfaces: { create: () => 'surface' } });
    const result = await loader.load(def, (done, total, label) => {
      calls.push([done, total, label]);
    });
    expect(result.textures.length).toBe(8);
    expect(result.geometry.length).toBe(8);
    expect(calls.map((c) => c[1])).toEqual(new Array<number>(11).fill(10));
    expect(result.geometry.reduce((sum, g) => sum + g.positions.length / 3, 0)).toBe(def.solids.length * 24);
    expect(result.geometry.reduce((sum, g) => sum + g.indices.length, 0)).toBe(def.solids.length * 36);
  });
});
