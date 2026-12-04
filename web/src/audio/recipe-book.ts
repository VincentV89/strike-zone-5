// Recipe guard (rules BR-AU-REC-01 to 04, requirement SEC-AU-04, gate GT-AU-7).
//
// normalizeRecipes judges the injected table. It is a subset check for synthesis safety;
// procedural-assets owns the full table rules. The guard is total: any input gives a book. Every
// field of the caller's table is read once. The accepted recipes are fresh frozen copies, so a
// later change of the caller's table changes nothing here.

import {
  AUDIO_CONFIG,
  AUDIO_SOUND_IDS,
  isFiniteNumber,
  readIndex,
  readList,
  readProp,
  soundAt,
  soundSlotOf,
} from './audio-config';
import type {
  Recipe,
  RecipeBook,
  RecipeLayer,
  RecipeProblem,
  RejectedRecipe,
  SoundId,
  Waveform,
} from './audio-types';

function readWave(value: unknown): Waveform | null {
  switch (value) {
    case 'sine':
    case 'square':
    case 'saw':
    case 'triangle':
    case 'noise':
      return value;
    default:
      return null;
  }
}

function inHz(value: number): boolean {
  return value >= AUDIO_CONFIG.MIN_HZ && value <= AUDIO_CONFIG.MAX_HZ;
}

type LayerJudgement =
  | { readonly ok: true; readonly layer: RecipeLayer }
  | { readonly ok: false; readonly problem: RecipeProblem };

function judgeLayer(entry: unknown, durationS: number): LayerJudgement {
  const wave = readWave(readProp(entry, 'wave'));
  const startHz = readProp(entry, 'startHz');
  const endHz = readProp(entry, 'endHz');
  const delayS = readProp(entry, 'delayS');
  const attackS = readProp(entry, 'attackS');
  const decayS = readProp(entry, 'decayS');
  const gain = readProp(entry, 'gain');
  if (wave === null) return { ok: false, problem: 'wave' };
  if (!isFiniteNumber(startHz) || !isFiniteNumber(endHz)) return { ok: false, problem: 'hz' };
  const hzOk = wave === 'noise' ? startHz === 0 && endHz === 0 : inHz(startHz) && inHz(endHz);
  if (!hzOk) return { ok: false, problem: 'hz' };
  if (!isFiniteNumber(delayS) || !isFiniteNumber(attackS) || !isFiniteNumber(decayS)) {
    return { ok: false, problem: 'timing' };
  }
  if (delayS < 0 || attackS < 0 || decayS < 0) return { ok: false, problem: 'timing' };
  if (delayS + attackS + decayS > durationS + AUDIO_CONFIG.TIMING_EPS) {
    return { ok: false, problem: 'timing' };
  }
  if (!isFiniteNumber(gain) || gain < 0 || gain > 1) return { ok: false, problem: 'gain' };
  const layer: RecipeLayer = Object.freeze({ wave, startHz, endHz, delayS, attackS, decayS, gain });
  return { ok: true, layer };
}

type RecipeJudgement =
  | { readonly ok: true; readonly recipe: Recipe }
  | { readonly ok: false; readonly problem: RecipeProblem };

function judgeRecipe(entry: unknown, id: SoundId): RecipeJudgement {
  const durationS = readProp(entry, 'durationS');
  const spatial = readProp(entry, 'spatial');
  const layersRaw = readProp(entry, 'layers');
  if (!isFiniteNumber(durationS) || durationS <= 0 || durationS > AUDIO_CONFIG.MAX_DURATION_S) {
    return { ok: false, problem: 'duration' };
  }
  if (typeof spatial !== 'boolean') return { ok: false, problem: 'spatial' };
  const list = readList(layersRaw, AUDIO_CONFIG.MAX_LAYERS);
  if (list.kind === 'bad' || list.over > 0 || list.count < 1) {
    return { ok: false, problem: 'layers' };
  }
  const layers: RecipeLayer[] = [];
  for (let i = 0; i < list.count; i++) {
    const judged = judgeLayer(readIndex(layersRaw, i), durationS);
    if (!judged.ok) return judged;
    layers.push(judged.layer);
  }
  const recipe: Recipe = Object.freeze({ id, durationS, spatial, layers: Object.freeze(layers) });
  return { ok: true, recipe };
}

function isTaken(taken: readonly boolean[], slot: number): boolean {
  return taken[slot] === true;
}

function store<T>(items: T[], slot: number, value: T): void {
  items[slot] = value;
}

/** Judges an injected table of recipes. Never throws. */
export function normalizeRecipes(table: unknown): RecipeBook {
  const slots: (Recipe | null)[] = [];
  for (let i = 0; i < AUDIO_SOUND_IDS.length; i++) slots.push(null);
  const taken: boolean[] = [];
  for (let i = 0; i < AUDIO_SOUND_IDS.length; i++) taken.push(false);
  const rejected: RejectedRecipe[] = [];
  const list = readList(table, AUDIO_CONFIG.MAX_RECIPES);
  const usable = list.kind === 'ok' && list.over === 0;
  const count = list.kind === 'ok' && usable ? list.count : 0;
  for (let i = 0; i < count; i++) {
    const entry = readIndex(table, i);
    const slot = soundSlotOf(readProp(entry, 'id'));
    const id = soundAt(slot);
    if (id === null) continue;
    if (isTaken(taken, slot)) {
      rejected.push(Object.freeze({ id, problem: 'id' } as const));
      continue;
    }
    store(taken, slot, true);
    const judged = judgeRecipe(entry, id);
    if (judged.ok) store(slots, slot, judged.recipe);
    else rejected.push(Object.freeze({ id, problem: judged.problem }));
  }
  const missing: SoundId[] = [];
  for (let i = 0; i < AUDIO_SOUND_IDS.length; i++) {
    const id = AUDIO_SOUND_IDS[i];
    if (id !== undefined && slots[i] === null) missing.push(id);
  }
  return Object.freeze({
    recipes: Object.freeze(slots),
    missing: Object.freeze(missing),
    rejected: Object.freeze(rejected),
  });
}

/** The recipe in a slot of the closed list, or null. */
export function recipeAt(book: RecipeBook, slot: number): Recipe | null {
  return book.recipes[slot] ?? null;
}
