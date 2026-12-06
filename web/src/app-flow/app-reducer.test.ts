// Transition tests of the reducer (business-rules-app-flow BR-AF-01 to BR-AF-72; security-design
// T-AF-133 to T-AF-143). Hand-built states are made by `at` from the initial state. The whole
// type-space grid and the exploration live in explore.test.ts.

import { describe, expect, it } from 'vitest';
import type { MapCatalogEntry, MapId } from '../maps/index';
import { MAP_CATALOG } from '../maps/index';
import { DEFAULT_SESSION_CONFIG } from '../match-setup/index';
import { initialAppState, initialAppStateWith, reduce, reduceWithCatalog } from './app-reducer';
import { NO_EFFECTS } from './app-state';
import { SCREENS } from './app-types';
import type {
  AppEffect,
  AppEvent,
  AppState,
  Catalog,
  PauseState,
  PauseView,
  ReduceResult,
  RoundResultView,
  Screen,
} from './app-types';

// ---- fixtures
const entry = (id: MapId, available: boolean): MapCatalogEntry =>
  Object.freeze({
    id,
    displayName: id,
    availability: available
      ? Object.freeze({ available: true as const })
      : Object.freeze({ available: false as const, reason: 'Not in this build' as const }),
  });
const CAT2: Catalog = Object.freeze([
  entry('desert-compound', true),
  entry('industrial-warehouse', true),
]);
const CAT1: Catalog = MAP_CATALOG;
const CAT0: Catalog = Object.freeze([
  entry('desert-compound', false),
  entry('industrial-warehouse', false),
]);

const stats = Object.freeze({}) as unknown;
const RES_V = Object.freeze({ result: 'Victory', reason: 'All enemies down', stats }) as unknown as RoundResultView;
const RES_D = Object.freeze({ result: 'Defeat', reason: 'Eliminated', stats }) as unknown as RoundResultView;

const revoked = ((): object => {
  const r = Proxy.revocable({}, {});
  r.revoke();
  return r.proxy;
})();

// The alphabet F-ALPHA: 46 values, 27 event types with variants and 6 non-events.
const ALPHA: readonly unknown[] = [
  { type: 'PlatformReported', supported: true, missing: [], storage: 'ok' },
  { type: 'PlatformReported', supported: true, missing: [], storage: 'blocked' },
  { type: 'PlatformReported', supported: false, missing: ['webgl2'], storage: 'ok' },
  { type: 'StorageChanged', status: 'blocked' },
  { type: 'StorageChanged', status: 'ok' },
  { type: 'StorageChanged', status: 'bogus' },
  { type: 'DismissStorageNotice' },
  { type: 'SetupChanged', patch: { botCount: 20 } },
  { type: 'SetupChanged', patch: { botCount: 7, mapId: 'industrial-warehouse', difficulty: 'hard' } },
  { type: 'StartGame' },
  { type: 'OpenSettings' },
  { type: 'OpenControls' },
  { type: 'OpenAbout' },
  { type: 'Back' },
  { type: 'LoadProgress', done: 1, total: 10 },
  { type: 'LoadProgress', done: 10, total: 10 },
  { type: 'LoadProgress', done: 99, total: 10 },
  { type: 'LoadReady' },
  { type: 'LoadFailed' },
  { type: 'EnginePhaseChanged', phase: 'Combat' },
  { type: 'EnginePhaseChanged', phase: 'AwaitingLock' },
  { type: 'PointerLockChanged', locked: true },
  { type: 'PointerLockChanged', locked: false },
  { type: 'PointerLockChanged', locked: false, cause: 'focus-lost' },
  { type: 'LockRequestRefused' },
  { type: 'EscPressed' },
  { type: 'VisibilityChanged', hidden: true },
  { type: 'VisibilityChanged', hidden: false },
  { type: 'ResumeClicked' },
  { type: 'OpenPauseMenu' },
  { type: 'RestartRequested' },
  { type: 'ToMainMenu' },
  { type: 'ConfirmAccepted' },
  { type: 'Cancelled' },
  { type: 'RoundEnded', result: RES_V },
  { type: 'RoundEnded', result: RES_D },
  { type: 'RoundEnded', result: { result: 'x' } },
  { type: 'PlayAgain' },
  { type: 'Retry' },
  { type: 'RuntimeFault' },
  { type: 'Nonsense' },
  {},
  null,
  undefined,
  42,
  'x',
];

const INIT = initialAppState();
const ev = (e: unknown): AppEvent => e as AppEvent;
const go = (s: AppState, e: unknown): ReduceResult => reduce(s, ev(e));
const kinds = (r: ReduceResult): string[] => r.effects.map((e) => e.type);
const focusOf = (r: ReduceResult): string[] =>
  r.effects.flatMap((e) => (e.type === 'FocusElement' ? [e.target] : []));

function pauseOf(view: PauseView, resuming = false, reason: PauseState['reason'] = 'lock-released'): PauseState {
  return Object.freeze({ reason, view, resuming });
}

/** A state of the given screen with its companion members as the reducer makes them. */
function at(screen: Screen, over: Partial<AppState> = {}): AppState {
  const base: AppState = { ...INIT, screen };
  const companions: Partial<AppState> =
    screen === 'Settings' || screen === 'Controls' || screen === 'About'
      ? { returnTo: 'MainMenu' }
      : screen === 'Loading'
        ? { loading: Object.freeze({ done: 0, total: 0 }) }
        : screen === 'Paused'
          ? { returnTo: 'Playing', pause: pauseOf('menu') }
          : screen === 'Ended'
            ? { result: RES_V }
            : screen === 'ErrorLockLost'
              ? { returnTo: 'Playing' }
              : {};
  return Object.freeze({ ...base, ...companions, ...over });
}

const NON_TERMINAL: readonly Screen[] = SCREENS.filter((s) => s !== 'ErrorUnsupported');

describe('state and output (BR-AF-01 to BR-AF-06)', () => {
  it('T-AF-01: the initial state has the eight fields and the documented values', () => {
    expect(Object.keys(INIT)).toEqual([
      'screen',
      'returnTo',
      'pause',
      'session',
      'storage',
      'loading',
      'result',
      'storageNoticeDismissed',
    ]);
    expect(INIT.screen).toBe('Boot');
    expect(INIT.returnTo).toBeNull();
    expect(INIT.pause).toBeNull();
    expect(INIT.session).toEqual(DEFAULT_SESSION_CONFIG);
    expect(INIT.storage).toBe('ok');
    expect(INIT.loading).toBeNull();
    expect(INIT.result).toBeNull();
    expect(INIT.storageNoticeDismissed).toBe(false);
  });

  it('T-AF-02: Screen is the closed list of 13 and has no ErrorStorage', () => {
    expect([...SCREENS]).toEqual([
      'Boot',
      'Loading',
      'MainMenu',
      'Settings',
      'Controls',
      'About',
      'Countdown',
      'Playing',
      'Paused',
      'Ended',
      'ErrorUnsupported',
      'ErrorLockLost',
      'ErrorMapLoad',
    ]);
    expect(SCREENS.length).toBe(13);
    expect((SCREENS as readonly string[]).includes('ErrorStorage')).toBe(false);
  });

  it('T-AF-04: the state, its members and the effects are frozen', () => {
    let evaluated = 0;
    for (const s of [at('MainMenu'), at('Paused'), at('Loading')]) {
      for (const e of ALPHA) {
        const r = go(s, e);
        expect(Object.isFrozen(r), 'result').toBe(true);
        expect(Object.isFrozen(r.state), 'state').toBe(true);
        expect(Object.isFrozen(r.effects), 'effects').toBe(true);
        for (const x of r.effects) expect(Object.isFrozen(x), 'effect').toBe(true);
        if (r.state.pause !== null) expect(Object.isFrozen(r.state.pause), 'pause').toBe(true);
        if (r.state.loading !== null) expect(Object.isFrozen(r.state.loading), 'loading').toBe(true);
        evaluated += 1;
      }
    }
    expect(evaluated).toBe(3 * ALPHA.length);
  });

  it('T-AF-05: an ignored event gives the identical state and the shared empty list', () => {
    const s = at('MainMenu');
    const same = go(s, { type: 'LoadReady' });
    expect(same.state).toBe(s);
    expect(same.effects).toBe(NO_EFFECTS);
    const rel = go(s, { type: 'PointerLockChanged', locked: true });
    expect(rel.state).toBe(s);
    expect(kinds(rel)).toEqual(['ReleasePointerLock']);
  });

  it('T-AF-06: the reducer is deterministic and does not mutate a frozen input', () => {
    let evaluated = 0;
    for (const screen of SCREENS) {
      const s = at(screen);
      for (const e of ALPHA) {
        const a = go(s, e);
        const b = go(s, e);
        expect(a).toEqual(b);
        evaluated += 1;
      }
    }
    expect(evaluated).toBe(13 * ALPHA.length);
    expect(ALPHA.length).toBe(46);
  });
});

describe('boot and platform (BR-AF-10 to BR-AF-14)', () => {
  it('T-AF-10: a supported report gives MainMenu and focuses Play Game', () => {
    const ok = go(INIT, { type: 'PlatformReported', supported: true, missing: [], storage: 'ok' });
    expect(ok.state.screen).toBe('MainMenu');
    expect(ok.state.storage).toBe('ok');
    expect(kinds(ok)).toEqual(['FocusElement']);
    expect(focusOf(ok)).toEqual(['play-game']);
    const blocked = go(INIT, { type: 'PlatformReported', supported: true, missing: [], storage: 'blocked' });
    expect(blocked.state.storage).toBe('blocked');
    const stays = go(
      { ...INIT, storage: 'blocked' },
      { type: 'PlatformReported', supported: true, missing: [], storage: 'ok' },
    );
    expect(stays.state.storage).toBe('blocked');
  });

  it('T-AF-11: eight payloads that are not a clean report give ErrorUnsupported', () => {
    const payloads: unknown[] = [
      { type: 'PlatformReported', supported: false, missing: ['webgl2'], storage: 'ok' },
      { type: 'PlatformReported', supported: true, missing: ['webgl2'], storage: 'ok' },
      { type: 'PlatformReported', supported: 'yes', missing: [], storage: 'ok' },
      { type: 'PlatformReported', supported: true, missing: 'none', storage: 'ok' },
      { type: 'PlatformReported', supported: true, missing: revoked, storage: 'ok' },
      { type: 'PlatformReported', supported: true, storage: 'ok' },
      { type: 'PlatformReported' },
      { type: 'PlatformReported', supported: null, missing: null, storage: null },
    ];
    for (const p of payloads) {
      const r = go(INIT, p);
      expect(r.state.screen).toBe('ErrorUnsupported');
      expect(focusOf(r)).toEqual(['heading']);
      expect(kinds(r)).toEqual(['FocusElement']);
    }
    expect(payloads.length).toBe(8);
  });

  it('T-AF-12: ErrorUnsupported absorbs every event', () => {
    const s = at('ErrorUnsupported');
    for (const e of ALPHA) {
      const r = go(s, e);
      expect(r.state).toBe(s);
      expect(r.effects.length).toBe(0);
    }
  });

  it('T-AF-13: a report outside Boot changes nothing', () => {
    const e = { type: 'PlatformReported', supported: false, missing: ['webgl2'], storage: 'ok' };
    let n = 0;
    for (const screen of NON_TERMINAL) {
      if (screen === 'Boot') continue;
      const s = at(screen);
      const r = go(s, e);
      expect(r.state, screen).toBe(s);
      n += 1;
    }
    expect(n).toBe(11);
  });

  it('T-AF-14: the initial session is resolved against the given catalog', () => {
    expect(initialAppStateWith(CAT2).session).toEqual(DEFAULT_SESSION_CONFIG);
    expect(initialAppStateWith(CAT1).session.mapId).toBe('desert-compound');
    expect(initialAppStateWith(CAT0).session.mapId).toBe('desert-compound');
  });
});

describe('storage notice (BR-AF-16, BR-AF-17, BR-AF-19)', () => {
  it('T-AF-16: storage statuses, blocked is sticky and a bad status is ignored', () => {
    const statuses = ['ok', 'blocked', 'corrupt-reset'] as const;
    let cells = 0;
    for (const from of statuses) {
      for (const to of statuses) {
        const s = at('MainMenu', { storage: from });
        const r = go(s, { type: 'StorageChanged', status: to });
        const expected = from === 'blocked' ? 'blocked' : to;
        expect(r.state.storage).toBe(expected);
        if (expected === from) expect(r.state).toBe(s);
        cells += 1;
      }
    }
    for (const bad of ['x', 5, null, undefined, 'Blocked']) {
      const s = at('MainMenu');
      expect(go(s, { type: 'StorageChanged', status: bad }).state).toBe(s);
      cells += 1;
    }
    expect(cells).toBe(14);
  });

  it('T-AF-17: corrupt-reset never shows the notice, and a clean report never lowers blocked', () => {
    for (const screen of ['MainMenu', 'Settings', 'Controls', 'About'] as const) {
      const r = go(at(screen), { type: 'StorageChanged', status: 'corrupt-reset' });
      expect(r.state.storage).toBe('corrupt-reset');
    }
    const blocked = at('Boot', { storage: 'blocked' });
    const r = go(blocked, { type: 'PlatformReported', supported: true, missing: [], storage: 'ok' });
    expect(r.state.storage).toBe('blocked');
  });

  it('T-AF-19: dismissal survives screen changes and a second dismissal is the same state', () => {
    let s = at('MainMenu', { storage: 'blocked' });
    s = go(s, { type: 'DismissStorageNotice' }).state;
    expect(s.storageNoticeDismissed).toBe(true);
    const again = go(s, { type: 'DismissStorageNotice' });
    expect(again.state).toBe(s);
    s = go(s, { type: 'OpenSettings' }).state;
    s = go(s, { type: 'Back' }).state;
    expect(s.screen).toBe('MainMenu');
    expect(s.storageNoticeDismissed).toBe(true);
    s = go(s, { type: 'StorageChanged', status: 'ok' }).state;
    expect(s.storageNoticeDismissed).toBe(true);
  });
});

describe('menu, session and start (BR-AF-20 to BR-AF-27)', () => {
  it('T-AF-20: bot counts and difficulties are accepted, anything else falls to the default', () => {
    for (const n of [1, 2, 3, 5, 8, 10, 15, 20]) {
      expect(go(at('MainMenu'), { type: 'SetupChanged', patch: { botCount: n } }).state.session.botCount).toBe(n);
    }
    for (const n of [0, 4, 7, 21, '5', Number.NaN, -0]) {
      const s = at('MainMenu', { session: { ...DEFAULT_SESSION_CONFIG, botCount: 20 } });
      expect(go(s, { type: 'SetupChanged', patch: { botCount: n } }).state.session.botCount).toBe(5);
    }
    for (const d of ['easy', 'normal', 'hard']) {
      expect(go(at('MainMenu'), { type: 'SetupChanged', patch: { difficulty: d } }).state.session.difficulty).toBe(d);
    }
    for (const d of ['Easy', 'x']) {
      const s = at('MainMenu', { session: { ...DEFAULT_SESSION_CONFIG, difficulty: 'hard' } });
      expect(go(s, { type: 'SetupChanged', patch: { difficulty: d } }).state.session.difficulty).toBe('normal');
    }
    const kept = at('MainMenu', { session: { ...DEFAULT_SESSION_CONFIG, botCount: 20 } });
    expect(go(kept, { type: 'SetupChanged', patch: { difficulty: 'hard' } }).state.session.botCount).toBe(20);
    expect(go(kept, { type: 'SetupChanged', patch: {} }).state).toBe(kept);
    expect(go(kept, { type: 'SetupChanged' }).state).toBe(kept);
  });

  it('T-AF-21: with one map available Map 2 falls to Desert Compound; no map available is safe', () => {
    const patch = { mapId: 'industrial-warehouse' };
    const one = reduceWithCatalog(CAT1, at('MainMenu'), { type: 'SetupChanged', patch });
    expect(one.state.session.mapId).toBe('desert-compound');
    const two = reduceWithCatalog(CAT2, at('MainMenu'), { type: 'SetupChanged', patch });
    expect(two.state.session.mapId).toBe('industrial-warehouse');
    const none = reduceWithCatalog(CAT0, at('MainMenu'), { type: 'SetupChanged', patch });
    expect(none.state.session.mapId).toBe('desert-compound');
  });

  it('T-AF-22: SetupChanged is ignored outside MainMenu', () => {
    let n = 0;
    for (const screen of SCREENS) {
      if (screen === 'MainMenu') continue;
      const s = at(screen);
      expect(go(s, { type: 'SetupChanged', patch: { botCount: 20 } }).state, screen).toBe(s);
      n += 1;
    }
    expect(n).toBe(12);
  });

  it('T-AF-23: StartGame enters Loading with the lock request before the load', () => {
    const r = go(at('MainMenu'), { type: 'StartGame' });
    expect(r.state.screen).toBe('Loading');
    expect(r.state.loading).toEqual({ done: 0, total: 0 });
    expect(kinds(r)).toEqual(['RequestPointerLock', 'BeginLoad']);
    const load = r.effects[1];
    expect(load?.type === 'BeginLoad' && load.config).toBe(r.state.session);
    // the session keeps its identity when the resolved config is equal to it
    expect(r.state.session).toBe(at('MainMenu').session);
    const bad = at('MainMenu', { session: { mapId: 'industrial-warehouse', botCount: 4, difficulty: 'x' } as never });
    const fixed = go(bad, { type: 'StartGame' });
    expect(fixed.state.session).toEqual(DEFAULT_SESSION_CONFIG);
    const fixedLoad = fixed.effects[1];
    expect(fixedLoad?.type === 'BeginLoad' && fixedLoad.config).toEqual(DEFAULT_SESSION_CONFIG);
  });

  it('T-AF-24: the untouched and the chosen selection reach the load unchanged', () => {
    const untouched = go(at('MainMenu'), { type: 'StartGame' });
    expect(untouched.state.session).toEqual({ mapId: 'desert-compound', botCount: 5, difficulty: 'normal' });
    let s = at('MainMenu');
    s = reduceWithCatalog(CAT2, s, { type: 'SetupChanged', patch: { mapId: 'industrial-warehouse', botCount: 20, difficulty: 'hard' } }).state;
    const r = reduceWithCatalog(CAT2, s, { type: 'StartGame' });
    expect(r.state.session).toEqual({ mapId: 'industrial-warehouse', botCount: 20, difficulty: 'hard' });
    const one = reduceWithCatalog(CAT1, s, { type: 'StartGame' });
    expect(one.state.session.mapId).toBe('desert-compound');
  });

  it('T-AF-25: StartGame outside MainMenu changes nothing and Loading starts no second load', () => {
    let n = 0;
    for (const screen of SCREENS) {
      if (screen === 'MainMenu') continue;
      const s = at(screen);
      const r = go(s, { type: 'StartGame' });
      expect(r.state, screen).toBe(s);
      expect(kinds(r), screen).not.toContain('BeginLoad');
      n += 1;
    }
    expect(n).toBe(12);
  });

  it('T-AF-26: menu screens open and close with the opener focus', () => {
    const opens = [
      ['OpenSettings', 'Settings', 'settings-first', 'opener-settings'],
      ['OpenControls', 'Controls', 'back', 'opener-controls'],
      ['OpenAbout', 'About', 'back', 'opener-about'],
    ] as const;
    for (const [event, screen, firstFocus, opener] of opens) {
      const edited = at('MainMenu', { session: { ...DEFAULT_SESSION_CONFIG, botCount: 15 } });
      const opened = go(edited, { type: event });
      expect(opened.state.screen).toBe(screen);
      expect(opened.state.returnTo).toBe('MainMenu');
      expect(focusOf(opened)).toEqual([firstFocus]);
      for (const closer of ['Back', 'EscPressed']) {
        const closed = go(opened.state, { type: closer });
        expect(closed.state.screen).toBe('MainMenu');
        expect(closed.state.returnTo).toBeNull();
        expect(closed.state.session.botCount).toBe(15);
        expect(focusOf(closed)).toEqual([opener]);
      }
    }
  });

  it('T-AF-27: entering the menu from a round or an error resets the session, Back does not', () => {
    const chosen = { mapId: 'desert-compound', botCount: 20, difficulty: 'hard' } as const;
    const sources: AppState[] = [
      at('Ended', { session: chosen }),
      at('ErrorMapLoad', { session: chosen }),
      at('Paused', { session: chosen, pause: pauseOf('confirm-menu') }),
    ];
    const events = [{ type: 'ToMainMenu' }, { type: 'ToMainMenu' }, { type: 'ConfirmAccepted' }];
    sources.forEach((s, i) => {
      const r = go(s, events[i]);
      expect(r.state.screen).toBe('MainMenu');
      expect(r.state.session).toEqual(DEFAULT_SESSION_CONFIG);
      expect(kinds(r)).toEqual(['DisposeRound', 'FocusElement']);
      expect(focusOf(r)).toEqual(['play-game']);
    });
    const back = go(at('Settings', { session: chosen }), { type: 'Back' });
    expect(back.state.session).toEqual(chosen);
  });
});

describe('loading gate (BR-AF-28 to BR-AF-35)', () => {
  it('T-AF-28: progress never leaves Loading, even at done equal to total', () => {
    let s = at('Loading');
    s = go(s, { type: 'LoadProgress', done: 10, total: 10 }).state;
    expect(s.screen).toBe('Loading');
    for (let i = 0; i < 1000; i += 1) s = go(s, { type: 'LoadProgress', done: 10, total: 10 }).state;
    expect(s.screen).toBe('Loading');
    expect(s.loading).toEqual({ done: 10, total: 10 });
  });

  it('T-AF-29: LoadReady gives Countdown and exactly one StartRound, once', () => {
    const s = at('Loading', { loading: { done: 10, total: 10 } });
    const r = go(s, { type: 'LoadReady' });
    expect(r.state.screen).toBe('Countdown');
    expect(r.state.loading).toBeNull();
    expect(kinds(r)).toEqual(['StartRound']);
    const round = r.effects[0];
    expect(round?.type === 'StartRound' && round.config).toEqual(s.session);
    let n = 0;
    for (const screen of SCREENS) {
      if (screen === 'Loading') continue;
      const other = at(screen);
      expect(go(other, { type: 'LoadReady' }).state, screen).toBe(other);
      n += 1;
    }
    expect(n).toBe(12);
  });

  it('T-AF-30: LoadProgress numeric domain', () => {
    const start = at('Loading');
    const bad: Array<[unknown, unknown]> = [
      [Number.NaN, 10],
      [1, Number.POSITIVE_INFINITY],
      [-1, 10],
      [1.5, 10],
      [1, 10.5],
      [1, 'x'],
      ['1', 10],
      [0, 0],
      [1, 1001],
      [1e308, 1e308],
      [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
    ];
    for (const [done, total] of bad) {
      expect(go(start, { type: 'LoadProgress', done, total }).state).toBe(start);
    }
    let s = start;
    for (let i = 0; i <= 10; i += 1) {
      s = go(s, { type: 'LoadProgress', done: i, total: 10 }).state;
      expect(s.loading).toEqual({ done: i, total: 10 });
    }
    const repeated = at('Loading', { loading: Object.freeze({ done: 5, total: 10 }) });
    const sameProgress = go(repeated, { type: 'LoadProgress', done: 5, total: 10 });
    expect(sameProgress.state).toBe(repeated);
    expect(sameProgress.effects).toBe(NO_EFFECTS);
    const half = go(at('Loading', { loading: { done: 5, total: 10 } }), { type: 'LoadProgress', done: 4, total: 10 });
    expect(half.state.loading).toEqual({ done: 5, total: 10 });
    const retotal = go(at('Loading', { loading: { done: 5, total: 10 } }), { type: 'LoadProgress', done: 6, total: 11 });
    expect(retotal.state.loading).toEqual({ done: 5, total: 10 });
    const outside = at('MainMenu');
    expect(go(outside, { type: 'LoadProgress', done: 1, total: 10 }).state).toBe(outside);
  });

  it('T-AF-32: LoadFailed gives ErrorMapLoad and only releases the lock', () => {
    const r = go(at('Loading'), { type: 'LoadFailed' });
    expect(r.state.screen).toBe('ErrorMapLoad');
    expect(r.state.loading).toBeNull();
    expect(kinds(r)).toEqual(['ReleasePointerLock']);
  });

  it('T-AF-33: Retry reloads in order and is ignored elsewhere', () => {
    const r = go(at('ErrorMapLoad'), { type: 'Retry' });
    expect(r.state.screen).toBe('Loading');
    expect(r.state.loading).toEqual({ done: 0, total: 0 });
    expect(kinds(r)).toEqual(['DisposeRound', 'RequestPointerLock', 'BeginLoad']);
    expect(r.state.session).toBe(at('ErrorMapLoad').session);
    const retry = r.effects[2];
    expect(retry?.type === 'BeginLoad' && retry.config).toBe(r.state.session);
    let n = 0;
    for (const screen of SCREENS) {
      if (screen === 'ErrorMapLoad') continue;
      const s = at(screen);
      expect(go(s, { type: 'Retry' }).state, screen).toBe(s);
      n += 1;
    }
    expect(n).toBe(12);
  });

  it('T-AF-34: ToMainMenu from ErrorMapLoad disposes and focuses Play Game', () => {
    const r = go(at('ErrorMapLoad', { session: { ...DEFAULT_SESSION_CONFIG, botCount: 20 } }), { type: 'ToMainMenu' });
    expect(kinds(r)).toEqual(['DisposeRound', 'FocusElement']);
    expect(r.state.session.botCount).toBe(5);
  });

  it('T-AF-35: nothing but the three exits leaves Loading', () => {
    const s = at('Loading');
    let evaluated = 0;
    for (const e of ALPHA) {
      const r = go(s, e);
      evaluated += 1;
      const type = (e as { type?: unknown } | null | undefined)?.type;
      if (type === 'LoadReady' || type === 'LoadFailed' || type === 'RuntimeFault') continue;
      expect(r.state.screen, JSON.stringify(e)).toBe('Loading');
      expect(kinds(r), JSON.stringify(e)).not.toContain('StartRound');
    }
    expect(evaluated).toBe(46);
  });
});

describe('countdown and play (BR-AF-36 to BR-AF-45)', () => {
  it('T-AF-36 and T-AF-37: phase events from Countdown', () => {
    const combat = go(at('Countdown'), { type: 'EnginePhaseChanged', phase: 'Combat' });
    expect(combat.state.screen).toBe('Playing');
    expect(focusOf(combat)).toEqual(['canvas']);
    const waiting = go(at('Countdown'), { type: 'EnginePhaseChanged', phase: 'AwaitingLock' });
    expect(waiting.state.screen).toBe('ErrorLockLost');
    expect(waiting.state.returnTo).toBe('Playing');
    expect(waiting.effects.length).toBe(0);
  });

  it('T-AF-38: EnginePhaseChanged is ignored where it does not apply, bad phases do not decode', () => {
    let n = 0;
    for (const screen of SCREENS) {
      if (screen === 'Countdown' || screen === 'Paused' || screen === 'ErrorLockLost') continue;
      for (const phase of ['Combat', 'AwaitingLock']) {
        const s = at(screen);
        expect(go(s, { type: 'EnginePhaseChanged', phase }).state, screen + phase).toBe(s);
        n += 1;
      }
    }
    expect(n).toBe(20);
    for (const phase of ['Countdown', 'Ended', 'x']) {
      const s = at('Countdown');
      expect(go(s, { type: 'EnginePhaseChanged', phase }).state).toBe(s);
    }
  });

  it('T-AF-40: other events do nothing in Countdown and Playing', () => {
    const quiet = ['StartGame', 'Retry', 'PlayAgain', 'ConfirmAccepted', 'ToMainMenu', 'OpenSettings', 'Back'];
    for (const screen of ['Countdown', 'Playing'] as const) {
      for (const type of quiet) {
        const s = at(screen);
        expect(go(s, { type }).state, screen + type).toBe(s);
      }
    }
  });

  it('T-AF-41 and T-AF-42: a lost lock pauses, with a focus-lost tag it shows S-10b', () => {
    for (const from of ['Countdown', 'Playing'] as const) {
      const lost = go(at(from), { type: 'PointerLockChanged', locked: false });
      expect(lost.state.screen).toBe('Paused');
      expect(lost.state.returnTo).toBe(from);
      expect(lost.state.pause).toEqual({ reason: 'lock-released', view: 'menu', resuming: false });
      expect(lost.effects.length).toBe(0);
      const s = at(from);
      expect(go(s, { type: 'PointerLockChanged', locked: true }).state).toBe(s);
      const tagged = go(s, { type: 'PointerLockChanged', locked: false, cause: 'focus-lost' });
      expect(tagged.state.screen).toBe('ErrorLockLost');
      expect(tagged.state.returnTo).toBe(from);
      for (const cause of ['blur', null, {}, 5]) {
        const other = go(s, { type: 'PointerLockChanged', locked: false, cause });
        expect(other.state.screen).toBe('Paused');
      }
    }
  });

  it('T-AF-43: a hidden tab pauses and releases the lock', () => {
    for (const from of ['Countdown', 'Playing'] as const) {
      const r = go(at(from), { type: 'VisibilityChanged', hidden: true });
      expect(r.state.screen).toBe('Paused');
      expect(r.state.pause).toEqual({ reason: 'hidden', view: 'menu', resuming: false });
      expect(kinds(r)).toEqual(['ReleasePointerLock']);
      const s = at(from);
      expect(go(s, { type: 'VisibilityChanged', hidden: false }).state).toBe(s);
      expect(go(s, { type: 'VisibilityChanged', hidden: 'yes' }).state).toBe(s);
    }
    const menu = at('MainMenu');
    expect(go(menu, { type: 'VisibilityChanged', hidden: true }).state).toBe(menu);
  });

  it('T-AF-44: Escape does nothing on nine screens', () => {
    const screens: Screen[] = ['Boot', 'Loading', 'MainMenu', 'Countdown', 'Playing', 'Ended', 'ErrorLockLost', 'ErrorMapLoad', 'ErrorUnsupported'];
    for (const screen of screens) {
      const s = at(screen);
      expect(go(s, { type: 'EscPressed' }).state, screen).toBe(s);
    }
  });

  it('T-AF-45: the first pause reason wins', () => {
    const lock = go(at('Playing'), { type: 'PointerLockChanged', locked: false }).state;
    expect(go(lock, { type: 'VisibilityChanged', hidden: true }).state).toBe(lock);
    const hidden = go(at('Playing'), { type: 'VisibilityChanged', hidden: true }).state;
    expect(go(hidden, { type: 'PointerLockChanged', locked: false }).state).toBe(hidden);
  });
});

describe('pause, resume and confirmations (BR-AF-46 to BR-AF-57)', () => {
  const menu = (returnTo: 'Countdown' | 'Playing' = 'Playing'): AppState => at('Paused', { returnTo, pause: pauseOf('menu') });
  const resuming = (returnTo: 'Countdown' | 'Playing' = 'Playing'): AppState =>
    at('Paused', { returnTo, pause: pauseOf('menu', true) });

  it('T-AF-46: Resume and Escape request the lock once', () => {
    for (const type of ['ResumeClicked', 'EscPressed']) {
      const r = go(menu(), { type });
      expect(r.state.screen).toBe('Paused');
      expect(r.state.pause?.resuming).toBe(true);
      expect(kinds(r)).toEqual(['RequestPointerLock']);
      const again = go(r.state, { type });
      expect(again.state).toBe(r.state);
      expect(again.effects.length).toBe(0);
    }
  });

  it('T-AF-47: an observed lock resumes to the screen that was paused', () => {
    const play = go(resuming('Playing'), { type: 'PointerLockChanged', locked: true });
    expect(play.state.screen).toBe('Playing');
    expect(play.state.pause).toBeNull();
    expect(play.state.returnTo).toBeNull();
    expect(focusOf(play)).toEqual(['canvas']);
    const count = go(resuming('Countdown'), { type: 'PointerLockChanged', locked: true });
    expect(count.state.screen).toBe('Countdown');
    expect(count.effects.length).toBe(0);
    expect(count.state.session).toBe(resuming('Countdown').session);
  });

  it('T-AF-48: a refusal while resuming shows S-10b, elsewhere it is ignored', () => {
    const r = go(resuming('Countdown'), { type: 'LockRequestRefused' });
    expect(r.state.screen).toBe('ErrorLockLost');
    expect(r.state.returnTo).toBe('Countdown');
    expect(r.state.pause).toBeNull();
    expect(r.effects.length).toBe(0);
    const idle = menu();
    expect(go(idle, { type: 'LockRequestRefused' }).state).toBe(idle);
    let n = 0;
    for (const screen of SCREENS) {
      if (screen === 'Paused') continue;
      const s = at(screen);
      expect(go(s, { type: 'LockRequestRefused' }).state, screen).toBe(s);
      n += 1;
    }
    expect(n).toBe(12);
  });

  it('T-AF-49: while resuming six events are ignored', () => {
    const s = resuming();
    for (const type of ['OpenSettings', 'RestartRequested', 'ToMainMenu', 'Back', 'Cancelled', 'ConfirmAccepted']) {
      expect(go(s, { type }).state, type).toBe(s);
    }
  });

  it('T-AF-50: a lock seen where nothing may hold it is released', () => {
    const seen: Array<[string, AppState]> = [];
    for (const screen of ['MainMenu', 'Settings', 'Controls', 'About', 'Ended', 'ErrorMapLoad'] as const) seen.push([screen, at(screen)]);
    for (const view of ['menu', 'settings', 'confirm-restart', 'confirm-menu'] as const) {
      seen.push(['Paused ' + view, at('Paused', { pause: pauseOf(view) })]);
    }
    for (const [label, s] of seen) {
      const r = go(s, { type: 'PointerLockChanged', locked: true });
      expect(r.state, label).toBe(s);
      expect(kinds(r), label).toEqual(['ReleasePointerLock']);
    }
    for (const screen of ['Loading', 'Countdown', 'Playing', 'Boot'] as const) {
      const s = at(screen);
      const r = go(s, { type: 'PointerLockChanged', locked: true });
      expect(r.state, screen).toBe(s);
      expect(r.effects.length, screen).toBe(0);
    }
  });

  it('T-AF-51 and T-AF-52: pause menu views', () => {
    const restart = go(menu(), { type: 'RestartRequested' });
    expect(restart.state.pause?.view).toBe('confirm-restart');
    expect(restart.effects.length).toBe(0);
    const toMenu = go(menu(), { type: 'ToMainMenu' });
    expect(toMenu.state.pause?.view).toBe('confirm-menu');
    const settings = go(menu(), { type: 'OpenSettings' });
    expect(settings.state.pause?.view).toBe('settings');
    for (const type of ['Back', 'EscPressed']) {
      expect(go(settings.state, { type }).state.pause?.view).toBe('menu');
    }
  });

  it('T-AF-53: a confirmation is cancelled by three events and nothing else changes', () => {
    for (const view of ['confirm-restart', 'confirm-menu'] as const) {
      for (const type of ['Cancelled', 'Back', 'EscPressed']) {
        const s = at('Paused', { pause: pauseOf(view, false, 'hidden') });
        const r = go(s, { type });
        expect(r.state.pause).toEqual({ reason: 'hidden', view: 'menu', resuming: false });
        expect(r.state.session).toBe(s.session);
        expect(r.state.returnTo).toBe(s.returnTo);
        expect(r.effects.length).toBe(0);
      }
    }
  });

  it('T-AF-54: a confirmed restart resets the round and records no result', () => {
    const s = at('Paused', { returnTo: 'Playing', pause: pauseOf('confirm-restart') });
    const r = go(s, { type: 'ConfirmAccepted' });
    expect(r.state.screen).toBe('Countdown');
    expect(r.state.pause).toBeNull();
    expect(r.state.returnTo).toBeNull();
    expect(r.state.result).toBeNull();
    expect(r.state.session).toBe(s.session);
    expect(kinds(r)).toEqual(['ResetRound', 'RequestPointerLock']);
  });

  it('T-AF-55 and T-AF-56: a confirmed menu return disposes, ConfirmAccepted elsewhere is ignored', () => {
    const s = at('Paused', { pause: pauseOf('confirm-menu') });
    const r = go(s, { type: 'ConfirmAccepted' });
    expect(r.state.screen).toBe('MainMenu');
    expect(kinds(r)).toEqual(['DisposeRound', 'FocusElement']);
    for (const screen of SCREENS) {
      if (screen === 'Paused') continue;
      const other = at(screen);
      expect(go(other, { type: 'ConfirmAccepted' }).state, screen).toBe(other);
    }
    for (const view of ['menu', 'settings'] as const) {
      const other = at('Paused', { pause: pauseOf(view) });
      expect(go(other, { type: 'ConfirmAccepted' }).state, view).toBe(other);
    }
  });

  it('T-AF-57: a phase change while paused or on S-10b retags a countdown return', () => {
    for (const screen of ['Paused', 'ErrorLockLost'] as const) {
      for (const phase of ['Combat', 'AwaitingLock']) {
        const countdown = at(screen, { returnTo: 'Countdown' });
        const r = go(countdown, { type: 'EnginePhaseChanged', phase });
        expect(r.state.returnTo).toBe('Playing');
        expect(r.state.screen).toBe(screen);
        const playing = at(screen, { returnTo: 'Playing' });
        expect(go(playing, { type: 'EnginePhaseChanged', phase }).state).toBe(playing);
      }
    }
  });
});

describe('round end, replay and faults (BR-AF-58 to BR-AF-66)', () => {
  it('T-AF-58: RoundEnded gives Ended with the result by reference', () => {
    const sources: AppState[] = [at('Playing'), at('ErrorLockLost')];
    for (const view of ['menu', 'settings', 'confirm-restart', 'confirm-menu'] as const) {
      sources.push(at('Paused', { pause: pauseOf(view) }));
    }
    for (const s of sources) {
      for (const result of [RES_V, RES_D]) {
        const r = go(s, { type: 'RoundEnded', result });
        expect(r.state.screen).toBe('Ended');
        expect(r.state.result).toBe(result);
        expect(r.state.pause).toBeNull();
        expect(r.state.returnTo).toBeNull();
        expect(kinds(r)).toEqual(['ReleasePointerLock']);
      }
    }
  });

  it('T-AF-59: a finished round is shown once', () => {
    let n = 0;
    for (const screen of ['Ended', 'Boot', 'Loading', 'MainMenu', 'Settings', 'Controls', 'About', 'Countdown', 'ErrorMapLoad'] as const) {
      const s = at(screen);
      expect(go(s, { type: 'RoundEnded', result: RES_D }).state, screen).toBe(s);
      n += 1;
    }
    expect(n).toBe(9);
    const ended = at('Ended', { result: RES_V });
    expect(go(ended, { type: 'RoundEnded', result: RES_D }).state.result).toBe(RES_V);
  });

  it('T-AF-60: a malformed RoundEnded is a fault in three screens and ignored in the rest', () => {
    const malformed: unknown[] = [
      { type: 'RoundEnded' },
      { type: 'RoundEnded', result: null },
      { type: 'RoundEnded', result: 'Victory' },
      { type: 'RoundEnded', result: {} },
      { type: 'RoundEnded', result: { result: 'Draw' } },
    ];
    for (const e of malformed) {
      for (const s of [at('Playing'), at('Paused'), at('ErrorLockLost')]) {
        const r = go(s, e);
        expect(r.state.screen).toBe('ErrorMapLoad');
        expect(kinds(r)).toEqual(['DisposeRound', 'ReleasePointerLock']);
      }
      for (const s of [at('Countdown'), at('Loading')]) expect(go(s, e).state).toBe(s);
    }
  });

  it('T-AF-61: Ended changes screen only on PlayAgain and ToMainMenu', () => {
    const s = at('Ended');
    for (const e of ALPHA) {
      const type = (e as { type?: unknown } | null | undefined)?.type;
      const r = go(s, e);
      if (type === 'PlayAgain' || type === 'ToMainMenu') continue;
      expect(r.state.screen, JSON.stringify(e)).toBe('Ended');
      expect(r.state.result, JSON.stringify(e)).toBe(s.result);
      // StorageChanged and DismissStorageNotice change a page-scoped field in every screen.
      if (type !== 'StorageChanged' && type !== 'DismissStorageNotice') {
        expect(r.state, JSON.stringify(e)).toBe(s);
      }
      for (const x of r.effects) expect(x.type).toBe('ReleasePointerLock');
    }
  });

  it('T-AF-62 and T-AF-63: Play Again resets and requests the lock, the menu return disposes', () => {
    const s = at('Ended', { session: { ...DEFAULT_SESSION_CONFIG, botCount: 10 } });
    const again = go(s, { type: 'PlayAgain' });
    expect(again.state.screen).toBe('Countdown');
    expect(again.state.result).toBeNull();
    expect(again.state.session).toBe(s.session);
    expect(kinds(again)).toEqual(['ResetRound', 'RequestPointerLock']);
    const back = go(s, { type: 'ToMainMenu' });
    expect(back.state.result).toBeNull();
    expect(kinds(back)).toEqual(['DisposeRound', 'FocusElement']);
    for (const screen of SCREENS) {
      if (screen === 'Ended') continue;
      const other = at(screen);
      expect(go(other, { type: 'PlayAgain' }).state, screen).toBe(other);
    }
  });

  it('T-AF-64: ErrorLockLost resumes by click, by lock and by the pause menu', () => {
    for (const returnTo of ['Playing', 'Countdown'] as const) {
      const s = at('ErrorLockLost', { returnTo });
      const click = go(s, { type: 'ResumeClicked' });
      expect(click.state).toBe(s);
      expect(kinds(click)).toEqual(['RequestPointerLock']);
      const lock = go(s, { type: 'PointerLockChanged', locked: true });
      expect(lock.state.screen).toBe(returnTo);
      expect(lock.state.returnTo).toBeNull();
      expect(focusOf(lock)).toEqual(returnTo === 'Playing' ? ['canvas'] : []);
      const open = go(s, { type: 'OpenPauseMenu' });
      expect(open.state.screen).toBe('Paused');
      expect(open.state.returnTo).toBe(returnTo);
      expect(open.state.pause).toEqual({ reason: 'lock-released', view: 'menu', resuming: false });
      expect(go(s, { type: 'EscPressed' }).state).toBe(s);
      expect(go(s, { type: 'VisibilityChanged', hidden: true }).state).toBe(s);
    }
  });

  it('T-AF-65: RuntimeFault goes to ErrorMapLoad from five screens only', () => {
    for (const screen of ['Loading', 'Countdown', 'Playing', 'Paused', 'ErrorLockLost'] as const) {
      const r = go(at(screen), { type: 'RuntimeFault' });
      expect(r.state.screen).toBe('ErrorMapLoad');
      expect(r.state.loading).toBeNull();
      expect(r.state.result).toBeNull();
      expect(r.state.pause).toBeNull();
      expect(r.state.returnTo).toBeNull();
      expect(kinds(r)).toEqual(['DisposeRound', 'ReleasePointerLock']);
      const second = go(r.state, { type: 'RuntimeFault' });
      expect(second.state).toBe(r.state);
    }
    let n = 0;
    for (const screen of ['Boot', 'MainMenu', 'Settings', 'Controls', 'About', 'Ended', 'ErrorUnsupported', 'ErrorMapLoad'] as const) {
      const s = at(screen);
      expect(go(s, { type: 'RuntimeFault' }).state, screen).toBe(s);
      n += 1;
    }
    expect(n).toBe(8);
  });
});

describe('guard-first (T-AF-138) and the resolver choke point (T-AF-141)', () => {
  it('T-AF-138: a hand-built member that is null or out of range gives the unchanged state', () => {
    const broken: AppState[] = [
      at('Loading', { loading: null }),
      at('Paused', { pause: null }),
      at('Paused', { returnTo: 'MainMenu' }),
      at('Paused', { returnTo: null }),
      at('ErrorLockLost', { returnTo: null }),
    ];
    // Events that consult no companion member are decided before any guard. In Loading the
    // guard (G-1) is on LoadProgress only; LoadReady and LoadFailed are legitimate exits.
    const decided = new Set(['RoundEnded', 'RuntimeFault', 'StorageChanged', 'DismissStorageNotice']);
    const loadingExits = new Set(['LoadReady', 'LoadFailed']);
    let cells = 0;
    for (const s of broken) {
      for (const e of ALPHA) {
        const type = (e as { type?: unknown } | null | undefined)?.type;
        const r = go(s, e);
        cells += 1;
        if (typeof type === 'string' && decided.has(type)) continue;
        if (s.screen === 'Loading' && typeof type === 'string' && loadingExits.has(type)) continue;
        expect(r.state, s.screen + JSON.stringify(e)).toBe(s);
        expect(r.effects.length, s.screen + JSON.stringify(e)).toBe(0);
      }
    }
    expect(cells).toBe(5 * ALPHA.length);
    // The events that are decided before any guard still get out.
    expect(go(at('Paused', { pause: null }), { type: 'RoundEnded', result: RES_V }).state.screen).toBe('Ended');
    expect(go(at('Paused', { pause: null }), { type: 'RuntimeFault' }).state.screen).toBe('ErrorMapLoad');
    expect(go(at('ErrorLockLost', { returnTo: null }), { type: 'RoundEnded', result: RES_D }).state.screen).toBe('Ended');
    const bad = go(at('Paused', { pause: null }), { type: 'RoundEnded', result: {} });
    expect(bad.state.screen).toBe('ErrorMapLoad');
    expect(go(at('Paused', { pause: null }), { type: 'StorageChanged', status: 'blocked' }).state.storage).toBe('blocked');
    expect(go(at('Paused', { pause: null }), { type: 'DismissStorageNotice' }).state.storageNoticeDismissed).toBe(true);
  });

  it('T-AF-141: the config of StartRound comes from the resolver, not from the state', () => {
    const loading = at('Loading', {
      loading: { done: 10, total: 10 },
      session: { mapId: 'industrial-warehouse', botCount: 20, difficulty: 'hard' },
    });
    const r = reduceWithCatalog(CAT1, loading, { type: 'LoadReady' });
    const round = r.effects[0];
    expect(round?.type === 'StartRound' && round.config.mapId).toBe('desert-compound');
    expect(round?.type === 'StartRound' && round.config).toBe(r.state.session);
    const menu = at('MainMenu');
    const start = reduceWithCatalog(CAT2, menu, { type: 'StartGame' });
    const begin = start.effects[1];
    expect(begin?.type === 'BeginLoad' && begin.config).toBe(start.state.session);
    const noChange = reduceWithCatalog(CAT2, menu, { type: 'SetupChanged', patch: { botCount: 5 } });
    expect(noChange.state).toBe(menu);
  });
});

describe('inputs, isolation and hostile catalogs (T-AF-106, T-AF-114, T-AF-116, T-AF-143)', () => {
  it('T-AF-106: a patch changed after dispatch cannot change the state or the effects', () => {
    const patch: { mapId?: unknown; botCount?: unknown; difficulty?: unknown } = { botCount: 8 };
    const r = go(at('MainMenu'), { type: 'SetupChanged', patch });
    patch.botCount = 20;
    Object.defineProperty(patch, 'difficulty', { get: () => 'hard' });
    expect(r.state.session.botCount).toBe(8);
    expect(r.state.session.difficulty).toBe('normal');
    expect(Object.isFrozen(r.state.session)).toBe(true);
    expect(r.state.session).not.toBe(patch);
    const start = go(r.state, { type: 'StartGame' });
    const begin = start.effects[1];
    expect(begin?.type === 'BeginLoad' && begin.config.botCount).toBe(8);
  });

  it('T-AF-114: negative zero and huge integers in LoadProgress', () => {
    const s = go(at('Loading'), { type: 'LoadProgress', done: -0, total: 5 }).state;
    expect(Object.is(s.loading?.done, 0)).toBe(true);
    expect(Object.is(s.loading?.total, 5)).toBe(true);
    for (const [done, total] of [
      [2 ** 53 + 2, 2 ** 53 + 2],
      [1000, 1000],
      [1001, 1001],
      [0, 1],
    ]) {
      const r = go(at('Loading'), { type: 'LoadProgress', done, total });
      const accepted = total <= 1000 && total >= 1;
      expect(r.state.loading !== null && r.state.loading.total === total).toBe(accepted);
    }
    for (const bad of [Number.NaN, 0.5, '3', true, 10n, null]) {
      const start = at('Loading');
      expect(go(start, { type: 'LoadProgress', done: bad, total: 10 }).state).toBe(start);
    }
  });

  it('T-AF-116: hostile catalogs never throw and the map falls to the default', () => {
    const hostile: unknown[] = [
      Object.freeze([
        { get id(): string { throw new Error('boom'); }, availability: { available: true } },
        revoked,
        5,
        null,
      ]),
      new Proxy([], { get: (t, k) => (k === 'length' ? 1e9 : Reflect.get(t, k)) }),
      revoked,
      null,
      42,
    ];
    for (const raw of hostile) {
      const catalog = raw as Catalog;
      const init = initialAppStateWith(catalog);
      expect(init.session.mapId).toBe('desert-compound');
      const menu = at('MainMenu');
      const set = reduceWithCatalog(catalog, menu, { type: 'SetupChanged', patch: { mapId: 'industrial-warehouse' } });
      expect(set.state.session.mapId).toBe('desert-compound');
      const start = reduceWithCatalog(catalog, menu, { type: 'StartGame' });
      expect(start.state.screen).toBe('Loading');
    }
  });

  it('T-AF-143: effect shapes', () => {
    const lockA = go(at('MainMenu'), { type: 'StartGame' }).effects[0];
    const lockB = go(at('ErrorMapLoad'), { type: 'Retry' }).effects[1];
    expect(lockA).toBe(lockB);
    expect(Object.isFrozen(lockA)).toBe(true);
    const focusA = go(INIT, { type: 'PlatformReported', supported: true, missing: [], storage: 'ok' }).effects[0];
    const focusB = go(INIT, { type: 'PlatformReported', supported: true, missing: [], storage: 'ok' }).effects[0];
    expect(focusA).not.toBe(focusB);
    expect(Object.isFrozen(focusA)).toBe(true);
    const listA = go(at('MainMenu'), { type: 'StartGame' }).effects;
    const listB = go(at('MainMenu'), { type: 'StartGame' }).effects;
    expect(listA).not.toBe(listB);
    expect(Object.isFrozen(listA)).toBe(true);
    expect(go(at('MainMenu'), { type: 'Nonsense' }).effects).toBe(NO_EFFECTS);
    expect(Object.isFrozen(NO_EFFECTS)).toBe(true);
    expect(() => {
      (listA as AppEffect[]).push(lockA as AppEffect);
    }).toThrow(TypeError);
  });

  it('T-AF-72: a session map id is a MapId without a cast (compile-time)', () => {
    const state: AppState = INIT;
    const id: MapId = state.session.mapId;
    expect(id).toBe('desert-compound');
  });
});

describe('effect order table (T-AFD-5, security-design-app-flow section 5.2)', () => {
  const READY = { type: 'PlatformReported', supported: true, missing: [], storage: 'ok' };
  const START: readonly unknown[] = [READY, { type: 'StartGame' }];
  const PLAY: readonly unknown[] = [
    ...START,
    { type: 'LoadReady' },
    { type: 'PointerLockChanged', locked: true },
    { type: 'EnginePhaseChanged', phase: 'Combat' },
  ];
  const PAUSE: readonly unknown[] = [...PLAY, { type: 'PointerLockChanged', locked: false }];
  const ENDED: readonly unknown[] = [...PLAY, { type: 'RoundEnded', result: RES_V }];
  const label = (e: AppEffect): string =>
    e.type === 'FocusElement' ? 'FocusElement:' + e.target : e.type;

  // Golden rows recorded from a run of the committed reducer (never typed from the design text),
  // then compared with section 5.2: the lists, their order and the last screen.
  const ROWS: ReadonlyArray<{
    readonly name: string;
    readonly events: readonly unknown[];
    readonly screen: Screen;
    readonly effects: readonly string[];
  }> = [
    {
      name: 'StartGame on MainMenu',
      events: START,
      screen: 'Loading',
      effects: ['RequestPointerLock', 'BeginLoad'],
    },
    {
      name: 'LoadReady on Loading',
      events: [...START, { type: 'LoadReady' }],
      screen: 'Countdown',
      effects: ['StartRound'],
    },
    {
      name: 'Retry on ErrorMapLoad',
      events: [...START, { type: 'LoadFailed' }, { type: 'Retry' }],
      screen: 'Loading',
      effects: ['DisposeRound', 'RequestPointerLock', 'BeginLoad'],
    },
    {
      name: 'ToMainMenu from ErrorMapLoad',
      events: [...START, { type: 'LoadFailed' }, { type: 'ToMainMenu' }],
      screen: 'MainMenu',
      effects: ['DisposeRound', 'FocusElement:play-game'],
    },
    {
      name: 'PlayAgain on Ended',
      events: [...ENDED, { type: 'PlayAgain' }],
      screen: 'Countdown',
      effects: ['ResetRound', 'RequestPointerLock'],
    },
    {
      name: 'ConfirmAccepted in confirm-restart',
      events: [...PAUSE, { type: 'RestartRequested' }, { type: 'ConfirmAccepted' }],
      screen: 'Countdown',
      effects: ['ResetRound', 'RequestPointerLock'],
    },
    {
      name: 'ToMainMenu from Ended',
      events: [...ENDED, { type: 'ToMainMenu' }],
      screen: 'MainMenu',
      effects: ['DisposeRound', 'FocusElement:play-game'],
    },
    {
      name: 'ConfirmAccepted in confirm-menu',
      events: [...PAUSE, { type: 'ToMainMenu' }, { type: 'ConfirmAccepted' }],
      screen: 'MainMenu',
      effects: ['DisposeRound', 'FocusElement:play-game'],
    },
    {
      name: 'RuntimeFault in play',
      events: [...PLAY, { type: 'RuntimeFault' }],
      screen: 'ErrorMapLoad',
      effects: ['DisposeRound', 'ReleasePointerLock'],
    },
    {
      name: 'RuntimeFault in Loading',
      events: [...START, { type: 'RuntimeFault' }],
      screen: 'ErrorMapLoad',
      effects: ['DisposeRound', 'ReleasePointerLock'],
    },
  ];

  it('T-AFD-5: every list equals the recorded row, in order', () => {
    let rows = 0;
    for (const row of ROWS) {
      let s = INIT;
      let last: ReduceResult | null = null;
      for (const e of row.events) {
        last = go(s, e);
        s = last.state;
      }
      expect(last, row.name).not.toBeNull();
      expect(s.screen, row.name).toBe(row.screen);
      expect((last?.effects ?? []).map(label), row.name).toEqual(row.effects);
      rows += 1;
    }
    expect(rows).toBe(10);
    expect(ROWS.length).toBe(10);
  });

  it('T-AFD-5: on reducer output the request precedes the load and follows the dispose', () => {
    let ordered = 0;
    for (const row of ROWS) {
      let s = INIT;
      let last: ReduceResult | null = null;
      for (const e of row.events) {
        last = go(s, e);
        s = last.state;
      }
      const effects = (last?.effects ?? []).map(label);
      const request = effects.indexOf('RequestPointerLock');
      const begin = effects.indexOf('BeginLoad');
      const dispose = effects.indexOf('DisposeRound');
      if (begin >= 0) {
        expect(request, row.name).toBeGreaterThanOrEqual(0);
        expect(request, row.name).toBeLessThan(begin);
        ordered += 1;
      }
      if (dispose >= 0 && request >= 0) {
        expect(dispose, row.name).toBeLessThan(request);
        ordered += 1;
      }
      if (effects.includes('ReleasePointerLock')) {
        expect(dispose, row.name).toBeGreaterThanOrEqual(0);
        expect(dispose, row.name).toBeLessThan(effects.indexOf('ReleasePointerLock'));
        ordered += 1;
      }
    }
    expect(ordered).toBe(5);
  });
});

describe('lock effects of single transitions (T-AFD-7)', () => {
  const label = (e: AppEffect): string =>
    e.type === 'FocusElement' ? 'FocusElement:' + e.target : e.type;
  const labels = (r: ReduceResult): string[] => r.effects.map(label);
  const RELEASE = ['ReleasePointerLock'];
  const REQUEST = ['RequestPointerLock'];

  // Each row is one transition from a hand-built state. A release or a request that goes missing,
  // or appears where none belongs, turns exactly one row red.
  const ROWS: ReadonlyArray<{
    readonly name: string;
    readonly from: AppState;
    readonly event: unknown;
    readonly screen: Screen;
    readonly effects: readonly string[];
  }> = [
    {
      name: 'RoundEnded in Countdown is ignored',
      from: at('Countdown'),
      event: { type: 'RoundEnded', result: RES_V },
      screen: 'Countdown',
      effects: [],
    },
    {
      name: 'RoundEnded from Playing',
      from: at('Playing'),
      event: { type: 'RoundEnded', result: RES_D },
      screen: 'Ended',
      effects: RELEASE,
    },
    {
      name: 'RoundEnded from Paused',
      from: at('Paused'),
      event: { type: 'RoundEnded', result: RES_V },
      screen: 'Ended',
      effects: RELEASE,
    },
    {
      name: 'RoundEnded from ErrorLockLost',
      from: at('ErrorLockLost'),
      event: { type: 'RoundEnded', result: RES_V },
      screen: 'Ended',
      effects: RELEASE,
    },
    {
      name: 'LoadFailed on Loading',
      from: at('Loading'),
      event: { type: 'LoadFailed' },
      screen: 'ErrorMapLoad',
      effects: RELEASE,
    },
    {
      name: 'hidden tab in Countdown',
      from: at('Countdown'),
      event: { type: 'VisibilityChanged', hidden: true },
      screen: 'Paused',
      effects: RELEASE,
    },
    {
      name: 'hidden tab in Playing',
      from: at('Playing'),
      event: { type: 'VisibilityChanged', hidden: true },
      screen: 'Paused',
      effects: RELEASE,
    },
    {
      name: 'ResumeClicked in the pause menu',
      from: at('Paused'),
      event: { type: 'ResumeClicked' },
      screen: 'Paused',
      effects: REQUEST,
    },
    {
      name: 'EscPressed in the pause menu',
      from: at('Paused'),
      event: { type: 'EscPressed' },
      screen: 'Paused',
      effects: REQUEST,
    },
    {
      name: 'ResumeClicked on ErrorLockLost',
      from: at('ErrorLockLost'),
      event: { type: 'ResumeClicked' },
      screen: 'ErrorLockLost',
      effects: REQUEST,
    },
    {
      name: 'lock lost in Playing (no release, the browser already released)',
      from: at('Playing'),
      event: { type: 'PointerLockChanged', locked: false },
      screen: 'Paused',
      effects: [],
    },
    {
      name: 'lock lost in Countdown',
      from: at('Countdown'),
      event: { type: 'PointerLockChanged', locked: false },
      screen: 'Paused',
      effects: [],
    },
    {
      name: 'a lock granted on the main menu is released',
      from: at('MainMenu'),
      event: { type: 'PointerLockChanged', locked: true },
      screen: 'MainMenu',
      effects: RELEASE,
    },
  ];

  it('T-AFD-7: every row gives the recorded screen and the exact effect list', () => {
    let rows = 0;
    for (const row of ROWS) {
      const r = go(row.from, row.event);
      expect(r.state.screen, row.name).toBe(row.screen);
      expect(labels(r), row.name).toEqual(row.effects);
      rows += 1;
    }
    expect(rows).toBe(13);
    expect(ROWS.length).toBe(13);
  });

  it('T-AFD-7: ResumeClicked starts a resume; a hidden pause keeps its reason', () => {
    const resumed = go(at('Paused'), { type: 'ResumeClicked' });
    expect(resumed.state.pause?.resuming).toBe(true);
    expect(resumed.state.pause?.view).toBe('menu');
    const hidden = go(at('Playing'), { type: 'VisibilityChanged', hidden: true });
    expect(hidden.state.pause?.reason).toBe('hidden');
    expect(hidden.state.returnTo).toBe('Playing');
    const countdownHidden = go(at('Countdown'), { type: 'VisibilityChanged', hidden: true });
    expect(countdownHidden.state.returnTo).toBe('Countdown');
  });
});
