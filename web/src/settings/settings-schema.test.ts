import { describe, expect, it } from 'vitest';
import type { NumberSpec } from './settings-schema';
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEYS,
  SETTINGS_SCHEMA,
  SETTINGS_STORAGE_KEY,
  STORED_VALUE_MAX_UNITS,
  isGraphicsQuality,
} from './settings-schema';

const NUMERIC_KEYS = [
  'mouseSensitivity',
  'masterVolume',
  'sfxVolume',
  'fieldOfView',
  'roundDurationSec',
] as const;

const range = (spec: NumberSpec): number[] => [spec.min, spec.max, spec.step];

describe('settings schema', () => {
  it('T-ST-01 describes exactly the six settings, in the fixed key order', () => {
    expect(SETTINGS_KEYS).toEqual([
      'mouseSensitivity',
      'masterVolume',
      'sfxVolume',
      'graphicsQuality',
      'fieldOfView',
      'roundDurationSec',
    ]);
    expect(Object.keys(SETTINGS_SCHEMA)).toEqual([...SETTINGS_KEYS]);
    expect(Object.keys(DEFAULT_SETTINGS)).toEqual([...SETTINGS_KEYS]);
  });

  it('T-ST-02 holds the RD-11 and RD-4 defaults, ranges and steps', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      mouseSensitivity: 1,
      masterVolume: 0.8,
      sfxVolume: 1,
      graphicsQuality: 'medium',
      fieldOfView: 75,
      roundDurationSec: 180,
    });
    const spec = SETTINGS_SCHEMA;
    expect(range(spec.mouseSensitivity)).toEqual([0.1, 5, 0.1]);
    expect(range(spec.masterVolume)).toEqual([0, 1, 0.05]);
    expect(range(spec.sfxVolume)).toEqual([0, 1, 0.05]);
    expect(range(spec.fieldOfView)).toEqual([60, 100, 1]);
    expect(range(spec.roundDurationSec)).toEqual([60, 600, 30]);
    expect(spec.graphicsQuality.values).toEqual(['low', 'medium', 'high']);
  });

  it('T-ST-03 keeps every schema invariant so snapping can never exceed max', () => {
    for (const key of NUMERIC_KEYS) {
      const spec = SETTINGS_SCHEMA[key];
      expect(spec.min).toBeLessThan(spec.max);
      const steps = (spec.max - spec.min) / spec.step;
      expect(Math.abs(steps - Math.floor(steps + 0.5))).toBeLessThan(1e-9);
      expect(spec.default).toBeGreaterThanOrEqual(spec.min);
      expect(spec.default).toBeLessThanOrEqual(spec.max);
      const defaultSteps = (spec.default - spec.min) / spec.step;
      expect(Math.abs(defaultSteps - Math.floor(defaultSteps + 0.5))).toBeLessThan(1e-9);
      expect(Number.isInteger(spec.decimals)).toBe(true);
    }
    const quality = SETTINGS_SCHEMA.graphicsQuality;
    expect(quality.values).toContain(quality.default);
  });

  it('T-ST-04 freezes every exported table, including nested records', () => {
    expect(Object.isFrozen(SETTINGS_KEYS)).toBe(true);
    expect(Object.isFrozen(SETTINGS_SCHEMA)).toBe(true);
    expect(Object.isFrozen(DEFAULT_SETTINGS)).toBe(true);
    for (const key of SETTINGS_KEYS) expect(Object.isFrozen(SETTINGS_SCHEMA[key])).toBe(true);
    expect(Object.isFrozen(SETTINGS_SCHEMA.graphicsQuality.values)).toBe(true);
  });

  it('T-ST-10 uses the one storage key and a 4,096 unit read cap', () => {
    expect(SETTINGS_STORAGE_KEY).toBe('strikezone.settings.v1');
    expect(STORED_VALUE_MAX_UNITS).toBe(4096);
  });

  it('T-ND-17 accepts only the three exact ids', () => {
    for (const id of ['low', 'medium', 'high']) expect(isGraphicsQuality(id)).toBe(true);
    const bad: unknown[] = [
      'High',
      ' high',
      'high\0',
      'ultra',
      '',
      undefined,
      null,
      1,
      {},
      [],
      '__proto__',
      'constructor',
      'toString',
      'hasOwnProperty',
      'valueOf',
    ];
    for (const value of bad) expect(isGraphicsQuality(value)).toBe(false);
  });
});
