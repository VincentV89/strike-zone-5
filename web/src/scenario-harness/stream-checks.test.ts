// Tests of stream-checks.ts (BR-SH-32, BR-SH-34 to BR-SH-38; T-SH-32, T-SH-34 to T-SH-38).

import { describe, expect, it } from 'vitest';
import type { RoundResultView, RoundStats, SimEvent } from '../round-engine/index';
import {
  PHASE_MOVE_TABLE,
  STREAM_FINDING_CAP,
  checkResult,
  checkStats,
  checkStream,
  fieldProblem,
} from './stream-checks';

const V = { x: 0, y: 1, z: 0 };
const D = { x: 0, y: 0, z: 1 };
const roster = ['bot-01', 'bot-02'];

const phase = (tick: number, to: string): SimEvent => ({ type: 'RoundPhaseChanged', tick, phase: to });
const fired = (tick: number, shotId: number, shooterId: string): SimEvent => ({
  type: 'ShotFired', tick, shotId, shooterId, weaponId: 'pistol', origin: V, dir: D,
});
const hit = (tick: number, shotId: number, targetId: string): SimEvent => ({
  type: 'ShotHit', tick, shotId, targetId, zone: 'body', damage: 20, absorbed: 0,
});
const killed = (tick: number, targetId: string, killerId: string): SimEvent => ({
  type: 'EntityKilled', tick, targetId, killerId, headshot: false,
});
const ended = (tick: number): SimEvent => ({ type: 'RoundEnded', tick, result: 'Victory', reason: 'Eliminated' });

const clean: SimEvent[] = [
  phase(0, 'Countdown'),
  phase(180, 'Combat'),
  fired(200, 0, 'player'),
  { type: 'NoiseEmitted', tick: 200, sourceId: 'player', pos: V, radius: 35 },
  hit(200, 0, 'bot-01'),
  killed(200, 'bot-01', 'player'),
  ended(300),
  phase(300, 'Ended'),
];

function codes(events: readonly SimEvent[], ids: readonly string[] = roster): string[] {
  return checkStream(events, ids).map((f) => f.detail);
}

describe('checkStream passing streams', () => {
  it('accepts a clean round with RoundEnded before the Ended phase event', () => {
    expect(codes(clean)).toEqual([]);
  });

  it('accepts the other order and an unfinished round', () => {
    const swapped = clean.slice(0, 6).concat([phase(300, 'Ended'), ended(300)]);
    expect(codes(swapped)).toEqual([]);
    expect(codes(clean.slice(0, 6))).toEqual([]);
    expect(codes([])).toEqual([]);
  });

  it('every phase move of the table passes', () => {
    expect(PHASE_MOVE_TABLE).toHaveLength(4);
    expect(codes([phase(0, 'Countdown'), phase(180, 'AwaitingLock'), phase(200, 'Combat'), phase(300, 'Ended'), ended(300)])).toEqual([]);
  });
});

describe('checkStream failing streams', () => {
  it('ES-1 a tick that decreases', () => {
    expect(codes([phase(0, 'Countdown'), fired(5, 0, 'player'), fired(4, 1, 'player')])).toContain('ES-1 tick decreased');
  });

  it('ES-2 the first event', () => {
    expect(codes([fired(0, 0, 'player')])).toContain('ES-2 first event');
    expect(codes([phase(1, 'Countdown')])).toContain('ES-2 first event');
    expect(codes([phase(0, 'Combat')])).toContain('ES-2 first event');
  });

  it('ES-3 a phase move outside the table', () => {
    expect(codes([phase(0, 'Countdown'), phase(1, 'Ended')])).toContain('ES-3 phase move');
    expect(codes([phase(0, 'Countdown'), phase(5, 'Combat'), phase(6, 'Countdown')])).toContain('ES-3 phase move');
  });

  it('ES-4 an event after Ended, a missing or doubled RoundEnded, a stray RoundEnded', () => {
    const base = [phase(0, 'Countdown'), phase(5, 'Combat'), phase(9, 'Ended')];
    expect(codes(base.concat([fired(10, 0, 'player')]))).toContain('ES-4 event after Ended');
    expect(codes(base)).toContain('ES-4 RoundEnded count');
    expect(codes(base.concat([ended(9), ended(9)]))).toContain('ES-4 RoundEnded count');
    expect(codes(base.slice(0, 2).concat([ended(8)]))).toContain('ES-4 RoundEnded without Ended');
    expect(codes(base.concat([ended(9)]).slice(0, 3).concat([ended(8)]))).toContain('ES-4 RoundEnded tick');
  });

  it('ES-5 a kill without a hit in the same tick, and a target killed twice', () => {
    const open = [phase(0, 'Countdown'), fired(5, 0, 'player')];
    expect(codes(open.concat([hit(5, 0, 'bot-01'), killed(6, 'bot-01', 'player')]))).toContain('ES-5 kill without hit');
    const twice = open.concat([hit(5, 0, 'bot-01'), killed(5, 'bot-01', 'player'), hit(6, 0, 'bot-01'), killed(6, 'bot-01', 'player')]);
    expect(codes(twice)).toContain('ES-5 killed twice');
  });

  it('ES-6 a hit or an impact without an earlier ShotFired of the same id', () => {
    expect(codes([phase(0, 'Countdown'), hit(5, 9, 'bot-01')])).toContain('ES-6 hit without shot');
    const impact: SimEvent = { type: 'ShotImpact', tick: 5, shotId: 9, point: V, normal: D };
    expect(codes([phase(0, 'Countdown'), impact])).toContain('ES-6 impact without shot');
    expect(codes([phase(0, 'Countdown'), fired(5, 9, 'player'), impact])).toEqual([]);
  });

  it('ES-7 an unknown shooter and a shooter that died earlier', () => {
    const open = [phase(0, 'Countdown')];
    expect(codes(open.concat([fired(5, 0, 'ghost')]))).toContain('ES-7 unknown shooter');
    const dead = open.concat([fired(4, 0, 'player'), hit(4, 0, 'bot-01'), killed(4, 'bot-01', 'player'), fired(5, 1, 'bot-01')]);
    expect(codes(dead)).toContain('ES-7 dead shooter');
    const sameTick = open.concat([fired(4, 0, 'player'), hit(4, 0, 'bot-01'), killed(4, 'bot-01', 'player'), fired(4, 1, 'bot-01')]);
    expect(codes(sameTick)).not.toContain('ES-7 dead shooter');
  });

  it('ES-8 a noise without a player shot in the same tick', () => {
    const noise: SimEvent = { type: 'NoiseEmitted', tick: 7, sourceId: 'player', pos: V, radius: 35 };
    expect(codes([phase(0, 'Countdown'), fired(6, 0, 'player'), noise])).toContain('ES-8 noise without shot');
    expect(codes([phase(0, 'Countdown'), fired(7, 0, 'player'), noise])).toEqual([]);
  });

  it('caps the findings of one check', () => {
    const many: SimEvent[] = [phase(0, 'Countdown')];
    for (let i = 0; i < 100; i++) many.push(fired(1, i, 'ghost'));
    expect(checkStream(many, roster)).toHaveLength(STREAM_FINDING_CAP);
  });
});

describe('fieldProblem (T-SH-36)', () => {
  it('flags the numbers that isSimEvent does not bound', () => {
    expect(fieldProblem(hit(1, 0, 'bot-01'))).toBeNull();
    expect(fieldProblem({ ...hit(1, 0, 'bot-01'), damage: -1 } as SimEvent)).toBe('ShotHit damage');
    expect(fieldProblem({ ...hit(1, 0, 'bot-01'), damage: Number.NaN } as SimEvent)).toBe('ShotHit damage');
    expect(fieldProblem({ ...hit(1, 0, 'bot-01'), absorbed: 21 } as SimEvent)).toBe('ShotHit absorbed');
    expect(fieldProblem({ ...hit(1, 0, 'bot-01'), zone: 'leg' } as unknown as SimEvent)).toBe('ShotHit zone');
    expect(fieldProblem({ ...ended(1), result: 'Draw' } as unknown as SimEvent)).toBe('RoundEnded result');
    expect(fieldProblem(ended(1))).toBeNull();
    expect(fieldProblem(phase(0, 'Countdown'))).toBeNull();
  });
});

describe('checkResult (T-SH-37)', () => {
  const result = (over: Partial<RoundResultView>): RoundResultView =>
    ({ result: 'Victory', reason: 'Eliminated', endedAtTick: 300, enemiesRemaining: 0, ...over }) as RoundResultView;

  it('accepts a matching result', () => {
    expect(checkResult(clean, result({}), 0)).toEqual([]);
  });

  it('flags each difference once', () => {
    expect(checkResult(clean, result({ result: 'Defeat' }), 0)[0]?.detail).toBe('result differs from RoundEnded');
    expect(checkResult(clean, result({ reason: 'TimeUp' }), 0)[0]?.detail).toBe('result differs from RoundEnded');
    expect(checkResult(clean, result({ endedAtTick: 301 }), 0)[0]?.detail).toBe('endedAtTick differs');
    expect(checkResult(clean, result({ enemiesRemaining: 2 }), 0)[0]?.detail).toBe('enemies remaining differs');
  });

  it('flags a missing result or a missing RoundEnded', () => {
    expect(checkResult(clean, null, 0)[0]?.detail).toBe('result and RoundEnded disagree');
    expect(checkResult(clean.slice(0, 4), result({}), 0)[0]?.detail).toBe('result and RoundEnded disagree');
  });
});

describe('checkStats (T-SH-38)', () => {
  const stats = (over: Partial<RoundStats>): RoundStats =>
    ({ kills: 1, deaths: 0, headshots: 0, shotsFired: 1, shotsHit: 1, accuracy: 100, damageDealt: 20, damageReceived: 0, ...over }) as RoundStats;

  it('accepts the recount and tolerates damage figures', () => {
    expect(checkStats(clean, stats({}))).toEqual([]);
    expect(checkStats(clean, stats({ damageDealt: 9999 }))).toEqual([]);
  });

  it('flags each figure tampered once', () => {
    const bad = (over: Partial<RoundStats>): string[] => checkStats(clean, stats(over)).map((f) => f.detail);
    expect(bad({ kills: 2 })).toEqual(['kills']);
    expect(bad({ deaths: 1 })).toEqual(['deaths']);
    expect(bad({ headshots: 1 })).toEqual(['headshots']);
    expect(bad({ shotsFired: 2 })).toContain('shotsFired');
    expect(bad({ shotsHit: 5 })).toContain('shotsHit');
    expect(bad({ accuracy: 101 })).toEqual(['accuracy']);
  });

  it('counts player deaths, headshots and accuracy 0 without a shot', () => {
    const events: SimEvent[] = [
      killed(5, 'player', 'bot-01'),
      { ...killed(6, 'bot-02', 'player'), headshot: true } as SimEvent,
    ];
    expect(checkStats(events, stats({ kills: 1, deaths: 1, headshots: 1, shotsFired: 0, shotsHit: 0, accuracy: 0 }))).toEqual([]);
    expect(checkStats(events, stats({ kills: 1, deaths: 1, headshots: 1, shotsFired: 0, shotsHit: 0, accuracy: 5 })).map((f) => f.detail)).toEqual(['accuracy']);
  });
});
