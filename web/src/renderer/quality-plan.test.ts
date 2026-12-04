// T-RN-32 to T-RN-39 (profile repair, backing size, plan diff), T-RN-105 to T-RN-107 (argument
// table cells), T-RN-127 (planBacking against an exact-real oracle). Numbers of the presets are
// read from QUALITY_PROFILES, never copied. Status: written, run only under a Bun stand-in.

import { describe, expect, it } from 'vitest';
import { QUALITY_PROFILES } from '../quality-profile/index';
import { SETTINGS_SCHEMA } from '../settings/index';
import { createRng } from '../sim-core/index';
import { diffQuality, planBacking, planQuality, readProfile, repairBaseFov } from './quality-plan';
import { RENDERER_CONFIG } from './renderer-config';

const CAP_SIDE = RENDERER_CONFIG.MAX_BACKING_DIM;
const CAP_PIXELS = RENDERER_CONFIG.MAX_BACKING_PIXELS;

describe('readProfile (BR-RN-31, T-RN-32, T-RN-33)', () => {
  it('passes each real profile through unchanged', () => {
    for (const id of ['low', 'medium', 'high'] as const) {
      const row = QUALITY_PROFILES[id];
      expect(readProfile(row)).toEqual({ id, shadowMapSize: row.shadowMapSize, renderScale: row.renderScale });
    }
  });

  it('repairs per field from the table row of the id', () => {
    const high = QUALITY_PROFILES.high;
    const low = QUALITY_PROFILES.low;
    expect(readProfile({ id: 'high', shadowMapSize: 'big', renderScale: 0.5 })).toEqual({
      id: 'high',
      shadowMapSize: high.shadowMapSize,
      renderScale: 0.5,
    });
    expect(readProfile({ id: 'low', shadowMapSize: 256, renderScale: 7 })).toEqual({
      id: 'low',
      shadowMapSize: 256,
      renderScale: low.renderScale,
    });
    for (const size of [Number.NaN, Infinity, 1.5, 64, 8192, -512, 0, null]) {
      expect(readProfile({ id: 'low', shadowMapSize: size, renderScale: 0.6 }).shadowMapSize).toBe(low.shadowMapSize);
    }
    for (const scale of [Number.NaN, Infinity, 0, 0.1, 1.5, -1, '1', null]) {
      expect(readProfile({ id: 'low', shadowMapSize: 512, renderScale: scale }).renderScale).toBe(low.renderScale);
    }
  });

  it('gives Medium for an unusable id, including inherited names', () => {
    const medium = QUALITY_PROFILES.medium;
    for (const id of ['', 'LOW', 'constructor', '__proto__', 'toString', 5, null, undefined, {}]) {
      const read = readProfile({ id, shadowMapSize: Number.NaN, renderScale: Number.NaN });
      expect(read).toEqual({ id: 'medium', shadowMapSize: medium.shadowMapSize, renderScale: medium.renderScale });
    }
  });

  it('never throws for hostile profiles', () => {
    const medium = QUALITY_PROFILES.medium;
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const hostile: unknown[] = [
      null,
      undefined,
      'high',
      7,
      [],
      () => 1,
      revoked.proxy,
      {
        get id(): string {
          throw new Error('id');
        },
      },
      new Proxy(
        {},
        {
          get() {
            throw new Error('trap');
          },
        },
      ),
    ];
    for (const value of hostile) {
      expect(() => readProfile(value)).not.toThrow();
      expect(readProfile(value)).toEqual({
        id: 'medium',
        shadowMapSize: medium.shadowMapSize,
        renderScale: medium.renderScale,
      });
    }
  });

  it('returns a frozen value', () => {
    expect(Object.isFrozen(readProfile(QUALITY_PROFILES.low))).toBe(true);
  });
});

describe('repairBaseFov (T-RN-39, argument table)', () => {
  const range = SETTINGS_SCHEMA.fieldOfView;
  it('clamps a finite value to the settings range', () => {
    expect(repairBaseFov(75, 80)).toBe(80);
    expect(repairBaseFov(75, range.min - 10)).toBe(range.min);
    expect(repairBaseFov(75, 0)).toBe(range.min);
    expect(repairBaseFov(75, -5)).toBe(range.min);
    expect(repairBaseFov(75, range.max + 10)).toBe(range.max);
  });

  it('keeps the previous value for non-finite numbers and wrong types', () => {
    for (const bad of [Number.NaN, Infinity, -Infinity, '90', null, undefined, {}, 1n]) {
      expect(repairBaseFov(77, bad)).toBe(77);
    }
  });
});

describe('planBacking (BR-RN-30, T-RN-34, T-RN-35, T-RN-105 to T-RN-107)', () => {
  it('scales 1920 by 1080 as documented', () => {
    expect(planBacking(1920, 1080, 0.6)).toEqual({
      cssWidth: 1920,
      cssHeight: 1080,
      backingWidth: 1152,
      backingHeight: 648,
    });
    expect(planBacking(1920, 1080, 0.85)).toMatchObject({ backingWidth: 1632, backingHeight: 918 });
    expect(planBacking(1920, 1080, 1)).toMatchObject({ backingWidth: 1920, backingHeight: 1080 });
  });

  it('returns null for an unusable css size, without coercion', () => {
    const bad: unknown[] = [Number.NaN, Infinity, -Infinity, -1, 0, 0.5, 0.999, '1920', null, undefined, {}, 1n];
    for (const value of bad) {
      expect(planBacking(value, 1080, 1)).toBeNull();
      expect(planBacking(1920, value, 1)).toBeNull();
    }
  });

  it('applies the side cap and the pixel cap', () => {
    expect(planBacking(3840, 2160, 1)).toMatchObject({ backingWidth: 3840, backingHeight: 2160 });
    expect(planBacking(8192, 8192, 1)).toMatchObject({ backingWidth: 2880, backingHeight: 2880 });
    expect(planBacking(4096, 2048, 1)).toMatchObject({ backingWidth: 4072, backingHeight: 2036 });
    expect(planBacking(4096, 2025, 1)).toMatchObject({ backingWidth: 4096, backingHeight: 2025 });
    expect(planBacking(1e9, 1, 1)).toMatchObject({ backingWidth: 4096, backingHeight: 1 });
    expect(planBacking(1, 1e9, 1)).toMatchObject({ backingWidth: 1, backingHeight: 4096 });
    expect(planBacking(1e300, 1e300, 1)).toMatchObject({ backingWidth: 2880, backingHeight: 2880 });
    expect(planBacking(Number.MAX_VALUE, Number.MAX_VALUE, 1)).toMatchObject({ backingWidth: 2880, backingHeight: 2880 });
  });

  it('treats an unusable scale as 1 and keeps each side at least 1', () => {
    for (const scale of [Number.NaN, 0, -1, 2, '0.5', null]) {
      expect(planBacking(800, 600, scale)).toMatchObject({ backingWidth: 800, backingHeight: 600 });
    }
    expect(planBacking(1, 1, 0.25)).toMatchObject({ backingWidth: 1, backingHeight: 1 });
    expect(planBacking(2, 2, 0.25)).toMatchObject({ backingWidth: 1, backingHeight: 1 });
  });

  it('is frozen', () => {
    expect(Object.isFrozen(planBacking(100, 100, 1))).toBe(true);
  });
});

// Independent form of the same maths: one factor from both caps at once (T-RN-127).
function oracle(cssW: number, cssH: number, scale: number): { w: number; h: number } {
  const w = cssW * scale;
  const h = cssH * scale;
  const factor = Math.min(1, CAP_SIDE / Math.max(w, h), Math.sqrt(CAP_PIXELS / (w * h)));
  return { w: w * factor, h: h * factor };
}

describe('planBacking against an exact-real oracle (T-RN-127, AM-SDD-RN-1)', () => {
  it('is within one pixel below the exact size, never above, and holds both caps', () => {
    const rng = createRng(0x4242);
    const sizes: number[] = [];
    for (const w of [1, 2, 640, 1280, 1920, 2560, 3840, 3841, 4096, 4097, 5120, 8192, 1e5, 1e9, 1e300, Number.MAX_VALUE]) {
      for (const h of [1, 2, 480, 720, 1080, 2025, 2026, 2160, 4096, 7680, 8192, 1e9, 1e300]) sizes.push(w, h);
    }
    for (let i = 0; i < 100000; i += 1) sizes.push(1 + rng.next() * 9000, 1 + rng.next() * 9000);
    const scales = [0.25, 0.36, 0.6, 0.85, 1];
    let evaluated = 0;
    let overSide = 0;
    let underSide = 0;
    let overPixels = 0;
    let underPixels = 0;
    for (let i = 0; i < sizes.length; i += 2) {
      const cssW = sizes[i] ?? 1;
      const cssH = sizes[i + 1] ?? 1;
      const scale = scales[(i / 2) % scales.length] ?? 1;
      const plan = planBacking(cssW, cssH, scale);
      expect(plan).not.toBeNull();
      if (plan === null) continue;
      evaluated += 1;
      const exact = oracle(cssW, cssH, scale);
      const sides: Array<[number, number]> = [
        [plan.backingWidth, exact.w],
        [plan.backingHeight, exact.h],
      ];
      for (const [got, want] of sides) {
        expect(Number.isInteger(got)).toBe(true);
        expect(got).toBeGreaterThanOrEqual(1);
        if (want >= 1) {
          expect(got).toBeLessThanOrEqual(want + 1e-6);
          expect(want - got).toBeLessThan(1 + 1e-9);
        }
      }
      expect(plan.backingWidth).toBeLessThanOrEqual(CAP_SIDE);
      expect(plan.backingHeight).toBeLessThanOrEqual(CAP_SIDE);
      const pixels = plan.backingWidth * plan.backingHeight;
      if (exact.w >= 1 && exact.h >= 1) expect(pixels).toBeLessThanOrEqual(CAP_PIXELS);
      if (Math.max(cssW, cssH) * scale > CAP_SIDE) overSide += 1;
      else underSide += 1;
      if (cssW * scale * cssH * scale > CAP_PIXELS) overPixels += 1;
      else underPixels += 1;
    }
    expect(evaluated).toBe(sizes.length / 2);
    expect(overSide).toBeGreaterThan(0);
    expect(underSide).toBeGreaterThan(0);
    expect(overPixels).toBeGreaterThan(0);
    expect(underPixels).toBeGreaterThan(0);
  });

  it('keeps the exact boundary sizes exact', () => {
    expect(planBacking(3840, 2160, 1)).toMatchObject({ backingWidth: 3840, backingHeight: 2160 });
    expect(planBacking(4096, 2025, 1)).toMatchObject({ backingWidth: 4096, backingHeight: 2025 });
    const justOver = planBacking(4096, 2026, 1);
    expect((justOver?.backingWidth ?? 0) * (justOver?.backingHeight ?? 0)).toBeLessThanOrEqual(CAP_PIXELS);
  });
});

describe('planQuality and diffQuality (BR-RN-32, BR-RN-33, T-RN-36 to T-RN-38)', () => {
  it('plans Low strictly below High at the same canvas size, from the tables', () => {
    const low = planQuality(QUALITY_PROFILES.low, 1920, 1080);
    const high = planQuality(QUALITY_PROFILES.high, 1920, 1080);
    expect(low).not.toBeNull();
    expect(high).not.toBeNull();
    if (low === null || high === null) return;
    expect(low.shadowMapSize).toBe(QUALITY_PROFILES.low.shadowMapSize);
    expect(high.shadowMapSize).toBe(QUALITY_PROFILES.high.shadowMapSize);
    expect(low.shadowMapSize).toBeLessThan(high.shadowMapSize);
    expect(low.backingWidth * low.backingHeight).toBeLessThan(high.backingWidth * high.backingHeight);
    expect(low.renderScale).toBeLessThan(high.renderScale);
  });

  it('returns null for an unusable css size and is deterministic and frozen', () => {
    expect(planQuality(QUALITY_PROFILES.low, 0, 100)).toBeNull();
    const a = planQuality(QUALITY_PROFILES.medium, 1280, 720);
    const b = planQuality(QUALITY_PROFILES.medium, 1280, 720);
    expect(a).toEqual(b);
    expect(Object.isFrozen(a)).toBe(true);
    expect(a?.id).toBe('medium');
  });

  it('diffQuality gives all false for equal plans and flags only what changed', () => {
    const base = planQuality(QUALITY_PROFILES.medium, 1280, 720);
    const same = planQuality(QUALITY_PROFILES.medium, 1280, 720);
    const high = planQuality(QUALITY_PROFILES.high, 1280, 720);
    const wider = planQuality(QUALITY_PROFILES.medium, 1920, 1080);
    if (base === null || same === null || high === null || wider === null) throw new Error('plans');
    expect(diffQuality(base, same)).toEqual({ resizeBacking: false, reallocateShadow: false });
    expect(diffQuality(base, high)).toEqual({ resizeBacking: true, reallocateShadow: true });
    expect(diffQuality(base, wider)).toEqual({ resizeBacking: true, reallocateShadow: false });
    expect(diffQuality(null, base)).toEqual({ resizeBacking: true, reallocateShadow: true });
    expect(Object.isFrozen(diffQuality(base, same))).toBe(true);
  });

  it('flags a shadow-only change without a resize', () => {
    const base = planQuality({ id: 'medium', shadowMapSize: 1024, renderScale: 0.85 }, 1280, 720);
    const next = planQuality({ id: 'medium', shadowMapSize: 2048, renderScale: 0.85 }, 1280, 720);
    if (base === null || next === null) throw new Error('plans');
    expect(diffQuality(base, next)).toEqual({ resizeBacking: false, reallocateShadow: true });
  });
});
