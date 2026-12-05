import { describe, expect, it, vi } from 'vitest';
import * as surface from './index';

const EXPECTED_VALUES = [
  'ConfigInvariantError',
  'DEFAULT_SETTINGS',
  'MAX_DELIVERY_PASSES',
  'SETTINGS_KEYS',
  'SETTINGS_SCHEMA',
  'SETTINGS_STORAGE_KEY',
  'STORED_VALUE_MAX_UNITS',
  'SettingsService',
  'StorageError',
  'createStorageStore',
  'inspectSettings',
  'isGraphicsQuality',
  'normalizeSettings',
  'serializeSettings',
];

describe('settings public surface (BR-X-04)', () => {
  it('T-X-03 exports exactly the contract-settings values, and no browser-bound function', () => {
    expect(Object.keys(surface).sort()).toEqual([...EXPECTED_VALUES].sort());
    expect(Object.keys(surface)).not.toContain('createLocalStorageStore');
  });

  it('T-ND-15 loads twice without throwing and exports the same tables', async () => {
    const first = await import('./index');
    vi.resetModules();
    const second = await import('./index');
    expect(Object.keys(second).sort()).toEqual(Object.keys(first).sort());
    expect(second.SETTINGS_SCHEMA).toEqual(first.SETTINGS_SCHEMA);
    expect(second.DEFAULT_SETTINGS).toEqual(first.DEFAULT_SETTINGS);
    expect(second.SETTINGS_KEYS).toEqual(first.SETTINGS_KEYS);
  });

  it('T-X-02 gives equal results for equal inputs across runs and across instances', () => {
    const raw = { fieldOfView: 91.4, graphicsQuality: 'low', extra: 1 };
    expect(surface.inspectSettings(raw)).toEqual(surface.inspectSettings(raw));
    const run = (): unknown => {
      const store = { text: null as string | null };
      const service = new surface.SettingsService({
        read: () => store.text,
        write: (text) => {
          store.text = text;
        },
      });
      service.init();
      service.update({ fieldOfView: 80, masterVolume: 0.33 });
      return { settings: service.get(), text: store.text };
    };
    expect(run()).toEqual(run());
  });
});
