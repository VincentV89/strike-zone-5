// Tests for the time constants and the seconds-to-ticks rule (T-T1, decision D-12).

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_CATCH_UP_STEPS,
  DT,
  STEP_EPSILON_TICKS,
  STEP_MS,
  TICK_RATE,
  secondsToTicks,
} from './constants';
import { InvariantError } from './errors';

describe('constants', () => {
  it('fixes the tick rate at 60 Hz and derives the step lengths from it', () => {
    expect(TICK_RATE).toBe(60);
    expect(DT).toBe(1 / 60);
    expect(STEP_MS).toBe(1000 / 60);
    expect(STEP_MS * TICK_RATE).toBeCloseTo(1000, 9);
  });

  it('caps catch-up at 5 steps and uses a 1e-9 tick epsilon', () => {
    expect(DEFAULT_MAX_CATCH_UP_STEPS).toBe(5);
    expect(STEP_EPSILON_TICKS).toBe(1e-9);
  });
});

describe('secondsToTicks (T-T1)', () => {
  it('converts the project values with Math.round', () => {
    const table: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [0.1, 6],
      [1.4, 84],
      [1.5, 90],
      [3, 180],
      [180, 10800],
      [0.004, 0],
      [0.0125, 1],
    ];
    for (const [seconds, ticks] of table) expect(secondsToTicks(seconds)).toBe(ticks);
  });

  it('always returns an integer', () => {
    for (let i = 0; i < 500; i += 1) {
      expect(Number.isInteger(secondsToTicks(i * 0.037))).toBe(true);
    }
  });

  it('throws InvariantError for a negative, NaN, infinite or non-number argument', () => {
    for (const bad of [-1, -0.001, Number.NaN, Infinity, -Infinity, '3', null, undefined, {}]) {
      expect(() => secondsToTicks(bad as unknown as number)).toThrow(InvariantError);
    }
  });

  it('throws InvariantError when the result is not a safe integer', () => {
    expect(() => secondsToTicks(Number.MAX_VALUE)).toThrow(InvariantError);
    expect(() => secondsToTicks(1e300)).toThrow(InvariantError);
  });

  it('never puts the received value in the message', () => {
    let message = '';
    try {
      secondsToTicks(-987654.321);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).not.toBe('');
    expect(message).not.toContain('987654');
  });
});
