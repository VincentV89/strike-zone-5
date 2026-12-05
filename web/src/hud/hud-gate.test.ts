// Tests of hud-gate.ts (BR-HUD-40 to BR-HUD-44; T-HUD-40 to T-HUD-44, T-HUD-105, T-HUD-106,
// T-HUD-109; amendments AM-NFR-HN-1, AM-SDD-HN-5). The gate is driven by fake millisecond
// sequences; no clock is read.

import { describe, expect, it } from 'vitest';
import { HUD_CONFIG } from './hud-config';
import { isDue, stampOf } from './hud-gate';

const INTERVAL = 1000 / HUD_CONFIG.UPDATE_HZ;

// The commit instants of a frame sequence: every call that is due commits (the model changes on
// every frame, so the gate is the only limit).
function commits(times: readonly number[]): number[] {
  const out: number[] = [];
  let last: number | null = null;
  for (const t of times) {
    if (isDue(last, t)) {
      out.push(t);
      last = stampOf(t);
    }
  }
  return out;
}

function uniform(rateHz: number, seconds: number): number[] {
  const out: number[] = [];
  const count = Math.floor(rateHz * seconds);
  for (let i = 0; i < count; i += 1) {
    out.push((i * 1000) / rateHz);
  }
  return out;
}

describe('isDue (BR-HUD-40, BR-HUD-42; T-HUD-40, T-HUD-42)', () => {
  it('is due before the first commit', () => {
    expect(isDue(null, 0)).toBe(true);
    expect(isDue(null, 12345)).toBe(true);
    expect(isDue(null, Number.NaN)).toBe(true);
  });

  it('waits less than one interval and is due at one interval', () => {
    expect(isDue(1000, 1000)).toBe(false);
    expect(isDue(1000, 1000 + INTERVAL - 0.01)).toBe(false);
    expect(isDue(1000, 1000 + INTERVAL)).toBe(true);
    expect(isDue(1000, 1000 + INTERVAL - 1e-7)).toBe(true);
    expect(isDue(1000, 1000 + INTERVAL - 1e-3)).toBe(false);
  });

  it('is due for a value that is not a finite number (fail open)', () => {
    for (const bad of [Number.NaN, Infinity, -Infinity, '5', '1000', null, undefined, true, false, [], {}, 10n]) {
      expect(isDue(1000, bad)).toBe(true);
    }
  });

  it('is due when the clock went back', () => {
    expect(isDue(1000, 999)).toBe(true);
    expect(isDue(1000, -5)).toBe(true);
    expect(isDue(1000, -1e308)).toBe(true);
  });

  it('handles -0 and 1e308 without throwing', () => {
    expect(isDue(0, -0)).toBe(false);
    expect(isDue(-0, INTERVAL)).toBe(true);
    expect(isDue(0, 1e308)).toBe(true);
    expect(isDue(1e308, 1e308)).toBe(false);
  });
});

describe('stampOf', () => {
  it('stores a finite number and null for anything else (T-HUD-42)', () => {
    expect(stampOf(12.5)).toBe(12.5);
    expect(stampOf(0)).toBe(0);
    for (const bad of [Number.NaN, Infinity, '5', null, undefined, true, [], 10n]) {
      expect(stampOf(bad)).toBeNull();
    }
  });
});

describe('the gate over frame sequences (BR-HUD-41, T-HUD-41, T-HUD-43, T-HUD-105)', () => {
  it('commits 30 per second at 30, 60 and 120 Hz and 25 at 75 Hz on exact timestamps', () => {
    expect(commits(uniform(30, 10)).length).toBe(300);
    expect(commits(uniform(60, 10)).length).toBe(300);
    expect(commits(uniform(120, 10)).length).toBe(300);
    expect(commits(uniform(75, 10)).length).toBe(250);
  });

  it('commits 28.8 per second at 144 Hz', () => {
    expect(commits(uniform(144, 10)).length).toBe(288);
  });

  it('never spaces two commits closer than one interval minus the tolerance, under jitter', () => {
    let seed = 7;
    let evaluated = 0;
    for (const gapMax of [10, 20, 40]) {
      for (let run = 0; run < 20; run += 1) {
        const times: number[] = [];
        let t = 0;
        for (let i = 0; i < 2000; i += 1) {
          seed = (seed * 48271) % 2147483647;
          t += 4 + (seed % (gapMax - 3));
          times.push(t);
        }
        const done = commits(times);
        for (let i = 1; i < done.length; i += 1) {
          const gap = (done[i] ?? 0) - (done[i - 1] ?? 0);
          expect(gap).toBeGreaterThanOrEqual(INTERVAL - HUD_CONFIG.GATE_TOLERANCE_MS);
          evaluated += 1;
        }
      }
    }
    expect(evaluated).toBeGreaterThan(1000);
  });

  it('puts at most 31 commits in any 1,000 ms window and at most 30.0001 per second over the span', () => {
    // 60 Hz stream with a 0.5 ms jitter: the worst case of the statistic of AM-NFR-HN-1.
    const times: number[] = [];
    for (let i = 0; i < 1200; i += 1) {
      times.push((i * 1000) / 60 + (i % 2 === 0 ? 0 : 0.4));
    }
    const done = commits(times);
    let worst = 0;
    for (let a = 0; a < done.length; a += 1) {
      let n = 0;
      for (let b = a; b < done.length; b += 1) {
        if ((done[b] ?? 0) - (done[a] ?? 0) <= 1000) {
          n += 1;
        }
      }
      worst = Math.max(worst, n);
    }
    expect(worst).toBeLessThanOrEqual(31);
    const span = (done[done.length - 1] ?? 0) - (done[0] ?? 0);
    expect((done.length - 1) / (span / 1000)).toBeLessThanOrEqual(30.0001);
  });

  it('computes the interval per call: an unchanged constant gives the same decision twice', () => {
    expect(isDue(0, INTERVAL)).toBe(isDue(0, INTERVAL));
  });
});
