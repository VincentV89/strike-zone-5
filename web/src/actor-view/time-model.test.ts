// The time model (BR-AV-01, BR-AV-08, BR-AV-09, BR-AV-49; AM-NFR-AV-1; T-AV-01, T-AV-02,
// T-AV-63 to T-AV-69, T-AV-101, T-AV-102).

import { describe, expect, it } from 'vitest';
import { ACTOR_CONFIG } from './actor-config';
import { TimeModel, WINDOW_FUTURE, WINDOW_OK, WINDOW_STALE, admitEvent } from './time-model';

describe('admitEvent (BR-AV-49)', () => {
  it('admits curr - 8 .. curr - 1 and rejects the rest on both sides of each boundary', () => {
    expect(admitEvent(100, 99)).toBe(WINDOW_OK);
    expect(admitEvent(100, 92)).toBe(WINDOW_OK);
    expect(admitEvent(100, 91)).toBe(WINDOW_STALE);
    expect(admitEvent(100, 100)).toBe(WINDOW_FUTURE);
    expect(admitEvent(100, 101)).toBe(WINDOW_FUTURE);
    expect(admitEvent(5, 0)).toBe(WINDOW_OK);
  });
});

describe('TimeModel.step', () => {
  it('interpolates between the ticks and is exact at both endpoints', () => {
    const m = new TimeModel();
    m.step(10, 11, false, 0, undefined);
    expect(m.display).toBe(10);
    expect(m.dt).toBe(0);
    m.step(10, 11, false, 1, undefined);
    expect(m.display).toBe(11);
    expect(m.dt).toBe(1);
  });

  it('is monotonic inside an epoch: a falling alpha holds the display (BR-AV-09)', () => {
    const m = new TimeModel();
    m.step(10, 11, false, 0.9, undefined);
    const first = m.display;
    m.step(10, 11, false, 0.1, undefined);
    expect(m.display).toBe(first);
    expect(m.dt).toBe(0);
    m.step(11, 12, false, 0.5, undefined);
    expect(m.display).toBeGreaterThan(first);
  });

  it('a paused pair creeps at most one tick and then holds', () => {
    const m = new TimeModel();
    for (let i = 0; i < 50; i += 1) m.step(10, 11, false, (i % 7) / 6, undefined);
    expect(m.display).toBeLessThanOrEqual(11);
    expect(m.display).toBeGreaterThanOrEqual(10);
  });

  it('clamps dt to 6 on a jump of five steps plus', () => {
    const m = new TimeModel();
    m.step(10, 11, false, 1, undefined);
    m.step(11, 30, false, 1, undefined);
    expect(m.dt).toBe(ACTOR_CONFIG.DT_MAX_TICKS);
  });

  it('prev after curr uses curr as the raw display (BR-AV-01)', () => {
    const m = new TimeModel();
    m.step(50, 40, false, 0.5, undefined);
    expect(m.display).toBe(40);
  });

  it('Ended adds clamp(ms x 0.06, 0, 6) presented ticks and caps at 120 (BR-AV-08)', () => {
    const m = new TimeModel();
    m.step(99, 100, true, 1, 0);
    expect(m.ended).toBe(0);
    expect(m.display).toBe(100);
    m.step(100, 100, true, 1, 100);
    expect(m.ended).toBeCloseTo(6, 12);
    expect(m.display).toBeCloseTo(106, 12);
    m.step(100, 100, true, 1, 1e308);
    expect(m.ended).toBeCloseTo(12, 12);
    for (let i = 0; i < 100; i += 1) m.step(100, 100, true, 1, 50);
    expect(m.ended).toBe(ACTOR_CONFIG.ENDED_CAP_TICKS);
    expect(m.display).toBe(100 + ACTOR_CONFIG.ENDED_CAP_TICKS);
  });

  it('a missing or bad presentationDtMs adds one tick in Ended', () => {
    const bad: readonly unknown[] = [undefined, null, 'x', Number.NaN, -5, Number.NEGATIVE_INFINITY, {}];
    let cells = 0;
    for (const value of bad) {
      const m = new TimeModel();
      m.step(9, 10, true, 1, value);
      expect(m.ended).toBe(1);
      cells += 1;
    }
    expect(cells).toBe(bad.length);
    const infinite = new TimeModel();
    infinite.step(9, 10, true, 1, Number.POSITIVE_INFINITY);
    expect(infinite.ended).toBe(1);
  });

  it('leaving Ended clears the presented ticks', () => {
    const m = new TimeModel();
    m.step(9, 10, true, 1, 100);
    expect(m.ended).toBeGreaterThan(0);
    m.step(0, 1, false, 1, undefined);
    expect(m.ended).toBe(0);
  });

  it('never produces NaN for hostile alpha and tick pairs (T-AV-101)', () => {
    const alphas: readonly unknown[] = [Number.NaN, 'a', null, undefined, -1, 2, Infinity, 0.5];
    const ticks: readonly number[] = [0, 1, 99, 1e9];
    let cells = 0;
    for (const a of alphas) {
      for (const p of ticks) {
        for (const c of ticks) {
          const m = new TimeModel();
          for (let i = 0; i < 3; i += 1) {
            m.step(p, c, i === 2, a, i === 1 ? 5 : undefined);
            expect(Number.isFinite(m.display)).toBe(true);
            expect(m.dt).toBeGreaterThanOrEqual(0);
            expect(m.dt).toBeLessThanOrEqual(6);
            cells += 1;
          }
        }
      }
    }
    expect(cells).toBe(alphas.length * ticks.length * ticks.length * 3);
  });

  it('negative control: a model without the accept form is poisoned by NaN (T-AV-102)', () => {
    let last = 5;
    last = Math.max(last, Number.NaN);
    last = Math.max(last, 6);
    expect(Number.isNaN(last)).toBe(true);
    const m = new TimeModel();
    m.step(5, 6, false, Number.NaN, undefined);
    m.step(6, 7, false, 0.5, undefined);
    expect(Number.isNaN(m.display)).toBe(false);
  });

  it('clear starts a new epoch', () => {
    const m = new TimeModel();
    m.step(10, 20, false, 1, undefined);
    m.clear();
    m.step(0, 1, false, 0, undefined);
    expect(m.display).toBe(0);
    expect(m.dt).toBe(0);
  });
});
