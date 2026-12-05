// Voice plan and noise table (BR-AU-SYN-01 to 06, requirement SEC-AU-06, decision SDD-AU-9).
//
// planVoice turns a recipe, a cue and a placement into the numbers the port needs, and gates its
// own result with checkPlan: a plan with a non-finite or misordered number returns null and never
// reaches the port (a started oscillator whose stop time was rejected could sound until the page
// closes). fillNoise fills one noise table from an Rng; it is the only function that draws more
// than twice and it runs once, at start.

import { AUDIO_CONFIG, isFiniteNumber } from './audio-config';
import type {
  Cue,
  LayerPlan,
  OscillatorKind,
  Placement,
  Recipe,
  RecipeLayer,
  RngLike,
  VoicePlan,
} from './audio-types';

function kindOf(layer: RecipeLayer): OscillatorKind {
  return layer.wave === 'saw' ? 'sawtooth' : layer.wave;
}

/** Plan of one layer: begin = start + delay, peak = begin + attack, end = peak + decay. */
function planLayer(layer: RecipeLayer, cue: Cue, gain: number, startS: number): LayerPlan {
  const f = 1 + (2 * cue.jitter - 1) * AUDIO_CONFIG.PITCH_JITTER;
  const beginS = startS + layer.delayS;
  const peakS = beginS + layer.attackS;
  const endS = peakS + layer.decayS;
  const noise = layer.wave === 'noise';
  return Object.freeze({
    kind: kindOf(layer),
    startHz: noise ? 0 : layer.startHz * f,
    endHz: noise ? 0 : layer.endHz * f,
    beginS,
    peakS,
    endS,
    peak: layer.gain * gain,
    noiseOffset: noise ? cue.noiseOffset : 0,
  });
}

function layerIsValid(layer: LayerPlan, now: number, stopS: number): boolean {
  const numbers = [
    layer.startHz,
    layer.endHz,
    layer.beginS,
    layer.peakS,
    layer.endS,
    layer.peak,
    layer.noiseOffset,
  ];
  for (let i = 0; i < numbers.length; i++) {
    if (!isFiniteNumber(numbers[i])) return false;
  }
  if (!(now <= layer.beginS && layer.beginS <= layer.peakS && layer.peakS <= layer.endS)) {
    return false;
  }
  if (!(layer.endS <= stopS && layer.peak >= 0 && layer.peak <= 1)) return false;
  if (!(layer.noiseOffset >= 0 && layer.noiseOffset < 1)) return false;
  if (layer.kind === 'noise') return layer.startHz === 0 && layer.endHz === 0;
  return (
    layer.startHz >= AUDIO_CONFIG.MIN_PLAN_HZ &&
    layer.startHz <= AUDIO_CONFIG.MAX_PLAN_HZ &&
    layer.endHz >= AUDIO_CONFIG.MIN_PLAN_HZ &&
    layer.endHz <= AUDIO_CONFIG.MAX_PLAN_HZ
  );
}

/** The gate of SEC-AU-06: every number the port will see is finite, ordered and in range. */
export function checkPlan(plan: VoicePlan, now: number): boolean {
  if (!isFiniteNumber(plan.pan) || plan.pan < -1 || plan.pan > 1 || Object.is(plan.pan, -0)) {
    return false;
  }
  if (!isFiniteNumber(plan.stopS) || !isFiniteNumber(now)) return false;
  if (plan.layers.length < 1 || plan.layers.length > AUDIO_CONFIG.MAX_LAYERS) return false;
  for (let i = 0; i < plan.layers.length; i++) {
    const layer = plan.layers[i];
    if (layer === undefined || !layerIsValid(layer, now, plan.stopS)) return false;
  }
  return true;
}

/** The plan of one cue, or null when the result fails checkPlan. */
export function planVoice(
  recipe: Recipe,
  cue: Cue,
  placement: Placement,
  startS: number,
  now: number,
): VoicePlan | null {
  const layers: LayerPlan[] = [];
  let latest = startS;
  for (let i = 0; i < recipe.layers.length; i++) {
    const layer = recipe.layers[i];
    if (layer === undefined) continue;
    const planned = planLayer(layer, cue, placement.gain, startS);
    layers.push(planned);
    latest = Math.max(latest, planned.endS);
  }
  const plan: VoicePlan = Object.freeze({
    sound: recipe.id,
    pan: placement.pan,
    layers: Object.freeze(layers),
    stopS: latest + AUDIO_CONFIG.TAIL_S,
  });
  return checkPlan(plan, now) ? plan : null;
}

/**
 * Fills a noise table with values in [-1, 1] from the rng. A length that is not an integer in
 * 1 to MAX_NOISE_SAMPLES is a no-op. A draw that is not a number in [0, 1) counts as 0.5.
 */
export function fillNoise(rng: RngLike, target: Float32Array): void {
  const n = target.length;
  if (!Number.isInteger(n) || n < 1 || n > AUDIO_CONFIG.MAX_NOISE_SAMPLES) return;
  for (let i = 0; i < n; i++) {
    const d: unknown = rng.next();
    const draw = typeof d === 'number' && d >= 0 && d < 1 ? d : 0.5;
    target[i] = 2 * draw - 1;
  }
}
