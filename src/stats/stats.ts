import type { KeyValueStorage } from '../settings/settings';

/** Per-round statistics (SPEC §8). */
export interface RoundStats {
  kills: number;
  deaths: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
  damageDealt: number;
  damageReceived: number;
  remainingEnemies: number;
  durationSeconds: number;
}

export function createRoundStats(enemies: number): RoundStats {
  return {
    kills: 0,
    deaths: 0,
    headshots: 0,
    shotsFired: 0,
    shotsHit: 0,
    damageDealt: 0,
    damageReceived: 0,
    remainingEnemies: enemies,
    durationSeconds: 0,
  };
}

/** Accuracy in percent with one decimal, or null when no shots were fired. */
export function accuracyPercent(stats: Pick<RoundStats, 'shotsFired' | 'shotsHit'>): number | null {
  if (stats.shotsFired <= 0) return null;
  return Math.round((stats.shotsHit / stats.shotsFired) * 1000) / 10;
}

/** Display string for accuracy: "40.0%" or an em dash when nothing was fired. */
export function formatAccuracy(stats: Pick<RoundStats, 'shotsFired' | 'shotsHit'>): string {
  const acc = accuracyPercent(stats);
  return acc === null ? '—' : `${acc.toFixed(1)}%`;
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds - 1e-9));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/** Session statistics: since app load, cleared by "Reset Stats" or a page reload. */
export interface SessionStats {
  roundsWon: number;
  roundsLost: number;
  kills: number;
  deaths: number;
}

export function createSessionStats(): SessionStats {
  return { roundsWon: 0, roundsLost: 0, kills: 0, deaths: 0 };
}

export function recordRoundInSession(
  session: SessionStats,
  round: RoundStats,
  victory: boolean,
): void {
  if (victory) session.roundsWon++;
  else session.roundsLost++;
  session.kills += round.kills;
  session.deaths += round.deaths;
}

export interface MatchHistoryEntry {
  timestamp: string;
  result: 'victory' | 'defeat';
  reason: string;
  map: string;
  bots: number;
  difficulty: string;
  kills: number;
  accuracy: string;
  durationSeconds: number;
}

export const HISTORY_KEY = 'strikezone.history.v1';
export const HISTORY_LIMIT = 20;

function isEntry(e: unknown): e is MatchHistoryEntry {
  if (!e || typeof e !== 'object') return false;
  const r = e as Record<string, unknown>;
  return (
    typeof r.timestamp === 'string' &&
    (r.result === 'victory' || r.result === 'defeat') &&
    typeof r.map === 'string' &&
    typeof r.bots === 'number' &&
    typeof r.difficulty === 'string' &&
    typeof r.kills === 'number' &&
    typeof r.accuracy === 'string'
  );
}

export function loadHistory(storage: KeyValueStorage | null | undefined): MatchHistoryEntry[] {
  if (!storage) return [];
  try {
    const parsed: unknown = JSON.parse(storage.getItem(HISTORY_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isEntry).slice(0, HISTORY_LIMIT) : [];
  } catch {
    // Corrupt history is discarded rather than breaking the menu.
    return [];
  }
}

export function appendHistory(
  storage: KeyValueStorage | null | undefined,
  entry: MatchHistoryEntry,
): MatchHistoryEntry[] {
  const list = [entry, ...loadHistory(storage)].slice(0, HISTORY_LIMIT);
  if (storage) {
    try {
      storage.setItem(HISTORY_KEY, JSON.stringify(list));
    } catch (err) {
      console.warn('[StrikeZone] could not persist match history', err);
    }
  }
  return list;
}
