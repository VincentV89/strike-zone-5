// Range, stepper and announcement arithmetic (LG-SZ-07, LG-SZ-09, LG-SZ-10).
// Every function is pure and total: a render path may call it with any value and nothing
// here throws (BR-SZ-18). The numbers themselves (ranges, steps) belong to session-config and
// arrive as props; this file holds no domain value (BR-SZ-10).

export interface Range {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

export type RangeProblem = 'non-finite' | 'step-not-positive' | 'min-above-max';

export type RangeFormat =
  | { readonly kind: 'plain' }
  | { readonly kind: 'percent' }
  | { readonly kind: 'degrees' };

/** The tolerance session-config uses for its tie-breaking snap (FD-SC-3), so display and stored value agree. */
const TIE_TOLERANCE = 1e-9;
const MAX_DECIMALS = 20;
const PERCENT_BUCKET_SIZE = 10;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Empty list means the range is valid. */
export function checkRange(range: Range): readonly RangeProblem[] {
  if (typeof range !== 'object' || range === null) {
    return ['non-finite'];
  }
  const { min, max, step } = range;
  if (!isFiniteNumber(min) || !isFiniteNumber(max) || !isFiniteNumber(step)) {
    return ['non-finite'];
  }
  const problems: RangeProblem[] = [];
  if (step <= 0) {
    problems.push('step-not-positive');
  }
  if (min > max) {
    problems.push('min-above-max');
  }
  return problems;
}

/** Decimal places of a number: 0.05 gives 2, 0.1 gives 1, 1 gives 0. Capped at 20. */
export function decimalsOf(n: number): number {
  if (!isFiniteNumber(n)) {
    return 0;
  }
  const text = String(Math.abs(n));
  const exponentAt = text.indexOf('e');
  const mantissa = exponentAt >= 0 ? text.slice(0, exponentAt) : text;
  const exponent = exponentAt >= 0 ? Number(text.slice(exponentAt + 1)) : 0;
  const dotAt = mantissa.indexOf('.');
  const mantissaDecimals = dotAt >= 0 ? mantissa.length - dotAt - 1 : 0;
  const decimals = mantissaDecimals - (Number.isFinite(exponent) ? exponent : 0);
  return Math.min(MAX_DECIMALS, Math.max(0, decimals));
}

/** Snap to the step grid, rounding half up, clamped to the range. Display only; the owner normalises the stored value. */
export function snapToStep(value: number, range: Range): number {
  if (checkRange(range).length > 0) {
    return isFiniteNumber(value) ? value : 0;
  }
  const { min, max, step } = range;
  if (!isFiniteNumber(value)) {
    return min;
  }
  const clamped = Math.min(max, Math.max(min, value));
  const index = Math.floor((clamped - min) / step + 0.5 + TIE_TOLERANCE);
  const lastIndex = Math.floor((max - min) / step + TIE_TOLERANCE);
  const result = min + Math.min(index, lastIndex) * step;
  const places = Math.min(MAX_DECIMALS, Math.max(decimalsOf(step), decimalsOf(min)));
  const snapped = Number(result.toFixed(places));
  // Output gate (GT-SZ-4, AM-SDD-SZ-4). A degenerate but finite range (bounds near 1e308, a step
  // near 5e-324) can overflow the arithmetic above. The clamped value is finite because min and
  // max are, and it lies in the range. Real ranges never reach this branch.
  return isFiniteNumber(snapped) && snapped >= min && snapped <= max ? snapped : clamped;
}

export interface StepResult {
  readonly value: number;
  readonly changed: boolean;
}

/** One step up (+1) or down (-1). `changed` is false at a bound or with an invalid range. */
export function stepValue(current: number, direction: 1 | -1, range: Range): StepResult {
  const snapped = snapToStep(current, range);
  if (checkRange(range).length > 0) {
    return { value: snapped, changed: false };
  }
  const sign = direction === 1 ? 1 : direction === -1 ? -1 : 0;
  const next = snapToStep(snapped + sign * range.step, range);
  return { value: next, changed: next !== snapped };
}

/** 180 gives "3:00", 60 gives "1:00", 600 gives "10:00". Non-finite or negative input gives "0:00". */
export function formatDuration(seconds: number): string {
  if (!isFiniteNumber(seconds) || seconds < 0) {
    return '0:00';
  }
  const whole = Math.floor(seconds);
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return `${minutes}:${rest < 10 ? '0' : ''}${rest}`;
}

/** The text of the output element and of aria-valuetext. */
export function formatRangeValue(value: number, format: RangeFormat, step: number): string {
  const shown = isFiniteNumber(value) ? value : 0;
  const kind = typeof format === 'object' && format !== null ? format.kind : 'plain';
  if (kind === 'percent') {
    return `${Math.round(shown * 100)}%`;
  }
  if (kind === 'degrees') {
    return `${Math.round(shown)}\u00B0`;
  }
  if (!isFiniteNumber(step) || step <= 0) {
    return String(shown);
  }
  return shown.toFixed(decimalsOf(step));
}

/** 3 gives "3", 0 gives goText, null, negative and NaN give "". */
export function countdownText(n: number | null, goText: string): string {
  if (n === null || !isFiniteNumber(n) || n < 0) {
    return '';
  }
  if (n === 0) {
    return typeof goText === 'string' ? goText : '';
  }
  return String(Math.floor(n));
}

/** NaN gives 0, clamped to 0..1, then floor of the percentage. */
export function progressPercent(progress: number): number {
  if (!isFiniteNumber(progress)) {
    return 0;
  }
  const clamped = Math.min(1, Math.max(0, progress));
  return Math.floor(clamped * 100 + TIE_TOLERANCE);
}

export interface ProgressAnnouncement {
  readonly bucket: number;
  readonly text: string | null;
}

/**
 * Announce at most once per 10 points and never for a decrease or the same bucket (WCAG 4.1.3).
 * A message function that throws or returns a non-string gives text null; the bucket still
 * advances (AM-SZ-S1). The caller's ref starts at 0.
 */
export function nextProgressAnnouncement(
  previousBucket: number,
  progress: number,
  message: (percent: number) => string,
): ProgressAnnouncement {
  const percent = progressPercent(progress);
  const bucket = Math.floor(percent / PERCENT_BUCKET_SIZE);
  const previous = isFiniteNumber(previousBucket) ? previousBucket : 0;
  if (bucket <= previous) {
    return { bucket, text: null };
  }
  try {
    const text = message(percent);
    return { bucket, text: typeof text === 'string' ? text : null };
  } catch {
    return { bucket, text: null };
  }
}

/** The query result is the only input. A missing matchMedia or a null query means motion is allowed. */
export function readReducedMotion(query: { readonly matches: boolean } | null | undefined): boolean {
  return query?.matches === true;
}
