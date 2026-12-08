import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  MemoryStorage,
  STORAGE_KEY,
  loadSettings,
  sanitizeSettings,
  saveSettings,
} from '../../src/settings/settings';

describe('settings persistence', () => {
  it('round-trips every setting through storage', () => {
    const storage = new MemoryStorage();
    const custom = {
      mouseSensitivity: 2.3,
      masterVolume: 40,
      sfxVolume: 55,
      graphicsQuality: 'high' as const,
      fov: 100,
      roundDuration: 300,
      map: 'warehouse' as const,
      botCount: 10 as const,
      difficulty: 'hard' as const,
    };
    expect(saveSettings(storage, custom)).toBe(true);
    expect(loadSettings(storage)).toEqual(custom);
  });

  it('falls back to defaults on malformed JSON without logging errors', () => {
    const storage = new MemoryStorage();
    storage.setItem(STORAGE_KEY, '{not json');
    const err = vi.spyOn(console, 'error');
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });

  it('falls back per field for invalid values (bot count → 5)', () => {
    const s = sanitizeSettings({
      botCount: 7,
      fov: 200,
      mouseSensitivity: 'fast',
      roundDuration: 75,
      map: 'mars',
      difficulty: 'insane',
    });
    expect(s.botCount).toBe(5);
    expect(s.fov).toBe(90);
    expect(s.mouseSensitivity).toBe(1);
    expect(s.roundDuration).toBe(90); // snapped to 30 s steps
    expect(s.map).toBe('desert');
    expect(s.difficulty).toBe('normal');
  });

  it('uses defaults when storage is missing or throws', () => {
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(loadSettings(throwing)).toEqual(DEFAULT_SETTINGS);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(saveSettings(throwing, DEFAULT_SETTINGS)).toBe(false);
    expect(saveSettings(null, DEFAULT_SETTINGS)).toBe(false);
    warn.mockRestore();
  });
});
