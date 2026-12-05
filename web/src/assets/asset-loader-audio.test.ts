// The audio-recipes step of the loader (T-PAD-1; BR-PA-17, D-PAD-1, AM-DSN-PA-1). The shipped table
// is a frozen literal that passes its validator, so the failure branch is only reachable by
// replacing the validator. This file does that with one module mock and tests nothing else, so the
// mock cannot leak into the other loader tests (Vitest isolates each test file). The success branch
// with the real table is asserted in asset-loader.test.ts (T-PA-04 and T-PA-05).
//
// Rule under test: a Should-have audio table that fails validation never rejects the Must-have
// load. The problem codes travel in `audioProblems`, and `audio` is an empty frozen list so the
// audio engine can never be handed a table the validator refused.

import { describe, expect, it, vi } from 'vitest';
import { getMap } from '../maps/index';
import type { MapDefinition } from '../maps/index';
import { AssetLoader } from './asset-loader';
import { AUDIO_RECIPES } from './audio-recipes';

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

describe('T-PAD-1: the audio-recipes step reports and never rejects', () => {
  it('resolves with the problem codes, an empty frozen audio list and all 11 progress calls in order', async () => {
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
    const result = await loader.load(def, (done, total, label) => {
      calls.push([done, total, label]);
    });
    const total = 2 + def.materials.length;
    expect(creates).toBe(def.materials.length);
    expect(result.audioProblems).toEqual(['ids-mismatch']);
    expect(Object.isFrozen(result.audioProblems)).toBe(true);
    expect(result.audio).toEqual([]);
    // The mocked table is also empty, so only identity shows that the refused table is not handed on.
    expect(result.audio).not.toBe(AUDIO_RECIPES);
    expect(Object.isFrozen(result.audio)).toBe(true);
    // start, geometry, one call per texture, then the audio call: total + 1 calls, as without a problem.
    expect(calls.length).toBe(total + 1);
    expect(def.materials.length).toBe(8);
    expect(calls.map((c) => c[0])).toEqual(Array.from({ length: total + 1 }, (_, i) => i));
    expect(calls[0]).toEqual([0, total, 'start']);
    expect(calls[1]).toEqual([1, total, 'geometry']);
    expect(calls[calls.length - 1]).toEqual([total, total, 'audio-recipes']);
    expect(Object.isFrozen(result)).toBe(true);
  });

  it('the textures and geometry of a load with an audio problem equal the other fields of a normal result', async () => {
    const loader = new AssetLoader<string>({
      quality: { id: 'low' } as never,
      rng: stubRng() as never,
      surfaces: { create: (): string => 'surface' },
    });
    const def: MapDefinition = getMap('desert-compound');
    const result = await loader.load(def, () => undefined);
    expect(Object.keys(result).sort()).toEqual(['audio', 'audioProblems', 'geometry', 'mapId', 'qualityId', 'textureEdge', 'textures']);
    expect(result.textures.map((t) => t.id)).toEqual([...def.materials]);
    expect(result.geometry.map((g) => g.materialId)).toEqual([...def.materials]);
    expect(result.textureEdge).toBe(128);
  });
});
