import { describe, expect, it } from 'vitest';
import {
  checkRange,
  decimalsOf,
  formatDuration,
  formatRangeValue,
  snapToStep,
  stepValue,
} from './format';

// The numbers below only illustrate the arithmetic. The real ranges belong to session-config.
const DURATION = { min: 60, max: 600, step: 30 };
const VOLUME = { min: 0, max: 1, step: 0.05 };
const FOV = { min: 60, max: 110, step: 5 };

describe('checkRange (TC-SZ-05)', () => {
  it('returns an empty list for a valid range', () => {
    expect(checkRange(DURATION)).toEqual([]);
    expect(checkRange({ min: 1, max: 1, step: 1 })).toEqual([]);
  });

  it('reports non-finite members as one problem', () => {
    expect(checkRange({ min: Number.NaN, max: 1, step: 1 })).toEqual(['non-finite']);
    expect(checkRange({ min: 0, max: Number.POSITIVE_INFINITY, step: 1 })).toEqual(['non-finite']);
    expect(checkRange({ min: 0, max: 1, step: Number.NaN })).toEqual(['non-finite']);
  });

  it('reports a step that is not positive and a min above max', () => {
    expect(checkRange({ min: 0, max: 1, step: 0 })).toEqual(['step-not-positive']);
    expect(checkRange({ min: 0, max: 1, step: -1 })).toEqual(['step-not-positive']);
    expect(checkRange({ min: 2, max: 1, step: 1 })).toEqual(['min-above-max']);
    expect(checkRange({ min: 2, max: 1, step: 0 })).toEqual(['step-not-positive', 'min-above-max']);
  });
});

describe('decimalsOf', () => {
  it('counts decimal places', () => {
    expect(decimalsOf(1)).toBe(0);
    expect(decimalsOf(0.1)).toBe(1);
    expect(decimalsOf(0.05)).toBe(2);
    expect(decimalsOf(-0.125)).toBe(3);
    expect(decimalsOf(30)).toBe(0);
  });

  it('handles exponent notation and non-finite input', () => {
    expect(decimalsOf(1e-7)).toBe(7);
    expect(decimalsOf(1.5e-7)).toBe(8);
    expect(decimalsOf(1e21)).toBe(0);
    expect(decimalsOf(Number.NaN)).toBe(0);
    expect(decimalsOf(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('snapToStep', () => {
  it('rounds half up and keeps on-step values', () => {
    expect(snapToStep(190, DURATION)).toBe(180);
    expect(snapToStep(195, DURATION)).toBe(210);
    expect(snapToStep(180, DURATION)).toBe(180);
    expect(snapToStep(0.8, VOLUME)).toBe(0.8);
  });

  it('clamps to the range and caps at the last valid step', () => {
    expect(snapToStep(10, DURATION)).toBe(60);
    expect(snapToStep(9999, DURATION)).toBe(600);
    expect(snapToStep(9999, { min: 0, max: 10, step: 4 })).toBe(8);
    expect(snapToStep(1, { min: 5, max: 5, step: 1 })).toBe(5);
  });

  it('removes float noise', () => {
    expect(snapToStep(0.1 + 0.2, { min: 0, max: 1, step: 0.1 })).toBe(0.3);
    expect(snapToStep(0.15, { min: 0.1, max: 1, step: 0.1 })).toBe(0.2);
    expect(snapToStep(77.5, FOV)).toBe(80);
  });

  it('returns min for a non-finite value', () => {
    expect(snapToStep(Number.NaN, DURATION)).toBe(60);
    expect(snapToStep(Number.NEGATIVE_INFINITY, DURATION)).toBe(60);
  });

  it('returns a finite value unchanged, else 0, for an invalid range', () => {
    expect(snapToStep(7, { min: 5, max: 1, step: 1 })).toBe(7);
    expect(snapToStep(Number.NaN, { min: 5, max: 1, step: 1 })).toBe(0);
    expect(snapToStep(7, { min: 0, max: 1, step: 0 })).toBe(7);
  });
});

describe('stepValue', () => {
  it('moves one step and reports the change', () => {
    expect(stepValue(180, 1, DURATION)).toEqual({ value: 210, changed: true });
    expect(stepValue(180, -1, DURATION)).toEqual({ value: 150, changed: true });
  });

  it('rounds an off-step value first, then steps', () => {
    expect(stepValue(190, 1, DURATION)).toEqual({ value: 210, changed: true });
    expect(stepValue(195, -1, DURATION)).toEqual({ value: 180, changed: true });
  });

  it('does not change at a bound', () => {
    expect(stepValue(600, 1, DURATION)).toEqual({ value: 600, changed: false });
    expect(stepValue(60, -1, DURATION)).toEqual({ value: 60, changed: false });
  });

  it('does not change with an invalid range or direction', () => {
    expect(stepValue(5, 1, { min: 0, max: 1, step: 0 })).toEqual({ value: 5, changed: false });
    const hostile: 1 | -1 = 2 as unknown as 1;
    expect(stepValue(180, hostile, DURATION)).toEqual({ value: 180, changed: false });
  });

  it('keeps float steps exact', () => {
    expect(stepValue(0.7, 1, VOLUME)).toEqual({ value: 0.75, changed: true });
  });
});

describe('formatDuration', () => {
  it('formats minutes and seconds', () => {
    expect(formatDuration(180)).toBe('3:00');
    expect(formatDuration(60)).toBe('1:00');
    expect(formatDuration(600)).toBe('10:00');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(9)).toBe('0:09');
    expect(formatDuration(59.9)).toBe('0:59');
    expect(formatDuration(3600)).toBe('60:00');
  });

  it('gives 0:00 for non-finite or negative input', () => {
    expect(formatDuration(-1)).toBe('0:00');
    expect(formatDuration(Number.NaN)).toBe('0:00');
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('0:00');
  });
});

describe('formatRangeValue', () => {
  it('formats plain values with the decimals of the step', () => {
    expect(formatRangeValue(1, { kind: 'plain' }, 0.1)).toBe('1.0');
    expect(formatRangeValue(0.85, { kind: 'plain' }, 0.05)).toBe('0.85');
    expect(formatRangeValue(3, { kind: 'plain' }, 1)).toBe('3');
  });

  it('formats percent and degrees', () => {
    expect(formatRangeValue(0.8, { kind: 'percent' }, 0.05)).toBe('80%');
    expect(formatRangeValue(75, { kind: 'degrees' }, 5)).toBe('75\u00B0');
  });

  it('is total', () => {
    expect(formatRangeValue(Number.NaN, { kind: 'percent' }, 0.05)).toBe('0%');
    expect(formatRangeValue(2, { kind: 'plain' }, Number.NaN)).toBe('2');
    expect(formatRangeValue(2, { kind: 'plain' }, 0)).toBe('2');
    const unknownKind = { kind: 'other' } as unknown as { kind: 'plain' };
    expect(formatRangeValue(2, unknownKind, 1)).toBe('2');
  });
});

describe('validity of the rule', () => {
  it('lets three illustrative ranges pass checkRange', () => {
    for (const range of [DURATION, VOLUME, FOV]) {
      expect(checkRange(range)).toEqual([]);
    }
  });
});

describe('range output gate (T-SZD-09, AM-SDD-SZ-4)', () => {
  const MINS = [-1e308, -1e6, -1, 0, 0.1, 1e6];
  const MAXS = [1, 10, 600, 1e6, 1e300, 1e308];
  const STEPS = [5e-324, 1e-300, 1e-12, 0.01, 0.05, 0.1, 1, 10, 1e6, 1e308];
  const VALUES = [0, 0.5, 1, 1e6, 1e308, -1e308, Number.MAX_VALUE, -Number.MAX_VALUE, 5e-324];

  function isDegenerate(range: { min: number; max: number; step: number }): boolean {
    return Math.abs(range.min) >= 1e300 || Math.abs(range.max) >= 1e300 || range.step < 1e-250;
  }

  it('returns a finite value inside the range for every valid range, degenerate ones included', () => {
    let valid = 0;
    let degenerate = 0;
    for (const min of MINS) {
      for (const max of MAXS) {
        for (const step of STEPS) {
          const range = { min, max, step };
          if (checkRange(range).length > 0) {
            continue;
          }
          valid++;
          degenerate += isDegenerate(range) ? 1 : 0;
          const own = [min, max, min / 2 + max / 2, ...VALUES];
          for (const value of own) {
            const snapped = snapToStep(value, range);
            expect(Number.isFinite(snapped), `snap ${min} ${max} ${step} ${value}`).toBe(true);
            expect(snapped >= min && snapped <= max, `range ${min} ${max} ${step} ${value}`).toBe(true);
            const stepped = stepValue(value, 1, range).value;
            expect(stepped >= min && stepped <= max, `step ${min} ${max} ${step} ${value}`).toBe(true);
          }
        }
      }
    }
    // A count assertion: an empty grid cannot pass.
    expect(valid).toBeGreaterThanOrEqual(100);
    expect(degenerate).toBeGreaterThanOrEqual(20);
  });

  it('the three failing classes of the design give the clamped value, not Infinity', () => {
    expect(snapToStep(0.5, { min: 0, max: 1, step: 5e-324 })).toBe(0.5);
    expect(snapToStep(1e308, { min: -1e308, max: 1e308, step: 1 })).toBe(1e308);
    expect(snapToStep(1e308, { min: 0, max: 1e308, step: 1e-300 })).toBe(1e308);
  });

  it('keeps the real ranges unchanged', () => {
    expect(snapToStep(0.85, VOLUME)).toBe(0.85);
    expect(snapToStep(65, FOV)).toBe(65);
    expect(snapToStep(100, DURATION)).toBe(90);
  });
});
