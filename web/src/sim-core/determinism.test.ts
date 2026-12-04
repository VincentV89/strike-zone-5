// Determinism of a toy world built only from sim-core parts (T-E7, ST-10, story
// story-deterministic-simulation).
//
// The toy world lives inside this file. It uses forked streams, a fixed-step accumulator driven by
// a manual clock, scripted input and the event log. The same seed and the same scripted frames
// must give deep-equal logs. Logs are compared with deep equality, never with serialised text.

import { describe, expect, it } from 'vitest';
import { createFrameTimer, createManualClock } from './clock';
import { EventLog } from './event-log';
import { createRng } from './rng';
import { normalizeSimInput } from './sim-input';
import { isSimEvent } from './sim-event';
import type { SimEvent } from './sim-event';
import { FixedStepper } from './stepper';
import { vec3 } from './vec3';

interface RunOptions {
  readonly seed: number;
  readonly frames: number;
  readonly extraConsumer?: boolean;
}

interface RunResult {
  readonly events: readonly SimEvent[];
  readonly weaponDraws: readonly number[];
  readonly ticks: number;
}

// One rendered frame length per iteration comes from its own forked stream, so the pacing is
// part of the seeded input and not of real time.
function runWorld(opts: RunOptions): RunResult {
  const root = createRng(opts.seed);
  const pacing = root.fork('pacing');
  const weapons = root.fork('weapons:player');
  const bot = root.fork('bot:1');
  const extra = opts.extraConsumer === true ? root.fork('late-consumer') : null;
  const clock = createManualClock();
  const timer = createFrameTimer(clock);
  const stepper = new FixedStepper();
  const log = new EventLog({ retainAll: true });
  const weaponDraws: number[] = [];
  let tick = 0;
  let health = 100;
  timer.next();
  for (let frame = 0; frame < opts.frames; frame += 1) {
    clock.advance(4 + pacing.nextInt(30));
    const { steps } = stepper.advance(timer.next());
    for (let i = 0; i < steps; i += 1) {
      tick += 1;
      const input = normalizeSimInput({
        firePressed: tick % 7 === 0,
        moveForward: tick % 3 === 0 ? 1 : 0,
        lookDeltaX: tick % 5,
      });
      if (extra !== null) extra.next();
      if (input.firePressed) {
        const spread = weapons.nextGaussian();
        weaponDraws.push(spread);
        log.emit({
          type: 'ShotFired',
          tick,
          shotId: tick,
          shooterId: 'player',
          weaponId: 'rifle',
          origin: vec3(0, 1.6, 0),
          dir: vec3(0, 0, 1),
        });
        if (bot.next() < 0.5) {
          const damage = 10 + bot.nextInt(20);
          health -= damage;
          log.emit({
            type: 'ShotHit',
            tick,
            shotId: tick,
            targetId: 'bot:1',
            zone: 'body',
            damage,
            absorbed: damage / 2,
          });
        }
      }
      if (health <= 0) {
        log.emit({ type: 'EntityKilled', tick, targetId: 'bot:1', killerId: 'player', headshot: false });
        health = 100;
      }
    }
  }
  return { events: log.all, weaponDraws, ticks: tick };
}

describe('toy world (T-E7)', () => {
  it('two runs with the same seed give deep-equal logs', () => {
    const a = runWorld({ seed: 1234, frames: 600 });
    const b = runWorld({ seed: 1234, frames: 600 });
    expect(a.ticks).toBeGreaterThan(100);
    expect(a.events.length).toBeGreaterThan(10);
    expect(b.events).toEqual(a.events);
    expect(b.weaponDraws).toEqual(a.weaponDraws);
  });

  it('a run with a different seed differs', () => {
    const a = runWorld({ seed: 1234, frames: 600 });
    const b = runWorld({ seed: 1235, frames: 600 });
    expect(b.events).not.toEqual(a.events);
  });

  it('every logged event belongs to the closed union', () => {
    const run = runWorld({ seed: 77, frames: 600 });
    for (const event of run.events) expect(isSimEvent(event)).toBe(true);
  });

  it('ticks are non-decreasing along the stream', () => {
    const run = runWorld({ seed: 78, frames: 600 });
    for (let i = 1; i < run.events.length; i += 1) {
      expect((run.events[i] as SimEvent).tick).toBeGreaterThanOrEqual((run.events[i - 1] as SimEvent).tick);
    }
  });
});

describe('replay across seeds (ST-10)', () => {
  it('20 seeds each replay identically over 900 frames', () => {
    for (let seed = 0; seed < 20; seed += 1) {
      const a = runWorld({ seed, frames: 900 });
      const b = runWorld({ seed, frames: 900 });
      expect(b.events).toEqual(a.events);
      expect(b.ticks).toBe(a.ticks);
    }
  });

  it('adding a consumer stream does not shift the draws of another consumer', () => {
    const without = runWorld({ seed: 31, frames: 500 });
    const withExtra = runWorld({ seed: 31, frames: 500, extraConsumer: true });
    expect(withExtra.weaponDraws).toEqual(without.weaponDraws);
    expect(withExtra.events).toEqual(without.events);
  });

  it('pacing only changes how ticks are grouped, not the total tick count for the same time', () => {
    const fine = createManualClock();
    const coarse = createManualClock();
    const fineStepper = new FixedStepper({ maxCatchUpSteps: 100 });
    const coarseStepper = new FixedStepper({ maxCatchUpSteps: 100 });
    const fineTimer = createFrameTimer(fine);
    const coarseTimer = createFrameTimer(coarse);
    fineTimer.next();
    coarseTimer.next();
    let fineTicks = 0;
    let coarseTicks = 0;
    for (let i = 0; i < 1000; i += 1) {
      fine.advance(5);
      fineTicks += fineStepper.advance(fineTimer.next()).steps;
    }
    for (let i = 0; i < 100; i += 1) {
      coarse.advance(50);
      coarseTicks += coarseStepper.advance(coarseTimer.next()).steps;
    }
    expect(Math.abs(fineTicks - coarseTicks)).toBeLessThanOrEqual(1);
    expect(fineTicks).toBeGreaterThanOrEqual(299);
  });
});
