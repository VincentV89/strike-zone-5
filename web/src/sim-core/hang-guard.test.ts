// Hang guards (ST-9, requirement HG-SC-1).
//
// These tests are NOT performance evidence. Each one bounds a loop of one million operations
// with a two second per-test timeout. The slack is about 60 times for the first guard and larger
// for the others (AM-NFR-SC-3), so only a hang or an accidental quadratic loop can fail them.
// There is no numeric CI timing gate. If one fails, re-run the test row once and record both runs. Never loosen or
// skip a guard silently; loosening needs three timed coverage runs in the delivery notes.

import { describe, expect, it } from 'vitest';
import { createFrameTimer, createManualClock } from './clock';
import { EventLog } from './event-log';
import { createRng } from './rng';
import { isSimEvent } from './sim-event';
import { normalizeSimInput } from './sim-input';
import { FixedStepper } from './stepper';
import { add, normalize, scale, vec3 } from './vec3';

const GUARD_MS = 2000;

describe('hang guards (one million operations, two second timeout each)', () => {
  it('Rng.next and Rng.nextInt', () => {
    const rng = createRng(1);
    let sum = 0;
    for (let i = 0; i < 1000000; i += 1) sum += rng.next();
    for (let i = 0; i < 1000000; i += 1) sum += rng.nextInt(20);
    expect(Number.isFinite(sum)).toBe(true);
  }, GUARD_MS);

  it('FixedStepper.advance', () => {
    const stepper = new FixedStepper();
    let steps = 0;
    for (let i = 0; i < 1000000; i += 1) steps += stepper.advance(16.7).steps;
    expect(steps).toBeGreaterThan(900000);
  }, GUARD_MS);

  it('vector helpers', () => {
    let v = vec3(1, 2, 3);
    for (let i = 0; i < 1000000; i += 1) v = normalize(add(scale(v, 0.5), vec3(1, 0, 0)));
    expect(Number.isFinite(v.x)).toBe(true);
  }, GUARD_MS);

  it('EventLog.emit and drain', () => {
    const log = new EventLog();
    const event = { type: 'RoundPhaseChanged', tick: 1, phase: 'live' } as const;
    let total = 0;
    for (let batch = 0; batch < 1000; batch += 1) {
      for (let i = 0; i < 1000; i += 1) log.emit(event);
      total += log.drain().length;
    }
    expect(total).toBe(1000000);
  }, GUARD_MS);

  it('FrameTimer.next over a manual clock', () => {
    const clock = createManualClock();
    const timer = createFrameTimer(clock);
    let total = 0;
    for (let i = 0; i < 1000000; i += 1) {
      clock.advance(1);
      total += timer.next();
    }
    expect(total).toBe(999999);
  }, GUARD_MS);

  it('normalizeSimInput and isSimEvent (200000 calls each)', () => {
    const frame = { moveForward: 1, firePressed: true, selectSlot: 2 };
    const event = { type: 'Footstep', tick: 1, entityId: 'bot:1', pos: { x: 0, y: 0, z: 0 } };
    let accepted = 0;
    for (let i = 0; i < 200000; i += 1) {
      if (normalizeSimInput(frame).firePressed) accepted += 1;
      if (isSimEvent(event)) accepted += 1;
    }
    expect(accepted).toBe(400000);
  }, GUARD_MS);
});
