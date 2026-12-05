// Tests for the fixed-step accumulator (T-S1 to T-S6, decisions D-5, D-6, D-7, amendment AM-1).

import { describe, expect, it } from 'vitest';
import { STEP_MS } from './constants';
import { InvariantError } from './errors';
import { createRng } from './rng';
import { FixedStepper } from './stepper';

function feed(stepper: FixedStepper, frames: readonly number[]): number[] {
  return frames.map((ms) => stepper.advance(ms).steps);
}

function repeat(value: number, times: number): number[] {
  return new Array<number>(times).fill(value);
}

describe('worked examples (T-S1, T-S2)', () => {
  it('60 Hz display: 60 frames of 1000/60 ms give one step each and 60 in total', () => {
    const stepper = new FixedStepper();
    const steps: number[] = [];
    for (let i = 0; i < 60; i += 1) {
      const r = stepper.advance(1000 / 60);
      steps.push(r.steps);
      expect(r.alpha).toBeCloseTo(0, 6);
    }
    expect(steps).toEqual(repeat(1, 60));
  });

  it('144 Hz display: 12 frames of 1000/144 ms give 5 steps in the expected pattern', () => {
    const stepper = new FixedStepper();
    const steps: number[] = [];
    const alphas: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      const r = stepper.advance(1000 / 144);
      steps.push(r.steps);
      alphas.push(r.alpha);
    }
    expect(steps).toEqual([0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1]);
    expect(steps.reduce((a, b) => a + b, 0)).toBe(5);
    expect(alphas[2]).toBeCloseTo(0.25, 6);
    expect(alphas[11]).toBeCloseTo(0, 6);
  });

  it('30 Hz display: 10 frames of 33.333 ms give two steps each', () => {
    const stepper = new FixedStepper();
    expect(feed(stepper, repeat(1000 / 30, 10))).toEqual(repeat(2, 10));
  });

  it('a 250 ms hitch runs 5 steps and drops 10 ticks', () => {
    const stepper = new FixedStepper();
    const r = stepper.advance(250);
    expect(r.steps).toBe(5);
    expect(r.alpha).toBeCloseTo(0, 6);
    expect(stepper.discardedTicks).toBe(10);
  });

  it('a 5000 ms frame (hidden tab, no reset) runs 5 steps and drops 295 ticks', () => {
    const stepper = new FixedStepper();
    expect(stepper.advance(5000).steps).toBe(5);
    expect(stepper.discardedTicks).toBe(295);
  });

  it('bad deltas count as 0, change nothing and do not throw', () => {
    const stepper = new FixedStepper();
    expect(stepper.advance(20)).toEqual({ steps: 1, alpha: expect.closeTo(0.2, 6) });
    for (const bad of [-5, Number.NaN, Infinity, -Infinity, -0]) {
      const r = stepper.advance(bad);
      expect(r.steps).toBe(0);
      expect(r.alpha).toBeCloseTo(0.2, 6);
    }
    expect(stepper.discardedTicks).toBe(0);
  });

  it('non-number deltas also count as 0', () => {
    const stepper = new FixedStepper();
    for (const bad of ['16', null, undefined, {}, []]) {
      expect(stepper.advance(bad as unknown as number)).toEqual({ steps: 0, alpha: 0 });
    }
  });

  it('carries a fraction between frames', () => {
    const stepper = new FixedStepper();
    const first = stepper.advance(20);
    expect(first.steps).toBe(1);
    expect(first.alpha).toBeCloseTo(0.2, 6);
    const second = stepper.advance(20);
    expect(second.steps).toBe(1);
    expect(second.alpha).toBeCloseTo(0.4, 6);
  });
});

describe('epsilon (T-S3)', () => {
  it('a frame that lands within 1e-9 ticks below a whole tick yields the step', () => {
    const stepper = new FixedStepper();
    const r = stepper.advance(4.9999999995 * STEP_MS);
    expect(r.steps).toBe(5);
    expect(r.alpha).toBe(0);
  });

  it('a frame clearly below a whole tick does not', () => {
    const stepper = new FixedStepper();
    const r = stepper.advance(4.99999 * STEP_MS);
    expect(r.steps).toBe(4);
    expect(r.alpha).toBeCloseTo(0.99999, 6);
  });
});

describe('cap and discard (T-S4)', () => {
  it('runs at most the cap, drops the rest and keeps alpha in [0, 1)', () => {
    const stepper = new FixedStepper();
    const r = stepper.advance(250.5);
    expect(r.steps).toBe(5);
    expect(r.alpha >= 0 && r.alpha < 1).toBe(true);
    expect(stepper.discardedTicks).toBeGreaterThanOrEqual(10);
  });

  it('honours a custom cap', () => {
    const stepper = new FixedStepper({ maxCatchUpSteps: 2 });
    expect(stepper.advance(100).steps).toBe(2);
    expect(stepper.discardedTicks).toBe(4);
  });

  it('a cap of 1 turns every long frame into a single step', () => {
    const stepper = new FixedStepper({ maxCatchUpSteps: 1 });
    expect(stepper.advance(1000).steps).toBe(1);
  });

  it('discardedTicks only grows and survives reset(); reset() drops the held fraction', () => {
    const stepper = new FixedStepper();
    stepper.advance(250);
    expect(stepper.discardedTicks).toBe(10);
    stepper.advance(10);
    stepper.reset();
    expect(stepper.discardedTicks).toBe(10);
    expect(stepper.advance(0)).toEqual({ steps: 0, alpha: 0 });
    stepper.advance(250);
    expect(stepper.discardedTicks).toBe(20);
  });

  it('discardedTicks is read only', () => {
    const stepper = new FixedStepper();
    expect(() => {
      (stepper as unknown as { discardedTicks: number }).discardedTicks = 99;
    }).toThrow();
    expect(stepper.discardedTicks).toBe(0);
  });

  it('returns a new result object on every call', () => {
    const stepper = new FixedStepper();
    expect(stepper.advance(1)).not.toBe(stepper.advance(1));
  });
});

describe('constructor (T-S5)', () => {
  it('rejects a cap that is not an integer of at least 1', () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Infinity, '5', null]) {
      expect(() => new FixedStepper({ maxCatchUpSteps: bad as unknown as number })).toThrow(
        InvariantError,
      );
    }
  });

  it('accepts no options, an empty object, undefined cap and unknown keys', () => {
    expect(() => new FixedStepper()).not.toThrow();
    expect(() => new FixedStepper({})).not.toThrow();
    expect(() => new FixedStepper({ maxCatchUpSteps: undefined })).not.toThrow();
    expect(() => new FixedStepper({ other: 1 } as unknown as { maxCatchUpSteps: number })).not.toThrow();
    expect(() => new FixedStepper(null as unknown as undefined)).not.toThrow();
  });

  it('a rejected constructor leaves nothing half built', () => {
    expect(() => new FixedStepper({ maxCatchUpSteps: 0 })).toThrow(InvariantError);
    expect(new FixedStepper().advance(STEP_MS).steps).toBe(1);
  });
});

describe('conservation (T-S6, amendment AM-1)', () => {
  it('sum(steps) + discardedTicks + alpha equals sum(frameMs) / STEP_MS within the amended bound', () => {
    const rng = createRng(606);
    for (let run = 0; run < 1000; run += 1) {
      const stepper = new FixedStepper();
      const frames = 1 + rng.nextInt(60);
      let steps = 0;
      let inputTicks = 0;
      let alpha = 0;
      for (let i = 0; i < frames; i += 1) {
        const pick = rng.nextInt(50);
        const ms = pick === 0 ? rng.next() * 1e6 : rng.next() * 40;
        const r = stepper.advance(ms);
        steps += r.steps;
        alpha = r.alpha;
        inputTicks += ms / STEP_MS;
      }
      const total = steps + stepper.discardedTicks + alpha;
      const bound = frames * 1e-9 + 64 * Number.EPSILON * Math.max(1, inputTicks);
      expect(Math.abs(total - inputTicks)).toBeLessThanOrEqual(bound);
    }
  });

  it('ignores bad deltas in the sum: only positive finite frames count', () => {
    const stepper = new FixedStepper();
    let steps = 0;
    let alpha = 0;
    let inputMs = 0;
    for (const ms of [10, -4, Number.NaN, 30, Infinity, 100, 7]) {
      const r = stepper.advance(ms);
      steps += r.steps;
      alpha = r.alpha;
      if (Number.isFinite(ms) && ms > 0) inputMs += ms;
    }
    const total = steps + stepper.discardedTicks + alpha;
    expect(Math.abs(total - inputMs / STEP_MS)).toBeLessThan(1e-6);
  });
});
