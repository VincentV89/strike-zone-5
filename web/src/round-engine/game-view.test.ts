// Tests of the view builders (BR-RE-19, BR-RE-49, BR-RE-68, BR-RE-70; T-RE-19, T-RE-68, T-RE-70).

import { describe, expect, it } from 'vitest';
import type { BotView } from '../bot-director/index';
import type { RoundStats } from '../match-stats/index';
import type { PlayerView } from '../player/index';
import { buildResult, buildView, ceilSec } from './game-view';

const STATS: RoundStats = Object.freeze({
  kills: 0,
  deaths: 0,
  headshots: 0,
  shotsFired: 0,
  shotsHit: 0,
  accuracy: 0,
  damageDealt: 0,
  damageReceived: 0,
});
const SESSION = Object.freeze({ won: 1, lost: 2 });
// The builders only store these values; they never read them, so an opaque frozen object stands in.
const PLAYER = Object.freeze({ id: 'player' }) as unknown as PlayerView;
const BOTS: readonly BotView[] = Object.freeze([]);

function view(phase: 'Countdown' | 'AwaitingLock' | 'Combat' | 'Ended', countdown: number, timer: number) {
  return buildView(7, phase, countdown, timer, 10_800, 'desert-compound', PLAYER, BOTS, 5, STATS, SESSION);
}

describe('ceilSec (BR-RE-19)', () => {
  it('equals the integer ceiling of n / 60 for every n from 0 to 40,000', () => {
    for (let n = 0; n <= 40_000; n++) expect(ceilSec(n)).toBe(Math.ceil(n / 60));
  });

  it('gives the countdown table 3, 2, 1 and the named values', () => {
    expect(ceilSec(180)).toBe(3);
    expect(ceilSec(121)).toBe(3);
    expect(ceilSec(120)).toBe(2);
    expect(ceilSec(61)).toBe(2);
    expect(ceilSec(60)).toBe(1);
    expect(ceilSec(1)).toBe(1);
    expect(ceilSec(0)).toBe(0);
    expect(ceilSec(-5)).toBe(0);
  });
});

describe('buildView (BR-RE-68, BR-RE-70)', () => {
  it('shows the countdown seconds only in Countdown', () => {
    for (let n = 0; n <= 180; n++) {
      expect(view('Countdown', n, 10_800).countdownSec).toBe(Math.ceil(n / 60));
      expect(view('Combat', n, 10_800).countdownSec).toBe(0);
      expect(view('AwaitingLock', n, 10_800).countdownSec).toBe(0);
      expect(view('Ended', n, 10_800).countdownSec).toBe(0);
    }
  });

  it('puts the timer in ticks and seconds and falls by 1 s after each 60 ticks', () => {
    expect(view('Combat', 0, 10_800).timer).toEqual({
      remainingTicks: 10_800,
      remainingSec: 180,
      totalTicks: 10_800,
      totalSec: 180,
    });
    expect(view('Combat', 0, 10_740).timer.remainingSec).toBe(179);
    expect(view('Combat', 0, 10_680).timer.remainingSec).toBe(178);
    expect(view('Combat', 0, 0).timer.remainingSec).toBe(0);
  });

  it('is frozen to depth two and keeps the values it was given', () => {
    const v = view('Combat', 0, 100);
    expect(Object.isFrozen(v)).toBe(true);
    expect(Object.isFrozen(v.timer)).toBe(true);
    expect(v).toMatchObject({ tick: 7, phase: 'Combat', mapId: 'desert-compound', enemiesRemaining: 5 });
    expect(v.player).toBe(PLAYER);
    expect(v.bots).toBe(BOTS);
    expect(v.stats).toBe(STATS);
    expect(v.session).toBe(SESSION);
    expect(() => {
      Reflect.set(v, 'tick', 9);
    }).not.toThrow();
    expect(v.tick).toBe(7);
  });
});

describe('buildResult (BR-RE-49, BR-RE-50)', () => {
  it('holds the nine fields, divides the duration by 60 and is frozen', () => {
    const r = buildResult({ result: 'Victory', reason: 'All enemies down' }, STATS, 0, 3600, SESSION, 3600);
    expect(r).toEqual({
      result: 'Victory',
      reason: 'All enemies down',
      stats: STATS,
      enemiesRemaining: 0,
      durationTicks: 3600,
      durationSec: 60,
      session: SESSION,
      endedAtTick: 3600,
    });
    expect(Object.isFrozen(r)).toBe(true);
  });
});
