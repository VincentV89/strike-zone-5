// Adversarial and argument-table tests over the public functions (T-HX-107, T-HX-108, T-HX-110,
// T-HX-111, T-HX-115, T-HX-121, T-HX-125, T-HX-127, T-HX-128, T-HX-133, T-HX-134; SEC-HX-03 to
// SEC-HX-06, SEC-HX-15; gates GT-HX-1 to GT-HX-8). Hostile fixtures use the `proxy` member of
// Proxy.revocable, never the wrapper object. Fixtures live in this file.

import { describe, expect, it, vi } from 'vitest';
import {
  HUD_EXTRA_COPY,
  createIndicatorState,
  createKillFeed,
  damageIndicators,
  formatKillRow,
  isHudExtraVisible,
  projectIndicators,
  reduceIndicators,
  reduceKillFeed,
  selectRadarModel,
} from './index';

function revoked(): object {
  const pair = Proxy.revocable({}, {});
  pair.revoke();
  return pair.proxy;
}

function revokedList(): unknown[] {
  const pair = Proxy.revocable([], {});
  pair.revoke();
  return pair.proxy;
}

function throwingOn(names: readonly string[], base: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const name of names) {
    Object.defineProperty(out, name, {
      enumerable: true,
      get(): never {
        throw new Error('hostile read of ' + name);
      },
    });
  }
  return out;
}

const GOOD_VIEW = Object.freeze({
  tick: 100,
  phase: 'Combat',
  player: { id: 'player', pos: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: -1 } },
  bots: [{ id: 'bot-01', alive: true, pos: { x: 3, y: 0, z: -3 } }],
});

const GOOD_EVENTS = Object.freeze([
  { type: 'ShotFired', tick: 100, shotId: 1, shooterId: 'bot-01', origin: { x: 3, y: 1, z: -3 } },
  { type: 'ShotHit', tick: 100, shotId: 1, targetId: 'player', zone: 'body', damage: 20, absorbed: 0 },
  { type: 'EntityKilled', tick: 100, targetId: 'bot-02', killerId: 'player', headshot: false },
]);

/** Hostile and odd values for every argument position. */
function corpus(): unknown[] {
  return [
    undefined,
    null,
    0,
    -1,
    1.5,
    NaN,
    Infinity,
    -Infinity,
    2 ** 53,
    '',
    'x',
    '5',
    true,
    false,
    5n,
    Symbol('s'),
    [],
    [1, 2, 3],
    {},
    { length: 3 },
    () => 1,
    revoked(),
    revokedList(),
    Object.create(null),
    throwingOn(['tick', 'phase', 'player', 'bots', 'type', 'entries', 'active', 'lastTick'], {}),
    Object.freeze({}),
    Object.seal({ tick: 1 }),
    new Proxy([], { get: () => 1e9 }),
    new Array(5),
  ];
}

describe('hostile corpus over every exported function (T-HX-108, SEC-HX-03)', () => {
  it('no function throws for any value in any argument position, and each gives a documented empty or unchanged result', () => {
    let calls = 0;
    const values = corpus();
    for (const a of values) {
      expect(() => isHudExtraVisible(a)).not.toThrow();
      expect(() => selectRadarModel(a)).not.toThrow();
      expect(() => formatKillRow(a, HUD_EXTRA_COPY)).not.toThrow();
      expect(() => formatKillRow(createKillFeed().entries[0], a)).not.toThrow();
      calls += 4;
      for (const b of values) {
        expect(() => damageIndicators(a, b)).not.toThrow();
        expect(() => reduceKillFeed(createKillFeed(), a, b)).not.toThrow();
        expect(() => reduceKillFeed(a, GOOD_EVENTS, b)).not.toThrow();
        expect(() => reduceIndicators(createIndicatorState(), a, b)).not.toThrow();
        expect(() => reduceIndicators(a, GOOD_VIEW, b)).not.toThrow();
        expect(() => reduceIndicators(a, b, GOOD_EVENTS)).not.toThrow();
        expect(() => projectIndicators(a, b, true)).not.toThrow();
        expect(() => projectIndicators(createIndicatorState(), a, b)).not.toThrow();
        calls += 8;
      }
    }
    expect(calls).toBeGreaterThan(3000);
  });

  it('the results for the corpus are the documented ones', () => {
    for (const v of corpus()) {
      const radar = selectRadarModel(v);
      expect(radar.visible).toBe(false);
      expect(radar.blips).toEqual([]);
      expect(damageIndicators(v, GOOD_EVENTS)).toEqual([]);
      expect(projectIndicators(createIndicatorState(), v, false)).toEqual([]);
      expect(isHudExtraVisible(v)).toBe(false);
      expect(formatKillRow(v, undefined)).toEqual({ key: '', text: '', headshot: false, involvesPlayer: false });
    }
  });
});

describe('read-once (T-HX-107, SEC-HX-04)', () => {
  function counting(): { view: Record<string, unknown>; events: unknown[]; counts: Record<string, number> } {
    const counts: Record<string, number> = {};
    const count = (name: string): void => {
      counts[name] = (counts[name] ?? 0) + 1;
    };
    const wrap = (name: string, value: unknown): PropertyDescriptor => ({
      enumerable: true,
      get(): unknown {
        count(name);
        return value;
      },
    });
    const pos = Object.defineProperties({}, { x: wrap('pos.x', 0), z: wrap('pos.z', 0), y: wrap('pos.y', 0) });
    const dir = Object.defineProperties({}, { x: wrap('dir.x', 0), z: wrap('dir.z', -1), y: wrap('dir.y', 0) });
    const player = Object.defineProperties({}, { pos: wrap('player.pos', pos), dir: wrap('player.dir', dir) });
    const botPos = Object.defineProperties({}, { x: wrap('bot.pos.x', 3), z: wrap('bot.pos.z', -3) });
    const bot = Object.defineProperties(
      {},
      {
        id: wrap('bot.id', 'bot-01'),
        alive: wrap('bot.alive', true),
        pos: wrap('bot.pos', botPos),
      },
    );
    const view = Object.defineProperties(
      {},
      {
        tick: wrap('view.tick', 100),
        phase: wrap('view.phase', 'Combat'),
        player: wrap('view.player', player),
        bots: wrap('view.bots', [bot]),
      },
    );
    const origin = Object.defineProperties({}, { x: wrap('origin.x', 3), z: wrap('origin.z', -3) });
    const fired = Object.defineProperties(
      {},
      {
        type: wrap('fired.type', 'ShotFired'),
        shotId: wrap('fired.shotId', 1),
        shooterId: wrap('fired.shooterId', 'bot-01'),
        origin: wrap('fired.origin', origin),
      },
    );
    const hit = Object.defineProperties(
      {},
      {
        type: wrap('hit.type', 'ShotHit'),
        tick: wrap('hit.tick', 100),
        shotId: wrap('hit.shotId', 1),
        targetId: wrap('hit.targetId', 'player'),
      },
    );
    const kill = Object.defineProperties(
      {},
      {
        type: wrap('kill.type', 'EntityKilled'),
        tick: wrap('kill.tick', 100),
        targetId: wrap('kill.targetId', 'bot-02'),
        killerId: wrap('kill.killerId', 'player'),
        headshot: wrap('kill.headshot', false),
      },
    );
    return { view: view as Record<string, unknown>, events: [fired, hit, kill], counts };
  }

  it('every field of the view, a bot and an event is read at most once per call', () => {
    const calls: [string, (v: Record<string, unknown>, e: unknown[]) => void][] = [
      ['isHudExtraVisible', (v) => isHudExtraVisible(v)],
      ['selectRadarModel', (v) => selectRadarModel(v)],
      ['damageIndicators', (v, e) => damageIndicators(v, e)],
      ['reduceIndicators', (v, e) => reduceIndicators(createIndicatorState(), v, e)],
      ['projectIndicators', (v) => projectIndicators(createIndicatorState(), v, false)],
      ['reduceKillFeed', (_v, e) => reduceKillFeed(createKillFeed(), e, 100)],
    ];
    for (const [name, run] of calls) {
      const fixture = counting();
      run(fixture.view, fixture.events);
      for (const [field, n] of Object.entries(fixture.counts)) {
        expect(n, name + ' read ' + field).toBeLessThanOrEqual(1);
      }
    }
  });

  it('a field that flips on a second read changes nothing', () => {
    let reads = 0;
    const flipping = {
      get type(): string {
        reads += 1;
        return reads === 1 ? 'EntityKilled' : 'ShotHit';
      },
      tick: 5,
      targetId: 'bot-01',
      killerId: 'player',
      headshot: false,
    };
    const feed = reduceKillFeed(createKillFeed(), [flipping], 5);
    expect(feed.entries.map((e) => e.key)).toEqual(['bot-01']);
    expect(reads).toBe(1);
  });
});

describe('per-event isolation (T-HX-133, GT-HX-4)', () => {
  it('a batch of three where the middle event throws on type: the neighbours are processed', () => {
    const killedEvent = (id: string): unknown => ({
      type: 'EntityKilled',
      tick: 5,
      targetId: id,
      killerId: 'player',
      headshot: false,
    });
    const bad = throwingOn(['type'], { tick: 5 });
    const feed = reduceKillFeed(createKillFeed(), [killedEvent('bot-01'), bad, killedEvent('bot-03')], 5);
    expect(feed.entries.map((e) => e.key)).toEqual(['bot-01', 'bot-03']);
    const shot = (id: number): unknown[] => [
      { type: 'ShotFired', shotId: id, shooterId: 'bot-0' + id, origin: { x: 5, z: 0 } },
      { type: 'ShotHit', tick: 100, shotId: id, targetId: 'player' },
    ];
    const state = reduceIndicators(createIndicatorState(), GOOD_VIEW, [...shot(1), bad, ...shot(2)]);
    expect(state.active.map((a) => a.key)).toEqual(['bot-01', 'bot-02']);
  });
});

describe('scalar arguments (T-HX-134, GT-HX-6, AM-SDD-HX-9)', () => {
  it('nowTick of -1, 1.5, NaN, 2^53, a string, a bigint and null leaves the feed unchanged', () => {
    const base = reduceKillFeed(createKillFeed(), [GOOD_EVENTS[2]], 100);
    for (const bad of [-1, 1.5, NaN, 2 ** 53, '5', 5n, null, undefined]) {
      const out = reduceKillFeed(base, [{ ...(GOOD_EVENTS[2] as object), targetId: 'bot-09' }], bad);
      expect(out.entries, String(bad)).toEqual(base.entries);
      expect(out.seen, String(bad)).toEqual(base.seen);
    }
  });

  it('only an exact false for reducedMotion allows the fade', () => {
    const state = reduceIndicators(createIndicatorState(), GOOD_VIEW, GOOD_EVENTS);
    expect(state.active).toHaveLength(1);
    const late = { ...GOOD_VIEW, tick: 100 + 75 };
    expect(projectIndicators(state, late, false)[0]?.opacity).toBe(0.5);
    for (const value of [true, 0, 1, 'false', undefined, null, {}, NaN, '']) {
      expect(projectIndicators(state, late, value)[0]?.opacity, String(value)).toBe(1);
    }
  });
});

describe('state re-validation for indicators (T-HX-127, GT-HX-5)', () => {
  const good = (): ReturnType<typeof reduceIndicators> =>
    reduceIndicators(createIndicatorState(), GOOD_VIEW, GOOD_EVENTS);

  it('a good state comes back as a deep-equal copy that shares nothing with the input', () => {
    const state = good();
    const out = reduceIndicators(state, GOOD_VIEW, []);
    expect(out).toEqual(state);
    expect(out).not.toBe(state);
    expect(out.active).not.toBe(state.active);
    expect(out.active[0]).not.toBe(state.active[0]);
  });

  it('every bad state gives the fresh state and no throw', () => {
    const state = good();
    const entry = state.active[0];
    const bad: unknown[] = [
      { ...state, active: 'x' },
      { ...state, active: [{ ...entry, key: '' }] },
      { ...state, active: [{ ...entry, tick: -1 }] },
      { ...state, active: [{ ...entry, sourceX: NaN }] },
      { ...state, active: [{ ...entry, bearingDeg: -180 }] },
      { ...state, active: [{ ...entry, bearingDeg: 180.5 }] },
      { ...state, active: new Array(5).fill(entry) },
      { ...state, active: revokedList() },
      { ...state, lastTick: -1 },
      { ...state, lastTick: 1.5 },
      { ...state, unattributed: -1 },
      { ...state, unattributed: undefined },
      { ...state, droppedEvents: NaN },
      Object.create(state),
    ];
    for (const [i, value] of bad.entries()) {
      const out = reduceIndicators(value, GOOD_VIEW, []);
      if (i === bad.length - 1) {
        // An object that has a good state as its prototype is read through the chain (RR-HXD-4).
        expect(out.active, 'inherited').toEqual(state.active);
      } else {
        expect(out, 'case ' + i).toEqual({ active: [], lastTick: 100, unattributed: 0, droppedEvents: 0 });
      }
    }
  });

  it('a state with 4 entries is accepted and one with 5 is rejected', () => {
    const entry = good().active[0];
    const four = { active: new Array(4).fill(entry), lastTick: 100, unattributed: 0, droppedEvents: 0 };
    const five = { ...four, active: new Array(5).fill(entry) };
    expect(reduceIndicators(four, GOOD_VIEW, []).active).toHaveLength(4);
    expect(reduceIndicators(five, GOOD_VIEW, []).active).toHaveLength(0);
  });
});

describe('no mutation and no sharing (T-HX-110, T-HX-128, SEC-HX-04)', () => {
  it('write-trap proxies see no write and no result array is an input array', () => {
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
    const events = trap(GOOD_EVENTS.map((e) => trap({ ...e })));
    const view = trap({ ...GOOD_VIEW, bots: trap([...GOOD_VIEW.bots]) });
    const state = reduceIndicators(createIndicatorState(), GOOD_VIEW, GOOD_EVENTS);
    const feed = reduceKillFeed(createKillFeed(), GOOD_EVENTS, 100);
    selectRadarModel(view);
    damageIndicators(view, events);
    const outState = reduceIndicators(trap(state), view, events);
    const outFeed = reduceKillFeed(trap(feed), events, 100);
    projectIndicators(trap(state), view, false);
    formatKillRow(trap(feed.entries[0] ?? {}), trap({ ...HUD_EXTRA_COPY }));
    expect(writes).toBe(0);
    expect(outState.active).not.toBe(state.active);
    expect(outFeed.entries).not.toBe(feed.entries);
    expect(outFeed.seen).not.toBe(feed.seen);
  });

  it('deep-frozen inputs work', () => {
    const deep = (value: unknown): unknown => {
      if (typeof value === 'object' && value !== null) {
        for (const v of Object.values(value)) deep(v);
        Object.freeze(value);
      }
      return value;
    };
    const events = deep(structuredClone([...GOOD_EVENTS])) as unknown[];
    const view = deep(structuredClone({ ...GOOD_VIEW })) as Record<string, unknown>;
    expect(reduceKillFeed(createKillFeed(), events, 100).entries).toHaveLength(1);
    expect(reduceIndicators(createIndicatorState(), view, events).active).toHaveLength(1);
    expect(selectRadarModel(view).blips).toHaveLength(1);
  });

  it('the only values returned by reference are module constants', () => {
    const a = selectRadarModel(null);
    const b = selectRadarModel({ ...GOOD_VIEW, phase: 'Ended' });
    expect(a).toBe(b);
    expect(damageIndicators(null, [])).toBe(damageIndicators(undefined, []));
    expect(createKillFeed().entries).toBe(createKillFeed().entries);
    expect(createKillFeed()).not.toBe(createKillFeed());
  });
});

describe('cap matrix (T-HX-111, SEC-HX-06): both sides of every cap are evaluated', () => {
  const killedBatch = (n: number): unknown[] =>
    Array.from({ length: n }, (_, i) => ({
      type: 'EntityKilled',
      tick: 1,
      targetId: 'k' + i,
      killerId: 'player',
      headshot: false,
    }));

  it('events 4,095, 4,096, 4,097', () => {
    const filler = (n: number): unknown[] => new Array(n).fill({ type: 'Footstep' });
    expect(reduceKillFeed(createKillFeed(), filler(4095), 1).droppedEvents).toBe(0);
    expect(reduceKillFeed(createKillFeed(), filler(4096), 1).droppedEvents).toBe(0);
    expect(reduceKillFeed(createKillFeed(), filler(4097), 1).droppedEvents).toBe(1);
    expect(reduceIndicators(createIndicatorState(), GOOD_VIEW, filler(4097)).droppedEvents).toBe(1);
  });

  it('feed rows 5 and 6, seen ids 64 and 65', () => {
    expect(reduceKillFeed(createKillFeed(), killedBatch(5), 1).entries).toHaveLength(5);
    expect(reduceKillFeed(createKillFeed(), killedBatch(6), 1).entries).toHaveLength(5);
    expect(reduceKillFeed(createKillFeed(), killedBatch(64), 1).seen).toHaveLength(64);
    const sixtyFive = reduceKillFeed(reduceKillFeed(createKillFeed(), killedBatch(64), 1), killedBatch(65).slice(64), 1);
    expect(sixtyFive.seen).toHaveLength(64);
    expect(sixtyFive.seen[0]).toBe('k1');
  });

  it('attackers 4, 5, 6: the newest are kept', () => {
    const shots = (n: number): unknown[] => {
      const out: unknown[] = [];
      for (let i = 1; i <= n; i += 1) {
        out.push({ type: 'ShotFired', shotId: i, shooterId: 'bot-0' + i, origin: { x: 5, z: 0 } });
        out.push({ type: 'ShotHit', tick: 100, shotId: i, targetId: 'player' });
      }
      return out;
    };
    const keysOf = (n: number): string[] =>
      reduceIndicators(createIndicatorState(), GOOD_VIEW, shots(n)).active.map((a) => a.key);
    expect(keysOf(4)).toEqual(['bot-01', 'bot-02', 'bot-03', 'bot-04']);
    expect(keysOf(5)).toEqual(['bot-02', 'bot-03', 'bot-04', 'bot-05']);
    expect(keysOf(6)).toEqual(['bot-03', 'bot-04', 'bot-05', 'bot-06']);
  });
});

describe('phases (T-HX-115)', () => {
  it('the reducers update state in every phase while the extras are not visible', () => {
    for (const phase of ['Countdown', 'AwaitingLock', 'Ended']) {
      const view = { ...GOOD_VIEW, phase };
      expect(isHudExtraVisible(view), phase).toBe(false);
      expect(selectRadarModel(view).visible).toBe(false);
      expect(reduceIndicators(createIndicatorState(), view, GOOD_EVENTS).active, phase).toHaveLength(1);
      expect(projectIndicators(reduceIndicators(createIndicatorState(), view, GOOD_EVENTS), view, false)).toEqual([]);
    }
    expect(reduceKillFeed(createKillFeed(), GOOD_EVENTS, 100).entries).toHaveLength(1);
  });
});

describe('determinism and purity (T-HX-121, SEC-HX-01, SEC-HX-15)', () => {
  it('equal inputs give deep-equal outputs', () => {
    const run = (): unknown => {
      const feed = reduceKillFeed(createKillFeed(), GOOD_EVENTS, 100);
      const state = reduceIndicators(createIndicatorState(), GOOD_VIEW, GOOD_EVENTS);
      return [
        selectRadarModel(GOOD_VIEW),
        feed,
        state,
        projectIndicators(state, GOOD_VIEW, false),
        formatKillRow(feed.entries[0], HUD_EXTRA_COPY),
        damageIndicators(GOOD_VIEW, GOOD_EVENTS),
      ];
    };
    expect(run()).toEqual(run());
  });

  it('nothing reads the clock or the random source', () => {
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('clock');
    });
    const timer = vi.spyOn(performance, 'now').mockImplementation(() => {
      throw new Error('timer');
    });
    const dice = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('dice');
    });
    try {
      const feed = reduceKillFeed(createKillFeed(), GOOD_EVENTS, 100);
      const state = reduceIndicators(createIndicatorState(), GOOD_VIEW, GOOD_EVENTS);
      expect(selectRadarModel(GOOD_VIEW).blips).toHaveLength(1);
      expect(projectIndicators(state, GOOD_VIEW, false)).toHaveLength(1);
      expect(formatKillRow(feed.entries[0], HUD_EXTRA_COPY).text).toBe('You eliminated Bot 02');
      expect(clock).not.toHaveBeenCalled();
      expect(timer).not.toHaveBeenCalled();
      expect(dice).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
      timer.mockRestore();
      dice.mockRestore();
    }
  });
});

describe('argument table, one assertion per cell (T-HX-125; security-design-hud-extra 5.3)', () => {
  interface Cell {
    readonly name: string;
    readonly check: () => boolean;
  }

  const base = reduceKillFeed(createKillFeed(), [GOOD_EVENTS[2]], 100);
  const baseState = reduceIndicators(createIndicatorState(), GOOD_VIEW, GOOD_EVENTS);
  const fresh = createKillFeed();
  const freshState = createIndicatorState();
  const cells: Cell[] = [
    { name: 'isHudExtraVisible: usable Combat view', check: () => isHudExtraVisible(GOOD_VIEW) },
    { name: 'isHudExtraVisible: usable non-Combat view', check: () => !isHudExtraVisible({ ...GOOD_VIEW, phase: 'Ended' }) },
    { name: 'isHudExtraVisible: unusable view', check: () => !isHudExtraVisible(7) },
    { name: 'selectRadarModel: usable view', check: () => selectRadarModel(GOOD_VIEW).visible },
    { name: 'selectRadarModel: outside the domain', check: () => !selectRadarModel(undefined).visible },
    { name: 'createKillFeed: fresh empty state', check: () => createKillFeed().entries.length === 0 },
    { name: 'createIndicatorState: fresh empty state', check: () => createIndicatorState().active.length === 0 },
    {
      name: 'reduceKillFeed feed: bad state is replaced by the fresh state',
      check: () => reduceKillFeed({ nonsense: true }, [], 5).lastTick === 5 && reduceKillFeed(7, [], 5).seen.length === 0,
    },
    {
      name: 'reduceKillFeed feed: good state is rebuilt',
      check: () => reduceKillFeed(base, [], 100).entries.length === 1,
    },
    {
      name: 'reduceKillFeed events: non-array processes nothing',
      check: () => reduceKillFeed(fresh, { 0: GOOD_EVENTS[2], length: 1 }, 5).entries.length === 0,
    },
    {
      name: 'reduceKillFeed events: array within the cap is processed',
      check: () => reduceKillFeed(fresh, [GOOD_EVENTS[2]], 100).entries.length === 1,
    },
    {
      name: 'reduceKillFeed nowTick: bad value rebuilds without processing',
      check: () => reduceKillFeed(fresh, [GOOD_EVENTS[2]], -1).entries.length === 0,
    },
    {
      name: 'reduceKillFeed rewind: a lower nowTick starts from the empty state',
      check: () => reduceKillFeed(base, [], 5).entries.length === 0,
    },
    {
      name: 'reduceKillFeed rewind: an equal nowTick keeps the state',
      check: () => reduceKillFeed(base, [], 100).entries.length === 1,
    },
    {
      name: 'formatKillRow: usable entry',
      check: () => formatKillRow(base.entries[0], HUD_EXTRA_COPY).text === 'You eliminated Bot 02',
    },
    { name: 'formatKillRow: unusable entry gives the empty row', check: () => formatKillRow(3, HUD_EXTRA_COPY).key === '' },
    {
      name: 'formatKillRow: unusable copy gives default words',
      check: () => formatKillRow(base.entries[0], 5).text === 'You eliminated Bot 02',
    },
    { name: 'damageIndicators: usable frame', check: () => damageIndicators(GOOD_VIEW, GOOD_EVENTS).length === 1 },
    { name: 'damageIndicators: unusable view gives the empty list', check: () => damageIndicators(1, GOOD_EVENTS).length === 0 },
    { name: 'damageIndicators: non-array events give the empty list', check: () => damageIndicators(GOOD_VIEW, 7).length === 0 },
    {
      name: 'reduceIndicators state: bad state is replaced by the fresh state',
      check: () => reduceIndicators(9, GOOD_VIEW, []).active.length === 0,
    },
    {
      name: 'reduceIndicators view: unusable view rebuilds the state',
      check: () => reduceIndicators(baseState, 9, GOOD_EVENTS).active.length === 1,
    },
    {
      name: 'reduceIndicators rewind: a lower tick starts from the empty state',
      check: () => reduceIndicators(baseState, { ...GOOD_VIEW, tick: 5 }, []).active.length === 0,
    },
    {
      name: 'projectIndicators: phase Combat shows the active entries',
      check: () => projectIndicators(baseState, GOOD_VIEW, false).length === 1,
    },
    {
      name: 'projectIndicators: another phase gives the empty list',
      check: () => projectIndicators(baseState, { ...GOOD_VIEW, phase: 'Countdown' }, false).length === 0,
    },
    {
      name: 'projectIndicators: bad state gives the empty list',
      check: () => projectIndicators(freshState, GOOD_VIEW, false).length === 0 && projectIndicators(5, GOOD_VIEW, false).length === 0,
    },
  ];

  it('every cell holds, and every cell was evaluated', () => {
    let evaluated = 0;
    for (const cell of cells) {
      expect(cell.check(), cell.name).toBe(true);
      evaluated += 1;
    }
    expect(evaluated).toBe(26);
    expect(new Set(cells.map((c) => c.name)).size).toBe(cells.length);
  });
});
