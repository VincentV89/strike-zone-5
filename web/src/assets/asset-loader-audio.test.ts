// The audio-recipes step of the loader (T-PA-126 audio site; BR-PA-17, SDD-PA-16). The shipped
// table is a frozen literal that passes its validator, so the failure branch is only reachable by
// replacing the validator. This file does that with one module mock and tests nothing else, so the
// mock cannot leak into the other loader tests (Vitest isolates each test file).

import { describe, expect, it, vi } from 'vitest';
import { getMap } from '../maps/index';
import type { MapDefinition } from '../maps/index';
import { AssetLoader } from './asset-loader';
import { AssetLoadError } from './asset-errors';

vi.mock('./audio-recipes', () => ({
  AUDIO_RECIPES: [],
  SOUND_IDS: [],
  validateAudioRecipes: () => ['ids-mismatch'],
}));

function stubRng(): { next(): number; fork(label: string): unknown } {
  const rng = {
    next: (): number => 0.5,
    fork: (): unknown => rng,
  };
  return rng;
}

describe('the audio-recipes step', () => {
  it('rejects with the audio-recipes label after every texture, with no further progress call', async () => {
    const calls: [number, number, string][] = [];
    let creates = 0;
    const loader = new AssetLoader<string>({
      quality: { id: 'low' } as never,
      rng: stubRng() as never,
      surfaces: {
        create: (): string => {
          creates += 1;
          return 'surface';
        },
      },
    });
    const def: MapDefinition = getMap('desert-compound');
    let caught: unknown;
    try {
      await loader.load(def, (done, total, label) => {
        calls.push([done, total, label]);
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AssetLoadError);
    expect((caught as AssetLoadError).assetLabel).toBe('audio-recipes');
    expect((caught as AssetLoadError).message).toBe('Asset failed to load: audio-recipes');
    expect((caught as AssetLoadError).cause).toBeInstanceOf(Error);
    expect(creates).toBe(def.materials.length);
    // start, geometry and one call per texture; the audio call never happens.
    expect(calls.length).toBe(2 + def.materials.length);
    expect(calls[calls.length - 1]).toEqual([1 + def.materials.length, 2 + def.materials.length, 'texture:' + def.materials[def.materials.length - 1]]);
  });
});
