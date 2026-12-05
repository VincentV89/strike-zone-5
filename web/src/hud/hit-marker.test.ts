// Tests of hit-marker.ts (BR-HUD-20 to BR-HUD-26; T-HUD-30 to T-HUD-37, T-HUD-103, T-HUD-104,
// T-HUD-111, T-HUD-115, T-HUD-118, T-HUD-120, T-HUD-125; amendments AM-SDD-HN-2, AM-SDD-HN-3).
// Fixtures live inside this file. Nothing here reads a clock or a random source.

import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../round-engine/index';
import { NO_HIT_MARKER, reduceHitMarker } from './hit-marker';
import type { HitMarkerState } from './hit-marker';

const ZERO = Object.freeze({ x: 0, y: 0, z: 0 });

function shotHit(tick: number, zone: 'head' | 'body', targetId: string): SimEvent {
  return Object.freeze({ type: 'ShotHit', tick, shotId: 1, targetId, zone, damage: 22, absorbed: 0 });
}

function footstep(tick: number): SimEvent {
  return Object.freeze({ type: 'Footstep', tick, entityId: 'bot-01', pos: ZERO });
}

function cast<T>(value: unknown): T {
  return value as T;
}

describe('reduceHitMarker: duration (BR-HUD-20, T-HUD-30, T-HUD-125)', () => {
  it('shows a body hit from its first view tick for 14 view ticks and clears at tick + 15', () => {
    // The event carries the tick passed to the combat step; the first view has tick + 1.
    let state = reduceHitMarker(NO_HIT_MARKER, [shotHit(100, 'body', 'bot-01')], 101);
    let shownTicks = 0;
    for (let tick = 101; tick < 130; tick += 1) {
      state = reduceHitMarker(state, [], tick);
      if (state.kind !== 'none') {
        shownTicks += 1;
        expect(tick).toBeLessThan(115);
      }
    }
    expect(shownTicks).toBe(14);
  });

  it('is still showing at event tick + 14 and gone at event tick + 15', () => {
    const at101 = reduceHitMarker(NO_HIT_MARKER, [shotHit(100, 'body', 'bot-01')], 101);
    expect(at101.kind).toBe('body');
    expect(reduceHitMarker(at101, [], 114).kind).toBe('body');
    expect(reduceHitMarker(at101, [], 115).kind).toBe('none');
  });

  it('is idempotent for the same batch seen twice (a caller bug shows one marker)', () => {
    const batch = [shotHit(100, 'body', 'bot-01')];
    const once = reduceHitMarker(NO_HIT_MARKER, batch, 101);
    const twice = reduceHitMarker(once, batch, 101);
    expect(twice).toEqual(once);
  });

  it('keeps a showing marker while the tick does not advance (pause, BR-HUD-26, T-HUD-37)', () => {
    let state = reduceHitMarker(NO_HIT_MARKER, [shotHit(100, 'head', 'bot-01')], 101);
    for (let i = 0; i < 50; i += 1) {
      state = reduceHitMarker(state, [], 101);
    }
    expect(state.kind).toBe('head');
  });
});

describe('reduceHitMarker: who and where (BR-HUD-21, BR-HUD-22, T-HUD-31, T-HUD-32)', () => {
  it('ignores a hit on the player (RD-21)', () => {
    const state = reduceHitMarker(NO_HIT_MARKER, [shotHit(100, 'head', 'player')], 101);
    expect(state.kind).toBe('none');
  });

  it('maps the head zone to head and the body zone to body', () => {
    expect(reduceHitMarker(NO_HIT_MARKER, [shotHit(100, 'head', 'bot-03')], 101).kind).toBe('head');
    expect(reduceHitMarker(NO_HIT_MARKER, [shotHit(100, 'body', 'bot-03')], 101).kind).toBe('body');
  });

  it('ignores an unknown zone', () => {
    const odd = cast<SimEvent>({ type: 'ShotHit', tick: 100, targetId: 'bot-01', zone: 'leg' });
    expect(reduceHitMarker(NO_HIT_MARKER, [odd], 101).kind).toBe('none');
  });

  it('ignores events of other types', () => {
    expect(reduceHitMarker(NO_HIT_MARKER, [footstep(100)], 101).kind).toBe('none');
  });
});

describe('reduceHitMarker: head is sticky (BR-HUD-23, T-HUD-33, T-HUD-34)', () => {
  it('does not replace an unexpired head marker by a body hit', () => {
    const head = reduceHitMarker(NO_HIT_MARKER, [shotHit(120, 'head', 'bot-01')], 121);
    const after = reduceHitMarker(head, [shotHit(124, 'body', 'bot-01')], 125);
    expect(after.kind).toBe('head');
    expect(after.untilTick).toBe(135);
  });

  it('extends a head marker to the later end by a later head hit', () => {
    const head = reduceHitMarker(NO_HIT_MARKER, [shotHit(120, 'head', 'bot-01')], 121);
    const after = reduceHitMarker(head, [shotHit(130, 'head', 'bot-01')], 131);
    expect(after.kind).toBe('head');
    expect(after.untilTick).toBe(145);
  });

  it('lets head win over body inside one batch, in either order', () => {
    const a = reduceHitMarker(NO_HIT_MARKER, [shotHit(100, 'body', 'b'), shotHit(100, 'head', 'b')], 101);
    const b = reduceHitMarker(NO_HIT_MARKER, [shotHit(100, 'head', 'b'), shotHit(100, 'body', 'b')], 101);
    expect(a.kind).toBe('head');
    expect(b.kind).toBe('head');
  });

  it('shows a body hit again after the head marker has expired', () => {
    const head = reduceHitMarker(NO_HIT_MARKER, [shotHit(100, 'head', 'bot-01')], 101);
    const gone = reduceHitMarker(head, [], 115);
    expect(gone.kind).toBe('none');
    const body = reduceHitMarker(gone, [shotHit(115, 'body', 'bot-01')], 116);
    expect(body.kind).toBe('body');
  });
});

describe('reduceHitMarker: a tick that goes backwards clears (BR-HUD-24, T-HUD-35, T-HUD-115)', () => {
  it('returns none at tick 3 after a head marker at tick 4,999', () => {
    const head = reduceHitMarker(NO_HIT_MARKER, [shotHit(4999, 'head', 'bot-01')], 5000);
    expect(head.kind).toBe('head');
    const restart = reduceHitMarker(head, [], 3);
    expect(restart.kind).toBe('none');
    expect(restart.lastTick).toBe(3);
  });

  it('still reads the events of the batch that arrives with the backwards tick', () => {
    const head = reduceHitMarker(NO_HIT_MARKER, [shotHit(4999, 'head', 'bot-01')], 5000);
    const restart = reduceHitMarker(head, [shotHit(2, 'body', 'bot-01')], 3);
    expect(restart.kind).toBe('body');
  });
});

describe('reduceHitMarker: totality (BR-HUD-25, T-HUD-36, T-HUD-103, T-HUD-109)', () => {
  const HOSTILE_ENTRIES: readonly unknown[] = [
    null,
    undefined,
    0,
    7,
    'ShotHit',
    true,
    10n,
    [],
    [1, 2],
    {},
    { type: 'ShotHit' },
    { type: 'ShotHit', tick: Number.NaN, targetId: 'bot-01', zone: 'head' },
    { type: 'ShotHit', tick: Infinity, targetId: 'bot-01', zone: 'head' },
    { type: 'ShotHit', tick: '100', targetId: 'bot-01', zone: 'head' },
    { type: 'ShotHit', tick: null, targetId: 'bot-01', zone: 'head' },
    { type: 'ShotHit', tick: 100, targetId: 7, zone: 'head' },
    { type: 'ShotHit', tick: 100, targetId: null, zone: 'head' },
    { type: 'ShotHit', tick: 100, targetId: 'bot-01', zone: 'HEAD' },
    { type: 'ShotHit', tick: 100, targetId: 'bot-01', zone: 7 },
    { type: 'ShotHit', tick: 100, targetId: 'bot-01', zone: undefined },
    { type: 'ShotHit', tick: 100, targetId: 'bot-01' },
    { type: 'ShotHit', tick: -5, targetId: 'bot-01', zone: 'head' },
    { type: 'ShotHit', tick: 10, targetId: 'bot-01', zone: 'head' },
    { type: 'shothit', tick: 100, targetId: 'bot-01', zone: 'head' },
    { type: ['ShotHit'], tick: 100, targetId: 'bot-01', zone: 'head' },
  ];

  it('changes nothing for any hostile entry', () => {
    let evaluated = 0;
    for (const entry of HOSTILE_ENTRIES) {
      const state = reduceHitMarker(NO_HIT_MARKER, cast<readonly SimEvent[]>([entry]), 101);
      expect(state.kind).toBe('none');
      evaluated += 1;
    }
    expect(evaluated).toBe(HOSTILE_ENTRIES.length);
    expect(HOSTILE_ENTRIES.length).toBeGreaterThanOrEqual(20);
  });

  it('is not disturbed by hostile entries between real hits', () => {
    const batch = cast<readonly SimEvent[]>([
      null,
      shotHit(100, 'body', 'bot-01'),
      7,
      {},
      shotHit(100, 'head', 'bot-02'),
      'x',
    ]);
    expect(reduceHitMarker(NO_HIT_MARKER, batch, 101).kind).toBe('head');
  });

  it('returns the same state object for a bad nowTick', () => {
    const state = reduceHitMarker(NO_HIT_MARKER, [shotHit(100, 'head', 'bot-01')], 101);
    const bad: readonly unknown[] = [
      Number.NaN,
      Infinity,
      -Infinity,
      -1,
      '101',
      null,
      undefined,
      true,
      [],
      10n,
    ];
    let evaluated = 0;
    for (const nowTick of bad) {
      const events = [shotHit(102, 'body', 'bot-01')];
      expect(reduceHitMarker(state, events, nowTick as number)).toBe(state);
      evaluated += 1;
    }
    expect(evaluated).toBe(bad.length);
  });

  it('accepts tick 0 and returns frozen output', () => {
    const state = reduceHitMarker(NO_HIT_MARKER, [shotHit(0, 'body', 'bot-01')], 0);
    expect(state.kind).toBe('body');
    expect(Object.isFrozen(state)).toBe(true);
    expect(Object.isFrozen(NO_HIT_MARKER)).toBe(true);
  });

  it('throws a TypeError for a missing events array and returns nothing (SDD-HN-5)', () => {
    expect(() => reduceHitMarker(NO_HIT_MARKER, cast<readonly SimEvent[]>(undefined), 101)).toThrow(
      TypeError,
    );
    expect(() => reduceHitMarker(NO_HIT_MARKER, cast<readonly SimEvent[]>(null), 101)).toThrow(TypeError);
  });

  it('does not mutate its arguments', () => {
    const batch = Object.freeze([Object.freeze(shotHit(100, 'head', 'bot-01'))]);
    const before = JSON.stringify(batch);
    reduceHitMarker(NO_HIT_MARKER, batch, 101);
    expect(JSON.stringify(batch)).toBe(before);
  });
});

describe('reduceHitMarker: read once (T-HUD-104)', () => {
  it('reads each used field of an event at most once per call', () => {
    const reads: Record<string, number> = { type: 0, tick: 0, targetId: 0, zone: 0 };
    const event = {
      get type(): string {
        reads.type = (reads.type ?? 0) + 1;
        return 'ShotHit';
      },
      get tick(): number {
        reads.tick = (reads.tick ?? 0) + 1;
        return 100;
      },
      get targetId(): string {
        reads.targetId = (reads.targetId ?? 0) + 1;
        return 'bot-01';
      },
      get zone(): string {
        reads.zone = (reads.zone ?? 0) + 1;
        return 'head';
      },
    };
    const state = reduceHitMarker(NO_HIT_MARKER, cast<readonly SimEvent[]>([event]), 101);
    expect(state.kind).toBe('head');
    expect(reads).toEqual({ type: 1, tick: 1, targetId: 1, zone: 1 });
  });

  it('does not read tick, targetId or zone of an event that is not a ShotHit', () => {
    const reads: Record<string, number> = { tick: 0, targetId: 0, zone: 0 };
    const event = {
      type: 'Footstep',
      get tick(): number {
        reads.tick = (reads.tick ?? 0) + 1;
        return 1;
      },
      get targetId(): string {
        reads.targetId = (reads.targetId ?? 0) + 1;
        return 'x';
      },
      get zone(): string {
        reads.zone = (reads.zone ?? 0) + 1;
        return 'head';
      },
    };
    reduceHitMarker(NO_HIT_MARKER, cast<readonly SimEvent[]>([event]), 101);
    expect(reads).toEqual({ tick: 0, targetId: 0, zone: 0 });
  });
});

describe('reduceHitMarker: reach is clamped (AM-SDD-HN-2, T-HUD-118)', () => {
  it('lets a forged huge tick show for at most 15 ticks', () => {
    for (const forged of [1e308, 1e15, 101 + 1000, Number.MAX_SAFE_INTEGER]) {
      let state = reduceHitMarker(NO_HIT_MARKER, [shotHit(forged, 'head', 'bot-01')], 101);
      let shownTicks = 0;
      for (let tick = 102; tick < 400; tick += 1) {
        state = reduceHitMarker(state, [], tick);
        if (state.kind !== 'none') {
          shownTicks += 1;
        }
      }
      expect(shownTicks).toBeLessThanOrEqual(15);
    }
  });

  it('keeps untilTick - lastTick at or below 15 over a corpus', () => {
    let state: HitMarkerState = NO_HIT_MARKER;
    let seed = 12345;
    let evaluated = 0;
    for (let tick = 1; tick < 2000; tick += 1) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      const forged = seed % 7 === 0 ? seed * 1e6 : tick + (seed % 5) - 2;
      const zone = seed % 3 === 0 ? 'head' : 'body';
      state = reduceHitMarker(state, [shotHit(forged, zone, 'bot-01')], tick);
      expect(state.untilTick - state.lastTick).toBeLessThanOrEqual(15);
      evaluated += 1;
    }
    expect(evaluated).toBe(1999);
  });

  it('behaves exactly as before for an event with a real tick', () => {
    const state = reduceHitMarker(NO_HIT_MARKER, [shotHit(100, 'body', 'bot-01')], 100);
    expect(state.untilTick).toBe(115);
  });
});

describe('reduceHitMarker: event window (AM-SDD-HN-3, T-HUD-111, T-HUD-120)', () => {
  function chronological(count: number): SimEvent[] {
    const out: SimEvent[] = [];
    for (let i = 0; i < count; i += 1) {
      out.push(footstep(i));
    }
    return out;
  }

  it('reads only the newest 4,096 entries', () => {
    const old = shotHit(100, 'head', 'bot-01');
    const fresh = shotHit(100, 'body', 'bot-01');
    const filler = chronological(4095);
    // 4,097 entries: the head hit is the oldest and falls outside the window.
    const batch = [old, ...filler, fresh];
    expect(batch.length).toBe(4097);
    expect(reduceHitMarker(NO_HIT_MARKER, batch, 101).kind).toBe('body');
    // 4,096 entries: the oldest is still read.
    const exact = [old, ...filler.slice(1), fresh];
    expect(exact.length).toBe(4096);
    expect(reduceHitMarker(NO_HIT_MARKER, exact, 101).kind).toBe('head');
  });

  it('gives the same marker for 100,000 entries as for the newest 4,096', () => {
    const big = chronological(100000);
    big[99999] = shotHit(100, 'body', 'bot-01');
    big[3] = shotHit(100, 'head', 'bot-01');
    const tail = big.slice(100000 - 4096);
    expect(reduceHitMarker(NO_HIT_MARKER, big, 101)).toEqual(reduceHitMarker(NO_HIT_MARKER, tail, 101));
  });

  it('returns for a sparse array of length 4,294,967,295 (hang-sensitive, 4,096 reads)', () => {
    const sparse: SimEvent[] = [];
    sparse.length = 4294967295;
    const state = reduceHitMarker(NO_HIT_MARKER, sparse, 101);
    expect(state.kind).toBe('none');
  });

  it('performs at most 4,096 element reads through a counting proxy', () => {
    let elementReads = 0;
    const target: SimEvent[] = chronological(10000);
    const counting = new Proxy(target, {
      get(obj, key, receiver): unknown {
        if (typeof key === 'string' && key !== 'length' && /^[0-9]+$/.test(key)) {
          elementReads += 1;
        }
        return Reflect.get(obj, key, receiver);
      },
    });
    reduceHitMarker(NO_HIT_MARKER, counting, 101);
    expect(elementReads).toBe(4096);
  });
});
