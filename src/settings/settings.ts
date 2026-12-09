import { isMapId, type MapId } from '../maps/index';

export const BOT_COUNTS = [1, 2, 3, 5, 8, 10, 15, 20] as const;
export type BotCount = (typeof BOT_COUNTS)[number];
export const DIFFICULTIES = ['easy', 'normal', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];
export const QUALITY_PRESETS = ['low', 'medium', 'high'] as const;
export type QualityPreset = (typeof QUALITY_PRESETS)[number];

export interface GameSettings {
  mouseSensitivity: number;
  masterVolume: number;
  sfxVolume: number;
  graphicsQuality: QualityPreset;
  fov: number;
  roundDuration: number;
  map: MapId;
  botCount: BotCount;
  difficulty: Difficulty;
}

export const DEFAULT_SETTINGS: Readonly<GameSettings> = Object.freeze({
  mouseSensitivity: 1.0,
  masterVolume: 80,
  sfxVolume: 80,
  graphicsQuality: 'medium',
  fov: 90,
  roundDuration: 180,
  map: 'desert',
  botCount: 5,
  difficulty: 'normal',
});

export const SETTING_RANGES = {
  mouseSensitivity: { min: 0.1, max: 5.0, step: 0.1 },
  masterVolume: { min: 0, max: 100, step: 1 },
  sfxVolume: { min: 0, max: 100, step: 1 },
  fov: { min: 60, max: 110, step: 1 },
  roundDuration: { min: 60, max: 600, step: 30 },
} as const;

export const STORAGE_KEY = 'strikezone.settings.v1';

/** Minimal storage contract (window.localStorage satisfies it; tests inject a fake). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function numberInRange(
  value: unknown,
  range: { min: number; max: number; step: number },
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  if (value < range.min || value > range.max) return fallback;
  const snapped = Math.round((value - range.min) / range.step) * range.step + range.min;
  return Number(snapped.toFixed(4));
}

function oneOf<T extends string | number>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** Validates untrusted (persisted or user-supplied) data field by field; bad fields → defaults. */
export function sanitizeSettings(raw: unknown): GameSettings {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_SETTINGS;
  return {
    mouseSensitivity: numberInRange(
      src.mouseSensitivity,
      SETTING_RANGES.mouseSensitivity,
      d.mouseSensitivity,
    ),
    masterVolume: numberInRange(src.masterVolume, SETTING_RANGES.masterVolume, d.masterVolume),
    sfxVolume: numberInRange(src.sfxVolume, SETTING_RANGES.sfxVolume, d.sfxVolume),
    graphicsQuality: oneOf(src.graphicsQuality, QUALITY_PRESETS, d.graphicsQuality),
    fov: numberInRange(src.fov, SETTING_RANGES.fov, d.fov),
    roundDuration: numberInRange(src.roundDuration, SETTING_RANGES.roundDuration, d.roundDuration),
    map: isMapId(src.map) ? src.map : d.map,
    botCount: oneOf(src.botCount, BOT_COUNTS, d.botCount),
    difficulty: oneOf(src.difficulty, DIFFICULTIES, d.difficulty),
  };
}

/** Loads settings; missing, malformed or partially invalid data silently falls back to defaults. */
export function loadSettings(storage: KeyValueStorage | null | undefined): GameSettings {
  if (!storage) return { ...DEFAULT_SETTINGS };
  let text: string | null;
  try {
    text = storage.getItem(STORAGE_KEY);
  } catch {
    // Storage can throw (privacy mode / disabled); defaults are the documented fallback.
    return { ...DEFAULT_SETTINGS };
  }
  if (!text) return { ...DEFAULT_SETTINGS };
  try {
    return sanitizeSettings(JSON.parse(text));
  } catch {
    // Corrupt JSON is an expected condition (manual edits, old versions) — use defaults.
    return { ...DEFAULT_SETTINGS };
  }
}

/** Persists settings. Returns false (and warns) when storage is unavailable or full. */
export function saveSettings(
  storage: KeyValueStorage | null | undefined,
  settings: GameSettings,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(sanitizeSettings(settings)));
    return true;
  } catch (err) {
    console.warn('[StrikeZone] could not persist settings', err);
    return false;
  }
}

/** In-memory storage used when localStorage is unavailable and in unit tests. */
export class MemoryStorage implements KeyValueStorage {
  private data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.has(key) ? (this.data.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}
