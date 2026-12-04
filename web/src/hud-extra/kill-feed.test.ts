// Kill feed (T-HX-13 to T-HX-19, T-HX-21 to T-HX-27, T-HX-103a, T-HX-104a, T-HX-116, T-HX-129,
// T-HX-138; HX-D7, AM-NFR-HX-4, AM-NFR-HX-5, AM-SDD-HX-1, AM-SDD-HX-2, AM-SDD-HX-8).
// Fixtures live in this file.

import { describe, expect, it } from 'vitest';
import { HUD_EXTRA_CONFIG } from './hud-extra-config';
import { HUD_EXTRA_COPY } from './hud-extra-copy';
import {
  EMPTY_ROW,
  actorRef,
  createKillFeed,
  formatKillRow,
  reduceKillFeed,
} from './kill-feed';
import type { KillFeed } from './kill-feed';

const SAFE = 9007199254740991;

function killed(tick: number, target: string, killer: string, headshot = false): Record<string, unknown> {
  return { type: 'EntityKilled', tick, targetId: target, killerId: killer, headshot };
}

function ids(feed: KillFeed): string[] {
  return feed.entries.map((e) => e.key);
}

describe('createKillFeed', () => {
  it('is an empty frozen state with the counter at 0', () => {
    const feed = createKillFeed();
    expect(feed).toEqual({ entries: [], seen: [], lastTick: 0, droppedEvents: 0 });
    expect(Object.isFrozen(feed)).toBe(true);
    expect(Object.isFrozen(feed.entries)).toBe(true);
    expect(Object.isFrozen(feed.seen)).toBe(true);
    expect(createKillFeed()).not.toBe(feed);
  });
});

describe('reduceKillFeed: each kill once (T-HX-13 to T-HX-15, criterion 2)', () => {
  it('one EntityKilled gives one row with the expected fields', () => {
    const feed = reduceKillFeed(createKillFeed(), [killed(10, 'bot-03', 'player', true)], 10);
    expect(feed.entries).toEqual([
      {
        key: 'bot-03',
        tick: 10,
        killer: { kind: 'player' },
        target: { kind: 'bot', ordinal: 3 },
        headshot: true,
      },
    ]);
    expect(feed.seen).toEqual(['bot-03']);
    expect(feed.lastTick).toBe(10);
    expect(feed.droppedEvents).toBe(0);
  });

  it('the same event twice in one batch is listed once', () => {
    const e = killed(10, 'bot-03', 'player');
    expect(ids(reduceKillFeed(createKillFeed(), [e, e], 10))).toEqual(['bot-03']);
    expect(ids(reduceKillFeed(createKillFeed(), [e, { ...e }], 10))).toEqual(['bot-03']);
  });

  it('the same event in two batches is listed once', () => {
    const e = killed(10, 'bot-03', 'player');
    const first = reduceKillFeed(createKillFeed(), [e], 10);
    const second = reduceKillFeed(first, [e], 11);
    expect(ids(second)).toEqual(['bot-03']);
    expect(second.seen).toEqual(['bot-03']);
  });

  it('headshot is taken from the first occurrence (T-HX-27)', () => {
    const feed = reduceKillFeed(
      createKillFeed(),
      [killed(10, 'bot-03', 'player', true), killed(10, 'bot-03', 'bot-01', false)],
      10,
    );
    expect(feed.entries).toHaveLength(1);
    expect(feed.entries[0]?.headshot).toBe(true);
    expect(feed.entries[0]?.killer).toEqual({ kind: 'player' });
  });

  it('batch order is kept (T-HX-21) and a split batch gives the same rows (T-HX-114)', () => {
    const a = killed(5, 'bot-01', 'player');
    const b = killed(6, 'bot-02', 'player');
    const c = killed(7, 'player', 'bot-04');
    const whole = reduceKillFeed(createKillFeed(), [a, b, c], 8);
    expect(ids(whole)).toEqual(['bot-01', 'bot-02', 'player']);
    for (let split = 0; split <= 3; split += 1) {
      const events = [a, b, c];
      const first = reduceKillFeed(createKillFeed(), events.slice(0, split), 8);
      const second = reduceKillFeed(first, events.slice(split), 8);
      expect(second.entries, 'split ' + split).toEqual(whole.entries);
    }
  });

  it('ignores events of other types and malformed kills without stopping the batch', () => {
    const batch = [
      { type: 'ShotHit', tick: 1, shotId: 1, targetId: 'bot-01' },
      killed(-1, 'bot-02', 'player'),
      killed(1.5, 'bot-02', 'player'),
      killed(1, '', 'player'),
      killed(1, 'bot-02', ''),
      { ...killed(1, 'bot-02', 'player'), headshot: 'yes' },
      null,
      7,
      killed(2, 'bot-05', 'player'),
    ];
    expect(ids(reduceKillFeed(createKillFeed(), batch, 3))).toEqual(['bot-05']);
  });
});

describe('reduceKillFeed: lifetime and rows (T-HX-16 to T-HX-19)', () => {
  it('age 299 is listed and age 300 is gone; with a constant nowTick nothing expires', () => {
    const first = reduceKillFeed(createKillFeed(), [killed(100, 'bot-01', 'player')], 100);
    expect(ids(reduceKillFeed(first, [], 399))).toEqual(['bot-01']);
    expect(ids(reduceKillFeed(first, [], 400))).toEqual([]);
    for (let call = 0; call < 5; call += 1) {
      expect(ids(reduceKillFeed(first, [], 100))).toEqual(['bot-01']);
    }
  });

  it('more than 5 live kills lists the newest 5; older ones stay in seen', () => {
    const batch = Array.from({ length: 7 }, (_, i) => killed(10 + i, 'bot-0' + (i + 1), 'player'));
    const feed = reduceKillFeed(createKillFeed(), batch, 20);
    expect(ids(feed)).toEqual(['bot-03', 'bot-04', 'bot-05', 'bot-06', 'bot-07']);
    expect(feed.seen).toHaveLength(7);
    expect(ids(reduceKillFeed(feed, [batch[0]], 21))).toEqual(ids(feed));
  });

  it('5 rows and 6 rows: both sides of the row cap', () => {
    const make = (n: number): KillFeed =>
      reduceKillFeed(
        createKillFeed(),
        Array.from({ length: n }, (_, i) => killed(1, 'bot-0' + (i + 1), 'player')),
        1,
      );
    expect(make(5).entries).toHaveLength(5);
    expect(make(6).entries).toHaveLength(5);
    expect(make(6).entries[0]?.key).toBe('bot-02');
  });

  it('a lower nowTick clears the feed (a new round)', () => {
    const first = reduceKillFeed(createKillFeed(), [killed(500, 'bot-01', 'player')], 500);
    const rewound = reduceKillFeed(first, [], 10);
    expect(rewound).toEqual({ entries: [], seen: [], lastTick: 10, droppedEvents: 0 });
    const again = reduceKillFeed(first, [killed(5, 'bot-01', 'player')], 10);
    expect(ids(again)).toEqual(['bot-01']);
  });

  it('an event already 300 ticks old on arrival is marked seen and not listed', () => {
    const feed = reduceKillFeed(createKillFeed(), [killed(0, 'bot-01', 'player')], 300);
    expect(feed.entries).toEqual([]);
    expect(feed.seen).toEqual(['bot-01']);
    const fresh = reduceKillFeed(createKillFeed(), [killed(1, 'bot-01', 'player')], 300);
    expect(ids(fresh)).toEqual(['bot-01']);
  });

  it('an event from a future tick is listed and does not expire early', () => {
    const feed = reduceKillFeed(createKillFeed(), [killed(50, 'bot-01', 'player')], 40);
    expect(ids(feed)).toEqual(['bot-01']);
    expect(ids(reduceKillFeed(feed, [], 40))).toEqual(['bot-01']);
  });
});

describe('reduceKillFeed: idempotence and counters (T-HX-20, T-HX-103a, T-HX-104a)', () => {
  it('reducing the same batch twice leaves entries and lastTick as reducing it once', () => {
    const batch = [killed(10, 'bot-01', 'player'), killed(11, 'bot-02', 'bot-03')];
    const once = reduceKillFeed(createKillFeed(), batch, 12);
    const twice = reduceKillFeed(once, batch, 12);
    expect(twice.entries).toEqual(once.entries);
    expect(twice.seen).toEqual(once.seen);
    expect(twice.lastTick).toBe(once.lastTick);
  });

  it('a batch of 4,096 events drops 0, of 4,097 drops 1; a non-array drops 0', () => {
    const filler = { type: 'Footstep' };
    const exact = reduceKillFeed(createKillFeed(), new Array(4096).fill(filler), 1);
    expect(exact.droppedEvents).toBe(0);
    const over = reduceKillFeed(createKillFeed(), new Array(4097).fill(filler), 1);
    expect(over.droppedEvents).toBe(1);
    const notArray = reduceKillFeed(createKillFeed(), { length: 5000 }, 1);
    expect(notArray.droppedEvents).toBe(0);
    expect(notArray.lastTick).toBe(1);
  });

  it('an event beyond the cap is not read', () => {
    const batch: unknown[] = new Array(4096).fill({ type: 'Footstep' });
    batch.push(killed(1, 'bot-01', 'player'));
    expect(ids(reduceKillFeed(createKillFeed(), batch, 1))).toEqual([]);
    batch[4095] = killed(1, 'bot-01', 'player');
    expect(ids(reduceKillFeed(createKillFeed(), batch, 1))).toEqual(['bot-01']);
  });

  it('a counter at the largest safe integer stays there after another drop', () => {
    const full: KillFeed = { entries: [], seen: [], lastTick: 0, droppedEvents: SAFE };
    const after = reduceKillFeed(full, new Array(4097).fill({ type: 'Footstep' }), 1);
    expect(after.droppedEvents).toBe(SAFE);
  });
});

describe('reduceKillFeed: bounded recording (T-HX-25, T-HX-111, T-HX-129; AM-SDD-HX-2)', () => {
  it('4,096 distinct kills give 64 recorded ids, 5 rows and droppedEvents 4,032', () => {
    const batch = Array.from({ length: 4096 }, (_, i) => killed(10, 'k' + i, 'player'));
    const feed = reduceKillFeed(createKillFeed(), batch, 10);
    expect(feed.seen).toHaveLength(64);
    expect(feed.entries).toHaveLength(5);
    expect(feed.droppedEvents).toBe(4032);
    expect(feed.seen[0]).toBe('k0');
    expect(feed.seen[63]).toBe('k63');
  }, 2000);

  it('21 kills in one call record all 21', () => {
    const batch = Array.from({ length: 21 }, (_, i) => killed(10, 'bot-' + String(i + 1).padStart(2, '0'), 'player'));
    const feed = reduceKillFeed(createKillFeed(), batch, 10);
    expect(feed.seen).toHaveLength(21);
    expect(feed.droppedEvents).toBe(0);
  });

  it('seen holds 64 ids, and the 65th drops the oldest (both sides evaluated)', () => {
    const fill = (from: number, to: number): unknown[] =>
      Array.from({ length: to - from }, (_, i) => killed(1, 'k' + (from + i), 'player'));
    const full = reduceKillFeed(createKillFeed(), fill(0, 64), 1);
    expect(full.seen).toHaveLength(64);
    expect(full.seen[0]).toBe('k0');
    const next = reduceKillFeed(full, fill(64, 65), 1);
    expect(next.seen).toHaveLength(64);
    expect(next.seen[0]).toBe('k1');
    expect(next.seen[63]).toBe('k64');
    // k0 was forgotten, so a repeat of it is listed again: the memory is bounded by design.
    expect(ids(reduceKillFeed(next, fill(0, 1), 1))).toContain('k0');
  });

  it('a state with 64 ids and a batch of 64 new kills keeps the newest 64', () => {
    const fill = (from: number, to: number): unknown[] =>
      Array.from({ length: to - from }, (_, i) => killed(1, 'k' + (from + i), 'player'));
    const full = reduceKillFeed(createKillFeed(), fill(0, 64), 1);
    const next = reduceKillFeed(full, fill(64, 128), 1);
    expect(next.seen).toHaveLength(64);
    expect(next.seen[0]).toBe('k64');
    expect(next.droppedEvents).toBe(0);
  });
});

describe('reduceKillFeed: arguments (T-HX-24, T-HX-26)', () => {
  it('a bad nowTick returns a rebuilt copy of the state and processes no event', () => {
    const base = reduceKillFeed(createKillFeed(), [killed(5, 'bot-01', 'player')], 5);
    for (const bad of [-1, 1.5, NaN, 2 ** 53, '5', 5n, null, undefined]) {
      const out = reduceKillFeed(base, [killed(5, 'bot-02', 'player')], bad);
      expect(out, String(bad)).toEqual(base);
      expect(out).not.toBe(base);
      expect(out.entries).not.toBe(base.entries);
    }
  });

  it('events that are not an array leave the feed unchanged', () => {
    const base = reduceKillFeed(createKillFeed(), [killed(5, 'bot-01', 'player')], 5);
    for (const bad of [undefined, null, 5, 'abc', {}, { length: 2, 0: killed(5, 'bot-02', 'player') }]) {
      expect(reduceKillFeed(base, bad, 6).entries, String(bad)).toEqual(base.entries);
    }
  });

  it('totality corpus for every argument position: nothing throws and the result is a state', () => {
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    const throwing = Object.defineProperty({}, 'type', {
      get(): never {
        throw new Error('hostile');
      },
    });
    const corpus: unknown[] = [
      undefined,
      null,
      0,
      NaN,
      'x',
      true,
      10n,
      Symbol('s'),
      [],
      {},
      () => 1,
      revoked.proxy,
      throwing,
      Object.create(null),
      Object.freeze({ entries: 1, seen: 2, lastTick: 3 }),
    ];
    for (const a of corpus) {
      for (const b of corpus) {
        for (const c of [5, ...corpus]) {
          const out = reduceKillFeed(a, b, c);
          expect(Object.isFrozen(out)).toBe(true);
          expect(Number.isSafeInteger(out.lastTick)).toBe(true);
        }
      }
    }
  });
});

describe('reduceKillFeed: state re-validation (T-HX-127; GT-HX-5, AM-SDD-HX-1)', () => {
  const good = (): KillFeed =>
    reduceKillFeed(createKillFeed(), [killed(5, 'bot-01', 'player', true)], 5);

  it('a good state comes back as a deep-equal copy that shares nothing with the input', () => {
    const state = good();
    const out = reduceKillFeed(state, [], 5);
    expect(out).toEqual(state);
    expect(out).not.toBe(state);
    expect(out.entries).not.toBe(state.entries);
    expect(out.seen).not.toBe(state.seen);
    expect(out.entries[0]).not.toBe(state.entries[0]);
  });

  it('every bad state gives the fresh state and no throw', () => {
    const state = good();
    const entry = state.entries[0];
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    const bad: unknown[] = [
      { ...state, entries: 'x' },
      { ...state, entries: [{ ...entry, key: '' }] },
      { ...state, entries: [{ ...entry, tick: -1 }] },
      { ...state, entries: [{ ...entry, headshot: 'y' }] },
      { ...state, entries: [{ ...entry, killer: { kind: 'bot', ordinal: 1e9 } }] },
      { ...state, entries: [{ ...entry, killer: { kind: 'ghost' } }] },
      { ...state, entries: [{ ...entry, target: null }] },
      { ...state, entries: new Array(6).fill(entry) },
      { ...state, seen: [5] },
      { ...state, seen: new Array(65).fill('a') },
      { ...state, seen: revoked.proxy },
      { ...state, lastTick: -1 },
      { ...state, lastTick: 1.5 },
      { ...state, droppedEvents: -1 },
      { ...state, droppedEvents: undefined },
      Object.defineProperty({ ...state }, 'lastTick', {
        get(): never {
          throw new Error('hostile');
        },
      }),
    ];
    for (const value of bad) {
      const out = reduceKillFeed(value, [killed(6, 'bot-02', 'player')], 6);
      expect(ids(out)).toEqual(['bot-02']);
      expect(out.seen).toEqual(['bot-02']);
      expect(out.droppedEvents).toBe(0);
    }
  });

  it('lying lists in the state: a proxy with a length of 1e9 is rejected without reading elements', () => {
    let reads = 0;
    const lying = new Proxy([], {
      get: (t, k, r) => {
        if (k === 'length') return 1e9;
        reads += 1;
        return Reflect.get(t, k, r);
      },
    });
    const out = reduceKillFeed({ ...good(), entries: lying }, [], 6);
    expect(out.entries).toEqual([]);
    expect(reads).toBe(0);
  });
});

describe('inputs are never mutated and never kept (T-HX-110, T-HX-128)', () => {
  it('frozen inputs and write-trap proxies see no write, and no result shares an input array', () => {
    let writes = 0;
    const trap = <T extends object>(target: T): T =>
      new Proxy(target, {
        set(): boolean {
          writes += 1;
          return false;
        },
        defineProperty(): boolean {
          writes += 1;
          return false;
        },
        deleteProperty(): boolean {
          writes += 1;
          return false;
        },
      });
    const state = reduceKillFeed(createKillFeed(), [killed(5, 'bot-01', 'player')], 5);
    const events = [trap(killed(6, 'bot-02', 'bot-03'))];
    const proxied = trap({ ...state, entries: trap([...state.entries]), seen: trap([...state.seen]) });
    const out = reduceKillFeed(proxied, trap(events), 6);
    expect(writes).toBe(0);
    expect(ids(out)).toEqual(['bot-01', 'bot-02']);
    expect(out.entries).not.toBe(state.entries);
    expect(out.seen).not.toBe(state.seen);
  });

  it('mutating an event after the call does not change the stored state', () => {
    const event = killed(5, 'bot-01', 'player');
    const out = reduceKillFeed(createKillFeed(), [event], 5);
    event.targetId = 'bot-99';
    event.headshot = true;
    expect(out.entries[0]?.key).toBe('bot-01');
    expect(out.entries[0]?.headshot).toBe(false);
  });

  it('results are frozen to the documented depth', () => {
    const out = reduceKillFeed(createKillFeed(), [killed(5, 'bot-01', 'bot-02')], 5);
    expect(Object.isFrozen(out)).toBe(true);
    expect(Object.isFrozen(out.entries)).toBe(true);
    expect(Object.isFrozen(out.seen)).toBe(true);
    expect(Object.isFrozen(out.entries[0])).toBe(true);
    expect(Object.isFrozen(out.entries[0]?.killer)).toBe(true);
  });
});

describe('actorRef (T-HX-22)', () => {
  it('maps player, bot ordinals and everything else', () => {
    expect(actorRef('player')).toEqual({ kind: 'player' });
    expect(actorRef('bot-07')).toEqual({ kind: 'bot', ordinal: 7 });
    expect(actorRef('bot-7')).toEqual({ kind: 'bot', ordinal: 7 });
    expect(actorRef('bot-007')).toEqual({ kind: 'bot', ordinal: 7 });
    expect(actorRef('bot-999')).toEqual({ kind: 'bot', ordinal: 999 });
    for (const id of ['bot-1234', 'BOT-07', 'bot-', 'bot-0x', 'bot-1 ', 'bot', 'Player', '', 'x'.repeat(70), 'bot-٣']) {
      expect(actorRef(id), id).toEqual({ kind: 'other' });
    }
  });
});

describe('formatKillRow (T-HX-23, T-HX-116, T-HX-138; AM-SDD-HX-8)', () => {
  const entryOf = (killer: string, target: string, headshot: boolean): unknown =>
    reduceKillFeed(createKillFeed(), [killed(1, target, killer, headshot)], 1).entries[0];

  it('builds the text from the copy words and flags the player', () => {
    expect(formatKillRow(entryOf('player', 'bot-03', false), HUD_EXTRA_COPY)).toEqual({
      key: 'bot-03',
      text: 'You eliminated Bot 03',
      headshot: false,
      involvesPlayer: true,
    });
    expect(formatKillRow(entryOf('player', 'bot-12', true), HUD_EXTRA_COPY).text).toBe(
      'You eliminated Bot 12 (Headshot)',
    );
    expect(formatKillRow(entryOf('bot-04', 'player', false), HUD_EXTRA_COPY)).toEqual({
      key: 'player',
      text: 'Bot 04 eliminated You',
      headshot: false,
      involvesPlayer: true,
    });
    const between = formatKillRow(entryOf('bot-01', 'bot-100', false), HUD_EXTRA_COPY);
    expect(between.text).toBe('Bot 01 eliminated Bot 100');
    expect(between.involvesPlayer).toBe(false);
  });

  it('an unknown id is shown as Enemy and never echoed', () => {
    const ids = ['<script>', 'x'.repeat(64), 'a\u202eb', 'a\u0000b', 'bot-', 'bot-1234', 'BOT-07'];
    for (const id of ids) {
      const row = formatKillRow(entryOf(id, 'bot-01', false), HUD_EXTRA_COPY);
      expect(row.text, id).toBe('Enemy eliminated Bot 01');
      expect(row.text).not.toContain(id);
    }
    const long = formatKillRow(entryOf('player', 'x'.repeat(70), false), HUD_EXTRA_COPY);
    expect(long).toBe(EMPTY_ROW);
  });

  it('an unusable entry gives the shared empty row', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const good = entryOf('player', 'bot-01', false) as Record<string, unknown>;
    const corpus: unknown[] = [
      undefined,
      null,
      5,
      'row',
      {},
      [],
      revoked.proxy,
      { ...good, key: '' },
      { ...good, tick: -1 },
      { ...good, killer: { kind: 'bot', ordinal: 1000 } },
      { ...good, headshot: 1 },
    ];
    for (const entry of corpus) expect(formatKillRow(entry, HUD_EXTRA_COPY)).toBe(EMPTY_ROW);
    expect(EMPTY_ROW).toEqual({ key: '', text: '', headshot: false, involvesPlayer: false });
    expect(Object.isFrozen(EMPTY_ROW)).toBe(true);
  });

  it('uses the default word for a copy word that is unusable: 0, 33 and 1,000 units, wrong types', () => {
    const entry = entryOf('player', 'bot-02', true);
    const words = ['', 'x'.repeat(33), 'x'.repeat(1000), 5, null, undefined, {}, 10n];
    for (const word of words) {
      const copy = { you: word, bot: word, enemy: word, eliminated: word, headshot: word };
      expect(formatKillRow(entry, copy).text).toBe('You eliminated Bot 02 (Headshot)');
    }
    const ok = { you: 'x'.repeat(32), bot: 'B', eliminated: 'beat', headshot: 'HS' };
    expect(formatKillRow(entry, ok).text).toBe('x'.repeat(32) + ' beat B 02 (HS)');
    for (const copy of [undefined, null, 5, 'copy', [], Object.create(null)]) {
      expect(formatKillRow(entry, copy).text).toBe('You eliminated Bot 02 (Headshot)');
    }
  });

  it('a copy with throwing getters falls back to the defaults', () => {
    const copy = {};
    for (const name of ['you', 'bot', 'enemy', 'eliminated', 'headshot']) {
      Object.defineProperty(copy, name, {
        get(): never {
          throw new Error('hostile');
        },
      });
    }
    expect(formatKillRow(entryOf('player', 'bot-02', false), copy).text).toBe('You eliminated Bot 02');
  });

  it('a 70-unit id never appears in any text', () => {
    const long = 'k'.repeat(70);
    const feed = reduceKillFeed(createKillFeed(), [killed(1, 'bot-01', long)], 1);
    expect(feed.entries).toEqual([]);
    expect(HUD_EXTRA_CONFIG.MAX_ID_LENGTH).toBe(64);
  });
});
