import { describe, expect, it } from 'vitest';
import { resolveChoice } from './choice';
import { checkComponentCss } from './css-rules';
import {
  checkRange,
  countdownText,
  decimalsOf,
  formatDuration,
  formatRangeValue,
  nextProgressAnnouncement,
  progressPercent,
  readReducedMotion,
  snapToStep,
  stepValue,
} from './format';
import { parseTokenCss } from './tokens';

// Adversarial input (SEC-SZ-07, SEC-SZ-10). Every pure helper must stay total for any value a
// caller could pass at run time, whatever its declared type says.
const VALUES: readonly unknown[] = [
  undefined,
  null,
  true,
  false,
  0,
  -0,
  1,
  -1,
  0.5,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  Number.MAX_VALUE,
  Number.MIN_VALUE,
  Number.MAX_SAFE_INTEGER,
  '',
  '0',
  'abc',
  '__proto__',
  'constructor',
  'toString',
  'hasOwnProperty',
  [],
  [1],
  {},
  { min: 0, max: 1 },
  { min: '0', max: '1', step: '1' },
  Object.create(null),
  () => 1,
  Symbol('s'),
];

// The prototype-key corpus: names that an object lookup would resolve to an inherited member.
const PROTOTYPE_KEYS = ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty'];

describe('format helpers are total', () => {
  it('survive every hostile value in every position', () => {
    for (const a of VALUES) {
      for (const b of VALUES) {
        expect(() => checkRange(a as { min: number; max: number; step: number })).not.toThrow();
        expect(() => decimalsOf(a as number)).not.toThrow();
        expect(() => snapToStep(a as number, b as { min: number; max: number; step: number })).not.toThrow();
        expect(() => stepValue(a as number, 1, b as { min: number; max: number; step: number })).not.toThrow();
        expect(() => formatDuration(a as number)).not.toThrow();
        expect(() => formatRangeValue(a as number, b as { kind: 'plain' }, a as number)).not.toThrow();
        expect(() => countdownText(a as number, b as string)).not.toThrow();
        expect(() => progressPercent(a as number)).not.toThrow();
        expect(() => readReducedMotion(a as { matches: boolean })).not.toThrow();
        expect(() => nextProgressAnnouncement(a as number, b as number, a as () => string)).not.toThrow();
      }
    }
  });

  it('always return the declared type', () => {
    for (const a of VALUES) {
      expect(typeof formatDuration(a as number)).toBe('string');
      expect(typeof progressPercent(a as number)).toBe('number');
      expect(Number.isFinite(snapToStep(a as number, { min: 0, max: 10, step: 1 }))).toBe(true);
    }
  });

  it('keeps snapToStep inside the range for any finite input', () => {
    for (const value of [Number.MAX_VALUE, -Number.MAX_VALUE, 1e300, -1e300, Number.MIN_VALUE]) {
      const snapped = snapToStep(value, { min: 60, max: 600, step: 30 });
      expect(snapped).toBeGreaterThanOrEqual(60);
      expect(snapped).toBeLessThanOrEqual(600);
    }
  });
});

describe('choice resolution is total and does not read the prototype', () => {
  it('survives hostile option lists and values', () => {
    for (const options of VALUES) {
      for (const value of VALUES) {
        expect(() => resolveChoice(options as never, value as never)).not.toThrow();
      }
    }
  });

  it('treats a prototype key as a plain string value', () => {
    for (const key of PROTOTYPE_KEYS) {
      const result = resolveChoice([{ value: 'a', label: 'A' }, { value: key, label: key }], key);
      expect(result.selectedIndex).toBe(1);
      const missing = resolveChoice([{ value: 'a', label: 'A' }], key);
      expect(missing.selectedIndex).toBe(0);
      expect(missing.usedFallback).toBe(true);
    }
  });

  it('reads disabledReason the same way the component does, so display and selection agree', () => {
    const inherited = Object.create({ disabledReason: 'inherited' }) as { value: string; label: string };
    inherited.value = 'x';
    inherited.label = 'X';
    expect(resolveChoice([inherited], 'x').selectedIndex).toBeNull();
  });
});

describe('tooling parsers are total', () => {
  it('parseTokenCss survives every hostile value', () => {
    for (const value of VALUES) {
      expect(() => parseTokenCss(value as string)).not.toThrow();
    }
  });

  it('checkComponentCss throws only for a non-string', () => {
    for (const value of VALUES) {
      if (typeof value === 'string') {
        expect(() => checkComponentCss(value, [], [])).not.toThrow();
      } else {
        expect(() => checkComponentCss(value as string, [], [])).toThrow();
      }
    }
  });

  it('does not treat a prototype key as a declared token', () => {
    const parsed = parseTokenCss(':root { --sz-a: 1px; }');
    for (const key of PROTOTYPE_KEYS) {
      expect(parsed.table.base.has(key)).toBe(false);
    }
    const css = '.x { margin: var(--sz-constructor); }';
    expect(checkComponentCss(css, ['a'], []).map((v) => v.rule)).toContain('CSS-2');
  });

  it('keeps a hostile token name out of every message', () => {
    const parsed = parseTokenCss(':root { --sz-Attacker<script>: 1px; }');
    expect(parsed.ok).toBe(false);
    expect(JSON.stringify(parsed.issues)).not.toContain('Attacker');
  });
});
