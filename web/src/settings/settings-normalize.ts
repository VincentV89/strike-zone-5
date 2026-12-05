// Settings gates: whole-object normalisation, patch merging, stored-value parsing and
// serialisation. Every function here is total: no input makes one throw (BR-ST-09).
//
// Untrusted objects are read only as own data properties, through property descriptors, so a
// getter is never called and an inherited or `__proto__` value is never seen (SEC-SC-03). Each key
// is read once per call (SDD-SC-2). Results are fresh frozen objects built from the constant key
// list, never by copying the input (SDD-SC-1).

import {
  DEFAULT_SETTINGS,
  SETTINGS_SCHEMA,
  STORED_VALUE_MAX_UNITS,
  isGraphicsQuality,
} from './settings-schema';
import type { GraphicsQuality, NumberSpec, Settings, SettingsKey } from './settings-schema';

type OwnRead = { readonly found: true; readonly value: unknown } | { readonly found: false };
const NOT_FOUND: OwnRead = Object.freeze({ found: false } as const);

// Private copy. A text-identical copy lives in match-setup/session-config.ts (FD-SC-16, BS-13).
function isPlainObject(v: unknown): boolean {
  try {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
  } catch {
    return false; // throwing Proxy trap or revoked Proxy
  }
}

// Private copy. Text-identical copies live in session-config.ts and frame-telemetry.ts (BS-13).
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

export type SettingsIssueReason = 'missing' | 'invalid' | 'clamped' | 'snapped' | 'not-an-object';

type NumericKey = Exclude<SettingsKey, 'graphicsQuality'>;

export interface SettingsIssue {
  readonly key: SettingsKey | null;
  readonly reason: SettingsIssueReason;
}

export interface SettingsInspection {
  readonly settings: Settings;
  readonly issues: readonly SettingsIssue[];
  readonly rootInvalid: boolean;
}

interface SnapResult {
  readonly value: number;
  readonly clamped: boolean;
  readonly snapped: boolean;
}

/** Clamp, then snap to the step grid. Ties round up and float noise cannot round a tie down. */
function snapNumber(spec: NumberSpec, value: unknown): SnapResult | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const clampedValue = Math.min(spec.max, Math.max(spec.min, value));
  const index = Math.floor((clampedValue - spec.min) / spec.step + 0.5 + 1e-9);
  const snappedValue = Number((spec.min + index * spec.step).toFixed(spec.decimals));
  return Object.freeze({
    value: snappedValue,
    clamped: clampedValue !== value,
    snapped: snappedValue !== clampedValue,
  });
}

function issue(key: SettingsKey | null, reason: SettingsIssueReason): SettingsIssue {
  return Object.freeze({ key, reason });
}

function inspectNumber(
  source: unknown,
  key: NumericKey,
  spec: NumberSpec,
  issues: SettingsIssue[],
): number {
  const read = readOwnData(source, key);
  if (!read.found) {
    issues.push(issue(key, 'missing'));
    return spec.default;
  }
  const snap = snapNumber(spec, read.value);
  if (snap === null) {
    issues.push(issue(key, 'invalid'));
    return spec.default;
  }
  if (snap.clamped) issues.push(issue(key, 'clamped'));
  if (snap.snapped) issues.push(issue(key, 'snapped'));
  return snap.value;
}

function inspectQuality(source: unknown, issues: SettingsIssue[]): GraphicsQuality {
  const read = readOwnData(source, 'graphicsQuality');
  if (!read.found) {
    issues.push(issue('graphicsQuality', 'missing'));
    return SETTINGS_SCHEMA.graphicsQuality.default;
  }
  if (!isGraphicsQuality(read.value)) {
    issues.push(issue('graphicsQuality', 'invalid'));
    return SETTINGS_SCHEMA.graphicsQuality.default;
  }
  return read.value;
}

/**
 * Normalise any value to valid settings and report what was repaired. Never throws. A value that
 * is not a plain object gives the defaults and `rootInvalid: true`.
 */
export function inspectSettings(raw: unknown): SettingsInspection {
  const issues: SettingsIssue[] = [];
  if (!isPlainObject(raw)) {
    issues.push(issue(null, 'not-an-object'));
    return Object.freeze({
      settings: DEFAULT_SETTINGS,
      issues: Object.freeze(issues),
      rootInvalid: true,
    });
  }
  const schema = SETTINGS_SCHEMA;
  const settings: Settings = Object.freeze({
    mouseSensitivity: inspectNumber(raw, 'mouseSensitivity', schema.mouseSensitivity, issues),
    masterVolume: inspectNumber(raw, 'masterVolume', schema.masterVolume, issues),
    sfxVolume: inspectNumber(raw, 'sfxVolume', schema.sfxVolume, issues),
    graphicsQuality: inspectQuality(raw, issues),
    fieldOfView: inspectNumber(raw, 'fieldOfView', schema.fieldOfView, issues),
    roundDurationSec: inspectNumber(raw, 'roundDurationSec', schema.roundDurationSec, issues),
  });
  return Object.freeze({ settings, issues: Object.freeze(issues), rootInvalid: false });
}

/** Exactly `inspectSettings(raw).settings`, so there is one implementation. */
export function normalizeSettings(raw: unknown): Settings {
  return inspectSettings(raw).settings;
}

function patchNumber(patch: unknown, key: NumericKey, spec: NumberSpec, current: Settings): number {
  const read = readOwnData(patch, key);
  if (!read.found) return current[key];
  const snap = snapNumber(spec, read.value);
  return snap === null ? current[key] : snap.value;
}

function patchQuality(patch: unknown, current: GraphicsQuality): GraphicsQuality {
  const read = readOwnData(patch, 'graphicsQuality');
  if (!read.found || !isGraphicsQuality(read.value)) return current;
  return read.value;
}

/**
 * Apply a partial change to `current` (FD-SC-6). An invalid field keeps the current value, an
 * out-of-range number is clamped and snapped, an unknown key is ignored. Returns `current`
 * itself (same reference) when nothing changes.
 */
export function mergeSettingsPatch(current: Settings, patch: unknown): Settings {
  if (!isPlainObject(patch)) return current;
  const schema = SETTINGS_SCHEMA;
  const mouseSensitivity = patchNumber(patch, 'mouseSensitivity', schema.mouseSensitivity, current);
  const masterVolume = patchNumber(patch, 'masterVolume', schema.masterVolume, current);
  const sfxVolume = patchNumber(patch, 'sfxVolume', schema.sfxVolume, current);
  const graphicsQuality = patchQuality(patch, current.graphicsQuality);
  const fieldOfView = patchNumber(patch, 'fieldOfView', schema.fieldOfView, current);
  const roundDurationSec = patchNumber(patch, 'roundDurationSec', schema.roundDurationSec, current);
  const unchanged =
    mouseSensitivity === current.mouseSensitivity &&
    masterVolume === current.masterVolume &&
    sfxVolume === current.sfxVolume &&
    graphicsQuality === current.graphicsQuality &&
    fieldOfView === current.fieldOfView &&
    roundDurationSec === current.roundDurationSec;
  if (unchanged) return current;
  return Object.freeze({
    mouseSensitivity,
    masterVolume,
    sfxVolume,
    graphicsQuality,
    fieldOfView,
    roundDurationSec,
  });
}

export type StoredParse =
  | { readonly kind: 'corrupt' }
  | { readonly kind: 'parsed'; readonly value: unknown };

const CORRUPT: StoredParse = Object.freeze({ kind: 'corrupt' } as const);

/**
 * Stored-value pipeline, steps S4 and S5: the value must be a string of at most
 * STORED_VALUE_MAX_UNITS UTF-16 units (checked before JSON.parse), and must parse.
 */
export function parseStoredSettings(raw: unknown): StoredParse {
  if (typeof raw !== 'string' || raw.length > STORED_VALUE_MAX_UNITS) return CORRUPT;
  try {
    const value: unknown = JSON.parse(raw);
    return Object.freeze({ kind: 'parsed', value } as const);
  } catch {
    return CORRUPT;
  }
}

/** The JSON stored under SETTINGS_STORAGE_KEY: the six fields in schema order, nothing else. */
export function serializeSettings(settings: Settings): string {
  return JSON.stringify({
    mouseSensitivity: settings.mouseSensitivity,
    masterVolume: settings.masterVolume,
    sfxVolume: settings.sfxVolume,
    graphicsQuality: settings.graphicsQuality,
    fieldOfView: settings.fieldOfView,
    roundDurationSec: settings.roundDurationSec,
  });
}
