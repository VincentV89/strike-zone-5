// The only audio test that imports procedural-assets (T-AU-150, SD-AU-13, AM-NFR-AU-6, OB-AU-7).
//
// audio has no declared edge to procedural-assets, so a rename of a sound id or a recipe field
// would first show up in game-runtime. This file shows it inside the audio lane: the real table
// goes through the audio guard, and the numbers audio copied are compared with the owner's.
// If the unit procedural-assets is cut, this file is deleted, not skipped.

import { describe, expect, it } from 'vitest';
import { ASSET_CONFIG, AUDIO_RECIPES, SOUND_IDS, validateAudioRecipes } from '../assets/index';
import { createRng } from '../sim-core/index';
import { AUDIO_CONFIG, AUDIO_SOUND_IDS } from './audio-config';
import { normalizeRecipes, recipeAt } from './recipe-book';
import { checkPlan, planVoice } from './voice-plan';

describe('the real recipe table through the audio guard (T-AU-150)', () => {
  it('has no problems of its own and none in audio: missing and rejected are empty', () => {
    expect(validateAudioRecipes(AUDIO_RECIPES)).toEqual([]);
    const book = normalizeRecipes(AUDIO_RECIPES);
    expect(book.missing).toEqual([]);
    expect(book.rejected).toEqual([]);
  });

  it('the eleven sound ids are the same ids in the same order', () => {
    expect(AUDIO_SOUND_IDS).toEqual(SOUND_IDS);
  });

  it('every real recipe is copied field for field', () => {
    const book = normalizeRecipes(AUDIO_RECIPES);
    for (let i = 0; i < AUDIO_RECIPES.length; i++) {
      expect(recipeAt(book, i)).toEqual(AUDIO_RECIPES[i]);
    }
  });
});

describe('the numbers audio copied (SD-AU-13)', () => {
  it('equal the procedural-assets limits', () => {
    expect(AUDIO_CONFIG.MAX_RECIPES).toBe(ASSET_CONFIG.MAX_AUDIO_RECIPES);
    expect(AUDIO_CONFIG.MAX_LAYERS).toBe(ASSET_CONFIG.MAX_AUDIO_LAYERS);
    expect(AUDIO_CONFIG.MAX_DURATION_S).toBe(ASSET_CONFIG.MAX_SOUND_DURATION_S);
    expect(AUDIO_CONFIG.MIN_HZ).toBe(ASSET_CONFIG.MIN_TONAL_HZ);
    expect(AUDIO_CONFIG.MAX_HZ).toBe(ASSET_CONFIG.MAX_TONAL_HZ);
  });
});

describe('every real sound plans cleanly', () => {
  it('each recipe gives a plan that passes checkPlan at the pan and gain extremes', () => {
    const book = normalizeRecipes(AUDIO_RECIPES);
    const rng = createRng(0x52454150);
    let planned = 0;
    for (let slot = 0; slot < AUDIO_SOUND_IDS.length; slot++) {
      const recipe = recipeAt(book, slot);
      if (recipe === null) throw new Error('missing recipe');
      for (const pan of [-1, 0, 1]) {
        for (const gain of [0.01, 1]) {
          const cue = {
            sound: recipe.id,
            priority: 1 as const,
            source: null,
            tick: 0,
            jitter: rng.next(),
            noiseOffset: rng.next(),
          };
          const plan = planVoice(recipe, cue, { pan, gain }, 100.005, 100);
          expect(plan).not.toBeNull();
          if (plan !== null) expect(checkPlan(plan, 100)).toBe(true);
          planned += 1;
        }
      }
    }
    expect(planned).toBe(66);
  });

  it('the longest voice stops within 1.02 s of its start (D-AU-19)', () => {
    const book = normalizeRecipes(AUDIO_RECIPES);
    for (let slot = 0; slot < AUDIO_SOUND_IDS.length; slot++) {
      const recipe = recipeAt(book, slot);
      if (recipe === null) throw new Error('missing recipe');
      const cue = { sound: recipe.id, priority: 1 as const, source: null, tick: 0, jitter: 0.5, noiseOffset: 0 };
      const plan = planVoice(recipe, cue, { pan: 0, gain: 1 }, 10, 10);
      expect((plan?.stopS ?? 99) - 10).toBeLessThanOrEqual(1.02 + 1e-9);
    }
  });
});
