// Stepper extremes: hostile and huge frame durations (ST-4, requirement SEC-SC-06 (a),
// amendments AM-1 and AM-6, decision SDD-SIM-7).

import { describe, expect, it } from 'vitest';
import { STEP_MS } from './constants';
import { FixedStepper } from './stepper';

const EXTREMES: readonly number[] = [
  1e-320,
  Number.MIN_VALUE,
  -0,
  0.5,
  1e9,
  1e300,
  Number.MAX_VALUE,
  Infinity,
  Number.NaN,
  -5,
];

describe('stepper extremes (ST-4)', () => {
  it('never throws and always returns steps in [0, cap] and alpha in [0, 1)', () => {
    for (const cap of [1, 5, 600]) {
      const stepper = new FixedStepper({ maxCatchUpSteps: cap });
      for (const ms of EXTREMES) {
        for (let i = 0; i < 1000; i += 1) {
          const r = stepper.advance(ms);
          expect(Number.isInteger(r.steps) && r.steps >= 0 && r.steps <= cap).toBe(true);
          expect(r.alpha >= 0 && r.alpha < 1).toBe(true);
          expect(Number.isFinite(stepper.discardedTicks)).toBe(true);
          expect(stepper.discardedTicks).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER);
        }
      }
    }
  });

  it('saturates the discarded counter at Number.MAX_SAFE_INTEGER instead of overflowing', () => {
    const stepper = new FixedStepper();
    for (let i = 0; i < 2000; i += 1) stepper.advance(Number.MAX_VALUE);
    expect(stepper.discardedTicks).toBe(Number.MAX_SAFE_INTEGER);
    const r = stepper.advance(Number.MAX_VALUE);
    expect(r.steps).toBe(5);
    expect(r.alpha).toBe(0);
    expect(stepper.discardedTicks).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('a huge frame leaves the stepper usable afterwards', () => {
    const stepper = new FixedStepper();
    stepper.advance(Number.MAX_VALUE);
    expect(stepper.advance(STEP_MS).steps).toBe(1);
  });

  it('conservation holds while total ticks stay below 1e15 (AM-1)', () => {
    const stepper = new FixedStepper();
    let steps = 0;
    let alpha = 0;
    let inputTicks = 0;
    const frames = 1000;
    for (let i = 0; i < frames; i += 1) {
      const ms = i % 100 === 0 ? 1e9 : 3 + (i % 17);
      const r = stepper.advance(ms);
      steps += r.steps;
      alpha = r.alpha;
      inputTicks += ms / STEP_MS;
    }
    expect(inputTicks).toBeLessThan(1e15);
    const bound = frames * 1e-9 + 64 * Number.EPSILON * Math.max(1, inputTicks);
    expect(Math.abs(steps + stepper.discardedTicks + alpha - inputTicks)).toBeLessThanOrEqual(bound);
  });

  // T-SCD-6: each ordering statement of advance() has a test that fails when only it is removed.
  it('T-SCD-6a: the saturating min keeps the counter at MAX_SAFE_INTEGER after two huge frames', () => {
    const stepper = new FixedStepper();
    stepper.advance(Number.MAX_VALUE);
    stepper.advance(Number.MAX_VALUE);
    expect(stepper.discardedTicks).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('T-SCD-6b: the final clamp keeps alpha at 0 or above when the epsilon rounds a step up', () => {
    const stepper = new FixedStepper();
    // 5e-10 ticks short of one tick: the epsilon (1e-9) still counts it as a whole tick, which
    // would leave the accumulator at -5e-10 without the clamp.
    const r = stepper.advance(STEP_MS * (1 - 5e-10));
    expect(r.steps).toBe(1);
    expect(r.alpha).toBe(0);
    expect(Object.is(r.alpha, -0)).toBe(false);
  });
});
