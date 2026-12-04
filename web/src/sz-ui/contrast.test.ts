import { describe, expect, it } from 'vitest';
import {
  REQUIRED_PAIRS,
  WORST_CASE_BACKDROP,
  compositeOver,
  contrastRatio,
  evaluateContrast,
  relativeLuminance,
} from './contrast';
import type { ContrastPair } from './contrast';
import { checkTokenRules, getTokens, parseTokenCss } from './tokens';
import tokensCss from './tokens.css?raw';

// Test-owned literals (LG-SZ-04). They are independent of contrast.ts, so adding or removing an
// entry there needs a visible edit here.
const SURFACES = ['bg', 'panel', 'raised', 'selected-bg', 'notice-bg', 'error-bg', 'disabled-bg'];
const TEXT_COLOURS = ['text', 'text-2', 'text-muted', 'warning', 'danger', 'success'];
const NON_TEXT_COLOURS = ['line', 'focus', 'accent'];
const GROUP_SIZES: Record<string, number> = { G1: 42, G2: 6, G3: 4, G4: 2, G5: 21, G6: 3 };

function pair(fg: string, bg: string, min: 3 | 4.5, extra?: Partial<ContrastPair>): ContrastPair {
  return { id: `${fg}-on-${bg}`, group: 'G1', fg, bg, min, ...extra };
}

describe('contrast maths (TC-SZ-02)', () => {
  it('gives 21 for white on black and 1 for equal colours', () => {
    expect(contrastRatio([255, 255, 255], [0, 0, 0])).toBeCloseTo(21, 10);
    expect(contrastRatio([10, 20, 30], [10, 20, 30])).toBe(1);
  });

  it('gives 4.54 for #767676 on white and is symmetric', () => {
    expect(contrastRatio([118, 118, 118], [255, 255, 255])).toBeCloseTo(4.54, 2);
    expect(contrastRatio([255, 255, 255], [118, 118, 118])).toBe(
      contrastRatio([118, 118, 118], [255, 255, 255]),
    );
  });

  it('computes luminance of the extremes', () => {
    expect(relativeLuminance([0, 0, 0])).toBe(0);
    expect(relativeLuminance([255, 255, 255])).toBeCloseTo(1, 10);
  });

  it('composites alpha over a backdrop', () => {
    expect(compositeOver({ rgb: [0, 0, 0], alpha: 0.5 }, [255, 255, 255])).toEqual([128, 128, 128]);
    expect(compositeOver({ rgb: [8, 12, 16], alpha: 1 }, [255, 255, 255])).toEqual([8, 12, 16]);
    expect(compositeOver({ rgb: [8, 12, 16], alpha: 0 }, [255, 255, 255])).toEqual([255, 255, 255]);
  });
});

describe('REQUIRED_PAIRS (LG-SZ-04)', () => {
  it('has the group sizes and the total of 78', () => {
    expect(SURFACES).toHaveLength(7);
    expect(TEXT_COLOURS).toHaveLength(6);
    expect(NON_TEXT_COLOURS).toHaveLength(3);
    const counts: Record<string, number> = {};
    for (const entry of REQUIRED_PAIRS) {
      counts[entry.group] = (counts[entry.group] ?? 0) + 1;
    }
    expect(counts).toEqual(GROUP_SIZES);
    expect(REQUIRED_PAIRS).toHaveLength(78);
    expect(new Set(REQUIRED_PAIRS.map((entry) => entry.id)).size).toBe(78);
  });

  it('holds the full text matrix and the full non-text matrix', () => {
    const key = (entry: ContrastPair): string => `${entry.fg}|${entry.bg}|${entry.min}`;
    const have = new Set(REQUIRED_PAIRS.map(key));
    for (const fg of TEXT_COLOURS) {
      for (const bg of SURFACES) {
        expect(have.has(`${fg}|${bg}|4.5`), `${fg} on ${bg}`).toBe(true);
      }
    }
    for (const fg of NON_TEXT_COLOURS) {
      for (const bg of SURFACES) {
        expect(have.has(`${fg}|${bg}|3`), `${fg} on ${bg}`).toBe(true);
      }
    }
  });

  it('holds the HUD, on-accent and hover groups', () => {
    const ids = new Set(REQUIRED_PAIRS.map((entry) => entry.id));
    for (const fg of ['text', 'text-2', 'accent', 'danger', 'warning', 'success']) {
      expect(ids.has(`${fg}-on-hud-plate`)).toBe(true);
    }
    for (const bg of ['accent', 'accent-hover', 'accent-active', 'danger']) {
      expect(ids.has(`accent-text-on-${bg}`)).toBe(true);
    }
    for (const bg of ['panel', 'raised']) {
      expect(ids.has(`danger-hover-on-${bg}`)).toBe(true);
    }
    for (const bg of ['panel', 'raised', 'selected-bg']) {
      expect(ids.has(`line-hover-on-${bg}`)).toBe(true);
    }
  });

  it('puts every HUD pair on the worst-case backdrop', () => {
    for (const entry of REQUIRED_PAIRS.filter((p) => p.group === 'G2')) {
      expect(entry.backdrop).toEqual(WORST_CASE_BACKDROP);
    }
  });

  it('passes every pair with the real tokens', () => {
    const report = evaluateContrast(getTokens().table, REQUIRED_PAIRS);
    expect(report.evaluated).toBe(78);
    const bad = report.results.filter((result) => result.status !== 'pass').map((result) => result.id);
    expect(bad).toEqual([]);
  });

  it('keeps the values that other artifacts quote', () => {
    const report = evaluateContrast(getTokens().table, REQUIRED_PAIRS);
    const ratio = (id: string): number => report.results.find((r) => r.id === id)?.ratio ?? 0;
    expect(ratio('text-on-bg')).toBeCloseTo(17.05, 2);
    expect(ratio('text-on-panel')).toBeCloseTo(15.01, 2);
    expect(ratio('accent-text-on-accent')).toBeCloseTo(10.34, 2);
    expect(ratio('text-on-hud-plate')).toBeCloseTo(10.81, 2);
    expect(ratio('danger-on-hud-plate')).toBeCloseTo(5.18, 2);
    expect(ratio('line-on-notice-bg')).toBeCloseTo(4.34, 2);
  });

  it('names only tokens that exist (TR-9)', () => {
    const names = new Set<string>();
    for (const entry of REQUIRED_PAIRS) {
      names.add(entry.fg);
      names.add(entry.bg);
    }
    expect(checkTokenRules(getTokens().table, [...names])).toEqual([]);
  });
});

describe('evaluateContrast', () => {
  const table = parseTokenCss(tokensCss).table;

  it('fails when a pair fails', () => {
    const report = evaluateContrast(table, [pair('text-muted', 'text', 4.5)]);
    expect(report.results[0]?.status).toBe('fail');
  });

  it('compares the unrounded ratio with the threshold', () => {
    const exact = contrastRatio([118, 118, 118], [255, 255, 255]);
    const justAbove = evaluateContrast(
      parseTokenCss(':root { --sz-a: #767676; --sz-b: #FFFFFF; } ').table,
      [pair('a', 'b', 4.5)],
    );
    expect(exact).toBeGreaterThan(4.5);
    expect(justAbove.results[0]?.status).toBe('pass');
  });

  it('reports an unresolved pair for a missing token, a non-colour token or a missing backdrop', () => {
    const report = evaluateContrast(table, [
      pair('no-such', 'bg', 4.5),
      pair('text', 'no-such', 4.5),
      pair('target', 'bg', 4.5),
      pair('text', 'hud-plate', 4.5),
    ]);
    expect(report.results.map((r) => r.status)).toEqual(['unresolved', 'unresolved', 'unresolved', 'unresolved']);
    expect(report.evaluated).toBe(4);
  });

  it('resolves a token backdrop but not a translucent one', () => {
    const viaToken = evaluateContrast(table, [
      pair('text', 'hud-plate', 4.5, { backdrop: { kind: 'token', name: 'bg' } }),
      pair('text', 'hud-plate', 4.5, { backdrop: { kind: 'token', name: 'scrim' } }),
    ]);
    expect(viaToken.results.map((r) => r.status)).toEqual(['pass', 'unresolved']);
  });

  it('counts zero for zero pairs, which a test must treat as a failure (no vacuous pass)', () => {
    expect(evaluateContrast(table, []).evaluated).toBe(0);
  });
});
