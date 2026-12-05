// WCAG contrast calculation and the required pair matrix (LG-SZ-02 to LG-SZ-04). Tooling and
// tests only: no production module imports this file (LG-SZ-13). The threshold is compared with
// the unrounded ratio; two decimals are for display only (SZ-D-12).
import type { Rgb, TokenTable, TokenValue } from './tokens';

export interface Rgba {
  readonly rgb: Rgb;
  readonly alpha: number;
}

/** What a translucent background sits on: another token colour, or a literal colour. */
export type Backdrop =
  | { readonly kind: 'token'; readonly name: string }
  | { readonly kind: 'rgb'; readonly rgb: Rgb };

/** The HUD plate sits over the 3D view. Pure white is the lightest case, so it is the worst case for light text. */
export const WORST_CASE_BACKDROP: Backdrop = { kind: 'rgb', rgb: [255, 255, 255] };

export type PairGroup = 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6';

export interface ContrastPair {
  /** `<fg>-on-<bg>`; CSS-13 builds the same id from a rule that sets color and background. */
  readonly id: string;
  readonly group: PairGroup;
  readonly fg: string;
  readonly bg: string;
  /** 4.5 for text, 3 for non-text, focus and line pairs (WCAG 1.4.3 and 1.4.11). */
  readonly min: 3 | 4.5;
  readonly backdrop?: Backdrop;
}

export type PairStatus = 'pass' | 'fail' | 'unresolved';

export interface PairResult {
  readonly id: string;
  readonly status: PairStatus;
  readonly ratio: number | null;
  readonly min: number;
}

export interface ContrastReport {
  /** Every pair that was looked at, including unresolved ones. */
  readonly evaluated: number;
  readonly results: readonly PairResult[];
}

export function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance([r, g, b]: Rgb): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

export function compositeOver(layer: Rgba, backdrop: Rgb): Rgb {
  const mix = (t: number, b: number): number => Math.round(t * layer.alpha + b * (1 - layer.alpha));
  return [mix(layer.rgb[0], backdrop[0]), mix(layer.rgb[1], backdrop[1]), mix(layer.rgb[2], backdrop[2])];
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = la >= lb ? la : lb;
  const lo = la >= lb ? lb : la;
  return (hi + 0.05) / (lo + 0.05);
}

function colourOf(value: TokenValue | undefined): Rgba | undefined {
  return value !== undefined && value.kind === 'colour' ? { rgb: value.rgb, alpha: value.alpha } : undefined;
}

function resolveBackdrop(table: TokenTable, backdrop: Backdrop | undefined): Rgb | undefined {
  if (backdrop === undefined) {
    return undefined;
  }
  if (backdrop.kind === 'rgb') {
    return backdrop.rgb;
  }
  const base = colourOf(table.base.get(backdrop.name));
  return base !== undefined && base.alpha === 1 ? base.rgb : undefined;
}

/** A missing name, a non-colour value or a translucent background without a backdrop is `unresolved`. */
export function evaluateContrast(
  table: TokenTable,
  pairs: readonly ContrastPair[],
): ContrastReport {
  const results: PairResult[] = [];
  for (const pair of pairs) {
    const fg = colourOf(table.base.get(pair.fg));
    const bg = colourOf(table.base.get(pair.bg));
    let background: Rgb | undefined;
    if (bg !== undefined) {
      if (bg.alpha >= 1) {
        background = bg.rgb;
      } else {
        const behind = resolveBackdrop(table, pair.backdrop);
        background = behind === undefined ? undefined : compositeOver(bg, behind);
      }
    }
    if (fg === undefined || background === undefined) {
      results.push({ id: pair.id, status: 'unresolved', ratio: null, min: pair.min });
      continue;
    }
    const foreground = fg.alpha >= 1 ? fg.rgb : compositeOver(fg, background);
    const ratio = contrastRatio(foreground, background);
    results.push({ id: pair.id, status: ratio >= pair.min ? 'pass' : 'fail', ratio, min: pair.min });
  }
  return { evaluated: results.length, results };
}

/**
 * The full matrix (SZ-D-18): every text colour on every surface, every non-text colour on every
 * surface, plus the HUD, on-accent and hover groups. 78 pairs. The test holds its own literal
 * copy of the colour and surface lists, so a change here needs a visible test edit.
 */
export const REQUIRED_PAIRS: readonly ContrastPair[] = [
  { id: 'text-on-bg', group: 'G1', fg: 'text', bg: 'bg', min: 4.5 },
  { id: 'text-on-panel', group: 'G1', fg: 'text', bg: 'panel', min: 4.5 },
  { id: 'text-on-raised', group: 'G1', fg: 'text', bg: 'raised', min: 4.5 },
  { id: 'text-on-selected-bg', group: 'G1', fg: 'text', bg: 'selected-bg', min: 4.5 },
  { id: 'text-on-notice-bg', group: 'G1', fg: 'text', bg: 'notice-bg', min: 4.5 },
  { id: 'text-on-error-bg', group: 'G1', fg: 'text', bg: 'error-bg', min: 4.5 },
  { id: 'text-on-disabled-bg', group: 'G1', fg: 'text', bg: 'disabled-bg', min: 4.5 },
  { id: 'text-2-on-bg', group: 'G1', fg: 'text-2', bg: 'bg', min: 4.5 },
  { id: 'text-2-on-panel', group: 'G1', fg: 'text-2', bg: 'panel', min: 4.5 },
  { id: 'text-2-on-raised', group: 'G1', fg: 'text-2', bg: 'raised', min: 4.5 },
  { id: 'text-2-on-selected-bg', group: 'G1', fg: 'text-2', bg: 'selected-bg', min: 4.5 },
  { id: 'text-2-on-notice-bg', group: 'G1', fg: 'text-2', bg: 'notice-bg', min: 4.5 },
  { id: 'text-2-on-error-bg', group: 'G1', fg: 'text-2', bg: 'error-bg', min: 4.5 },
  { id: 'text-2-on-disabled-bg', group: 'G1', fg: 'text-2', bg: 'disabled-bg', min: 4.5 },
  { id: 'text-muted-on-bg', group: 'G1', fg: 'text-muted', bg: 'bg', min: 4.5 },
  { id: 'text-muted-on-panel', group: 'G1', fg: 'text-muted', bg: 'panel', min: 4.5 },
  { id: 'text-muted-on-raised', group: 'G1', fg: 'text-muted', bg: 'raised', min: 4.5 },
  { id: 'text-muted-on-selected-bg', group: 'G1', fg: 'text-muted', bg: 'selected-bg', min: 4.5 },
  { id: 'text-muted-on-notice-bg', group: 'G1', fg: 'text-muted', bg: 'notice-bg', min: 4.5 },
  { id: 'text-muted-on-error-bg', group: 'G1', fg: 'text-muted', bg: 'error-bg', min: 4.5 },
  { id: 'text-muted-on-disabled-bg', group: 'G1', fg: 'text-muted', bg: 'disabled-bg', min: 4.5 },
  { id: 'warning-on-bg', group: 'G1', fg: 'warning', bg: 'bg', min: 4.5 },
  { id: 'warning-on-panel', group: 'G1', fg: 'warning', bg: 'panel', min: 4.5 },
  { id: 'warning-on-raised', group: 'G1', fg: 'warning', bg: 'raised', min: 4.5 },
  { id: 'warning-on-selected-bg', group: 'G1', fg: 'warning', bg: 'selected-bg', min: 4.5 },
  { id: 'warning-on-notice-bg', group: 'G1', fg: 'warning', bg: 'notice-bg', min: 4.5 },
  { id: 'warning-on-error-bg', group: 'G1', fg: 'warning', bg: 'error-bg', min: 4.5 },
  { id: 'warning-on-disabled-bg', group: 'G1', fg: 'warning', bg: 'disabled-bg', min: 4.5 },
  { id: 'danger-on-bg', group: 'G1', fg: 'danger', bg: 'bg', min: 4.5 },
  { id: 'danger-on-panel', group: 'G1', fg: 'danger', bg: 'panel', min: 4.5 },
  { id: 'danger-on-raised', group: 'G1', fg: 'danger', bg: 'raised', min: 4.5 },
  { id: 'danger-on-selected-bg', group: 'G1', fg: 'danger', bg: 'selected-bg', min: 4.5 },
  { id: 'danger-on-notice-bg', group: 'G1', fg: 'danger', bg: 'notice-bg', min: 4.5 },
  { id: 'danger-on-error-bg', group: 'G1', fg: 'danger', bg: 'error-bg', min: 4.5 },
  { id: 'danger-on-disabled-bg', group: 'G1', fg: 'danger', bg: 'disabled-bg', min: 4.5 },
  { id: 'success-on-bg', group: 'G1', fg: 'success', bg: 'bg', min: 4.5 },
  { id: 'success-on-panel', group: 'G1', fg: 'success', bg: 'panel', min: 4.5 },
  { id: 'success-on-raised', group: 'G1', fg: 'success', bg: 'raised', min: 4.5 },
  { id: 'success-on-selected-bg', group: 'G1', fg: 'success', bg: 'selected-bg', min: 4.5 },
  { id: 'success-on-notice-bg', group: 'G1', fg: 'success', bg: 'notice-bg', min: 4.5 },
  { id: 'success-on-error-bg', group: 'G1', fg: 'success', bg: 'error-bg', min: 4.5 },
  { id: 'success-on-disabled-bg', group: 'G1', fg: 'success', bg: 'disabled-bg', min: 4.5 },
  { id: 'text-on-hud-plate', group: 'G2', fg: 'text', bg: 'hud-plate', min: 4.5, backdrop: WORST_CASE_BACKDROP },
  { id: 'text-2-on-hud-plate', group: 'G2', fg: 'text-2', bg: 'hud-plate', min: 4.5, backdrop: WORST_CASE_BACKDROP },
  { id: 'accent-on-hud-plate', group: 'G2', fg: 'accent', bg: 'hud-plate', min: 4.5, backdrop: WORST_CASE_BACKDROP },
  { id: 'danger-on-hud-plate', group: 'G2', fg: 'danger', bg: 'hud-plate', min: 4.5, backdrop: WORST_CASE_BACKDROP },
  { id: 'warning-on-hud-plate', group: 'G2', fg: 'warning', bg: 'hud-plate', min: 4.5, backdrop: WORST_CASE_BACKDROP },
  { id: 'success-on-hud-plate', group: 'G2', fg: 'success', bg: 'hud-plate', min: 4.5, backdrop: WORST_CASE_BACKDROP },
  { id: 'accent-text-on-accent', group: 'G3', fg: 'accent-text', bg: 'accent', min: 4.5 },
  { id: 'accent-text-on-accent-hover', group: 'G3', fg: 'accent-text', bg: 'accent-hover', min: 4.5 },
  { id: 'accent-text-on-accent-active', group: 'G3', fg: 'accent-text', bg: 'accent-active', min: 4.5 },
  { id: 'accent-text-on-danger', group: 'G3', fg: 'accent-text', bg: 'danger', min: 4.5 },
  { id: 'danger-hover-on-panel', group: 'G4', fg: 'danger-hover', bg: 'panel', min: 4.5 },
  { id: 'danger-hover-on-raised', group: 'G4', fg: 'danger-hover', bg: 'raised', min: 4.5 },
  { id: 'line-on-bg', group: 'G5', fg: 'line', bg: 'bg', min: 3 },
  { id: 'line-on-panel', group: 'G5', fg: 'line', bg: 'panel', min: 3 },
  { id: 'line-on-raised', group: 'G5', fg: 'line', bg: 'raised', min: 3 },
  { id: 'line-on-selected-bg', group: 'G5', fg: 'line', bg: 'selected-bg', min: 3 },
  { id: 'line-on-notice-bg', group: 'G5', fg: 'line', bg: 'notice-bg', min: 3 },
  { id: 'line-on-error-bg', group: 'G5', fg: 'line', bg: 'error-bg', min: 3 },
  { id: 'line-on-disabled-bg', group: 'G5', fg: 'line', bg: 'disabled-bg', min: 3 },
  { id: 'focus-on-bg', group: 'G5', fg: 'focus', bg: 'bg', min: 3 },
  { id: 'focus-on-panel', group: 'G5', fg: 'focus', bg: 'panel', min: 3 },
  { id: 'focus-on-raised', group: 'G5', fg: 'focus', bg: 'raised', min: 3 },
  { id: 'focus-on-selected-bg', group: 'G5', fg: 'focus', bg: 'selected-bg', min: 3 },
  { id: 'focus-on-notice-bg', group: 'G5', fg: 'focus', bg: 'notice-bg', min: 3 },
  { id: 'focus-on-error-bg', group: 'G5', fg: 'focus', bg: 'error-bg', min: 3 },
  { id: 'focus-on-disabled-bg', group: 'G5', fg: 'focus', bg: 'disabled-bg', min: 3 },
  { id: 'accent-on-bg', group: 'G5', fg: 'accent', bg: 'bg', min: 3 },
  { id: 'accent-on-panel', group: 'G5', fg: 'accent', bg: 'panel', min: 3 },
  { id: 'accent-on-raised', group: 'G5', fg: 'accent', bg: 'raised', min: 3 },
  { id: 'accent-on-selected-bg', group: 'G5', fg: 'accent', bg: 'selected-bg', min: 3 },
  { id: 'accent-on-notice-bg', group: 'G5', fg: 'accent', bg: 'notice-bg', min: 3 },
  { id: 'accent-on-error-bg', group: 'G5', fg: 'accent', bg: 'error-bg', min: 3 },
  { id: 'accent-on-disabled-bg', group: 'G5', fg: 'accent', bg: 'disabled-bg', min: 3 },
  { id: 'line-hover-on-panel', group: 'G6', fg: 'line-hover', bg: 'panel', min: 3 },
  { id: 'line-hover-on-raised', group: 'G6', fg: 'line-hover', bg: 'raised', min: 3 },
  { id: 'line-hover-on-selected-bg', group: 'G6', fg: 'line-hover', bg: 'selected-bg', min: 3 },
];
