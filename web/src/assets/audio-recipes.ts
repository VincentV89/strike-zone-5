// Audio recipe table and its validator (BR-PA-50 to BR-PA-54, SDD-PA-15, SDD-PA-16).
//
// Data only. The unit creates no AudioContext and no audio node: the audio unit may amend the
// shape (OB-PA-7, C-PA-2). Levels and pitches are placeholders that were never auditioned. The
// validator is total: it reads every list and field through readOwn, never calls Array.isArray, and
// a value it cannot read counts as missing.

import { ASSET_CONFIG, at, readOwn } from './asset-config';

export type Waveform = 'sine' | 'square' | 'saw' | 'triangle' | 'noise';

export type SoundId =
  | 'fire-rifle'
  | 'fire-pistol'
  | 'fire-sniper'
  | 'reload'
  | 'footstep'
  | 'hit-confirm'
  | 'player-damage'
  | 'enemy-death'
  | 'menu-click'
  | 'victory'
  | 'defeat';

export interface AudioLayer {
  readonly wave: Waveform;
  /** 0 for noise. */
  readonly startHz: number;
  /** 0 for noise. */
  readonly endHz: number;
  readonly delayS: number;
  readonly attackS: number;
  readonly decayS: number;
  /** 0 to 1. */
  readonly gain: number;
}

export interface AudioRecipe {
  readonly id: SoundId;
  readonly durationS: number;
  readonly spatial: boolean;
  readonly layers: readonly AudioLayer[];
}

export type AudioProblem =
  | 'ids-mismatch'
  | 'duration-range'
  | 'layer-negative'
  | 'layer-overrun'
  | 'gain-range'
  | 'gain-sum'
  | 'tonal-hz'
  | 'noise-hz'
  | 'wave-kind'
  | 'spatial-type';

export const SOUND_IDS: readonly SoundId[] = Object.freeze([
  'fire-rifle',
  'fire-pistol',
  'fire-sniper',
  'reload',
  'footstep',
  'hit-confirm',
  'player-damage',
  'enemy-death',
  'menu-click',
  'victory',
  'defeat',
] as const);

/** Problem codes in the order of BR-PA-51. The result of validateAudioRecipes follows this order. */
const PROBLEMS: readonly AudioProblem[] = Object.freeze([
  'ids-mismatch',
  'duration-range',
  'layer-negative',
  'layer-overrun',
  'gain-range',
  'gain-sum',
  'tonal-hz',
  'noise-hz',
  'wave-kind',
  'spatial-type',
] as const);

const WAVES: readonly Waveform[] = Object.freeze(['sine', 'square', 'saw', 'triangle', 'noise'] as const);

export const AUDIO_RECIPES: readonly AudioRecipe[] = Object.freeze([
  Object.freeze({
    id: 'fire-rifle',
    durationS: 0.14,
    spatial: true,
    layers: Object.freeze([
      Object.freeze({ wave: 'noise', startHz: 0, endHz: 0, delayS: 0, attackS: 0.002, decayS: 0.1, gain: 0.5 } as const),
      Object.freeze({ wave: 'square', startHz: 180, endHz: 70, delayS: 0, attackS: 0.002, decayS: 0.09, gain: 0.3 } as const),
    ] as const),
  } as const),
  Object.freeze({
    id: 'fire-pistol',
    durationS: 0.12,
    spatial: true,
    layers: Object.freeze([
      Object.freeze({ wave: 'noise', startHz: 0, endHz: 0, delayS: 0, attackS: 0.002, decayS: 0.08, gain: 0.45 } as const),
      Object.freeze({ wave: 'square', startHz: 260, endHz: 110, delayS: 0, attackS: 0.002, decayS: 0.07, gain: 0.3 } as const),
    ] as const),
  } as const),
  Object.freeze({
    id: 'fire-sniper',
    durationS: 0.45,
    spatial: true,
    layers: Object.freeze([
      Object.freeze({ wave: 'noise', startHz: 0, endHz: 0, delayS: 0, attackS: 0.003, decayS: 0.35, gain: 0.6 } as const),
      Object.freeze({ wave: 'saw', startHz: 120, endHz: 40, delayS: 0, attackS: 0.003, decayS: 0.4, gain: 0.35 } as const),
    ] as const),
  } as const),
  Object.freeze({
    id: 'reload',
    durationS: 0.3,
    spatial: false,
    layers: Object.freeze([
      Object.freeze({ wave: 'square', startHz: 900, endHz: 700, delayS: 0, attackS: 0.001, decayS: 0.03, gain: 0.25 } as const),
      Object.freeze({ wave: 'square', startHz: 500, endHz: 400, delayS: 0.15, attackS: 0.001, decayS: 0.04, gain: 0.25 } as const),
    ] as const),
  } as const),
  Object.freeze({
    id: 'footstep',
    durationS: 0.12,
    spatial: true,
    layers: Object.freeze([
      Object.freeze({ wave: 'noise', startHz: 0, endHz: 0, delayS: 0, attackS: 0.001, decayS: 0.08, gain: 0.35 } as const),
      Object.freeze({ wave: 'sine', startHz: 90, endHz: 60, delayS: 0, attackS: 0.001, decayS: 0.1, gain: 0.2 } as const),
    ] as const),
  } as const),
  Object.freeze({
    id: 'hit-confirm',
    durationS: 0.1,
    spatial: false,
    layers: Object.freeze([
      Object.freeze({ wave: 'sine', startHz: 1400, endHz: 1400, delayS: 0, attackS: 0.001, decayS: 0.07, gain: 0.4 } as const),
    ] as const),
  } as const),
  Object.freeze({
    id: 'player-damage',
    durationS: 0.25,
    spatial: false,
    layers: Object.freeze([
      Object.freeze({ wave: 'sine', startHz: 160, endHz: 80, delayS: 0, attackS: 0.001, decayS: 0.2, gain: 0.5 } as const),
      Object.freeze({ wave: 'noise', startHz: 0, endHz: 0, delayS: 0, attackS: 0.001, decayS: 0.12, gain: 0.3 } as const),
    ] as const),
  } as const),
  Object.freeze({
    id: 'enemy-death',
    durationS: 0.5,
    spatial: true,
    layers: Object.freeze([
      Object.freeze({ wave: 'saw', startHz: 300, endHz: 60, delayS: 0, attackS: 0.002, decayS: 0.45, gain: 0.4 } as const),
      Object.freeze({ wave: 'noise', startHz: 0, endHz: 0, delayS: 0, attackS: 0.002, decayS: 0.2, gain: 0.2 } as const),
    ] as const),
  } as const),
  Object.freeze({
    id: 'menu-click',
    durationS: 0.06,
    spatial: false,
    layers: Object.freeze([
      Object.freeze({ wave: 'square', startHz: 700, endHz: 700, delayS: 0, attackS: 0.001, decayS: 0.04, gain: 0.25 } as const),
    ] as const),
  } as const),
  Object.freeze({
    id: 'victory',
    durationS: 1,
    spatial: false,
    layers: Object.freeze([
      Object.freeze({ wave: 'triangle', startHz: 523, endHz: 523, delayS: 0, attackS: 0.005, decayS: 0.25, gain: 0.3 } as const),
      Object.freeze({ wave: 'triangle', startHz: 659, endHz: 659, delayS: 0.2, attackS: 0.005, decayS: 0.25, gain: 0.3 } as const),
      Object.freeze({ wave: 'triangle', startHz: 784, endHz: 784, delayS: 0.4, attackS: 0.005, decayS: 0.5, gain: 0.3 } as const),
    ] as const),
  } as const),
  Object.freeze({
    id: 'defeat',
    durationS: 1,
    spatial: false,
    layers: Object.freeze([
      Object.freeze({ wave: 'triangle', startHz: 392, endHz: 392, delayS: 0, attackS: 0.005, decayS: 0.25, gain: 0.3 } as const),
      Object.freeze({ wave: 'triangle', startHz: 330, endHz: 330, delayS: 0.2, attackS: 0.005, decayS: 0.25, gain: 0.3 } as const),
      Object.freeze({ wave: 'triangle', startHz: 262, endHz: 262, delayS: 0.4, attackS: 0.005, decayS: 0.5, gain: 0.3 } as const),
    ] as const),
  } as const),
] as const);

function mark(marks: Uint8Array, index: number): void {
  marks[index] = 1;
}

function isWave(value: unknown): value is Waveform {
  for (let i = 0; i < WAVES.length; i += 1) {
    if (WAVES[i] === value) return true;
  }
  return false;
}

function soundIndex(value: unknown): number {
  for (let i = 0; i < SOUND_IDS.length; i += 1) {
    if (SOUND_IDS[i] === value) return i;
  }
  return -1;
}

function isNonNegative(value: unknown): value is number {
  return typeof value === 'number' && value >= 0;
}

function isTonalHz(value: unknown): boolean {
  return typeof value === 'number' && value >= ASSET_CONFIG.MIN_TONAL_HZ && value <= ASSET_CONFIG.MAX_TONAL_HZ;
}

/** A list length read through readOwn, or -1 for anything that is not an integer from 0 to the cap. */
function readLength(list: unknown, cap: number): number {
  const length = readOwn(list, 'length');
  if (typeof length !== 'number' || !Number.isInteger(length) || length < 0 || length > cap) return -1;
  return length;
}

// Problem code numbers, positions in PROBLEMS.
const IDS = 0;
const DURATION = 1;
const NEGATIVE = 2;
const OVERRUN = 3;
const GAIN_RANGE = 4;
const GAIN_SUM = 5;
const TONAL = 6;
const NOISE = 7;
const WAVE = 8;
const SPATIAL = 9;

/** Checks one layer, marks its problems and returns the gain that counts towards the sum. */
function checkLayer(layer: unknown, duration: unknown, marks: Uint8Array): number {
  const wave = readOwn(layer, 'wave');
  const delay = readOwn(layer, 'delayS');
  const attack = readOwn(layer, 'attackS');
  const decay = readOwn(layer, 'decayS');
  const gain = readOwn(layer, 'gain');
  const startHz = readOwn(layer, 'startHz');
  const endHz = readOwn(layer, 'endHz');
  if (!isWave(wave)) mark(marks, WAVE);
  else if (wave === 'noise' && (startHz !== 0 || endHz !== 0)) mark(marks, NOISE);
  else if (wave !== 'noise' && (!isTonalHz(startHz) || !isTonalHz(endHz))) mark(marks, TONAL);
  if (!isNonNegative(delay) || !isNonNegative(attack) || !isNonNegative(decay)) {
    mark(marks, NEGATIVE);
  } else if (typeof duration === 'number' && !(delay + attack + decay <= duration)) {
    mark(marks, OVERRUN);
  }
  if (typeof gain !== 'number' || !(gain >= 0 && gain <= 1)) {
    mark(marks, GAIN_RANGE);
    return 0;
  }
  return gain;
}

/** Checks one recipe row. `seen` records which sound ids appeared. */
function checkRecipe(row: unknown, marks: Uint8Array, seen: Uint8Array): void {
  const index = soundIndex(readOwn(row, 'id'));
  if (index < 0 || at(seen, index) === 1) mark(marks, IDS);
  else mark(seen, index);
  const duration = readOwn(row, 'durationS');
  if (!(typeof duration === 'number' && duration > 0 && duration <= ASSET_CONFIG.MAX_SOUND_DURATION_S)) mark(marks, DURATION);
  if (typeof readOwn(row, 'spatial') !== 'boolean') mark(marks, SPATIAL);
  const layers = readOwn(row, 'layers');
  const count = readLength(layers, ASSET_CONFIG.MAX_AUDIO_LAYERS);
  if (count < 0) {
    mark(marks, OVERRUN);
    return;
  }
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    sum += checkLayer(readOwn(layers, String(i)), duration, marks);
  }
  if (!(sum <= 1)) mark(marks, GAIN_SUM);
}

/**
 * Problems of a recipe table, each code at most once, in the order of BR-PA-51. Total: any value,
 * including null, an array-like, accessors and a revoked proxy, gives a frozen list and never throws.
 * A table whose length cannot be read gives `ids-mismatch`. A recipe with more than 8 layers, or a
 * layers list that cannot be read, gives `layer-overrun` and its layers are not read.
 */
export function validateAudioRecipes(table: unknown): readonly AudioProblem[] {
  const marks = new Uint8Array(PROBLEMS.length);
  const count = readLength(table, ASSET_CONFIG.MAX_AUDIO_RECIPES);
  if (count !== SOUND_IDS.length) mark(marks, IDS);
  const seen = new Uint8Array(SOUND_IDS.length);
  for (let i = 0; i < count; i += 1) {
    checkRecipe(readOwn(table, String(i)), marks, seen);
  }
  const found: AudioProblem[] = [];
  for (let i = 0; i < PROBLEMS.length; i += 1) {
    if (marks[i] === 1) found.push(at(PROBLEMS, i));
  }
  return Object.freeze(found);
}
