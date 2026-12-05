// Robustness of the event guard (ST-6, requirement SEC-SC-06 (b), decision SDD-SIM-9).
//
// isSimEvent must return false, never throw and finish quickly for cyclic, deep, exotic and
// throwing values, and must treat an event type as a string and not as a key into a table.

import { describe, expect, it } from 'vitest';
import { isSimEvent } from './sim-event';

const VALID_FOOTSTEP = { type: 'Footstep', tick: 1, entityId: 'bot:1', pos: { x: 0, y: 0, z: 0 } };

describe('isSimEvent robustness (ST-6)', () => {
  it('returns false for a self-referencing object', () => {
    const cyclic: Record<string, unknown> = { tick: 1 };
    cyclic.self = cyclic;
    cyclic.type = cyclic;
    expect(isSimEvent(cyclic)).toBe(false);
  });

  it('accepts a valid event whose payload also contains a cycle that the guard never reads', () => {
    const event: Record<string, unknown> = { ...VALID_FOOTSTEP };
    event.extra = event;
    expect(isSimEvent(event)).toBe(true);
  });

  it('returns false for null-prototype, frozen, array, NaN, string and undefined values', () => {
    expect(isSimEvent(Object.create(null))).toBe(false);
    expect(isSimEvent(Object.freeze({}))).toBe(false);
    expect(isSimEvent([])).toBe(false);
    expect(isSimEvent([VALID_FOOTSTEP])).toBe(false);
    expect(isSimEvent(Number.NaN)).toBe(false);
    expect(isSimEvent('Footstep')).toBe(false);
    expect(isSimEvent(undefined)).toBe(false);
  });

  it('accepts valid events that are frozen or have a null prototype', () => {
    expect(isSimEvent(Object.freeze({ ...VALID_FOOTSTEP }))).toBe(true);
    expect(isSimEvent(Object.assign(Object.create(null) as object, VALID_FOOTSTEP))).toBe(true);
  });

  it('returns false for a 10000-level nested object without overflowing the stack', () => {
    let nested: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 10000; i += 1) nested = { next: nested };
    expect(isSimEvent(nested)).toBe(false);
    const asPayload = { ...VALID_FOOTSTEP, pos: nested };
    expect(isSimEvent(asPayload)).toBe(false);
  });

  it('returns false for a huge array and a huge string', () => {
    expect(isSimEvent(new Array<number>(1000000).fill(1))).toBe(false);
    expect(isSimEvent('x'.repeat(1000000))).toBe(false);
  });

  it('returns false when reading the type throws', () => {
    const hostile = {
      get type(): string {
        throw new Error('getter');
      },
    };
    expect(isSimEvent(hostile)).toBe(false);
  });

  it('returns false when reading a payload field throws', () => {
    const hostile = {
      type: 'Footstep',
      tick: 1,
      get entityId(): string {
        throw new Error('getter');
      },
      pos: { x: 0, y: 0, z: 0 },
    };
    expect(isSimEvent(hostile)).toBe(false);
  });

  it('returns false for a revoked Proxy', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(isSimEvent(revoked.proxy)).toBe(false);
  });

  it('reads each field once, so a getter that changes cannot pass a check and fail use', () => {
    let reads = 0;
    const flipping = {
      type: 'RoundPhaseChanged',
      tick: 1,
      get phase(): string {
        reads += 1;
        return reads === 1 ? 'live' : '';
      },
    };
    expect(isSimEvent(flipping)).toBe(true);
    expect(reads).toBe(1);
  });

  it('treats property names of Object.prototype as plain strings, never as event types', () => {
    for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
      expect(isSimEvent({ type: name, tick: 1 })).toBe(false);
      const own = Object.create(null) as Record<string, unknown>;
      own.type = name;
      own.tick = 1;
      expect(isSimEvent(own)).toBe(false);
    }
  });

  it('finishes 100000 guard calls on mixed junk inside the test timeout', () => {
    const junk: unknown[] = [null, 0, 'x', [], {}, { type: 'Footstep' }, VALID_FOOTSTEP];
    let accepted = 0;
    for (let i = 0; i < 100000; i += 1) {
      if (isSimEvent(junk[i % junk.length])) accepted += 1;
    }
    expect(accepted).toBe(Math.floor(100000 / junk.length));
  });
});
