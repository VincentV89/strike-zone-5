import {
  type BotCount,
  type Difficulty,
  type GraphicsQuality,
  type MapId,
  isBotCount,
  isDifficulty,
  isGraphicsQuality,
  isMapId,
} from './gameConfig';
import { clamp } from '../core/math';

/** User preferences persisted to localStorage. Every field is validated on load (untrusted input). */
export interface Settings {
  mouseSensitivity: number;
  masterVolume: number;
  sfxVolume: number;
  graphicsQuality: GraphicsQuality;
  fov: number;
  roundDuration: number;
  map: MapId;
  difficulty: Difficulty;
  botCount: BotCount;
}

export const SETTINGS_LIMITS = {
  mouseSensitivity: { min: 0.1, max: 5 },
  masterVolume: { min: 0, max: 1 },
  sfxVolume: { min: 0, max: 1 },
  fov: { min: 60, max: 110 },
  roundDuration: { min: 60, max: 600 },
} as const;

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  mouseSensitivity: 1,
  masterVolume: 0.8,
  sfxVolume: 0.9,
  graphicsQuality: 'medium',
  fov: 78,
  roundDuration: 180,
  map: 'desert',
  difficulty: 'normal',
  botCount: 5,
});

export const SETTINGS_STORAGE_KEY = 'strikezone.settings.v1';

/** Radians of camera rotation per pixel of mouse movement at sensitivity 1. */
export const BASE_RADIANS_PER_PIXEL = 0.0022;

function sanitizeNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return clamp(value, min, max);
}

/** Produces a fully valid Settings object from arbitrary (possibly corrupt) input. */
export function sanitizeSettings(raw: unknown): Settings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  const L = SETTINGS_LIMITS;
  return {
    mouseSensitivity: sanitizeNumber(src.mouseSensitivity, d.mouseSensitivity, L.mouseSensitivity.min, L.mouseSensitivity.max),
    masterVolume: sanitizeNumber(src.masterVolume, d.masterVolume, L.masterVolume.min, L.masterVolume.max),
    sfxVolume: sanitizeNumber(src.sfxVolume, d.sfxVolume, L.sfxVolume.min, L.sfxVolume.max),
    graphicsQuality: isGraphicsQuality(src.graphicsQuality) ? src.graphicsQuality : d.graphicsQuality,
    fov: sanitizeNumber(src.fov, d.fov, L.fov.min, L.fov.max),
    roundDuration: Math.round(sanitizeNumber(src.roundDuration, d.roundDuration, L.roundDuration.min, L.roundDuration.max)),
    map: isMapId(src.map) ? src.map : d.map,
    difficulty: isDifficulty(src.difficulty) ? src.difficulty : d.difficulty,
    botCount: isBotCount(src.botCount) ? src.botCount : d.botCount,
  };
}

/** Minimal storage contract so tests can inject an in-memory store. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function loadSettings(storage: KeyValueStorage | null): Settings {
  if (!storage) return { ...DEFAULT_SETTINGS };
  try {
    const text = storage.getItem(SETTINGS_STORAGE_KEY);
    if (!text) return { ...DEFAULT_SETTINGS };
    return sanitizeSettings(JSON.parse(text));
  } catch (err) {
    console.warn('[settings] stored settings unreadable, using defaults', err);
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(storage: KeyValueStorage | null, settings: Settings): boolean {
  if (!storage) return false;
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitizeSettings(settings)));
    return true;
  } catch (err) {
    console.warn('[settings] could not persist settings', err);
    return false;
  }
}

/** Returns window.localStorage when usable (it throws in some privacy modes). */
export function browserStorage(): KeyValueStorage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const probe = '__strikezone_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return localStorage;
  } catch {
    return null;
  }
}
