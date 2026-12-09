import { describe, expect, it, vi } from 'vitest';
import {
  HISTORY_KEY,
  accuracyPercent,
  appendHistory,
  createRoundStats,
  createSessionStats,
  formatAccuracy,
  formatClock,
  loadHistory,
  recordRoundInSession,
} from '../../src/stats/stats';
import { MemoryStorage } from '../../src/settings/settings';

describe('accuracy', () => {
  it('10 fired, 4 hit → 40.0%', () => {
    expect(formatAccuracy({ shotsFired: 10, shotsHit: 4 })).toBe('40.0%');
    expect(accuracyPercent({ shotsFired: 3, shotsHit: 1 })).toBe(33.3);
  });
  it('0 fired → dash', () => {
    expect(formatAccuracy({ shotsFired: 0, shotsHit: 0 })).toBe('—');
    expect(accuracyPercent({ shotsFired: 0, shotsHit: 0 })).toBeNull();
  });
});

describe('clock and session', () => {
  it('formats mm:ss and rounds partial seconds up', () => {
    expect(formatClock(180)).toBe('03:00');
    expect(formatClock(59.2)).toBe('01:00');
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(-4)).toBe('00:00');
  });
  it('accumulates rounds won/lost and kills', () => {
    const s = createSessionStats();
    const r = createRoundStats(5);
    r.kills = 3;
    r.deaths = 1;
    recordRoundInSession(s, r, false);
    recordRoundInSession(s, { ...r, deaths: 0 }, true);
    expect(s).toEqual({ roundsWon: 1, roundsLost: 1, kills: 6, deaths: 1 });
  });
});

describe('match history', () => {
  const entry = (i: number) => ({
    timestamp: new Date(2026, 0, 1, 0, i).toISOString(),
    result: 'victory' as const,
    reason: 'All enemies eliminated',
    map: 'Desert Compound',
    bots: 5,
    difficulty: 'normal',
    kills: i,
    accuracy: '40.0%',
    durationSeconds: 60,
  });
  it('keeps the newest 20 entries', () => {
    const s = new MemoryStorage();
    for (let i = 0; i < 25; i++) appendHistory(s, entry(i));
    const list = loadHistory(s);
    expect(list).toHaveLength(20);
    expect(list[0]?.kills).toBe(24);
  });
  it('discards corrupt history and invalid entries', () => {
    const s = new MemoryStorage();
    s.setItem(HISTORY_KEY, 'garbage');
    expect(loadHistory(s)).toEqual([]);
    s.setItem(HISTORY_KEY, JSON.stringify([{ nope: 1 }, entry(1)]));
    expect(loadHistory(s)).toHaveLength(1);
    expect(loadHistory(null)).toEqual([]);
  });
  it('survives a storage write failure', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const s = {
      getItem: () => '[]',
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(appendHistory(s, entry(1))).toHaveLength(1);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
