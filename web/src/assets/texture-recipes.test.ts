// The recipe table (T-PA-32, T-PA-123; BR-PA-30, SDD-PA-9, IV-PA-13).

import { describe, expect, it } from 'vitest';
import { MATERIAL_IDS } from '../maps/index';
import { AssetConfigError } from './asset-errors';
import { RECIPES_COMPLETE, TEXTURE_RECIPES, recipeFor } from './texture-recipes';
import type { TextureRecipe } from './texture-recipes';

const PATTERNS = ['grain', 'blocks', 'slab', 'tiles', 'panels', 'planks', 'ridges', 'grate', 'rust'];

describe('T-PA-32 and T-PA-123: TEXTURE_RECIPES', () => {
  it('has one frozen row per material id, in MATERIAL_IDS order, and no other row', () => {
    expect(TEXTURE_RECIPES.length).toBe(MATERIAL_IDS.length);
    expect(TEXTURE_RECIPES.map((row) => row.id)).toEqual([...MATERIAL_IDS]);
    expect(Object.isFrozen(TEXTURE_RECIPES)).toBe(true);
    for (const row of TEXTURE_RECIPES) expect(Object.isFrozen(row), row.id).toBe(true);
    expect(RECIPES_COMPLETE).toBe(true);
  });

  it('every field is inside its domain', () => {
    let evaluated = 0;
    for (const row of TEXTURE_RECIPES) {
      expect(PATTERNS).toContain(row.pattern);
      for (const color of [row.base, row.accent, row.dark]) {
        expect(Number.isInteger(color)).toBe(true);
        expect(color).toBeGreaterThanOrEqual(0);
        expect(color).toBeLessThanOrEqual(0xffffff);
      }
      expect([1, 2, 3]).toContain(row.octaves);
      expect(row.variation).toBeGreaterThanOrEqual(0);
      expect(row.variation).toBeLessThanOrEqual(0.3);
      expect([1, 2, 4, 6, 8, 16]).toContain(row.cells);
      if (row.pattern === 'blocks' || row.pattern === 'tiles') expect(row.cells % 2, row.id).toBe(0);
      evaluated += 1;
    }
    expect(evaluated).toBe(15);
  });

  it('uses every one of the nine pattern kinds at least once', () => {
    const used = new Set(TEXTURE_RECIPES.map((row) => row.pattern));
    expect([...used].sort()).toEqual([...PATTERNS].sort());
  });
});

describe('recipeFor', () => {
  it('returns the row of each id, the same object every time', () => {
    for (const id of MATERIAL_IDS) {
      const row: TextureRecipe = recipeFor(id);
      expect(row.id).toBe(id);
      expect(recipeFor(id)).toBe(row);
    }
  });

  it('throws a literal AssetConfigError for an id outside the table, including inherited names', () => {
    const hostile: unknown[] = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', '', 'Sand-ground', 5, null, undefined, {}, new String('sand-ground')];
    for (const id of hostile) {
      expect(() => recipeFor(id as never)).toThrow(AssetConfigError);
    }
    expect(hostile.length).toBe(12);
    expect(() => recipeFor('constructor' as never)).toThrow('recipeFor: no recipe for this material id');
  });
});
