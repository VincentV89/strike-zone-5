// Member allowlists of every stateful object (ST-13, requirement SEC-SC-05, rule BR-A1).
//
// For one instance of each class and for the objects built by the factories, the sorted union of
// the own property names and the names on the prototype chain (up to, not including,
// Object.prototype, and without "constructor") must equal the documented list. A new member is a
// contract change and needs this list to change in the same review.

import { describe, expect, it } from 'vitest';
import { createFrameTimer, createManualClock } from './clock';
import { EventLog } from './event-log';
import { createRng } from './rng';
import { FixedStepper } from './stepper';

function memberNames(instance: object): string[] {
  const names = new Set<string>();
  let current: object | null = instance;
  while (current !== null && current !== Object.prototype) {
    for (const name of Object.getOwnPropertyNames(current)) {
      if (name !== 'constructor') names.add(name);
    }
    current = Object.getPrototypeOf(current) as object | null;
  }
  return [...names].sort();
}

describe('member allowlists (ST-13)', () => {
  it('Rng has next, nextInt, nextGaussian and fork', () => {
    const rng = createRng(1);
    expect(memberNames(rng)).toEqual(['fork', 'next', 'nextGaussian', 'nextInt']);
    expect(memberNames(rng.fork('child'))).toEqual(['fork', 'next', 'nextGaussian', 'nextInt']);
  });

  it('the Rng object is not frozen, so consumer tests can spy on its members', () => {
    expect(Object.isFrozen(createRng(1))).toBe(false);
  });

  it('FixedStepper has advance, discardedTicks and reset', () => {
    expect(memberNames(new FixedStepper())).toEqual(['advance', 'discardedTicks', 'reset']);
  });

  it('EventLog has all, clear, drain and emit', () => {
    expect(memberNames(new EventLog())).toEqual(['all', 'clear', 'drain', 'emit']);
    expect(memberNames(new EventLog({ retainAll: true }))).toEqual(['all', 'clear', 'drain', 'emit']);
  });

  it('FrameTimer has next and reset', () => {
    expect(memberNames(createFrameTimer(createManualClock()))).toEqual(['next', 'reset']);
  });

  it('ManualClock has advance and nowMs', () => {
    expect(memberNames(createManualClock())).toEqual(['advance', 'nowMs']);
  });

  it('private state is not reachable as a property', () => {
    const stepper = new FixedStepper() as unknown as Record<string, unknown>;
    const log = new EventLog({ retainAll: true }) as unknown as Record<string, unknown>;
    for (const name of ['acc', '_acc', '#acc', 'cap', 'discarded', '_discarded']) {
      expect(name in stepper).toBe(false);
    }
    for (const name of ['pending', '_pending', 'retained', '_retained', '#pending']) {
      expect(name in log).toBe(false);
    }
  });

  it('the memberNames helper itself sees getters and methods on a prototype', () => {
    class Sample {
      field = 1;
      get g(): number {
        return 1;
      }
      m(): void {}
    }
    expect(memberNames(new Sample())).toEqual(['field', 'g', 'm']);
  });
});
