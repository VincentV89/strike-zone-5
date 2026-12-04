// Tests for the clock port companions (T-C1 to T-C4, decision D-11).

import { describe, expect, it, vi } from 'vitest';
import { createFrameTimer, createManualClock } from './clock';
import type { Clock } from './clock';
import { STEP_MS } from './constants';
import { InvariantError } from './errors';
import { normalizeSimInput } from './sim-input';
import { createRng } from './rng';
import { EventLog } from './event-log';
import { FixedStepper } from './stepper';

describe('ManualClock (T-C1)', () => {
  it('starts at 0 or at a given time and only moves forward', () => {
    expect(createManualClock().nowMs()).toBe(0);
    const clock = createManualClock(250);
    expect(clock.nowMs()).toBe(250);
    clock.advance(10);
    clock.advance(0);
    clock.advance(5.5);
    expect(clock.nowMs()).toBe(265.5);
  });

  it('advance rejects a negative, NaN, infinite or non-number amount and leaves time unchanged', () => {
    const clock = createManualClock(100);
    for (const bad of [-1, -0.001, Number.NaN, Infinity, -Infinity, '5', null, undefined]) {
      expect(() => clock.advance(bad as unknown as number)).toThrow(InvariantError);
      expect(clock.nowMs()).toBe(100);
    }
  });

  it('rejects a start time that is not finite', () => {
    for (const bad of [Number.NaN, Infinity, -Infinity, '0', null]) {
      expect(() => createManualClock(bad as unknown as number)).toThrow(InvariantError);
    }
    expect(createManualClock(-50).nowMs()).toBe(-50);
  });
});

describe('FrameTimer (T-C2)', () => {
  it('returns 0 on the first call, then the non-negative difference', () => {
    const clock = createManualClock(1000);
    const timer = createFrameTimer(clock);
    expect(timer.next()).toBe(0);
    clock.advance(16);
    expect(timer.next()).toBe(16);
    clock.advance(0);
    expect(timer.next()).toBe(0);
    clock.advance(33.5);
    expect(timer.next()).toBe(33.5);
  });

  it('a clock that goes backwards gives 0 and re-baselines', () => {
    let now = 1000;
    const clock: Clock = { nowMs: () => now };
    const timer = createFrameTimer(clock);
    timer.next();
    now = 900;
    expect(timer.next()).toBe(0);
    now = 920;
    expect(timer.next()).toBe(20);
  });

  it('a NaN or infinite reading gives 0 and keeps the last good reading', () => {
    let now = 100;
    const clock: Clock = { nowMs: () => now };
    const timer = createFrameTimer(clock);
    timer.next();
    now = Number.NaN;
    expect(timer.next()).toBe(0);
    now = Infinity;
    expect(timer.next()).toBe(0);
    now = 130;
    expect(timer.next()).toBe(30);
  });

  it('reset() makes the next call return 0, so paused wall time is not counted', () => {
    const clock = createManualClock();
    const timer = createFrameTimer(clock);
    timer.next();
    clock.advance(5000);
    timer.reset();
    expect(timer.next()).toBe(0);
    clock.advance(16);
    expect(timer.next()).toBe(16);
  });
});

describe('manual clock drives the stepper (T-C3)', () => {
  it('advance(N * STEP_MS) then stepper.advance(timer.next()) gives exactly N steps', () => {
    for (let n = 1; n <= 10; n += 1) {
      const clock = createManualClock();
      const timer = createFrameTimer(clock);
      const stepper = new FixedStepper({ maxCatchUpSteps: 10 });
      timer.next();
      clock.advance(n * STEP_MS);
      expect(stepper.advance(timer.next()).steps).toBe(n);
    }
  });

  it('sixty frames of one step each give sixty steps in a row', () => {
    const clock = createManualClock();
    const timer = createFrameTimer(clock);
    const stepper = new FixedStepper();
    timer.next();
    let total = 0;
    for (let i = 0; i < 60; i += 1) {
      clock.advance(STEP_MS);
      total += stepper.advance(timer.next()).steps;
    }
    expect(total).toBe(60);
  });
});

describe('no real time, no unseeded randomness (T-C4)', () => {
  it('a full scenario runs and no poisoned time or random source is called', () => {
    const dateNow = vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('Date.now was called');
    });
    const perfNow = vi.spyOn(performance, 'now').mockImplementation(() => {
      throw new Error('performance.now was called');
    });
    const mathRandom = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random was called');
    });
    try {
      const rng = createRng(123).fork('scenario');
      const clock = createManualClock();
      const timer = createFrameTimer(clock);
      const stepper = new FixedStepper();
      const log = new EventLog({ retainAll: true });
      timer.next();
      let ticks = 0;
      for (let frame = 0; frame < 120; frame += 1) {
        clock.advance(8 + rng.nextInt(20));
        const { steps } = stepper.advance(timer.next());
        for (let i = 0; i < steps; i += 1) {
          ticks += 1;
          normalizeSimInput({ moveForward: rng.nextGaussian() });
          log.emit({ type: 'RoundPhaseChanged', tick: ticks, phase: 'live' });
        }
      }
      expect(ticks).toBeGreaterThan(0);
      expect(log.all).toHaveLength(ticks);
      // Checked before the spies are restored, because a restore also clears the call records.
      expect(dateNow).not.toHaveBeenCalled();
      expect(perfNow).not.toHaveBeenCalled();
      expect(mathRandom).not.toHaveBeenCalled();
    } finally {
      dateNow.mockRestore();
      perfNow.mockRestore();
      mathRandom.mockRestore();
    }
  });
});
