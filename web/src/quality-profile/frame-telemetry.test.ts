import { describe, expect, it } from 'vitest';
import { ConfigInvariantError } from '../settings/index';
import {
  FrameTelemetry,
  MACHINE_MAX_CODE_POINTS,
  SAMPLE_CEILING_MS,
  SAMPLE_FLOOR_MS,
  TELEMETRY_DEFAULT_CAPACITY,
  TELEMETRY_MAX_CAPACITY,
  sanitizeMachineText,
} from './frame-telemetry';
import type { ReportContext } from './frame-telemetry';

const CTX: ReportContext = { machine: 'GPU-A desktop', preset: 'low', bots: 20 };

function fill(telemetry: FrameTelemetry, values: readonly number[]): FrameTelemetry {
  for (const value of values) telemetry.record(value);
  return telemetry;
}

const repeat = (value: number, times: number): number[] => Array.from({ length: times }, () => value);

describe('construction (BR-TL-01)', () => {
  it('T-TL-01 throws ConfigInvariantError for a capacity that is not an integer from 1 to the maximum', () => {
    const bad: unknown[] = [0, -1, 1.5, Number.NaN, Infinity, '5', null, TELEMETRY_MAX_CAPACITY + 1];
    for (const capacity of bad) {
      let thrown: unknown;
      try {
        new FrameTelemetry(capacity as number);
      } catch (e) {
        thrown = e;
      }
      expect(thrown, String(capacity)).toBeInstanceOf(ConfigInvariantError);
      expect((thrown as ConfigInvariantError).code).toBe('invalid-capacity');
    }
  });

  it('T-TL-01 accepts the bounds and defaults to 14,400 samples', () => {
    expect(() => new FrameTelemetry(1)).not.toThrow();
    expect(() => new FrameTelemetry(TELEMETRY_MAX_CAPACITY)).not.toThrow();
    expect(TELEMETRY_DEFAULT_CAPACITY).toBe(14_400);
    const telemetry = fill(new FrameTelemetry(), repeat(10, TELEMETRY_DEFAULT_CAPACITY + 1));
    expect(telemetry.summary().frames).toBe(TELEMETRY_DEFAULT_CAPACITY);
  });
});

describe('recording and statistics (BR-TL-02 to BR-TL-05)', () => {
  it('T-TL-02 ignores and counts a value that is not a usable frame time', () => {
    const telemetry = new FrameTelemetry(10);
    const bad: unknown[] = [0, -1, Number.NaN, Infinity, -Infinity, '16', null, undefined, {}];
    for (const value of bad) telemetry.record(value as number);
    expect(telemetry.summary()).toEqual({ frames: 0, avgFps: 0, p95FrameMs: 0 });
    const row = telemetry.reportRow(CTX);
    expect(row.ignoredSamples).toBe(bad.length);
    expect(row.status).toBe('not-run');
    expect(row.notRunReason).toBe('no-frames');
  });

  it('T-TL-03 keeps the newest samples when the ring is full', () => {
    const telemetry = fill(new FrameTelemetry(4), [10, 20, 30, 40, 50]);
    const summary = telemetry.summary();
    expect(summary.frames).toBe(4);
    expect(summary.avgFps).toBeCloseTo((1000 * 4) / 140, 10);
    expect(summary.p95FrameMs).toBe(50);
    const wrapped = fill(new FrameTelemetry(3), [1, 2, 3, 4, 5, 6, 7]);
    expect(wrapped.reportRow(CTX).durationS).toBeCloseTo((5 + 6 + 7) / 1000, 12);
  });

  it('T-TL-04 averages as frames over summed time', () => {
    const mixed = fill(new FrameTelemetry(), [...repeat(16, 10), ...repeat(33, 10)]);
    const summary = mixed.summary();
    expect(summary.frames).toBe(20);
    expect(summary.avgFps).toBeCloseTo(20000 / 490, 10);
    expect(summary.avgFps).toBeCloseTo(40.816, 3);
    expect(summary.p95FrameMs).toBe(33);
    expect(mixed.reportRow(CTX).durationS).toBeCloseTo(0.49, 10);
    const steady = fill(new FrameTelemetry(), repeat(10, 100));
    expect(steady.summary()).toEqual({ frames: 100, avgFps: 100, p95FrameMs: 10 });
    expect(steady.reportRow(CTX).durationS).toBeCloseTo(1, 10);
  });

  it('T-TL-05 takes the nearest-rank 95th percentile of the sorted samples', () => {
    const one = fill(new FrameTelemetry(), [12]);
    expect(one.summary().p95FrameMs).toBe(12);
    for (let n = 1; n <= 200; n += 1) {
      const descending = Array.from({ length: n }, (_, i) => n - i);
      const telemetry = fill(new FrameTelemetry(), descending);
      const rank = Math.floor((95 * n + 99) / 100);
      expect(telemetry.summary().p95FrameMs, `n=${n}`).toBe(rank);
    }
  });

  it('T-ND-07 keeps samples inside [0.001, 10000] ms only', () => {
    const telemetry = new FrameTelemetry(10);
    const bad = [Number.MIN_VALUE, 1e-320, 0.0009, 10001, 1e300];
    for (const value of bad) telemetry.record(value);
    expect(telemetry.summary().frames).toBe(0);
    telemetry.record(SAMPLE_FLOOR_MS);
    telemetry.record(SAMPLE_CEILING_MS);
    expect(telemetry.summary().frames).toBe(2);
    expect(telemetry.reportRow(CTX).ignoredSamples).toBe(bad.length);
  });

  it('T-ND-07 gives a finite average for 100,000 samples of the floor value', () => {
    const telemetry = fill(new FrameTelemetry(TELEMETRY_MAX_CAPACITY), repeat(SAMPLE_FLOOR_MS, 100_000));
    const row = telemetry.reportRow(CTX);
    expect(Number.isFinite(row.avgFps)).toBe(true);
    expect(row.avgFps).toBeCloseTo(1_000_000, 0);
    expect(Number.isFinite(row.durationS)).toBe(true);
    expect(row.frames).toBe(100_000);
  });
});

describe('report rows (BR-TL-06)', () => {
  const sample = (): FrameTelemetry => fill(new FrameTelemetry(), repeat(16.5, 60));

  it('T-TL-06 measures a row only when frames, machine, preset and bots are all valid', () => {
    const row = sample().reportRow({ machine: 'GPU-A', preset: 'low', bots: 20 });
    expect(row.status).toBe('measured');
    expect(row.notRunReason).toBeNull();
    expect(row).toMatchObject({ machine: 'GPU-A', preset: 'low', bots: 20, frames: 60 });
    expect(row.avgFps).toBeCloseTo(1000 / 16.5, 10);
    expect(Object.isFrozen(row)).toBe(true);
  });

  it('T-TL-06 reports not-run with the first failing reason in the fixed order', () => {
    const empty = new FrameTelemetry();
    expect(empty.reportRow({ machine: '', preset: 'ultra', bots: 0 }).notRunReason).toBe('no-frames');
    const frames = sample();
    expect(frames.reportRow({ machine: '  ', preset: 'ultra', bots: 0 }).notRunReason).toBe(
      'machine-unnamed',
    );
    const badPreset = frames.reportRow({ machine: 'GPU-A', preset: 'ultra', bots: 5 });
    expect(badPreset).toMatchObject({ status: 'not-run', notRunReason: 'preset-invalid', preset: 'unknown' });
    const badBots = frames.reportRow({ machine: 'GPU-A', preset: 'low', bots: 0 });
    expect(badBots).toMatchObject({ status: 'not-run', notRunReason: 'bots-invalid', preset: 'low' });
    for (const bots of [0, -1, 2.5, Number.NaN, Infinity, '5', null, undefined]) {
      const row = frames.reportRow({ machine: 'GPU-A', preset: 'low', bots: bots as number });
      expect(row.notRunReason, String(bots)).toBe('bots-invalid');
      expect(Number.isFinite(row.bots)).toBe(true);
    }
  });

  it('T-TL-06 never replaces an invalid preset with Medium', () => {
    for (const preset of ['ultra', 'High', '', 'constructor', '__proto__', 5, null, undefined]) {
      const row = sample().reportRow({ machine: 'GPU-A', preset: preset as string, bots: 5 });
      expect(row.preset).toBe('unknown');
      expect(row.status).toBe('not-run');
    }
  });

  it('T-TL-06 does not throw for a context that is not an object or has accessors', () => {
    let getterCalls = 0;
    const withGetter = {
      get machine(): string {
        getterCalls += 1;
        return 'GPU-A';
      },
      preset: 'low',
      bots: 5,
    };
    const contexts: unknown[] = [null, undefined, 5, 'x', [], withGetter];
    for (const ctx of contexts) {
      const row = sample().reportRow(ctx as ReportContext);
      expect(row.status).toBe('not-run');
    }
    expect(getterCalls).toBe(0);
  });

  it('T-TL-06 reports a not-run row without a made-up pass', () => {
    const row = new FrameTelemetry().reportRow(CTX);
    expect(row).toMatchObject({ status: 'not-run', frames: 0, avgFps: 0, p95FrameMs: 0, durationS: 0 });
  });
});

describe('machine text (BR-TL-07, SDD-SC-11)', () => {
  it('T-TL-07 trims, replaces the pipe, and drops control characters', () => {
    expect(sanitizeMachineText('  RTX|x\n ')).toBe('RTX/x');
    expect(sanitizeMachineText('a\u0000b\u007fc\u0085d\te')).toBe('abcde');
    expect(sanitizeMachineText('a\u2028b\u2029c')).toBe('abc');
    expect(sanitizeMachineText('GPU | Chrome | Win')).toBe('GPU / Chrome / Win');
  });

  it('T-TL-07 gives an empty name for a value that is not a string', () => {
    for (const value of [undefined, null, 5, {}, [], ['a']]) expect(sanitizeMachineText(value)).toBe('');
  });

  it('T-ND-08 drops exactly the expected 2,127 BMP code units, inside a string', () => {
    const expectedDropped = (cp: number): boolean =>
      cp <= 0x1f ||
      (cp >= 0x7f && cp <= 0x9f) ||
      cp === 0x2028 ||
      cp === 0x2029 ||
      cp === 0x061c ||
      cp === 0x200e ||
      cp === 0x200f ||
      (cp >= 0x202a && cp <= 0x202e) ||
      (cp >= 0x2066 && cp <= 0x2069) ||
      (cp >= 0xd800 && cp <= 0xdfff);
    let dropped = 0;
    for (let unit = 0; unit <= 0xffff; unit += 1) {
      const ch = String.fromCharCode(unit);
      const result = sanitizeMachineText(`a${ch}b`);
      if (result === 'ab') {
        dropped += 1;
        expect(expectedDropped(unit), `unit ${unit} dropped unexpectedly`).toBe(true);
      } else {
        expect(expectedDropped(unit), `unit ${unit} kept unexpectedly`).toBe(false);
        expect(result).toBe(ch === '|' ? 'a/b' : `a${ch}b`);
      }
    }
    expect(dropped).toBe(2127);
  });

  it('T-ND-09 cuts by code point so an emoji is kept whole or cut whole', () => {
    const emoji = '\u{1F600}';
    const kept = sanitizeMachineText('x'.repeat(MACHINE_MAX_CODE_POINTS - 1) + emoji);
    expect(Array.from(kept)).toHaveLength(MACHINE_MAX_CODE_POINTS);
    expect(kept.endsWith(emoji)).toBe(true);
    const cut = sanitizeMachineText('x'.repeat(MACHINE_MAX_CODE_POINTS) + emoji);
    expect(cut).toBe('x'.repeat(MACHINE_MAX_CODE_POINTS));
    const huge = sanitizeMachineText('y'.repeat(10_000));
    expect(huge).toBe('y'.repeat(MACHINE_MAX_CODE_POINTS));
  });

  it('T-ND-09 removes lone surrogates and direction controls but keeps valid pairs', () => {
    expect(sanitizeMachineText('a\uD800b')).toBe('ab');
    expect(sanitizeMachineText('a\uDC00b')).toBe('ab');
    expect(sanitizeMachineText('a\u061Cb\u202Ec\u200Fd')).toBe('abcd');
    expect(sanitizeMachineText('a\u{1F600}b')).toBe('a\u{1F600}b');
    expect(sanitizeMachineText('a\0b|c')).toBe('ab/c');
  });
});

describe('reset and memory (BR-TL-08, BR-TL-09)', () => {
  it('T-TL-08 clears the samples and the ignored counter', () => {
    const telemetry = fill(new FrameTelemetry(4), [10, 20, 30, 40, 50, 0, -1]);
    telemetry.reset();
    expect(telemetry.summary()).toEqual({ frames: 0, avgFps: 0, p95FrameMs: 0 });
    expect(telemetry.reportRow(CTX).ignoredSamples).toBe(0);
    fill(telemetry, [8, 8]);
    expect(telemetry.summary().frames).toBe(2);
  });

  it('T-TL-09 exposes no internal state and returns fresh frozen values', () => {
    const telemetry = fill(new FrameTelemetry(8), [10, 20]);
    expect(Object.keys(telemetry)).toEqual([]);
    expect(Object.getOwnPropertyNames(telemetry)).toEqual([]);
    const first = telemetry.summary();
    expect(Object.isFrozen(first)).toBe(true);
    expect(telemetry.summary()).not.toBe(first);
    expect(telemetry.summary()).toEqual(first);
    const row = telemetry.reportRow(CTX);
    expect(Object.isFrozen(row)).toBe(true);
    expect(telemetry.reportRow(CTX)).not.toBe(row);
  });
});
