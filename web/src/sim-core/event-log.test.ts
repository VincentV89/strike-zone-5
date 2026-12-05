// Tests for the event log (T-E1 to T-E4, ST-5, decision D-8, requirements SEC-SC-05, SEC-SC-06).

import { describe, expect, it } from 'vitest';
import { InvariantError } from './errors';
import { EventLog } from './event-log';
import { createRng } from './rng';
import type { SimEvent } from './sim-event';

function phase(tick: number, name = 'live'): SimEvent {
  return { type: 'RoundPhaseChanged', tick, phase: name };
}

describe('emit and drain (T-E1)', () => {
  it('returns events in emit order and a fresh array each time', () => {
    const log = new EventLog();
    const a = phase(1);
    const b = phase(2);
    const c = phase(3);
    log.emit(a);
    log.emit(b);
    const first = log.drain();
    expect(first).toEqual([a, b]);
    expect(first[0]).toBe(a);
    log.emit(c);
    const second = log.drain();
    expect(second).toEqual([c]);
    expect(second).not.toBe(first);
    expect(log.drain()).toEqual([]);
    expect(log.drain()).not.toBe(log.drain());
  });

  it('an event emitted after drain never appears in the array returned earlier', () => {
    const log = new EventLog();
    log.emit(phase(1));
    const drained = log.drain();
    log.emit(phase(2));
    expect(drained).toHaveLength(1);
  });

  it('mutating a drained array does not change the next drain', () => {
    const log = new EventLog();
    log.emit(phase(1));
    const drained = log.drain() as SimEvent[];
    drained.push(phase(99));
    drained.length = 0;
    log.emit(phase(2));
    expect(log.drain()).toEqual([phase(2)]);
  });
});

describe('retention (T-E2)', () => {
  it('all throws InvariantError unless retainAll is exactly true', () => {
    expect(() => new EventLog().all).toThrow(InvariantError);
    expect(() => new EventLog({}).all).toThrow(InvariantError);
    expect(() => new EventLog({ retainAll: false }).all).toThrow(InvariantError);
    expect(() => new EventLog({ retainAll: 1 as unknown as boolean }).all).toThrow(InvariantError);
    expect(() => new EventLog({ retainAll: 'true' as unknown as boolean }).all).toThrow(InvariantError);
    expect(() => new EventLog({ retainAll: true }).all).not.toThrow();
  });

  it('with retainAll, all holds every event across drains', () => {
    const log = new EventLog({ retainAll: true });
    log.emit(phase(1));
    log.drain();
    log.emit(phase(2));
    log.drain();
    log.emit(phase(3));
    expect(log.all.map((e) => e.tick)).toEqual([1, 2, 3]);
  });

  it('all returns the same array on every read until clear()', () => {
    const log = new EventLog({ retainAll: true });
    log.emit(phase(1));
    expect(log.all).toBe(log.all);
  });
});

describe('clear (T-E3)', () => {
  it('empties pending and retained events', () => {
    const log = new EventLog({ retainAll: true });
    log.emit(phase(1));
    log.clear();
    expect(log.drain()).toEqual([]);
    expect(log.all).toEqual([]);
  });

  it('after clear(), all is a different array and the one read before keeps the old events', () => {
    const log = new EventLog({ retainAll: true });
    log.emit(phase(1));
    const before = log.all;
    log.clear();
    const after = log.all;
    expect(after).not.toBe(before);
    expect(before).toHaveLength(1);
    log.emit(phase(2));
    expect(before).toHaveLength(1);
    expect(after).toHaveLength(1);
  });

  it('clear() on a log without retention still works and keeps all throwing', () => {
    const log = new EventLog();
    log.emit(phase(1));
    log.clear();
    expect(log.drain()).toEqual([]);
    expect(() => log.all).toThrow(InvariantError);
  });
});

describe('emit never validates or throws (T-E4)', () => {
  it('stores a malformed value as given', () => {
    const log = new EventLog({ retainAll: true });
    const junk = [null, undefined, 42, 'x', { type: 'Nope' }, []] as unknown as SimEvent[];
    for (const value of junk) expect(() => log.emit(value)).not.toThrow();
    expect(log.drain()).toEqual(junk);
    expect(log.all).toHaveLength(junk.length);
  });
});

describe('isolation and bounded growth (ST-5)', () => {
  it('1 000 000 emit and drain cycles in batches of 1 000 return the same total', () => {
    const log = new EventLog();
    const event = phase(1);
    let total = 0;
    for (let batch = 0; batch < 1000; batch += 1) {
      for (let i = 0; i < 1000; i += 1) log.emit(event);
      total += log.drain().length;
    }
    expect(total).toBe(1000000);
    expect(log.drain()).toEqual([]);
  });

  it('without retainAll the log keeps nothing after a drain', () => {
    const log = new EventLog();
    for (let i = 0; i < 10000; i += 1) log.emit(phase(i));
    log.drain();
    expect(log.drain()).toHaveLength(0);
  });

  it('100 000 forks from one parent leave the parent sequence equal to an unforked twin', () => {
    const parent = createRng(808);
    const twin = createRng(808);
    for (let i = 0; i < 100000; i += 1) parent.fork('consumer-' + (i % 50));
    const actual = Array.from({ length: 8 }, () => parent.next());
    const expected = Array.from({ length: 8 }, () => twin.next());
    expect(actual).toEqual(expected);
  });
});

describe('drain returns the emitted objects (T-NFR-SC-4, SEC-SC-16)', () => {
  it('hands back the same object, neither copied nor frozen', () => {
    const log = new EventLog();
    const event = phase(5);
    log.emit(event);
    const [drained] = log.drain();
    expect(drained).toBe(event);
    expect(Object.isFrozen(event)).toBe(false);
  });
});
