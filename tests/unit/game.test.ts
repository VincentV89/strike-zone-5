import { describe, expect, it } from 'vitest';
import { RoundState, describeEndReason } from '../../src/game/round';
import { RoundStats, SessionStats, formatDuration } from '../../src/game/stats';
import { HISTORY_LIMIT, HISTORY_STORAGE_KEY, appendHistory, loadHistory, type MatchRecord } from '../../src/game/matchHistory';
import type { KeyValueStorage } from '../../src/config/settings';

const alive = { playerAlive: true, botsRemaining: 3 };

describe('round state machine', () => {
  it('counts down before going live', () => {
    const r = new RoundState(120, 3);
    expect(r.update(1, alive)).toBeNull();
    expect(r.phase).toBe('countdown');
    expect(r.update(2.1, alive)).toBe('started');
    expect(r.phase).toBe('live');
    expect(r.timeRemaining).toBe(120);
  });

  it('victory when all bots are eliminated', () => {
    const r = new RoundState(120, 0.1);
    r.update(0.2, alive);
    expect(r.update(0.1, { playerAlive: true, botsRemaining: 0 })).toBe('ended');
    expect(r.outcome).toBe('victory');
    expect(r.reason).toBe('allEliminated');
  });

  it('defeat when the player dies (takes precedence over a simultaneous last kill)', () => {
    const r = new RoundState(120, 0.1);
    r.update(0.2, alive);
    r.update(0.1, { playerAlive: false, botsRemaining: 0 });
    expect(r.outcome).toBe('defeat');
    expect(r.reason).toBe('playerKilled');
  });

  it('timer expiry is a defeat with reason Time Expired', () => {
    const r = new RoundState(60, 0.1);
    r.update(0.2, alive);
    for (let i = 0; i < 61 * 10; i++) r.update(0.1, alive);
    expect(r.outcome).toBe('defeat');
    expect(r.reason).toBe('timeExpired');
    expect(describeEndReason(r.reason)).toBe('Time Expired');
  });

  it('rejects non-positive durations and tracks time after ending', () => {
    expect(() => new RoundState(0)).toThrow();
    const r = new RoundState(60, 0);
    r.update(0.01, alive);
    r.setTimeRemaining(0.05);
    r.update(0.1, alive);
    expect(r.phase).toBe('ended');
    r.update(1, alive);
    expect(r.sinceEnded).toBeCloseTo(1);
  });
});

describe('stats', () => {
  it('accuracy is hits/shots and 0 with no shots', () => {
    const s = new RoundStats();
    expect(s.accuracy).toBe(0);
    s.shotsFired = 8;
    s.shotsHit = 2;
    expect(s.accuracy).toBe(25);
    s.reset();
    expect(s.shotsFired).toBe(0);
  });

  it('session totals count rounds won and lost', () => {
    const session = new SessionStats();
    const r = new RoundStats();
    r.kills = 3;
    session.record('victory', r);
    session.record('defeat', r);
    expect(session.roundsWon).toBe(1);
    expect(session.roundsLost).toBe(1);
    expect(session.totalKills).toBe(6);
  });

  it('formats durations as m:ss', () => {
    expect(formatDuration(180)).toBe('3:00');
    expect(formatDuration(59.2)).toBe('1:00');
    expect(formatDuration(-4)).toBe('0:00');
  });
});

describe('match history', () => {
  const store = (): KeyValueStorage & { data: Map<string, string> } => {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  };
  const record = (i: number): MatchRecord => ({
    date: new Date(2026, 0, 1, 0, i).toISOString(),
    map: 'desert',
    difficulty: 'normal',
    bots: 5,
    outcome: i % 2 ? 'victory' : 'defeat',
    reason: 'x',
    kills: i,
    headshots: 0,
    accuracy: 10,
    duration: 60,
  });

  it('persists newest first and caps the list', () => {
    const s = store();
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) appendHistory(s, record(i));
    const list = loadHistory(s);
    expect(list.length).toBe(HISTORY_LIMIT);
    expect(list[0]!.kills).toBe(HISTORY_LIMIT + 4);
  });

  it('drops corrupt entries and survives invalid JSON', () => {
    const s = store();
    s.setItem(HISTORY_STORAGE_KEY, JSON.stringify([record(1), { bogus: true }, 5]));
    expect(loadHistory(s).length).toBe(1);
    s.setItem(HISTORY_STORAGE_KEY, 'nope');
    const originalWarn = console.warn;
    console.warn = () => undefined;
    expect(loadHistory(s)).toEqual([]);
    console.warn = originalWarn;
    expect(loadHistory(null)).toEqual([]);
  });
});
