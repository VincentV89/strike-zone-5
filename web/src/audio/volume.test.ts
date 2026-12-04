// Tests of volume.ts (BR-AU-VOL-01, 03; T-AU-VOL-1, T-AU-VOL-3, T-AU-115; SEC-AU-07).
// The engine side of volume (BR-AU-VOL-02, 04, 05) is tested in audio-engine.test.ts.

import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, SETTINGS_SCHEMA } from '../settings/index';
import { AUDIO_CONFIG } from './audio-config';
import { initialVolumes, normalizeVolume, outputGain } from './volume';

describe('normalizeVolume', () => {
  it('stores a finite number clamped to 0 to 1 and does not snap to the 0.05 grid', () => {
    expect(normalizeVolume(0.8, 0.5)).toBe(0.5);
    expect(normalizeVolume(0.8, 0.123)).toBe(0.123);
    expect(normalizeVolume(0.8, -3)).toBe(0);
    expect(normalizeVolume(0.8, 7)).toBe(1);
    expect(normalizeVolume(0.8, 0)).toBe(0);
    expect(normalizeVolume(0.8, 1)).toBe(1);
  });

  it('any other argument leaves the current value (T-AU-VOL-1)', () => {
    for (const v of [NaN, Infinity, -Infinity, '1', null, undefined, {}, [0.5], 1n, true]) {
      expect(normalizeVolume(0.4, v)).toBe(0.4);
    }
  });

  it('-0 becomes +0 (T-AU-115)', () => {
    expect(Object.is(normalizeVolume(0.5, -0), 0)).toBe(true);
    expect(Object.is(normalizeVolume(0.5, -1e-300 * 1e-300), 0)).toBe(true);
  });

  it('the clamp range is the session-config schema range', () => {
    for (const spec of [SETTINGS_SCHEMA.masterVolume, SETTINGS_SCHEMA.sfxVolume]) {
      expect(spec.min).toBe(AUDIO_CONFIG.VOLUME_MIN);
      expect(spec.max).toBe(AUDIO_CONFIG.VOLUME_MAX);
    }
  });
});

describe('initialVolumes', () => {
  it('equals the session-config defaults, 0.8 and 1', () => {
    expect(initialVolumes()).toEqual({
      master: DEFAULT_SETTINGS.masterVolume,
      sfx: DEFAULT_SETTINGS.sfxVolume,
    });
    expect(initialVolumes()).toEqual({ master: 0.8, sfx: 1 });
    expect(Object.isFrozen(initialVolumes())).toBe(true);
  });
});

describe('outputGain', () => {
  it('is the plain product of the four gains (T-AU-VOL-3)', () => {
    expect(outputGain(0.5, 0.5, 0.5, 0.5)).toBe(0.0625);
    expect(outputGain(1, 1, 1, 0.3)).toBe(0.3);
  });

  it('is exactly 0 when master is 0, whatever the others are', () => {
    expect(outputGain(0, 1, 1, 1)).toBe(0);
    expect(outputGain(0, 0.7, 0.3, 0.9)).toBe(0);
  });

  it('a product that underflows is exactly 0 (T-AU-115)', () => {
    expect(5e-324 * 5e-324).toBe(0);
    expect(outputGain(5e-324, 5e-324, 1, 1)).toBe(0);
  });
});
