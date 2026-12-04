// The six user settings: types, ranges, steps and defaults (BR-ST-01 to BR-ST-04, RD-4, RD-11).
// This file is the only place these numbers are written. Game code and tests import them.
// Every table is deeply frozen and built at import from literals only (SDD-SC-12).

export type GraphicsQuality = 'low' | 'medium' | 'high';

export interface Settings {
  readonly mouseSensitivity: number;
  readonly masterVolume: number;
  readonly sfxVolume: number;
  readonly graphicsQuality: GraphicsQuality;
  readonly fieldOfView: number;
  readonly roundDurationSec: number;
}

export type SettingsKey = keyof Settings;

export interface NumberSpec {
  readonly kind: 'number';
  readonly default: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly decimals: number;
}

export interface EnumSpec<T extends string> {
  readonly kind: 'enum';
  readonly default: T;
  readonly values: readonly T[];
}

export interface SettingsSchema {
  readonly mouseSensitivity: NumberSpec;
  readonly masterVolume: NumberSpec;
  readonly sfxVolume: NumberSpec;
  readonly graphicsQuality: EnumSpec<GraphicsQuality>;
  readonly fieldOfView: NumberSpec;
  readonly roundDurationSec: NumberSpec;
}

/** The only localStorage key the game writes (BR-ST-10). A breaking change needs a new version. */
export const SETTINGS_STORAGE_KEY = 'strikezone.settings.v1';

/** A stored value longer than this (UTF-16 units) is treated as corrupt without parsing it. */
export const STORED_VALUE_MAX_UNITS = 4096;

/** Fixed key order of the schema and of the stored JSON. */
export const SETTINGS_KEYS = Object.freeze([
  'mouseSensitivity',
  'masterVolume',
  'sfxVolume',
  'graphicsQuality',
  'fieldOfView',
  'roundDurationSec',
] as const);

export const SETTINGS_SCHEMA: SettingsSchema = Object.freeze({
  mouseSensitivity: Object.freeze({
    kind: 'number',
    default: 1,
    min: 0.1,
    max: 5,
    step: 0.1,
    decimals: 1,
  } as const),
  masterVolume: Object.freeze({
    kind: 'number',
    default: 0.8,
    min: 0,
    max: 1,
    step: 0.05,
    decimals: 2,
  } as const),
  sfxVolume: Object.freeze({
    kind: 'number',
    default: 1,
    min: 0,
    max: 1,
    step: 0.05,
    decimals: 2,
  } as const),
  graphicsQuality: Object.freeze({
    kind: 'enum',
    default: 'medium',
    values: Object.freeze(['low', 'medium', 'high'] as const),
  } as const),
  fieldOfView: Object.freeze({
    kind: 'number',
    default: 75,
    min: 60,
    max: 100,
    step: 1,
    decimals: 0,
  } as const),
  roundDurationSec: Object.freeze({
    kind: 'number',
    default: 180,
    min: 60,
    max: 600,
    step: 30,
    decimals: 0,
  } as const),
});

export const DEFAULT_SETTINGS: Settings = Object.freeze({
  mouseSensitivity: SETTINGS_SCHEMA.mouseSensitivity.default,
  masterVolume: SETTINGS_SCHEMA.masterVolume.default,
  sfxVolume: SETTINGS_SCHEMA.sfxVolume.default,
  graphicsQuality: SETTINGS_SCHEMA.graphicsQuality.default,
  fieldOfView: SETTINGS_SCHEMA.fieldOfView.default,
  roundDurationSec: SETTINGS_SCHEMA.roundDurationSec.default,
});

/** Strict, case-sensitive id guard. A comparison, never a table lookup (SDD-SC-3). */
export function isGraphicsQuality(value: unknown): value is GraphicsQuality {
  return value === 'low' || value === 'medium' || value === 'high';
}
