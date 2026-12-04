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
