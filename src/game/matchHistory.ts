import type { KeyValueStorage } from '../config/settings';
import { isDifficulty, isMapId, type Difficulty, type MapId } from '../config/gameConfig';

export interface MatchRecord {
  date: string;
  map: MapId;
  difficulty: Difficulty;
  bots: number;
  outcome: 'victory' | 'defeat';
  reason: string;
  kills: number;
  headshots: number;
  accuracy: number;
  duration: number;
}

export const HISTORY_STORAGE_KEY = 'strikezone.history.v1';
export const HISTORY_LIMIT = 20;

function isRecord(value: unknown): value is MatchRecord {
  if (!value || typeof value !== 'object') return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.date === 'string' &&
    isMapId(r.map) &&
    isDifficulty(r.difficulty) &&
    typeof r.bots === 'number' &&
    (r.outcome === 'victory' || r.outcome === 'defeat') &&
    typeof r.reason === 'string' &&
    typeof r.kills === 'number' &&
    typeof r.headshots === 'number' &&
    typeof r.accuracy === 'number' &&
    typeof r.duration === 'number'
  );
}

/** Loads validated history, newest first. Corrupt entries are dropped. */
export function loadHistory(storage: KeyValueStorage | null): MatchRecord[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isRecord).slice(0, HISTORY_LIMIT) : [];
  } catch (err) {
    console.warn('[history] unreadable match history, ignoring', err);
    return [];
  }
}

export function appendHistory(storage: KeyValueStorage | null, record: MatchRecord): MatchRecord[] {
  const list = [record, ...loadHistory(storage)].slice(0, HISTORY_LIMIT);
  if (storage) {
    try {
      storage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(list));
    } catch (err) {
      console.warn('[history] could not persist match history', err);
    }
  }
  return list;
}
