// Inventory of every asset the game ships (BR-PA-55, story-licence-and-original-assets criterion 2).
//
// 27 rows: one texture per material id, one geometry row and one audio row per sound id. Every row
// is procedural: nothing is loaded from a file, so no row names an image, audio or font file. The
// `source` is the file of this unit that produces the asset. Read by tests and by delivery-docs.

export interface AssetInventoryRow {
  readonly kind: 'texture' | 'geometry' | 'audio';
  readonly id: string;
  readonly origin: 'procedural';
  /** File name inside web/src/assets. */
  readonly source: string;
}

export const ASSET_INVENTORY: readonly AssetInventoryRow[] = Object.freeze([
  Object.freeze({ kind: 'texture', id: 'sand-ground', origin: 'procedural', source: 'texture-pixels.ts' } as const),
  Object.freeze({ kind: 'texture', id: 'adobe-wall', origin: 'procedural', source: 'texture-pixels.ts' } as const),
  Object.freeze({ kind: 'texture', id: 'adobe-roof', origin: 'procedural', source: 'texture-pixels.ts' } as const),
  Object.freeze({ kind: 'texture', id: 'compound-wall', origin: 'procedural', source: 'texture-pixels.ts' } as const),
  Object.freeze({ kind: 'texture', id: 'crate-wood', origin: 'procedural', source: 'texture-pixels.ts' } as const),
  Object.freeze({ kind: 'texture', id: 'metal-sheet', origin: 'procedural', source: 'texture-pixels.ts' } as const),
  Object.freeze({ kind: 'texture', id: 'stone-trim', origin: 'procedural', source: 'texture-pixels.ts' } as const),
  Object.freeze({ kind: 'texture', id: 'dune-sand', origin: 'procedural', source: 'texture-pixels.ts' } as const),
  Object.freeze({ kind: 'texture', id: 'concrete-floor', origin: 'procedural', source: 'texture-pixels.ts' } as const),
  Object.freeze({ kind: 'texture', id: 'concrete-wall', origin: 'procedural', source: 'texture-pixels.ts' } as const),
  Object.freeze({ kind: 'texture', id: 'steel-beam', origin: 'procedural', source: 'texture-pixels.ts' } as const),
  Object.freeze({ kind: 'texture', id: 'container-green', origin: 'procedural', source: 'texture-pixels.ts' } as const),
  Object.freeze({ kind: 'texture', id: 'container-orange', origin: 'procedural', source: 'texture-pixels.ts' } as const),
  Object.freeze({ kind: 'texture', id: 'rust-plate', origin: 'procedural', source: 'texture-pixels.ts' } as const),
  Object.freeze({ kind: 'texture', id: 'grating', origin: 'procedural', source: 'texture-pixels.ts' } as const),
  Object.freeze({ kind: 'geometry', id: 'geometry:boxes', origin: 'procedural', source: 'geometry.ts' } as const),
  Object.freeze({ kind: 'audio', id: 'fire-rifle', origin: 'procedural', source: 'audio-recipes.ts' } as const),
  Object.freeze({ kind: 'audio', id: 'fire-pistol', origin: 'procedural', source: 'audio-recipes.ts' } as const),
  Object.freeze({ kind: 'audio', id: 'fire-sniper', origin: 'procedural', source: 'audio-recipes.ts' } as const),
  Object.freeze({ kind: 'audio', id: 'reload', origin: 'procedural', source: 'audio-recipes.ts' } as const),
  Object.freeze({ kind: 'audio', id: 'footstep', origin: 'procedural', source: 'audio-recipes.ts' } as const),
  Object.freeze({ kind: 'audio', id: 'hit-confirm', origin: 'procedural', source: 'audio-recipes.ts' } as const),
  Object.freeze({ kind: 'audio', id: 'player-damage', origin: 'procedural', source: 'audio-recipes.ts' } as const),
  Object.freeze({ kind: 'audio', id: 'enemy-death', origin: 'procedural', source: 'audio-recipes.ts' } as const),
  Object.freeze({ kind: 'audio', id: 'menu-click', origin: 'procedural', source: 'audio-recipes.ts' } as const),
  Object.freeze({ kind: 'audio', id: 'victory', origin: 'procedural', source: 'audio-recipes.ts' } as const),
  Object.freeze({ kind: 'audio', id: 'defeat', origin: 'procedural', source: 'audio-recipes.ts' } as const),
] as const);
