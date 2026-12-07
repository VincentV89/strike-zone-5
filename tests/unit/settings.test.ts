import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  type KeyValueStorage,
  loadSettings,
  sanitizeSettings,
  saveSettings,
} from '../../src/config/settings';
import { BOT_COUNT_OPTIONS, isBotCount } from '../../src/config/gameConfig';

class MemoryStorage implements KeyValueStorage {
  data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

describe('settings', () => {
  it('round-trips through storage', () => {
    const storage = new MemoryStorage();
    const custom = { ...DEFAULT_SETTINGS, fov: 95, mouseSensitivity: 2.5, botCount: 20 as const, map: 'warehouse' as const, difficulty: 'hard' as const };
    expect(saveSettings(storage, custom)).toBe(true);
    expect(loadSettings(storage)).toEqual(custom);
  });

  it('uses defaults for missing, corrupt or non-JSON storage', () => {
    const storage = new MemoryStorage();
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);
    storage.setItem(SETTINGS_STORAGE_KEY, '{not json');
    const originalWarn = console.warn;
    console.warn = () => undefined;
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);
    console.warn = originalWarn;
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it('clamps out-of-range values and rejects invalid enums', () => {
    const s = sanitizeSettings({
      fov: 500,
      roundDuration: 5,
      mouseSensitivity: -3,
      masterVolume: Number.NaN,
      graphicsQuality: 'ultra',
      botCount: 7,
      difficulty: 'insane',
      map: '../../etc',
    });
    expect(s.fov).toBe(110);
    expect(s.roundDuration).toBe(60);
    expect(s.mouseSensitivity).toBe(0.1);
    expect(s.masterVolume).toBe(DEFAULT_SETTINGS.masterVolume);
    expect(s.graphicsQuality).toBe(DEFAULT_SETTINGS.graphicsQuality);
    expect(s.botCount).toBe(DEFAULT_SETTINGS.botCount);
    expect(s.difficulty).toBe(DEFAULT_SETTINGS.difficulty);
    expect(s.map).toBe(DEFAULT_SETTINGS.map);
  });

  it('handles non-object input', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings(42)).toEqual(DEFAULT_SETTINGS);
  });

  it('only the eight spec bot counts are valid', () => {
    expect([...BOT_COUNT_OPTIONS]).toEqual([1, 2, 3, 5, 8, 10, 15, 20]);
    expect(isBotCount(4)).toBe(false);
    expect(isBotCount(20)).toBe(true);
  });

  it('reports failure when storage throws', () => {
    const originalWarn = console.warn;
    console.warn = () => undefined;
    const broken: KeyValueStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(saveSettings(broken, DEFAULT_SETTINGS)).toBe(false);
    console.warn = originalWarn;
  });
});
