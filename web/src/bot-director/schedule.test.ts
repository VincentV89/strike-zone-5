// Tests of schedule.ts (T-BD-29 to T-BD-37, T-BD-109 to T-BD-111, T-BD-122, T-BD-123; rules
// BR-BD-26, BR-BD-27, BR-BD-30 to BR-BD-38; decisions DD-BD-5, DD-BD-6, SDD-BD-2).

import { describe, expect, it } from 'vitest';
import { createRng } from '../sim-core/index';
import { BOT_COUNTS } from '../match-setup/index';
import { QUALITY_PROFILES } from '../quality-profile/index';
import { DIRECTOR_CONFIG } from './director-config';
import {
  MODE_BOTH,
  MODE_NONE,
  MODE_PERCEIVE,
  MODE_REPLAN,
  modeFor,
  periodOf,
  resolvePeriods,
  resolveSchedule,
  scheduleFor,
} from './schedule';
import type { Schedule } from './schedule';

const PROFILES = [QUALITY_PROFILES.low, QUALITY_PROFILES.medium, QUALITY_PROFILES.high] as const;
const MODES = [MODE_NONE, MODE_PERCEIVE, MODE_REPLAN, MODE_BOTH];
const referencePeriod = (hz: number, max: number): number => Math.min(max, Math.max(1, Math.round(60 / hz)));
const sched = (perceivePeriodTicks: number, replanPeriodTicks: number): Schedule => ({
  perceivePeriodTicks,
  replanPeriodTicks,
});

describe('periods of the real profiles (T-BD-29, BR-BD-31)', () => {
  it('Low is 12 and 60, Medium 10 and 40, High 6 and 30', () => {
    expect(scheduleFor(QUALITY_PROFILES.low)).toEqual(sched(12, 60));
    expect(scheduleFor(QUALITY_PROFILES.medium)).toEqual(sched(10, 40));
    expect(scheduleFor(QUALITY_PROFILES.high)).toEqual(sched(6, 30));
  });

  it('the schedule is frozen and resolveSchedule counts no fallback for a real profile', () => {
    for (const profile of PROFILES) {
      const r = resolveSchedule(profile);
      expect(Object.isFrozen(r.schedule)).toBe(true);
      expect(r.fallbacks).toBe(0);
    }
  });

  it('periods strictly decrease and rates strictly increase from Low to Medium to High (T-BD-33)', () => {
    const periods = PROFILES.map((p) => scheduleFor(p));
    for (let i = 1; i < periods.length; i++) {
      expect(periods[i]?.perceivePeriodTicks ?? 0).toBeLessThan(periods[i - 1]?.perceivePeriodTicks ?? 0);
      expect(periods[i]?.replanPeriodTicks ?? 0).toBeLessThan(periods[i - 1]?.replanPeriodTicks ?? 0);
      expect(PROFILES[i]?.aiPerceptionHz ?? 0).toBeGreaterThan(PROFILES[i - 1]?.aiPerceptionHz ?? 0);
      expect(PROFILES[i]?.aiReplanHz ?? 0).toBeGreaterThan(PROFILES[i - 1]?.aiReplanHz ?? 0);
    }
  });
});

describe('periodOf against Math.round (T-BD-122, SDD-BD-2)', () => {
  const caps = [DIRECTOR_CONFIG.maxPerceivePeriodTicks, DIRECTOR_CONFIG.maxReplanPeriodTicks];

  it('agrees on a grid of 13,000 rates, on the tie points and on 20,000 seeded random rates', () => {
    let evaluated = 0;
    const check = (hz: number, max: number): void => {
      expect(periodOf(hz, max), hz + ' Hz, cap ' + max).toBe(referencePeriod(hz, max));
      evaluated += 1;
    };
    for (const max of caps) {
      for (let i = 0; i < 13000; i++) check(0.01 + (129.99 * i) / 12999, max);
    }
    const ties = [-1e-12, 0, 1e-12];
    let tieCases = 0;
    for (const max of caps) {
      for (let k = 0; k <= 130; k++) {
        for (const offset of ties) {
          check((60 / (k + 0.5)) * (1 + offset), max);
          tieCases += 1;
        }
      }
    }
    const rng = createRng(0x5eed);
    for (const max of caps) {
      for (let i = 0; i < 20000; i++) check(Math.exp(Math.log(0.01) + rng.next() * (Math.log(130) - Math.log(0.01))), max);
    }
    expect(tieCases).toBe(786);
    expect(evaluated).toBe(26000 + 786 + 40000);
  });

  it('table rates, the caps and the edges', () => {
    expect(periodOf(5, 15)).toBe(12);
    expect(periodOf(6, 15)).toBe(10);
    expect(periodOf(10, 15)).toBe(6);
    expect(periodOf(1, 120)).toBe(60);
    expect(periodOf(1.5, 120)).toBe(40);
    expect(periodOf(2, 120)).toBe(30);
    expect(periodOf(0.1, 15)).toBe(15);
    expect(periodOf(0.1, 120)).toBe(120);
    expect(periodOf(1000, 15)).toBe(1);
    expect(periodOf(59, 15)).toBe(1);
    expect(periodOf(Number.MIN_VALUE, 15)).toBe(15);
    expect(periodOf(Number.MAX_VALUE, 120)).toBe(1);
    // A tie rounds up: 24 Hz is 2.5 ticks and gives 3.
    expect(periodOf(24, 15)).toBe(3);
  });

  it('is null for anything that is not a finite number above 0', () => {
    const bad: readonly unknown[] = [0, -0, -1, Number.NaN, Infinity, -Infinity, '6', null, undefined, {}, 5n, true, Object(6)];
    for (const value of bad) expect(periodOf(value, 15), String(value)).toBeNull();
    expect(bad.length).toBe(13);
  });
});

describe('unusable rates use the Medium value (T-BD-110, T-BD-111, T-BD-123, BR-BD-27)', () => {
  const medium = QUALITY_PROFILES.medium;

  it('a hostile profile gives the Medium periods and two counted fallbacks', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const throwing = {
      get aiPerceptionHz(): number {
        throw new Error('no');
      },
      get aiReplanHz(): number {
        throw new Error('no');
      },
    };
    const hostile: readonly unknown[] = [null, undefined, {}, throwing, revoked.proxy, Object(6), 6n, 'text', 5, true];
    for (let i = 0; i < hostile.length; i++) {
      const r = resolveSchedule(hostile[i]);
      expect(r.schedule, 'case ' + i).toEqual(sched(10, 40));
      expect(r.fallbacks).toBe(2);
    }
    expect(hostile.length).toBe(10);
  });

  it('counts one fallback per unusable field and keeps the usable one', () => {
    const unusable: readonly unknown[] = [0, -1, Number.NaN, Infinity, '6', null, undefined, {}, 1n];
    for (const value of unusable) {
      const a = resolveSchedule({ aiPerceptionHz: value, aiReplanHz: 2 });
      expect(a.schedule, String(value)).toEqual(sched(10, 30));
      expect(a.fallbacks).toBe(1);
      const b = resolveSchedule({ aiPerceptionHz: 10, aiReplanHz: value });
      expect(b.schedule, String(value)).toEqual(sched(6, 40));
      expect(b.fallbacks).toBe(1);
    }
    expect(unusable.length).toBe(9);
  });

  it('a Medium table that is unusable too gives the cap and a second counted fallback', () => {
    const hostileMedium: readonly unknown[] = [null, {}, { aiPerceptionHz: Number.NaN, aiReplanHz: 0 }, 'x'];
    for (const m of hostileMedium) {
      const both = resolvePeriods(null, m);
      expect(both.schedule).toEqual(sched(15, 60));
      expect(both.fallbacks).toBe(4);
      const onlyProfile = resolvePeriods(QUALITY_PROFILES.low, m);
      expect(onlyProfile.schedule).toEqual(sched(12, 60));
      expect(onlyProfile.fallbacks).toBe(0);
    }
    const one = resolvePeriods({ aiPerceptionHz: 0, aiReplanHz: 1 }, medium);
    expect(one).toEqual({ schedule: sched(10, 60), fallbacks: 1 });
    const two = resolvePeriods({ aiPerceptionHz: 0, aiReplanHz: 1 }, { aiPerceptionHz: 0, aiReplanHz: 1 });
    expect(two).toEqual({ schedule: sched(15, 60), fallbacks: 2 });
  });
});

describe('modeFor (T-BD-30, T-BD-37, T-BD-109, BR-BD-30, BR-BD-38)', () => {
  it('equals the formula for each profile, bot 0 to 19 and ticks 0 to 359', () => {
    let evaluated = 0;
    for (const profile of PROFILES) {
      const s = scheduleFor(profile);
      for (let i = 0; i < 20; i++) {
        for (let t = 0; t < 360; t++) {
          const mode = modeFor(i, t, s);
          expect(mode.perceive).toBe((t + i) % s.perceivePeriodTicks === 0);
          expect(mode.replan).toBe((t + i) % s.replanPeriodTicks === 0);
          expect(modeFor(i, t, s)).toBe(mode);
          evaluated += 1;
        }
      }
    }
    expect(evaluated).toBe(3 * 20 * 360);
    expect(modeFor.length).toBe(3);
  });

  it('returns one of four frozen shared constants, the same object for equal results', () => {
    for (const mode of MODES) expect(Object.isFrozen(mode)).toBe(true);
    expect(new Set(MODES).size).toBe(4);
    const seen = new Set<unknown>();
    const s = sched(3, 4);
    for (let t = 0; t < 24; t++) seen.add(modeFor(0, t, s));
    expect(seen.size).toBe(4);
    for (const mode of seen) expect(MODES).toContain(mode);
    expect(modeFor(0, 0, s)).toBe(MODE_BOTH);
    expect(modeFor(0, 3, s)).toBe(MODE_PERCEIVE);
    expect(modeFor(0, 4, s)).toBe(MODE_REPLAN);
    expect(modeFor(0, 1, s)).toBe(MODE_NONE);
  });

  it('never throws and always returns a constant for hostile arguments; in-domain cases equal the formula', () => {
    const values: readonly unknown[] = [0, 1, 19, 20, 1e9, -1, 1.5, Number.NaN, Infinity, '10', null];
    const periods: readonly unknown[] = [1, 10, 15, 0, -10, Number.NaN, 1.5, Infinity, '10'];
    let evaluated = 0;
    let inDomain = 0;
    for (const index of values) {
      for (const tick of values) {
        for (const p of periods) {
          for (const r of periods) {
            const s = { perceivePeriodTicks: p, replanPeriodTicks: r } as unknown as Schedule;
            const mode = modeFor(index as number, tick as number, s);
            expect(MODES).toContain(mode);
            evaluated += 1;
            const integers = [index, tick, p, r].every((v) => typeof v === 'number' && Number.isInteger(v));
            if (integers && (index as number) >= 0 && (tick as number) >= 0 && (p as number) > 0 && (r as number) > 0) {
              expect(mode.perceive).toBe(((tick as number) + (index as number)) % (p as number) === 0);
              expect(mode.replan).toBe(((tick as number) + (index as number)) % (r as number) === 0);
              inDomain += 1;
            }
          }
        }
      }
    }
    expect(evaluated).toBe(11 * 11 * 9 * 9);
    expect(inDomain).toBeGreaterThan(100);
  });
});

describe('rates and per-tick bounds (T-BD-31, T-BD-32, T-BD-35, T-BD-36)', () => {
  const countOver = (s: Schedule, index: number, from: number, ticks: number, key: 'perceive' | 'replan'): number => {
    let n = 0;
    for (let t = from; t < from + ticks; t++) if (modeFor(index, t, s)[key]) n += 1;
    return n;
  };

  it('over 60 ticks a bot perceives 5, 6 and 10 times; replans 1 and 2 times (Low, High) and 3 in 120 ticks (Medium)', () => {
    let evaluated = 0;
    for (let i = 0; i < 20; i++) {
      for (let from = 0; from < 60; from++) {
        expect(countOver(scheduleFor(QUALITY_PROFILES.low), i, from, 60, 'perceive')).toBe(5);
        expect(countOver(scheduleFor(QUALITY_PROFILES.medium), i, from, 60, 'perceive')).toBe(6);
        expect(countOver(scheduleFor(QUALITY_PROFILES.high), i, from, 60, 'perceive')).toBe(10);
        expect(countOver(scheduleFor(QUALITY_PROFILES.low), i, from, 60, 'replan')).toBe(1);
        expect(countOver(scheduleFor(QUALITY_PROFILES.high), i, from, 60, 'replan')).toBe(2);
        expect(countOver(scheduleFor(QUALITY_PROFILES.medium), i, from, 120, 'replan')).toBe(3);
        evaluated += 6;
      }
    }
    expect(evaluated).toBe(20 * 60 * 6);
  });

  it('at most ceil(n / P) bots perceive or replan on one tick, and fewer than 20 of 20', () => {
    const counts = [1, 2, 3, 5, 8, 10, 15, 20, 32];
    let evaluated = 0;
    for (const profile of PROFILES) {
      const s = scheduleFor(profile);
      for (const n of counts) {
        for (let t = 0; t < 240; t++) {
          let perceiving = 0;
          let replanning = 0;
          for (let i = 0; i < n; i++) {
            const mode = modeFor(i, t, s);
            if (mode.perceive) perceiving += 1;
            if (mode.replan) replanning += 1;
          }
          expect(perceiving).toBeLessThanOrEqual(Math.ceil(n / s.perceivePeriodTicks));
          expect(replanning).toBeLessThanOrEqual(Math.ceil(n / s.replanPeriodTicks));
          if (n === 20) {
            expect(perceiving).toBeLessThan(20);
            expect(replanning).toBeLessThan(20);
          }
          evaluated += 1;
        }
      }
    }
    expect(evaluated).toBe(3 * 9 * 240);
  });

  it('20 bots use min(20, P) distinct phases for each period', () => {
    for (const profile of PROFILES) {
      const s = scheduleFor(profile);
      const perceivePhases = new Set<number>();
      const replanPhases = new Set<number>();
      for (let i = 0; i < 20; i++) {
        perceivePhases.add(i % s.perceivePeriodTicks);
        replanPhases.add(i % s.replanPeriodTicks);
        // The phase is where the bot first perceives, so it must agree with modeFor.
        let first = -1;
        for (let t = 0; t < s.perceivePeriodTicks && first < 0; t++) if (modeFor(i, t, s).perceive) first = t;
        expect((first + i) % s.perceivePeriodTicks).toBe(0);
      }
      expect(perceivePhases.size).toBe(Math.min(20, s.perceivePeriodTicks));
      expect(replanPhases.size).toBe(Math.min(20, s.replanPeriodTicks));
    }
  });

  it('from every start tick each of 20 bots perceives within Pp - 1 ticks', () => {
    let evaluated = 0;
    for (const profile of PROFILES) {
      const s = scheduleFor(profile);
      for (let start = 0; start < 60; start++) {
        for (let i = 0; i < 20; i++) {
          let wait = -1;
          for (let k = 0; k < s.perceivePeriodTicks && wait < 0; k++) if (modeFor(i, start + k, s).perceive) wait = k;
          expect(wait).toBeGreaterThanOrEqual(0);
          expect(wait).toBeLessThanOrEqual(s.perceivePeriodTicks - 1);
          evaluated += 1;
        }
      }
    }
    expect(evaluated).toBe(3 * 60 * 20);
  });
});

describe('gap across a profile change (T-BD-34, BR-BD-35)', () => {
  // The largest gap between two perceptions of one bot when ticks before `switchAt` use `a` and
  // the others use `b`, over `horizon` ticks.
  function largestGap(a: Schedule, b: Schedule, switchAt: number, index: number, horizon = 400): number {
    let last = -1;
    let largest = 0;
    for (let t = 0; t < horizon; t++) {
      const s = t < switchAt ? a : b;
      if (modeFor(index, t, s).perceive) {
        if (last >= 0) largest = Math.max(largest, t - last);
        last = t;
      }
    }
    return largest;
  }

  it('is at most P1 + P2 - 1 and at most 23 for every ordered pair of real profiles', () => {
    let evaluated = 0;
    let largest = 0;
    for (const a of PROFILES) {
      for (const b of PROFILES) {
        const s1 = scheduleFor(a);
        const s2 = scheduleFor(b);
        for (let at = 0; at < 120; at++) {
          for (let i = 0; i < 20; i++) {
            const gap = largestGap(s1, s2, at, i);
            expect(gap).toBeLessThanOrEqual(s1.perceivePeriodTicks + s2.perceivePeriodTicks - 1);
            expect(gap).toBeLessThanOrEqual(23);
            largest = Math.max(largest, gap);
            evaluated += 1;
          }
        }
      }
    }
    expect(evaluated).toBe(9 * 120 * 20);
    expect(largest).toBeGreaterThan(12);
  });

  it('over every pair of periods 1 to 15 the gap never exceeds P1 + P2 - 1, and 14 to 15 reaches 28', () => {
    // The design text says the bound 29 is reached with both periods at the cap. It is not:
    // two equal periods never change phase, so 15 to 15 keeps a gap of 15. The tight maximum over
    // periods 1 to 15 is 28, reached by 14 to 15 (deviation CG-D4).
    const cap = DIRECTOR_CONFIG.maxPerceivePeriodTicks;
    let evaluated = 0;
    for (let p1 = 1; p1 <= cap; p1++) {
      for (let p2 = 1; p2 <= cap; p2++) {
        for (let at = 0; at < 30; at++) {
          for (let i = 0; i < 15; i++) {
            const gap = largestGap(sched(p1, 120), sched(p2, 120), at, i, 150);
            expect(gap).toBeLessThanOrEqual(p1 + p2 - 1);
            evaluated += 1;
          }
        }
      }
    }
    expect(evaluated).toBe(15 * 15 * 30 * 15);
    expect(largestGap(sched(14, 120), sched(15, 120), 177, 19, 400)).toBe(28);
    expect(largestGap(sched(cap, 120), sched(cap, 120), 177, 19, 400)).toBe(cap);
  });
});

describe('schedule formula parity with bot-ai (T-BDD-10, SI-7)', () => {
  it('modeFor equals the inline formula for the three real profiles, bots 0 to 63 and ticks 0 to 599', () => {
    let evaluated = 0;
    for (const profile of PROFILES) {
      const s = scheduleFor(profile);
      for (let i = 0; i < 64; i++) {
        for (let t = 0; t < 600; t++) {
          const mode = modeFor(i, t, s);
          // The formula bot-ai's T-BAN-9 writes inline, with no shared helper.
          expect(mode.perceive, 'perceive ' + i + ' ' + t).toBe((t + i) % s.perceivePeriodTicks === 0);
          expect(mode.replan, 'replan ' + i + ' ' + t).toBe((t + i) % s.replanPeriodTicks === 0);
          evaluated += 1;
        }
      }
    }
    expect(evaluated).toBe(3 * 64 * 600);
  });
});

describe('invariant table over the real and the hostile rates (T-BDD-11a, SI-1 to SI-3, SI-5, AM-DSN-BD-5, AM-DSN-BD-6)', () => {
  // [aiPerceptionHz, aiReplanHz] pairs: the three real profiles, then hostile rates. Rates of 60
  // Hz and above give period 1 before the floor; 0.01 Hz and below give the cap.
  const REAL: ReadonlyArray<readonly [number, number]> = PROFILES.map((p) => [p.aiPerceptionHz, p.aiReplanHz] as const);
  const HOSTILE: ReadonlyArray<readonly [number, number]> = [
    [10, 1000], [10, 60], [10, 30], [10, 6], [10, 3.01], [10, 2.9], [10, 0.5], [10, 0.01],
    [60, 1000], [1000, 1000], [0.1, 1], [Number.MIN_VALUE, Number.MIN_VALUE],
  ];
  const ROWS = [...REAL, ...HOSTILE];

  it('the replan period is always in [20, 60] and the perceive period in [1, 15]', () => {
    let evaluated = 0;
    for (const [pp, pr] of ROWS) {
      const s = resolveSchedule({ aiPerceptionHz: pp, aiReplanHz: pr }).schedule;
      expect(s.replanPeriodTicks, pp + '/' + pr).toBeGreaterThanOrEqual(20);
      expect(s.replanPeriodTicks, pp + '/' + pr).toBeLessThanOrEqual(60);
      expect(s.perceivePeriodTicks, pp + '/' + pr).toBeGreaterThanOrEqual(1);
      expect(s.perceivePeriodTicks, pp + '/' + pr).toBeLessThanOrEqual(15);
      evaluated += 1;
    }
    expect(evaluated).toBe(15);
    expect(DIRECTOR_CONFIG.minReplanPeriodTicks).toBe(20);
    expect(DIRECTOR_CONFIG.maxReplanPeriodTicks).toBe(60);
  });

  it('per tick at most ceil(n / P) bots perceive or replan, and at most 1 replans for n up to 20', () => {
    let evaluated = 0;
    let busiest = 0;
    for (const [pp, pr] of ROWS) {
      const s = resolveSchedule({ aiPerceptionHz: pp, aiReplanHz: pr }).schedule;
      for (const n of BOT_COUNTS) {
        for (let t = 0; t < 240; t++) {
          let perceiving = 0;
          let replanning = 0;
          for (let i = 0; i < n; i++) {
            const mode = modeFor(i, t, s);
            if (mode.perceive) perceiving += 1;
            if (mode.replan) replanning += 1;
          }
          expect(perceiving, pp + '/' + pr + ' n ' + n + ' t ' + t).toBeLessThanOrEqual(Math.ceil(n / s.perceivePeriodTicks));
          expect(replanning, pp + '/' + pr + ' n ' + n + ' t ' + t).toBeLessThanOrEqual(Math.ceil(n / s.replanPeriodTicks));
          if (n <= 20) expect(replanning, pp + '/' + pr + ' n ' + n + ' t ' + t).toBeLessThanOrEqual(1);
          busiest = Math.max(busiest, replanning);
          evaluated += 1;
        }
      }
    }
    expect(evaluated).toBe(15 * BOT_COUNTS.length * 240);
    expect(BOT_COUNTS.length).toBe(8);
    // Positive control: the scan reached a tick on which a bot replans.
    expect(busiest).toBe(1);
  });

  it('with a fixed profile the gap between two replans of one bot equals the replan period', () => {
    let evaluated = 0;
    for (const [pp, pr] of ROWS) {
      const s = resolveSchedule({ aiPerceptionHz: pp, aiReplanHz: pr }).schedule;
      for (let i = 0; i < 20; i++) {
        let last = -1;
        let gaps = 0;
        for (let t = 0; t < 400; t++) {
          if (!modeFor(i, t, s).replan) continue;
          if (last >= 0) {
            expect(t - last, pp + '/' + pr + ' bot ' + i).toBe(s.replanPeriodTicks);
            gaps += 1;
          }
          last = t;
        }
        expect(gaps, 'bot ' + i + ' had gaps to compare').toBeGreaterThanOrEqual(5);
        evaluated += 1;
      }
    }
    expect(evaluated).toBe(15 * 20);
  });
});

describe('replan gap across a profile switch (T-BDD-11b, SI-4)', () => {
  // The gap between the last replan before `at` (old schedule) and the first replan from `at` on
  // (new schedule) for the bot at roster index i. null when the bot had no earlier replan.
  function switchGap(old: Schedule, next: Schedule, at: number, i: number): number | null {
    let last = -1;
    for (let t = at - 1; t >= 0 && last < 0; t--) if ((t + i) % old.replanPeriodTicks === 0) last = t;
    if (last < 0) return null;
    let first = at;
    while ((first + i) % next.replanPeriodTicks !== 0) first += 1;
    return first - last;
  }
  // The six ordered pairs of two different real profiles.
  const PAIRS: ReadonlyArray<readonly [Schedule, Schedule]> = PROFILES.flatMap((a) =>
    PROFILES.filter((b) => b !== a).map((b) => [scheduleFor(a), scheduleFor(b)] as const),
  );

  it('is at most Pold + Pnew - 1 for every switch tick and index (Must)', () => {
    let evaluated = 0;
    for (const [old, next] of PAIRS) {
      for (let at = 0; at < 240; at++) {
        for (let i = 0; i < 64; i++) {
          const gap = switchGap(old, next, at, i);
          if (gap === null) continue;
          expect(gap, old.replanPeriodTicks + ' to ' + next.replanPeriodTicks + ' at ' + at + ' bot ' + i).toBeLessThanOrEqual(
            old.replanPeriodTicks + next.replanPeriodTicks - 1,
          );
          evaluated += 1;
        }
      }
    }
    expect(PAIRS.length).toBe(6);
    expect(evaluated).toBeGreaterThan(80000);
  });

  it('the worst gap of the real table is 80 (drift detector for the session-config table, Should)', () => {
    let worst = 0;
    for (const [old, next] of PAIRS) {
      for (let at = 0; at < 240; at++) {
        for (let i = 0; i < 64; i++) worst = Math.max(worst, switchGap(old, next, at, i) ?? 0);
      }
    }
    expect(worst).toBe(80);
  });
});

describe('schedule maxima for the largest roster and the cap row (T-BDX-5)', () => {
  // [label, schedule, expected busiest perceive tick, expected busiest replan tick] for n = 64.
  const ROWS: ReadonlyArray<readonly [string, Schedule, number, number]> = [
    ['low', sched(12, 60), 6, 2],
    ['medium', sched(10, 40), 7, 2],
    ['high', sched(6, 30), 11, 3],
    ['the cap row', sched(15, 60), 5, 2],
  ];

  it('for 64 bots the busiest tick has exactly ceil(64 / P) perceiving and replanning bots', () => {
    let evaluated = 0;
    for (const [label, s, perceiveMax, replanMax] of ROWS) {
      let perceive = 0;
      let replan = 0;
      for (let t = 0; t < 240; t++) {
        let p = 0;
        let r = 0;
        for (let i = 0; i < 64; i++) {
          const mode = modeFor(i, t, s);
          if (mode.perceive) p += 1;
          if (mode.replan) r += 1;
        }
        perceive = Math.max(perceive, p);
        replan = Math.max(replan, r);
        evaluated += 1;
      }
      expect(perceive, label + ' perceive').toBe(perceiveMax);
      expect(perceive, label).toBe(Math.ceil(64 / s.perceivePeriodTicks));
      expect(replan, label + ' replan').toBe(replanMax);
      expect(replan, label).toBe(Math.ceil(64 / s.replanPeriodTicks));
    }
    expect(evaluated).toBe(4 * 240);
  });

  it('the cap row is what an unusable Medium table resolves to', () => {
    const both = resolvePeriods(null, null);
    expect(both.schedule).toEqual(sched(DIRECTOR_CONFIG.maxPerceivePeriodTicks, DIRECTOR_CONFIG.maxReplanPeriodTicks));
    expect(both.schedule).toEqual(sched(15, 60));
  });
});
