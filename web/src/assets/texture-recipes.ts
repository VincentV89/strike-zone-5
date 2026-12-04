// Texture recipe table: one frozen row per MaterialId (BR-PA-30, SDD-PA-9).
//
// The table is an array of rows with literal ids, looked up by a counted loop with ===, because an
// object keyed by an untrusted id would answer inherited names such as 'constructor'. A missing row
// is a compile error (RECIPES_COMPLETE) and a red test. All colours, cell counts and variation
// values are provisional and were never seen in a browser (C-PA-4, manual script MS-PA-1).

import type { MaterialId } from '../maps/index';
import { fail } from './asset-errors';

export type TexturePattern =
  | 'grain'
  | 'blocks'
  | 'slab'
  | 'tiles'
  | 'panels'
  | 'planks'
  | 'ridges'
  | 'grate'
  | 'rust';

export interface TextureRecipe {
  readonly id: MaterialId;
  readonly pattern: TexturePattern;
  /** 0xRRGGBB. */
  readonly base: number;
  readonly accent: number;
  readonly dark: number;
  readonly octaves: 1 | 2 | 3;
  /** Noise amplitude, 0 to 0.3. */
  readonly variation: number;
  /** Pattern cells across one tile. Even for blocks and tiles so the half-cell shift repeats at the wrap. */
  readonly cells: 1 | 2 | 4 | 6 | 8 | 16;
}

export const TEXTURE_RECIPES = Object.freeze([
  Object.freeze({ id: 'sand-ground', pattern: 'grain', base: 0xc9a46b, accent: 0xb08a52, dark: 0x8f7040, octaves: 3, variation: 0.22, cells: 4 } as const),
  Object.freeze({ id: 'adobe-wall', pattern: 'blocks', base: 0xb98a5e, accent: 0xd0a176, dark: 0x7d5a3c, octaves: 3, variation: 0.16, cells: 8 } as const),
  Object.freeze({ id: 'adobe-roof', pattern: 'tiles', base: 0xa5603f, accent: 0xc27a52, dark: 0x6b3b27, octaves: 2, variation: 0.14, cells: 8 } as const),
  Object.freeze({ id: 'compound-wall', pattern: 'blocks', base: 0xa8946f, accent: 0xc2ae88, dark: 0x6e5f45, octaves: 3, variation: 0.15, cells: 6 } as const),
  Object.freeze({ id: 'crate-wood', pattern: 'planks', base: 0x9a6b3a, accent: 0xb98550, dark: 0x5e3d1e, octaves: 2, variation: 0.18, cells: 4 } as const),
  Object.freeze({ id: 'metal-sheet', pattern: 'panels', base: 0x8d9399, accent: 0xaab0b6, dark: 0x5c6168, octaves: 2, variation: 0.1, cells: 4 } as const),
  Object.freeze({ id: 'stone-trim', pattern: 'blocks', base: 0xb4aea0, accent: 0xcac4b4, dark: 0x77715f, octaves: 3, variation: 0.14, cells: 4 } as const),
  Object.freeze({ id: 'dune-sand', pattern: 'grain', base: 0xd6b87c, accent: 0xbf9d62, dark: 0x9e8048, octaves: 3, variation: 0.2, cells: 4 } as const),
  Object.freeze({ id: 'concrete-floor', pattern: 'slab', base: 0x8b8d8c, accent: 0xa2a4a2, dark: 0x5d5f5e, octaves: 3, variation: 0.16, cells: 2 } as const),
  Object.freeze({ id: 'concrete-wall', pattern: 'slab', base: 0x9a9c99, accent: 0xb0b2af, dark: 0x666866, octaves: 3, variation: 0.15, cells: 2 } as const),
  Object.freeze({ id: 'steel-beam', pattern: 'panels', base: 0x6f7881, accent: 0x8a949e, dark: 0x3f464d, octaves: 2, variation: 0.08, cells: 4 } as const),
  Object.freeze({ id: 'container-green', pattern: 'ridges', base: 0x3f7a55, accent: 0x56946d, dark: 0x25472f, octaves: 2, variation: 0.1, cells: 16 } as const),
  Object.freeze({ id: 'container-orange', pattern: 'ridges', base: 0xc9702e, accent: 0xe0873f, dark: 0x7d4017, octaves: 2, variation: 0.1, cells: 16 } as const),
  Object.freeze({ id: 'rust-plate', pattern: 'rust', base: 0x8a5a3c, accent: 0xb6764a, dark: 0x4a2f1f, octaves: 3, variation: 0.3, cells: 4 } as const),
  Object.freeze({ id: 'grating', pattern: 'grate', base: 0x3a3f44, accent: 0x6d747b, dark: 0x1c1f22, octaves: 1, variation: 0.06, cells: 8 } as const),
] as const);

/** Type-level completeness: this constant stops compiling when a MaterialId has no row. */
export const RECIPES_COMPLETE: Exclude<MaterialId, (typeof TEXTURE_RECIPES)[number]['id']> extends never
  ? true
  : false = true;

/** The row of a canonical material id. Counted loop with ===; an id outside the table is a defect of the caller. */
export function recipeFor(id: MaterialId): TextureRecipe {
  for (let i = 0; i < TEXTURE_RECIPES.length; i += 1) {
    const row = TEXTURE_RECIPES[i];
    if (row !== undefined && row.id === id) return row;
  }
  return fail('recipeFor: no recipe for this material id');
}
