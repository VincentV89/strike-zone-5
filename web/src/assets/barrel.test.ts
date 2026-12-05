// The barrel and module load (T-PA-118; ST-PA-12 runtime half; SEC-PA-09, SEC-PA-11).
//
// The type-level half of the surface (13 type names) is checked by public-surface.test.ts with the
// compiler API. This file checks the 10 runtime names and that importing the unit has no effect on
// the global object.

import { describe, expect, it, vi } from 'vitest';
import * as barrel from './index';
import { AssetConfigError, AssetLoadError, isAssetLabel } from './asset-errors';
import { AssetLoader } from './asset-loader';
import { ASSET_CONFIG, ASSET_RNG_SEED } from './asset-config';
import { ASSET_INVENTORY } from './asset-inventory';
import { AUDIO_RECIPES, SOUND_IDS, validateAudioRecipes } from './audio-recipes';

const VALUE_NAMES = [
  'ASSET_CONFIG',
  'ASSET_INVENTORY',
  'ASSET_RNG_SEED',
  'AUDIO_RECIPES',
  'AssetConfigError',
  'AssetLoadError',
  'AssetLoader',
  'SOUND_IDS',
  'isAssetLabel',
  'validateAudioRecipes',
];

describe('the barrel', () => {
  it('exports exactly the 10 runtime names, and they are the objects of their files', () => {
    expect(Object.keys(barrel).sort()).toEqual([...VALUE_NAMES].sort());
    expect(VALUE_NAMES.length).toBe(10);
    expect(barrel.AssetLoader).toBe(AssetLoader);
    expect(barrel.AssetLoadError).toBe(AssetLoadError);
    expect(barrel.AssetConfigError).toBe(AssetConfigError);
    expect(barrel.isAssetLabel).toBe(isAssetLabel);
    expect(barrel.ASSET_CONFIG).toBe(ASSET_CONFIG);
    expect(barrel.ASSET_RNG_SEED).toBe(ASSET_RNG_SEED);
    expect(barrel.ASSET_INVENTORY).toBe(ASSET_INVENTORY);
    expect(barrel.AUDIO_RECIPES).toBe(AUDIO_RECIPES);
    expect(barrel.SOUND_IDS).toBe(SOUND_IDS);
    expect(barrel.validateAudioRecipes).toBe(validateAudioRecipes);
  });

  it('keeps the internals out: no recipe table, no pixel function, no geometry builder', () => {
    const names = Object.keys(barrel);
    for (const hidden of ['TEXTURE_RECIPES', 'generateTexturePixels', 'buildMaterialBatches', 'readOwn', 'fail', 'at', 'takeMapSnapshot']) {
      expect(names).not.toContain(hidden);
    }
  });
});

describe('T-PA-118: module load', () => {
  it('importing the barrel twice throws nothing and leaves the global keys unchanged', async () => {
    const before = Object.keys(globalThis).sort();
    vi.resetModules();
    const first = await import('./index');
    const second = await import('./index');
    expect(Object.keys(first).length).toBe(10);
    expect(Object.keys(second).length).toBe(10);
    expect(Object.keys(globalThis).sort()).toEqual(before);
  });
});
