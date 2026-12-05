import { describe, expect, it } from 'vitest';
import { isOptionEnabled, resolveChoice } from './choice';
import type { ChoiceOption } from './choice';

const BOTS: readonly ChoiceOption<number>[] = [
  { value: 1, label: 'one' },
  { value: 5, label: 'five' },
  { value: 10, label: 'ten' },
];

describe('resolveChoice (TC-SZ-06)', () => {
  it('selects the first enabled option equal to the value', () => {
    expect(resolveChoice(BOTS, 5)).toEqual({ selectedIndex: 1, usedFallback: false, problems: [] });
  });

  it('uses the fall-back value when the value is not an option', () => {
    expect(resolveChoice(BOTS, 99, 10)).toEqual({ selectedIndex: 2, usedFallback: true, problems: [] });
  });

  it('uses the first enabled option when neither value nor fall-back matches', () => {
    expect(resolveChoice(BOTS, 99, 98)).toEqual({ selectedIndex: 0, usedFallback: true, problems: [] });
    expect(resolveChoice(BOTS, 99)).toEqual({ selectedIndex: 0, usedFallback: true, problems: [] });
  });

  it('skips a disabled option even when its value matches', () => {
    const options: readonly ChoiceOption<string>[] = [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B', disabledReason: 'not in this build' },
    ];
    expect(resolveChoice(options, 'b')).toEqual({ selectedIndex: 0, usedFallback: true, problems: [] });
    expect(resolveChoice(options, 'b', 'a')).toEqual({ selectedIndex: 0, usedFallback: true, problems: [] });
  });

  it('reports duplicate values and selects the first match', () => {
    const options: readonly ChoiceOption<number>[] = [
      { value: 1, label: 'x' },
      { value: 1, label: 'y' },
    ];
    expect(resolveChoice(options, 1)).toEqual({
      selectedIndex: 0,
      usedFallback: false,
      problems: ['duplicate-value'],
    });
  });

  it('reports an empty list and selects nothing', () => {
    expect(resolveChoice([], 1)).toEqual({ selectedIndex: null, usedFallback: false, problems: ['empty'] });
  });

  it('reports a list with no enabled option and selects nothing', () => {
    const options: readonly ChoiceOption<number>[] = [
      { value: 1, label: 'x', disabledReason: 'r' },
      { value: 2, label: 'y', disabledReason: 'r' },
    ];
    expect(resolveChoice(options, 1)).toEqual({
      selectedIndex: null,
      usedFallback: false,
      problems: ['none-enabled'],
    });
  });

  it('never throws for hostile input', () => {
    const notAList = undefined as unknown as readonly ChoiceOption<number>[];
    expect(resolveChoice(notAList, 1).selectedIndex).toBeNull();
    const holes = [null, undefined, 5, { value: 3, label: 'three' }] as unknown as readonly ChoiceOption<number>[];
    expect(resolveChoice(holes, 3).selectedIndex).toBe(3);
    expect(resolveChoice(BOTS, Number.NaN).selectedIndex).toBe(0);
  });

  it('keeps string and number values apart', () => {
    const options: readonly ChoiceOption<string | number>[] = [
      { value: '5', label: 'text five' },
      { value: 5, label: 'number five' },
    ];
    expect(resolveChoice(options, 5).selectedIndex).toBe(1);
    expect(resolveChoice(options, '5').selectedIndex).toBe(0);
  });
});

describe('isOptionEnabled', () => {
  it('is false for a reason, null and non-objects', () => {
    expect(isOptionEnabled({ value: 1, label: 'x' })).toBe(true);
    expect(isOptionEnabled({ value: 1, label: 'x', disabledReason: 'r' })).toBe(false);
    expect(isOptionEnabled(null)).toBe(false);
    expect(isOptionEnabled(undefined)).toBe(false);
    expect(isOptionEnabled(3 as unknown as ChoiceOption<number>)).toBe(false);
  });
});

describe('hang guard (T-SZD-05, PF-SZ-17)', () => {
  // A hang guard, never performance evidence. No clock is read: the per-test timeout is the guard.
  // Sized from measured cost: one call over 100,000 options about 10 ms, 10,000 calls over 20
  // options about 9 ms, so the 2 s limit leaves about 80 times slack before coverage overhead.
  it('resolves one call over 100,000 options and 10,000 calls over 20 options', () => {
    const many: ChoiceOption<number>[] = [];
    for (let i = 0; i < 100000; i++) {
      many.push({ value: i, label: 'o' });
    }
    const big = resolveChoice(many, 99999);
    expect(big.selectedIndex).toBe(99999);
    expect(big.usedFallback).toBe(false);
    expect(big.problems).toEqual([]);

    const small: ChoiceOption<number>[] = [];
    for (let i = 0; i < 20; i++) {
      small.push({ value: i, label: 'o' });
    }
    let sum = 0;
    for (let i = 0; i < 10000; i++) {
      sum += resolveChoice(small, i % 20).selectedIndex ?? -1000000;
    }
    // 500 passes over indices 0 to 19 (sum 190 each): a positive result, so an empty or failing
    // evaluation cannot pass.
    expect(sum).toBe(95000);
  }, 2000);
});
