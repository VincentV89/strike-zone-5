// Tests of voice-plan.ts (BR-AU-SYN-01 to 06, T-AU-SYN-1 to 8, T-AU-118 to 120, T-AU-171;
// SEC-AU-06, SDD-AU-9). Recipes and cues are built here.

import { describe, expect, it } from 'vitest';
import { createRng } from '../sim-core/index';
import type { Cue, Recipe, RecipeLayer, VoicePlan } from './audio-types';
import { checkPlan, fillNoise, planVoice } from './voice-plan';

function layer(over: Partial<RecipeLayer> = {}): RecipeLayer {
  return { wave: 'square', startHz: 180, endHz: 70, delayS: 0, attackS: 0.002, decayS: 0.09, gain: 0.3, ...over };
}
function recipe(layers: RecipeLayer[], over: Partial<Recipe> = {}): Recipe {
  return { id: 'fire-rifle', durationS: 0.2, spatial: true, layers, ...over };
}
function cue(over: Partial<Cue> = {}): Cue {
  return { sound: 'fire-rifle', priority: 1, source: null, tick: 0, jitter: 0.5, noiseOffset: 0.25, ...over };
}
const PLACED = { pan: 0, gain: 1 };

function plan(r: Recipe, c: Cue = cue(), p = PLACED, startS = 10.005, now = 10): VoicePlan {
  const made = planVoice(r, c, p, startS, now);
  if (made === null) throw new Error('fixture plan was rejected');
  return made;
}

describe('timing (BR-AU-SYN-01, BR-AU-SYN-04)', () => {
  it('begin = start + delay, peak = begin + attack, end = peak + decay, stop = max end + 0.02 (T-AU-SYN-1)', () => {
    const made = plan(recipe([layer({ delayS: 0.01, attackS: 0.002, decayS: 0.05 }), layer({ decayS: 0.1 })]));
    const [a, b] = made.layers;
    expect(a?.beginS).toBeCloseTo(10.015, 12);
    expect(a?.peakS).toBeCloseTo(10.017, 12);
    expect(a?.endS).toBeCloseTo(10.067, 12);
    expect(b?.endS).toBeCloseTo(10.107, 12);
    expect(made.stopS).toBeCloseTo(10.127, 12);
  });

  it('the plan is frozen and its sound and pan come from the arguments', () => {
    const made = plan(recipe([layer()]), cue(), { pan: -0.5, gain: 1 });
    expect(made.sound).toBe('fire-rifle');
    expect(made.pan).toBe(-0.5);
    expect(Object.isFrozen(made)).toBe(true);
    expect(Object.isFrozen(made.layers)).toBe(true);
    expect(Object.isFrozen(made.layers[0])).toBe(true);
  });
});

describe('levels and pitch (BR-AU-SYN-02, 03)', () => {
  it('peak is layer gain times cue gain and never exceeds the layer gain (T-AU-SYN-2)', () => {
    const made = plan(recipe([layer({ gain: 0.4 })]), cue(), { pan: 0, gain: 0.5 });
    expect(made.layers[0]?.peak).toBeCloseTo(0.2, 12);
    for (const gain of [0.01, 0.5, 1]) {
      expect(plan(recipe([layer({ gain: 0.4 })]), cue(), { pan: 0, gain }).layers[0]?.peak).toBeLessThanOrEqual(0.4);
    }
  });

  it('tonal layers scale start and end by the jitter factor within 2 percent (T-AU-SYN-3)', () => {
    const lo = plan(recipe([layer()]), cue({ jitter: 0 })).layers[0];
    const mid = plan(recipe([layer()]), cue({ jitter: 0.5 })).layers[0];
    const hi = plan(recipe([layer()]), cue({ jitter: 1 - 2 ** -53 })).layers[0];
    expect(mid?.startHz).toBeCloseTo(180, 9);
    expect(lo?.startHz).toBeCloseTo(180 * 0.98, 9);
    expect(hi?.startHz).toBeCloseTo(180 * 1.02, 6);
    expect(lo?.endHz).toBeCloseTo(70 * 0.98, 9);
  });

  it('noise layers have frequency 0 and carry the second draw; saw becomes sawtooth (T-AU-SYN-4)', () => {
    const made = plan(
      recipe([layer({ wave: 'noise', startHz: 0, endHz: 0 }), layer({ wave: 'saw' }), layer({ wave: 'sine' })]),
      cue({ noiseOffset: 0.75 }),
    );
    expect(made.layers.map((l) => l.kind)).toEqual(['noise', 'sawtooth', 'sine']);
    expect(made.layers[0]).toMatchObject({ startHz: 0, endHz: 0, noiseOffset: 0.75 });
    expect(made.layers[1]?.noiseOffset).toBe(0);
  });

  it('the envelope times are ordered (T-AU-SYN-5)', () => {
    const l = plan(recipe([layer()])).layers[0];
    expect(l && l.beginS <= l.peakS && l.peakS <= l.endS).toBe(true);
  });
});

describe('the property loop (T-AU-118, T-AU-119, SEC-AU-06)', () => {
  it('every plan number is finite, ordered and in range over an exhaustive grid', () => {
    const recipes = [
      recipe([layer(), layer({ wave: 'noise', startHz: 0, endHz: 0, delayS: 0.05 })]),
      recipe([layer({ startHz: 20, endHz: 20 }), layer({ startHz: 20000, endHz: 20000, gain: 1 })]),
      recipe([layer({ wave: 'sine', startHz: 1400, endHz: 1400, attackS: 0.001, decayS: 0.07 })]),
    ];
    let evaluated = 0;
    for (const r of recipes) {
      for (const jitter of [0, 0.5, 1 - 2 ** -53]) {
        for (const pan of [-1, 0, 1]) {
          for (const gain of [0.01, 0.5, 1]) {
            const made = plan(r, cue({ jitter, noiseOffset: jitter }), { pan, gain }, 12.5, 12);
            evaluated += 1;
            expect(made.pan).toBe(pan);
            expect(made.stopS).toBeGreaterThanOrEqual(Math.max(...made.layers.map((l) => l.endS)));
            for (const l of made.layers) {
              for (const n of [l.startHz, l.endHz, l.beginS, l.peakS, l.endS, l.peak, l.noiseOffset]) {
                expect(Number.isFinite(n)).toBe(true);
              }
              expect(l.beginS).toBeGreaterThanOrEqual(12);
              expect(l.beginS <= l.peakS && l.peakS <= l.endS).toBe(true);
              expect(l.peak).toBeGreaterThanOrEqual(0);
              const source = r.layers[made.layers.indexOf(l)];
              expect(l.peak).toBeLessThanOrEqual((source?.gain ?? 0) + 1e-12);
              if (l.kind !== 'noise') {
                for (const hz of [l.startHz, l.endHz]) expect(hz >= 19.6 - 1e-9 && hz <= 20400 + 1e-9).toBe(true);
              }
            }
          }
        }
      }
    }
    expect(evaluated).toBe(81);
  });
});

describe('checkPlan and planVoice reject bad numbers (T-AU-171)', () => {
  const good = plan(recipe([layer()]));
  function withLayer(over: Record<string, number | string>): VoicePlan {
    return { ...good, layers: [{ ...good.layers[0]!, ...over } as VoicePlan['layers'][number]] };
  }

  it('a valid plan passes', () => {
    expect(checkPlan(good, 10)).toBe(true);
  });

  it('each failing case is rejected', () => {
    const cases: [string, VoicePlan, number][] = [
      ['NaN pan', { ...good, pan: NaN }, 10],
      ['pan out of range', { ...good, pan: 1.0001 }, 10],
      ['negative zero pan', { ...good, pan: -0 }, 10],
      ['stop time NaN', { ...good, stopS: NaN }, 10],
      ['no layers', { ...good, layers: [] }, 10],
      ['nine layers', { ...good, layers: Array.from({ length: 9 }, () => good.layers[0]!) }, 10],
      ['end after stop', { ...good, stopS: (good.layers[0]?.endS ?? 0) - 0.001 }, 10],
      ['begin before now', good, 10.5],
      ['clock NaN', good, NaN],
      ['negative peak', withLayer({ peak: -0.1 }), 10],
      ['peak above one', withLayer({ peak: 1.5 }), 10],
      ['19.5 Hz', withLayer({ startHz: 19.5 }), 10],
      ['20401 Hz', withLayer({ endHz: 20401 }), 10],
      ['tonal 0 Hz', withLayer({ startHz: 0 }), 10],
      ['misordered peak', withLayer({ peakS: (good.layers[0]?.beginS ?? 0) - 1 }), 10],
      ['noise with Hz', withLayer({ kind: 'noise', startHz: 5 }), 10],
      ['noise offset 1', withLayer({ noiseOffset: 1 }), 10],
      ['layer NaN', withLayer({ beginS: NaN }), 10],
    ];
    for (const [name, p, now] of cases) expect([name, checkPlan(p, now)]).toEqual([name, false]);
  });

  it('planVoice returns null for hand-built recipes that would give a bad plan', () => {
    const bad: Recipe[] = [
      recipe([layer({ delayS: NaN })]),
      recipe([layer({ delayS: -1 })]),
      recipe([layer({ startHz: 0 })]),
      recipe([layer({ endHz: 0 })]),
      recipe([layer({ gain: 2 })]),
      recipe(Array.from({ length: 9 }, () => layer())),
      recipe([]),
    ];
    for (const r of bad) expect(planVoice(r, cue(), PLACED, 10.005, 10)).toBeNull();
    expect(planVoice(recipe([layer()]), cue(), { pan: NaN, gain: 1 }, 10.005, 10)).toBeNull();
    expect(planVoice(recipe([layer()]), cue(), PLACED, 9, 10)).toBeNull();
  });
});

describe('fillNoise (BR-AU-SYN-05, T-AU-120, SEC-AU-15)', () => {
  it('values are in [-1, 1] and the same seed gives the same table (T-AU-SYN-7)', () => {
    const a = new Float32Array(2000);
    const b = new Float32Array(2000);
    fillNoise(createRng(5).fork('noise'), a);
    fillNoise(createRng(5).fork('noise'), b);
    expect(a).toEqual(b);
    for (const v of a) expect(v >= -1 && v <= 1).toBe(true);
    expect(new Set(a).size).toBeGreaterThan(1000);
  });

  it('a draw from the variation fork does not move the noise fork (T-AU-SYN-6)', () => {
    const parent = createRng(9);
    const noise = parent.fork('noise');
    const variation = parent.fork('variation');
    const before = new Float32Array(50);
    fillNoise(createRng(9).fork('noise'), before);
    variation.next();
    variation.next();
    const after = new Float32Array(50);
    fillNoise(noise, after);
    expect(after).toEqual(before);
  });

  it('a length that is not an integer in 1 to 192000 is a no-op', () => {
    let calls = 0;
    const counting = { next: () => ((calls += 1), 0.25), fork: () => counting };
    fillNoise(counting, new Float32Array(0));
    fillNoise(counting, new Float32Array(192001));
    expect(calls).toBe(0);
    fillNoise(counting, new Float32Array(192000));
    expect(calls).toBe(192000);
  });

  it('a bad draw counts as 0.5 and gives a finite sample', () => {
    const values: unknown[] = [NaN, 1, -0.5, '0.2', undefined, 1n, 0, 0.999];
    let i = 0;
    const rng = { next: () => values[i++] as number, fork: () => rng };
    const out = new Float32Array(values.length);
    fillNoise(rng, out);
    expect(Array.from(out).slice(0, 6)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(out[6]).toBe(-1);
    expect(out[7]).toBeCloseTo(0.998, 6);
  });
});
