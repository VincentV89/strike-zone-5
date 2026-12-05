import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  inspectSettings,
  mergeSettingsPatch,
  normalizeSettings,
  parseStoredSettings,
  serializeSettings,
} from './settings-normalize';
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEYS,
  SETTINGS_SCHEMA,
  STORED_VALUE_MAX_UNITS,
} from './settings-schema';
import type { NumberSpec, Settings } from './settings-schema';

type NumericKey = 'mouseSensitivity' | 'masterVolume' | 'sfxVolume' | 'fieldOfView' | 'roundDurationSec';
const NUMERIC_KEYS: readonly NumericKey[] = [
  'mouseSensitivity',
  'masterVolume',
  'sfxVolume',
  'fieldOfView',
  'roundDurationSec',
];

const gridValue = (spec: NumberSpec, index: number): number =>
  Number((spec.min + index * spec.step).toFixed(spec.decimals));

const fieldOf = (key: NumericKey, value: unknown): number =>
  normalizeSettings({ [key]: value })[key];

// A tiny deterministic generator, so the tests need neither Math.random nor a clock.
function makeLcg(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('normalisation of one field (BR-ST-05 to BR-ST-08)', () => {
  it('T-ST-05 and T-ST-06 follow the worked-example table', () => {
    const table: readonly (readonly [NumericKey, unknown, number])[] = [
      ['mouseSensitivity', 0.15, 0.2],
      ['mouseSensitivity', 0.25, 0.3],
      ['mouseSensitivity', 0.26, 0.3],
      ['mouseSensitivity', 7, 5],
      ['mouseSensitivity', -1, 0.1],
      ['mouseSensitivity', 'fast', 1],
      ['masterVolume', 0.025, 0.05],
      ['masterVolume', 0.075, 0.1],
      ['masterVolume', 0.82, 0.8],
      ['masterVolume', 1.5, 1],
      ['masterVolume', '0.5', 0.8],
      ['fieldOfView', 75.6, 76],
      ['fieldOfView', 59.4, 60],
      ['fieldOfView', 120, 100],
      ['roundDurationSec', 100, 90],
      ['roundDurationSec', 105, 120],
      ['roundDurationSec', 700, 600],
      ['roundDurationSec', 45, 60],
    ];
    for (const [key, raw, expected] of table) {
      expect(fieldOf(key, raw), `${key} ${String(raw)}`).toBe(expected);
    }
  });

  it('T-ST-05 treats NaN, infinities and wrong types as invalid (the default on load)', () => {
    for (const bad of [Number.NaN, Infinity, -Infinity, '1', null, undefined, true, {}, []]) {
      expect(fieldOf('mouseSensitivity', bad)).toBe(1);
      expect(fieldOf('fieldOfView', bad)).toBe(75);
    }
  });

  it('T-ST-07 every grid point is a fixed point and every midpoint rounds up', () => {
    for (const key of NUMERIC_KEYS) {
      const spec = SETTINGS_SCHEMA[key];
      const last = Math.round((spec.max - spec.min) / spec.step);
      for (let index = 0; index <= last; index += 1) {
        const point = gridValue(spec, index);
        expect(fieldOf(key, point), `${key} grid ${index}`).toBe(point);
        if (index < last) {
          const midpoint = spec.min + (index + 0.5) * spec.step;
          expect(fieldOf(key, midpoint), `${key} midpoint ${index}`).toBe(gridValue(spec, index + 1));
        }
      }
    }
  });

  it('T-ST-07 any finite number lands on the grid and inside the range', () => {
    const next = makeLcg(20260412);
    for (const key of NUMERIC_KEYS) {
      const spec = SETTINGS_SCHEMA[key];
      const width = spec.max - spec.min;
      for (let i = 0; i < 500; i += 1) {
        const raw = spec.min - width + next() * 3 * width;
        const value = fieldOf(key, raw);
        expect(value).toBeGreaterThanOrEqual(spec.min);
        expect(value).toBeLessThanOrEqual(spec.max);
        const steps = (value - spec.min) / spec.step;
        expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-9);
      }
    }
  });

  it('T-ST-07 never produces -0 at the lower bound of the volumes', () => {
    expect(Object.is(fieldOf('masterVolume', -3), 0)).toBe(true);
    expect(Object.is(fieldOf('sfxVolume', -0), 0)).toBe(true);
  });

  it('T-ST-08 accepts an enum value only by exact, case-sensitive equality', () => {
    for (const ok of ['low', 'medium', 'high'] as const) {
      expect(normalizeSettings({ graphicsQuality: ok }).graphicsQuality).toBe(ok);
    }
    for (const bad of ['High', 'ultra', undefined, ' low', 'low ', 5, null]) {
      expect(normalizeSettings({ graphicsQuality: bad }).graphicsQuality).toBe('medium');
    }
  });
});

describe('whole-object normalisation (BR-ST-09)', () => {
  class Preferences {
    fieldOfView = 99;
  }

  it('T-ST-09 returns the defaults and rootInvalid for a value that is not a plain object', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const hostile = new Proxy(
      {},
      {
        getPrototypeOf() {
          throw new Error('trap');
        },
        ownKeys() {
          throw new Error('trap');
        },
      },
    );
    const cases: unknown[] = [
      null,
      undefined,
      [],
      [1, 2],
      'x',
      5,
      true,
      () => 1,
      new Preferences(),
      new Date(0),
      new Map(),
      revoked.proxy,
      hostile,
    ];
    for (const raw of cases) {
      const report = inspectSettings(raw);
      expect(report.rootInvalid).toBe(true);
      expect(report.settings).toEqual(DEFAULT_SETTINGS);
      expect(report.issues).toEqual([{ key: null, reason: 'not-an-object' }]);
    }
  });

  it('T-ST-09 reads a null-prototype object and a JSON.parse result as plain objects', () => {
    const bare = Object.create(null) as Record<string, unknown>;
    bare.fieldOfView = 90;
    expect(inspectSettings(bare).rootInvalid).toBe(false);
    expect(normalizeSettings(bare).fieldOfView).toBe(90);
    expect(normalizeSettings(JSON.parse('{"fieldOfView":80}')).fieldOfView).toBe(80);
  });

  it('T-ST-09 ignores an own __proto__ key and inherited values', () => {
    const parsed: unknown = JSON.parse('{"__proto__":{"fieldOfView":99},"mouseSensitivity":2}');
    const settings = normalizeSettings(parsed);
    expect(settings.fieldOfView).toBe(75);
    expect(settings.mouseSensitivity).toBe(2);
    expect(Object.getPrototypeOf(settings)).toBe(Object.prototype);
    const inherited = Object.create({ fieldOfView: 99 }) as object;
    expect(inspectSettings(inherited).rootInvalid).toBe(true);
  });

  it('T-ST-09 never calls a getter and treats an accessor or a throwing read as invalid', () => {
    let calls = 0;
    const raw = {
      get fieldOfView(): number {
        calls += 1;
        return 90;
      },
      get mouseSensitivity(): number {
        calls += 1;
        throw new Error('boom');
      },
      masterVolume: 0.5,
    };
    const report = inspectSettings(raw);
    expect(calls).toBe(0);
    expect(report.settings.fieldOfView).toBe(75);
    expect(report.settings.mouseSensitivity).toBe(1);
    expect(report.settings.masterVolume).toBe(0.5);
    expect(report.issues).toContainEqual({ key: 'fieldOfView', reason: 'missing' });
  });

  it('T-ST-09 treats a plain object whose property reads throw as missing every field', () => {
    const throwing = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('trap');
        },
      },
    );
    const report = inspectSettings(throwing);
    expect(report.rootInvalid).toBe(false);
    expect(report.settings).toEqual(DEFAULT_SETTINGS);
    expect(report.issues).toHaveLength(SETTINGS_KEYS.length);
    expect(mergeSettingsPatch(DEFAULT_SETTINGS, throwing)).toBe(DEFAULT_SETTINGS);
  });

  it('T-ST-09 drops unknown keys and reports what was repaired', () => {
    const report = inspectSettings({
      mouseSensitivity: 0.15,
      masterVolume: 9,
      sfxVolume: 'loud',
      fieldOfView: 75,
      extra: 'x',
    });
    expect(Object.keys(report.settings)).toEqual([...SETTINGS_KEYS]);
    expect(report.issues).toEqual([
      { key: 'mouseSensitivity', reason: 'snapped' },
      { key: 'masterVolume', reason: 'clamped' },
      { key: 'sfxVolume', reason: 'invalid' },
      { key: 'graphicsQuality', reason: 'missing' },
      { key: 'roundDurationSec', reason: 'missing' },
    ]);
    expect(report.rootInvalid).toBe(false);
  });

  it('T-ND-06 reads each schema key exactly once per gate call', () => {
    const counts = new Map<string, number>();
    const target = { ...DEFAULT_SETTINGS };
    const counting = new Proxy(target, {
      getOwnPropertyDescriptor(object, name) {
        counts.set(String(name), (counts.get(String(name)) ?? 0) + 1);
        return Reflect.getOwnPropertyDescriptor(object, name);
      },
    });
    inspectSettings(counting);
    for (const key of SETTINGS_KEYS) expect(counts.get(key), `inspect ${key}`).toBe(1);
    counts.clear();
    mergeSettingsPatch(DEFAULT_SETTINGS, counting);
    for (const key of SETTINGS_KEYS) expect(counts.get(key), `merge ${key}`).toBe(1);
  });

  it('T-ND-16 returns frozen results', () => {
    const report = inspectSettings({ fieldOfView: 90 });
    expect(Object.isFrozen(report)).toBe(true);
    expect(Object.isFrozen(report.settings)).toBe(true);
    expect(Object.isFrozen(report.issues)).toBe(true);
    expect(Object.isFrozen(report.issues[0])).toBe(true);
    expect(Object.isFrozen(inspectSettings(null).settings)).toBe(true);
    expect(Object.isFrozen(mergeSettingsPatch(DEFAULT_SETTINGS, { fieldOfView: 90 }))).toBe(true);
  });

  it('normalizeSettings equals inspectSettings(raw).settings', () => {
    for (const raw of [null, {}, { fieldOfView: 200 }, { graphicsQuality: 'low' }]) {
      expect(normalizeSettings(raw)).toEqual(inspectSettings(raw).settings);
    }
  });
});

describe('patch merging (FD-SC-6)', () => {
  it('T-ST-20 keeps the current value for an invalid field and ignores unknown keys', () => {
    const current: Settings = { ...DEFAULT_SETTINGS, fieldOfView: 90 };
    const next = mergeSettingsPatch(current, {
      fieldOfView: Number.NaN,
      mouseSensitivity: 'fast',
      graphicsQuality: 'ultra',
      extra: 1,
    } as never);
    expect(next).toBe(current);
  });

  it('applies valid fields, clamps and snaps them, and returns a new frozen object', () => {
    const next = mergeSettingsPatch(DEFAULT_SETTINGS, {
      fieldOfView: 400,
      mouseSensitivity: 0.15,
      graphicsQuality: 'high',
    });
    expect(next).toEqual({
      ...DEFAULT_SETTINGS,
      fieldOfView: 100,
      mouseSensitivity: 0.2,
      graphicsQuality: 'high',
    });
    expect(Object.isFrozen(next)).toBe(true);
    expect(next).not.toBe(DEFAULT_SETTINGS);
  });

  it('returns the same reference when nothing changes', () => {
    expect(mergeSettingsPatch(DEFAULT_SETTINGS, {})).toBe(DEFAULT_SETTINGS);
    expect(mergeSettingsPatch(DEFAULT_SETTINGS, { fieldOfView: 75 })).toBe(DEFAULT_SETTINGS);
    expect(mergeSettingsPatch(DEFAULT_SETTINGS, { fieldOfView: 75.2 })).toBe(DEFAULT_SETTINGS);
  });

  it('returns the current settings for a patch that is not a plain object', () => {
    for (const patch of [null, undefined, 5, 'x', [], new Date(0)]) {
      expect(mergeSettingsPatch(DEFAULT_SETTINGS, patch)).toBe(DEFAULT_SETTINGS);
    }
  });
});

describe('stored value parsing (S4, S5)', () => {
  it('T-ND-18 parses a value of exactly 4,096 units and rejects 4,097 without parsing', () => {
    const spy = vi.spyOn(JSON, 'parse');
    const filler = 'x'.repeat(STORED_VALUE_MAX_UNITS - '{"a":""}'.length);
    const atLimit = `{"a":"${filler}"}`;
    expect(atLimit.length).toBe(STORED_VALUE_MAX_UNITS);
    expect(parseStoredSettings(atLimit).kind).toBe('parsed');
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockClear();
    expect(parseStoredSettings(`${atLimit} `).kind).toBe('corrupt');
    const pairs = '\u{1F600}'.repeat(2049);
    expect(pairs.length).toBe(4098);
    expect(parseStoredSettings(pairs).kind).toBe('corrupt');
    expect(spy).not.toHaveBeenCalled();
  });

  it('treats a non-string, bad JSON and any thrown error as corrupt', () => {
    for (const raw of [null, undefined, 5, {}, [], '', '{', 'not json', '{"a":']) {
      expect(parseStoredSettings(raw).kind).toBe('corrupt');
    }
    expect(parseStoredSettings('5')).toEqual({ kind: 'parsed', value: 5 });
    expect(parseStoredSettings('{"fieldOfView":80}')).toEqual({
      kind: 'parsed',
      value: { fieldOfView: 80 },
    });
  });
});

describe('serialisation (BR-ST-10)', () => {
  it('T-ST-10 writes the six fields in schema order and nothing else', () => {
    const text = serializeSettings(DEFAULT_SETTINGS);
    expect(Object.keys(JSON.parse(text))).toEqual([...SETTINGS_KEYS]);
    expect(text).toBe(
      '{"mouseSensitivity":1,"masterVolume":0.8,"sfxVolume":1,"graphicsQuality":"medium","fieldOfView":75,"roundDurationSec":180}',
    );
    expect(text.length).toBe(122);
  });

  it('T-ND-20 stays within 175 characters and round-trips for every min, max, default mix', () => {
    const choices = (spec: NumberSpec): number[] => [spec.min, spec.max, spec.default];
    const s = SETTINGS_SCHEMA;
    let combinations = 0;
    for (const mouseSensitivity of choices(s.mouseSensitivity)) {
      for (const masterVolume of choices(s.masterVolume)) {
        for (const sfxVolume of choices(s.sfxVolume)) {
          for (const fieldOfView of choices(s.fieldOfView)) {
            for (const roundDurationSec of choices(s.roundDurationSec)) {
              for (const graphicsQuality of s.graphicsQuality.values) {
                const settings: Settings = {
                  mouseSensitivity,
                  masterVolume,
                  sfxVolume,
                  graphicsQuality,
                  fieldOfView,
                  roundDurationSec,
                };
                const text = serializeSettings(settings);
                expect(text.length).toBeLessThanOrEqual(175);
                expect(JSON.parse(text)).toEqual(settings);
                expect(normalizeSettings(JSON.parse(text))).toEqual(settings);
                combinations += 1;
              }
            }
          }
        }
      }
    }
    expect(combinations).toBe(729);
  });
});

describe('prototype pollution (SEC-SC-03, T-NFR-SC-06)', () => {
  it('T-NFR-SC-06 a polluted Object.prototype changes no normalise or merge result', () => {
    const cleanNormalised = normalizeSettings({ fieldOfView: 90 });
    const cleanMerged = mergeSettingsPatch(DEFAULT_SETTINGS, { masterVolume: 0.5 });
    const polluted = Object.prototype as unknown as Record<string, unknown>;
    const keys = [...SETTINGS_KEYS, 'value', 'get', 'found', 'available'];
    let setCount = 0;
    let normalised: Settings | undefined;
    let merged: Settings | undefined;
    try {
      for (const key of keys) {
        polluted[key] = 'polluted';
        setCount += 1;
      }
      normalised = normalizeSettings({ fieldOfView: 90 });
      merged = mergeSettingsPatch(DEFAULT_SETTINGS, { masterVolume: 0.5 });
    } finally {
      for (const key of keys) delete polluted[key];
    }
    expect(setCount, 'the keys were set during the calls').toBe(keys.length);
    expect(normalised).toEqual(cleanNormalised);
    expect(merged).toEqual(cleanMerged);
    expect(normalised?.fieldOfView).toBe(90);
    expect(merged?.masterVolume).toBe(0.5);
  });
});
