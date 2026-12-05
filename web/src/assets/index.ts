// Public surface of the assets unit (domain-entities-procedural-assets section 4).
//
// Other features import this unit only through this file: `../assets/index`. The bare directory
// form fails the import-graph check. The browser file is imported by its own path and only from a
// browser-bound file; it is not exported here. TEXTURE_RECIPES, generateTexturePixels,
// buildMaterialBatches and every helper stay inside the unit. A new export is a contract change:
// update the name lists in public-surface.test.ts in the same review.

export { AssetLoader } from './asset-loader';
export type { AssetLoaderOptions, LoadedAssets, ProgressFn, SurfacePort, TextureAsset } from './asset-loader';
export { ASSET_CONFIG, ASSET_RNG_SEED } from './asset-config';
export type { AssetRng } from './asset-config';
export { AssetConfigError, AssetLoadError, isAssetLabel } from './asset-errors';
export type { AssetLabel, ProgressLabel } from './asset-errors';
export type { MaterialBatch } from './geometry';
export { AUDIO_RECIPES, SOUND_IDS, validateAudioRecipes } from './audio-recipes';
export type { AudioLayer, AudioProblem, AudioRecipe, SoundId, Waveform } from './audio-recipes';
export { ASSET_INVENTORY } from './asset-inventory';
export type { AssetInventoryRow } from './asset-inventory';
