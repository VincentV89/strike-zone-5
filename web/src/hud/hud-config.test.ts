// Tests of hud-config.ts: the published constants, the display and read limits and the two total
// predicates (SEC-HN-06; amendments AM-NFR-HN-5, AM-SDD-HN-4).

import { describe, expect, it } from 'vitest';
import {
  HUD_CONFIG,
  MAX_EVENTS_READ,
  MAX_SHOWN,
  MAX_TIMER_SEC,
  isFiniteNumber,
  isRecord,
} from './hud-config';

describe('HUD_CONFIG', () => {
  it('holds exactly the five published constants, frozen', () => {
    expect(Object.keys(HUD_CONFIG).sort()).toEqual(
      ['GATE_TOLERANCE_MS', 'HIT_MARKER_TICKS', 'LOW_HEALTH_BELOW', 'UPDATE_HZ', 'VITAL_SCALE'].sort(),
    );
    expect(Object.isFrozen(HUD_CONFIG)).toBe(true);
  });

  it('carries the approved values', () => {
    expect(HUD_CONFIG.HIT_MARKER_TICKS).toBe(15);
    expect(HUD_CONFIG.LOW_HEALTH_BELOW).toBe(30);
    expect(HUD_CONFIG.UPDATE_HZ).toBe(30);
    expect(HUD_CONFIG.GATE_TOLERANCE_MS).toBe(1e-6);
    expect(HUD_CONFIG.VITAL_SCALE).toBe(100);
  });

  it('keeps the display and read limits outside the published constant', () => {
    expect(MAX_SHOWN).toBe(9999);
    expect(MAX_TIMER_SEC).toBe(5999);
    expect(MAX_EVENTS_READ).toBe(4096);
    expect('MAX_SHOWN' in HUD_CONFIG).toBe(false);
  });
});

// The hostile corpus of the accept form (T-HUD-109, NC-HNR-6): global isFinite would accept the
// strings, null, true, [] and [7] and throw for 10n.
const NOT_NUMBERS: readonly unknown[] = [
  '5',
  '',
  null,
  undefined,
  true,
  false,
  [],
  [7],
  {},
  10n,
  Symbol('s'),
  () => 5,
];

describe('isFiniteNumber', () => {
  it('accepts finite numbers, -0 and 1e308', () => {
    for (const v of [0, -0, 1, -1, 0.5, 1e308, -1e308, 5e-324, Number.MAX_SAFE_INTEGER]) {
      expect(isFiniteNumber(v)).toBe(true);
    }
  });

  it('rejects NaN and both infinities', () => {
    for (const v of [Number.NaN, Infinity, -Infinity]) {
      expect(isFiniteNumber(v)).toBe(false);
    }
  });

  it('rejects every non-number without coercing it', () => {
    for (const v of NOT_NUMBERS) {
      expect(isFiniteNumber(v)).toBe(false);
    }
    expect(NOT_NUMBERS.length).toBe(12);
  });
});

describe('isRecord', () => {
  it('accepts objects and arrays and rejects null and primitives', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord([])).toBe(true);
    expect(isRecord(Object.create(null))).toBe(true);
    for (const v of [null, undefined, 0, 'a', true, 10n, Symbol('s'), () => 1]) {
      expect(isRecord(v)).toBe(false);
    }
  });
});
