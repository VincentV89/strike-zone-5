// Frame-time telemetry (BR-TL-01 to BR-TL-09, SDD-SC-10, SDD-SC-11, NFR-SC capacity change).
//
// A bounded ring of frame times in milliseconds. It holds data in memory only: it stores nothing,
// sends nothing, reads no clock and compares nothing with the 60 and 30 FPS targets of RD-15.
// The caller (game-runtime) supplies each frame time, resets at round start and after a pause or
// hidden tab, and asks for a report row. A row says which machine, preset and bot count produced
// the number, and it is 'not-run' (never a pass) when any of those is missing or invalid.

import { ConfigInvariantError } from '../settings/index';
import type { GraphicsQuality } from '../settings/index';

/** 14,400 samples cover 100 s at 144 Hz (7,200 would cover only 50 s). */
export const TELEMETRY_DEFAULT_CAPACITY = 14_400;
export const TELEMETRY_MAX_CAPACITY = 100_000;
/** Samples outside [floor, ceiling] are ignored, so every number in a measured row is finite. */
export const SAMPLE_FLOOR_MS = 0.001;
export const SAMPLE_CEILING_MS = 10_000;
export const MACHINE_MAX_CODE_POINTS = 120;
/** Copy of the largest BOT_COUNTS member (match-setup); a parity test guards it (AM-SDD-SC-2). */
const REPORT_BOTS_MAX = 20;
/** Operator text beyond this many UTF-16 units is never examined (AM-SDD-SC-3, SEC-SC-20). */
const MACHINE_SCAN_LIMIT_UNITS = 4096;

export interface FrameSummary {
  readonly frames: number;
  readonly avgFps: number;
  readonly p95FrameMs: number;
}

export type NotRunReason = 'no-frames' | 'machine-unnamed' | 'preset-invalid' | 'bots-invalid';

/** What the operator supplies for a report row. All three are untrusted run-time values. */
export interface ReportContext {
  readonly machine: string;
  readonly preset: string;
  readonly bots: number;
}

export interface PerfReportRow {
  readonly status: 'measured' | 'not-run';
  readonly notRunReason: NotRunReason | null;
  /** Sanitised, at most MACHINE_MAX_CODE_POINTS code points. */
  readonly machine: string;
  /** 'unknown' when the supplied preset is not one of the three ids. */
  readonly preset: GraphicsQuality | 'unknown';
  readonly bots: number;
  readonly frames: number;
  /** Sum of the retained frame times divided by 1000, so a reader can check the 60 s protocol. */
  readonly durationS: number;
  readonly avgFps: number;
  readonly p95FrameMs: number;
  readonly ignoredSamples: number;
}

type OwnRead = { readonly found: true; readonly value: unknown } | { readonly found: false };
const NOT_FOUND: OwnRead = Object.freeze({ found: false } as const);

// Private copy. Text-identical copies live in settings-normalize.ts and session-config.ts (BS-13).
function readOwnData(source: unknown, key: string): OwnRead {
  try {
    const d = Object.getOwnPropertyDescriptor(source, key);
    // An accessor has no 'value' key: its getter is never called.
    if (d === undefined || !Object.hasOwn(d, 'value')) return NOT_FOUND;
    return Object.freeze({ found: true, value: d.value } as const);
  } catch {
    return NOT_FOUND; // treated as invalid, not as an exception
  }
}

/** True for C0, DEL, C1, line and paragraph separators, Bidi_Control members, lone surrogates. */
function isDroppedCodePoint(cp: number): boolean {
  return (
    cp <= 0x1f ||
    (cp >= 0x7f && cp <= 0x9f) ||
    cp === 0x2028 ||
    cp === 0x2029 ||
    cp === 0x061c ||
    cp === 0x200e ||
    cp === 0x200f ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2066 && cp <= 0x2069) ||
    // A valid surrogate pair arrives from the string iterator as one element above 0xFFFF, so
    // only lone surrogates are left in this range.
    (cp >= 0xd800 && cp <= 0xdfff)
  );
}

/**
 * Make operator text safe to print in a report: work per code point, drop control, bidirectional
 * and lone surrogate characters, trim, turn '|' into '/', and cut to MACHINE_MAX_CODE_POINTS.
 * Only the first MACHINE_SCAN_LIMIT_UNITS UTF-16 units are examined.
 * A value that is not a string gives an empty name.
 */
export function sanitizeMachineText(text: unknown): string {
  if (typeof text !== 'string') return '';
  let kept = '';
  for (const ch of text.slice(0, MACHINE_SCAN_LIMIT_UNITS)) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && !isDroppedCodePoint(cp)) kept += ch;
  }
  const cleaned = kept.trim().replaceAll('|', '/');
  let cut = '';
  let taken = 0;
  for (const ch of cleaned) {
    if (taken === MACHINE_MAX_CODE_POINTS) break;
    cut += ch;
    taken += 1;
  }
  return cut;
}

function isGraphicsQualityId(value: unknown): value is GraphicsQuality {
  return value === 'low' || value === 'medium' || value === 'high';
}

export class FrameTelemetry {
  readonly #capacity: number;
  readonly #ring: Float64Array;
  #head = 0;
  #count = 0;
  #ignored = 0;

  /** Validates first, then allocates once. Throws ConfigInvariantError for a bad capacity. */
  constructor(capacity: number = TELEMETRY_DEFAULT_CAPACITY) {
    if (
      typeof capacity !== 'number' ||
      !Number.isInteger(capacity) ||
      capacity < 1 ||
      capacity > TELEMETRY_MAX_CAPACITY
    ) {
      throw new ConfigInvariantError('invalid-capacity');
    }
    this.#capacity = capacity;
    this.#ring = new Float64Array(capacity);
  }

  /** O(1), no allocation. A sample outside [SAMPLE_FLOOR_MS, SAMPLE_CEILING_MS] is counted only. */
  record(frameMs: number): void {
    const valid =
      typeof frameMs === 'number' && frameMs >= SAMPLE_FLOOR_MS && frameMs <= SAMPLE_CEILING_MS;
    if (!valid) {
      this.#ignored += 1;
      return;
    }
    this.#ring[this.#head] = frameMs;
    this.#head = this.#head + 1 === this.#capacity ? 0 : this.#head + 1;
    if (this.#count < this.#capacity) this.#count += 1;
  }

  /** Clear all samples and the ignored counter. */
  reset(): void {
    this.#head = 0;
    this.#count = 0;
    this.#ignored = 0;
  }

  /** A fresh copy of the retained samples, oldest first. The ring itself is never exposed. */
  #retained(): Float64Array {
    const out = new Float64Array(this.#count);
    const start = this.#count < this.#capacity ? 0 : this.#head;
    for (let i = 0; i < this.#count; i += 1) {
      const sample = this.#ring[(start + i) % this.#capacity];
      out[i] = sample === undefined ? 0 : sample;
    }
    return out;
  }

  #measure(): { readonly summary: FrameSummary; readonly totalMs: number } {
    const samples = this.#retained();
    const frames = samples.length;
    if (frames === 0) {
      return Object.freeze({
        summary: Object.freeze({ frames: 0, avgFps: 0, p95FrameMs: 0 }),
        totalMs: 0,
      });
    }
    let totalMs = 0;
    for (const sample of samples) totalMs += sample;
    samples.sort(); // a typed array sorts numerically
    const p95 = samples[Math.ceil((95 * frames) / 100) - 1];
    return Object.freeze({
      summary: Object.freeze({
        frames,
        avgFps: (1000 * frames) / totalMs,
        p95FrameMs: p95 === undefined ? 0 : p95,
      }),
      totalMs,
    });
  }

  /** Frames, average FPS (frames over summed time) and nearest-rank p95 over retained samples. */
  summary(): FrameSummary {
    return this.#measure().summary;
  }

  /**
   * Build one row for the test report. 'measured' only when there are frames, the sanitised
   * machine name is not empty, the preset is one of the three ids and bots is an integer of at
   * least 1. Otherwise 'not-run' with the first failing reason in that order.
   */
  reportRow(ctx: ReportContext): PerfReportRow {
    const machineRead = readOwnData(ctx, 'machine');
    const presetRead = readOwnData(ctx, 'preset');
    const botsRead = readOwnData(ctx, 'bots');
    const machine = sanitizeMachineText(machineRead.found ? machineRead.value : undefined);
    const presetValue: unknown = presetRead.found ? presetRead.value : undefined;
    const botsValue: unknown = botsRead.found ? botsRead.value : undefined;
    const bots = typeof botsValue === 'number' && Number.isFinite(botsValue) ? botsValue : 0;
    const { summary, totalMs } = this.#measure();

    let reason: NotRunReason | null = null;
    if (summary.frames === 0) reason = 'no-frames';
    else if (machine === '') reason = 'machine-unnamed';
    else if (!isGraphicsQualityId(presetValue)) reason = 'preset-invalid';
    else if (!(Number.isInteger(bots) && bots >= 1 && bots <= REPORT_BOTS_MAX)) {
      reason = 'bots-invalid';
    }

    const status: PerfReportRow['status'] = reason === null ? 'measured' : 'not-run';
    const preset: PerfReportRow['preset'] = isGraphicsQualityId(presetValue)
      ? presetValue
      : 'unknown';
    return Object.freeze({
      status,
      notRunReason: reason,
      machine,
      preset,
      bots,
      frames: summary.frames,
      durationS: totalMs / 1000,
      avgFps: summary.avgFps,
      p95FrameMs: summary.p95FrameMs,
      ignoredSamples: this.#ignored,
    });
  }
}
