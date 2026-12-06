// Exploration and grid tests (business-rules-app-flow BR-AF-03 to BR-AF-05, BR-AF-66 to BR-AF-71;
// security-requirements-app-flow T-AF-101, T-AF-102, T-AF-109 to T-AF-113, T-AF-117, T-AF-118;
// security-design T-AF-136, T-AF-137, T-AF-142; security-design-app-flow T-AFD-1 to T-AFD-4 and
// T-AFD-6, nfr-design stage).
//
// One enumerator of the AppState type space and one exploration live in this file (a helper file
// in a core directory would count as product code at 0 percent). Every table or exploration test
// asserts how many cells it evaluated, so a loop over nothing cannot pass.

import { describe, expect, it } from 'vitest';
import type { MapCatalogEntry, MapId } from '../maps/index';
import { MAP_CATALOG } from '../maps/index';
import { resolveSessionConfig } from '../match-setup/index';
import { initialAppState, initialAppStateWith, reduce, reduceWithCatalog } from './app-reducer';
import {
  focusTargetFor,
  isSimulationRunning,
  loadingPercent,
  storageNoticeVisible,
} from './app-selectors';
import { EVENT_NAMES, PAUSE_REASONS, PAUSE_VIEWS, SCREENS } from './app-types';
import type {
  AppEffect,
  AppEvent,
  AppState,
  Catalog,
  PauseState,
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
const CAT2: Catalog = Object.freeze([entry('desert-compound', true), entry('industrial-warehouse', true)]);
const CAT1: Catalog = MAP_CATALOG;

const stats = Object.freeze({}) as unknown;
const RES_V = Object.freeze({ result: 'Victory', reason: 'All enemies down', stats }) as unknown as RoundResultView;
const RES_D = Object.freeze({ result: 'Defeat', reason: 'Eliminated', stats }) as unknown as RoundResultView;

// F-ALPHA: 46 values.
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

const typeOf = (e: unknown): string | null => {
  if (typeof e !== 'object' || e === null) return null;
  const t: unknown = Reflect.get(e, 'type');
  return typeof t === 'string' ? t : null;
};

// ---- invariants IV-AF-1 to IV-AF-8 (IV-AF-9 is checked by the exploration itself)
function invariants(s: AppState, catalog: Catalog): string[] {
  const bad: string[] = [];
  if (!(SCREENS as readonly string[]).includes(s.screen)) bad.push('IV-1');
  if ((s.pause !== null) !== (s.screen === 'Paused')) bad.push('IV-2');
  const menuChild = s.screen === 'Settings' || s.screen === 'Controls' || s.screen === 'About';
  const playBack = s.screen === 'Paused' || s.screen === 'ErrorLockLost';
  if (menuChild && s.returnTo !== 'MainMenu') bad.push('IV-3a');
  if (playBack && s.returnTo !== 'Countdown' && s.returnTo !== 'Playing') bad.push('IV-3b');
  if (!menuChild && !playBack && s.returnTo !== null) bad.push('IV-3c');
  if ((s.result !== null) !== (s.screen === 'Ended')) bad.push('IV-4');
  if ((s.loading !== null) !== (s.screen === 'Loading')) bad.push('IV-5');
  if (s.loading !== null) {
    const { done, total } = s.loading;
    const ok =
      Number.isInteger(done) && Number.isInteger(total) && done >= 0 && done <= total && total <= 1000;
    if (!ok || Object.is(done, -0) || Object.is(total, -0)) bad.push('IV-5r');
  }
  const resolved = resolveSessionConfig(s.session, catalog);
  if (resolved.rejected.length !== 0 || JSON.stringify(resolved.config) !== JSON.stringify(s.session)) {
    bad.push('IV-6');
  }
  if (s.pause !== null && s.pause.resuming && s.pause.view !== 'menu') bad.push('IV-7');
  if (s.storage !== 'ok' && s.storage !== 'blocked' && s.storage !== 'corrupt-reset') bad.push('IV-8');
  return bad;
}

/** Violations of the closure property CP-AF-1 for one result: IV-2, 3, 4, 5 and 7 only. */
function closureViolations(s: AppState): string[] {
  return invariants(s, MAP_CATALOG).filter((v) => v !== 'IV-1' && v !== 'IV-6' && v !== 'IV-8');
}

const companionChanged = (a: AppState, b: AppState): boolean =>
  a.screen !== b.screen ||
  a.returnTo !== b.returnTo ||
  a.pause !== b.pause ||
  a.loading !== b.loading ||
  a.result !== b.result;

// ---- the exploration
interface Edge {
  readonly from: string;
  readonly to: string;
  readonly event: unknown;
  readonly fromState: AppState;
  readonly result: ReduceResult;
}
interface Exploration {
  readonly states: Map<string, AppState>;
  readonly edges: Edge[];
  readonly problems: string[];
  readonly unchanged: number;
}

const keyOf = (s: AppState): string => JSON.stringify(s);

function explore(catalog: Catalog): Exploration {
  const start = initialAppStateWith(catalog);
  const states = new Map<string, AppState>([[keyOf(start), start]]);
  const edges: Edge[] = [];
  const problems: string[] = [];
  const queue: AppState[] = [start];
  let unchanged = 0;
  for (let head = 0; head < queue.length; head += 1) {
    const s = queue[head];
    if (s === undefined) continue;
    const from = keyOf(s);
    for (const event of ALPHA) {
      const result = reduceWithCatalog(catalog, s, event);
      const bad = invariants(result.state, catalog);
      if (bad.length > 0) problems.push(s.screen + ' ' + JSON.stringify(event) + ' ' + bad.join());
      if (!Object.isFrozen(result.state) || !Object.isFrozen(result.effects)) {
        problems.push('not frozen ' + s.screen + ' ' + JSON.stringify(event));
      }
      if (s.screen === 'ErrorUnsupported' && result.state !== s) problems.push('IV-9');
      if (result.state === s) {
        unchanged += 1;
        const onlyLock = result.effects.every(
          (x) => x.type === 'ReleasePointerLock' || x.type === 'RequestPointerLock',
        );
        if (result.effects.length > 1 || !onlyLock) problems.push('effects on a no-op ' + s.screen);
      }
      const to = keyOf(result.state);
      edges.push({ from, to, event, fromState: s, result });
      if (!states.has(to)) {
        states.set(to, result.state);
        queue.push(result.state);
      }
    }
  }
  return { states, edges, problems, unchanged };
}

const EXP2 = explore(CAT2);
const EXP1 = explore(CAT1);

describe('exploration (T-AF-03, T-AF-04, T-AF-05, T-AF-71, T-AF-118)', () => {
  it('T-AF-03 and T-AF-04: invariants and frozen outputs hold over every reachable state', () => {
    for (const [name, exp] of [['two maps', EXP2], ['one map', EXP1]] as const) {
      expect(exp.problems, name + ' states ' + exp.states.size).toEqual([]);
    }
  });

  it('T-AF-71 and T-AF-118: the exploration is not vacuous', () => {
    for (const exp of [EXP2, EXP1]) {
      expect(exp.states.size).toBeGreaterThanOrEqual(300);
      expect(exp.edges.length).toBeGreaterThanOrEqual(10000);
      expect(exp.edges.length).toBe(exp.states.size * ALPHA.length);
      const screens = new Set([...exp.states.values()].map((s) => s.screen));
      expect([...screens].sort()).toEqual([...SCREENS].sort());
      const views = new Set(
        [...exp.states.values()].flatMap((s) => (s.pause === null ? [] : [s.pause.view])),
      );
      expect([...views].sort()).toEqual([...PAUSE_VIEWS].sort());
      const changing = new Set<string>();
      for (const e of exp.edges) if (e.result.state !== e.fromState) changing.add(typeOf(e.event) ?? '');
      for (const name of EVENT_NAMES) expect(changing.has(name), name).toBe(true);
    }
    expect(ALPHA.length).toBe(46);
    expect(EXP1.states.size).toBeGreaterThan(0);
  });

  it('T-AF-05: an unchanged result carries the shared empty list or one lock effect', () => {
    let count = 0;
    for (const e of EXP2.edges) {
      if (e.result.state !== e.fromState) continue;
      count += 1;
      const kinds = e.result.effects.map((x) => x.type);
      const ok = kinds.length === 0 || (kinds.length === 1 && (kinds[0] === 'ReleasePointerLock' || kinds[0] === 'RequestPointerLock'));
      expect(ok, e.fromState.screen + ' ' + JSON.stringify(e.event)).toBe(true);
    }
    expect(count).toBe(EXP2.unchanged);
    expect(count).toBeGreaterThan(0);
  });
});

describe('effects over the exploration (T-AF-66, T-AF-68, T-AF-69, T-AF-109, T-AF-117)', () => {
  const kindsOf = (e: Edge): string[] => e.result.effects.map((x: AppEffect) => x.type);

  it('T-AF-66: StartRound, BeginLoad and ResetRound appear only on their triggers', () => {
    let startRound = 0;
    let beginLoad = 0;
    let resetRound = 0;
    for (const e of EXP2.edges) {
      const type = typeOf(e.event);
      const kinds = kindsOf(e);
      const screen = e.fromState.screen;
      const view = e.fromState.pause?.view;
      if (kinds.includes('StartRound')) {
        startRound += 1;
        expect(type === 'LoadReady' && screen === 'Loading').toBe(true);
        expect(kinds.filter((k) => k === 'StartRound').length).toBe(1);
      }
      if (kinds.includes('BeginLoad')) {
        beginLoad += 1;
        expect((type === 'StartGame' && screen === 'MainMenu') || (type === 'Retry' && screen === 'ErrorMapLoad')).toBe(true);
      }
      if (kinds.includes('ResetRound')) {
        resetRound += 1;
        expect((type === 'PlayAgain' && screen === 'Ended') || (type === 'ConfirmAccepted' && view === 'confirm-restart')).toBe(true);
      }
    }
    expect(startRound).toBeGreaterThan(0);
    expect(beginLoad).toBeGreaterThan(0);
    expect(resetRound).toBeGreaterThan(0);
  });

  it('T-AF-68: FocusElement appears on exactly the 14 transitions of BR-AF-68', () => {
    const pairs = new Set<string>();
    for (const e of EXP2.edges) {
      if (!kindsOf(e).includes('FocusElement')) continue;
      pairs.add(e.fromState.screen + '>' + e.result.state.screen);
    }
    const expected = [
      'About>MainMenu',
      'Controls>MainMenu',
      'Settings>MainMenu',
      'MainMenu>Settings',
      'MainMenu>Controls',
      'MainMenu>About',
      'Boot>MainMenu',
      'Boot>ErrorUnsupported',
      'Countdown>Playing',
      'ErrorLockLost>Playing',
      'Paused>Playing',
      'Paused>MainMenu',
      'Ended>MainMenu',
      'ErrorMapLoad>MainMenu',
    ];
    expect([...pairs].sort()).toEqual([...expected].sort());
    expect(expected.length).toBe(14);
  });

  it('T-AF-69: effect order, one lock effect at most, valid configs', () => {
    let lists = 0;
    for (const e of EXP2.edges) {
      const kinds = kindsOf(e);
      lists += 1;
      expect(kinds.includes('RequestPointerLock') && kinds.includes('ReleasePointerLock')).toBe(false);
      const request = kinds.indexOf('RequestPointerLock');
      const begin = kinds.indexOf('BeginLoad');
      const dispose = kinds.indexOf('DisposeRound');
      if (begin >= 0) expect(request).toBeLessThan(begin);
      if (dispose >= 0 && request >= 0) expect(dispose).toBeLessThan(request);
      for (const x of e.result.effects) {
        if (x.type === 'BeginLoad' || x.type === 'StartRound') {
          const again = resolveSessionConfig(x.config, CAT2);
          expect(again.rejected).toEqual([]);
          expect(again.config).toEqual(x.config);
        }
      }
    }
    expect(lists).toBe(EXP2.edges.length);
  });

  it('T-AF-109: a lock request comes only from the gesture events', () => {
    const gestures = new Set(['StartGame', 'Retry', 'ResumeClicked', 'EscPressed', 'PlayAgain', 'ConfirmAccepted']);
    let requests = 0;
    for (const e of EXP2.edges) {
      if (!kindsOf(e).includes('RequestPointerLock')) continue;
      requests += 1;
      expect(gestures.has(typeOf(e.event) ?? ''), JSON.stringify(e.event)).toBe(true);
    }
    expect(requests).toBeGreaterThan(0);
    for (const e of EXP2.edges) {
      const type = typeOf(e.event) ?? '';
      if (['EnginePhaseChanged', 'PlatformReported', 'PointerLockChanged', 'VisibilityChanged', 'RoundEnded', 'LoadReady', 'LoadFailed', 'RuntimeFault'].includes(type)) {
        expect(kindsOf(e)).not.toContain('RequestPointerLock');
      }
    }
  });

  it('T-AF-117: nothing reachable from a new state or its effects is the event, its patch or a catalog entry', () => {
    let checked = 0;
    for (const e of EXP2.edges) {
      const forbidden = new Set<unknown>();
      if (typeof e.event === 'object' && e.event !== null) {
        forbidden.add(e.event);
        const patch: unknown = Reflect.get(e.event, 'patch');
        if (typeof patch === 'object' && patch !== null) forbidden.add(patch);
      }
      for (const c of CAT2) forbidden.add(c);
      const seen = new Set<unknown>();
      const walk = (v: unknown): void => {
        if (typeof v !== 'object' || v === null || seen.has(v)) return;
        seen.add(v);
        expect(forbidden.has(v)).toBe(false);
        for (const name of Object.getOwnPropertyNames(v)) walk(Reflect.get(v, name));
      };
      walk(e.result.state);
      walk(e.result.effects);
      checked += 1;
    }
    expect(checked).toBe(EXP2.edges.length);
  });
});

describe('reachability and liveness (T-AF-70, T-AF-110, T-AF-111)', () => {
  /** Breadth-first distance to MainMenu over the explored graph (reverse edges). */
  function distances(exp: Exploration): Map<string, number> {
    const reverse = new Map<string, string[]>();
    for (const e of exp.edges) {
      const list = reverse.get(e.to);
      if (list === undefined) reverse.set(e.to, [e.from]);
      else list.push(e.from);
    }
    const dist = new Map<string, number>();
    const queue: string[] = [];
    for (const [key, s] of exp.states) {
      if (s.screen === 'MainMenu') {
        dist.set(key, 0);
        queue.push(key);
      }
    }
    for (let head = 0; head < queue.length; head += 1) {
      const key = queue[head];
      if (key === undefined) continue;
      const d = dist.get(key) ?? 0;
      for (const from of reverse.get(key) ?? []) {
        if (!dist.has(from)) {
          dist.set(from, d + 1);
          queue.push(from);
        }
      }
    }
    return dist;
  }

  it('T-AF-70 and T-AF-111: MainMenu is reachable from every state but ErrorUnsupported, in at most four events', () => {
    for (const exp of [EXP2, EXP1]) {
      const dist = distances(exp);
      let worst = 0;
      let evaluated = 0;
      for (const [key, s] of exp.states) {
        if (s.screen === 'ErrorUnsupported') {
          expect(dist.has(key)).toBe(false);
          continue;
        }
        const d = dist.get(key);
        expect(d, s.screen + ' ' + key).toBeDefined();
        evaluated += 1;
        if (s.screen === 'Boot' || s.screen === 'Loading') {
          // Boot needs PlatformReported (1); Loading needs LoadFailed, then ToMainMenu (2).
          expect(d, s.screen).toBeLessThanOrEqual(s.screen === 'Boot' ? 1 : 2);
          continue;
        }
        worst = Math.max(worst, d ?? 0);
        expect(d, s.screen + ' ' + key).toBeLessThanOrEqual(4);
      }
      expect(evaluated).toBeGreaterThan(0);
      expect(worst).toBeGreaterThan(0);
    }
  });

  it('T-AF-110: every explored state with a resume pending has an event that changes it', () => {
    let pending = 0;
    for (const s of EXP2.states.values()) {
      if (s.pause === null || !s.pause.resuming) continue;
      pending += 1;
      const exits = [
        { type: 'PointerLockChanged', locked: true },
        { type: 'LockRequestRefused' },
        { type: 'RoundEnded', result: RES_V },
        { type: 'RuntimeFault' },
      ];
      const changed = exits.some((e) => reduceWithCatalog(CAT2, s, e).state !== s);
      expect(changed).toBe(true);
    }
    expect(pending).toBeGreaterThan(0);
  });
});

// ---- the type-space grid
const GRID_RESULT = RES_V;

function* grid(): Generator<AppState> {
  const base = initialAppStateWith(CAT2);
  const pauses: Array<PauseState | null> = [null];
  for (const reason of PAUSE_REASONS) {
    for (const view of PAUSE_VIEWS) {
      for (const resuming of [false, true]) pauses.push(Object.freeze({ reason, view, resuming }));
    }
  }
  const returns: Array<Screen | null> = [null, 'MainMenu', 'Countdown', 'Playing'];
  const loadings = [null, Object.freeze({ done: 0, total: 0 }), Object.freeze({ done: 3, total: 10 })];
  const results = [null, GRID_RESULT];
  const stores = [
    { storage: 'ok' as const, storageNoticeDismissed: false },
    { storage: 'blocked' as const, storageNoticeDismissed: true },
  ];
  for (const screen of SCREENS) {
    for (const pause of pauses) {
      for (const returnTo of returns) {
        for (const loading of loadings) {
          for (const result of results) {
            for (const store of stores) {
              yield Object.freeze({ ...base, screen, pause, returnTo, loading, result, ...store });
            }
          }
        }
      }
    }
  }
}

const GRID_STATES = 13 * 17 * 4 * 3 * 2 * 2;
const GRID_TRANSITIONS = GRID_STATES * 46;

describe('type-space grid (T-AF-101, T-AF-102, T-AF-136, T-AF-137, T-AF-142)', () => {
  it('T-AF-101: no throw and frozen results for every value the AppState type allows', () => {
    let states = 0;
    let transitions = 0;
    for (const s of grid()) {
      states += 1;
      for (const e of ALPHA) {
        const r = reduceWithCatalog(CAT2, s, e);
        expect(Object.isFrozen(r) && Object.isFrozen(r.state) && Object.isFrozen(r.effects)).toBe(true);
        transitions += 1;
      }
    }
    expect(states).toBe(10608);
    expect(states).toBe(GRID_STATES);
    expect(transitions).toBe(GRID_TRANSITIONS);
    expect(transitions).toBe(487968);
  }, 30000);

  it('T-AF-102: the selectors are total over the grid', () => {
    let states = 0;
    const targets = new Set<string | null>();
    for (const s of grid()) {
      states += 1;
      expect(typeof isSimulationRunning(s)).toBe('boolean');
      expect(typeof storageNoticeVisible(s)).toBe('boolean');
      const percent = loadingPercent(s);
      expect(Number.isInteger(percent) && percent >= 0 && percent <= 100).toBe(true);
      targets.add(focusTargetFor(s));
    }
    expect(states).toBe(GRID_STATES);
    expect(targets.has(null)).toBe(true);
    expect(targets.size).toBeGreaterThan(5);
  }, 30000);

  it('T-AF-136: a transition that changes the screen or a companion member satisfies the closure', () => {
    let changing = 0;
    let identical = 0;
    let transitions = 0;
    for (const s of grid()) {
      for (const e of ALPHA) {
        const r = reduceWithCatalog(CAT2, s, e);
        transitions += 1;
        if (r.state === s) {
          identical += 1;
          continue;
        }
        if (!companionChanged(s, r.state)) continue;
        changing += 1;
        expect(closureViolations(r.state), s.screen + ' ' + JSON.stringify(e)).toEqual([]);
      }
    }
    expect(transitions).toBe(GRID_TRANSITIONS);
    expect(changing).toBeGreaterThan(0);
    expect(identical).toBeGreaterThan(changing);
  }, 30000);

  it('T-AF-136: the oracle flags a bad state of each kind and passes a good one (fixtures)', () => {
    const good = initialAppStateWith(CAT2);
    expect(closureViolations(good)).toEqual([]);
    const paused = { ...good, screen: 'Paused' as const };
    expect(closureViolations(paused)).toContain('IV-2');
    expect(closureViolations({ ...good, screen: 'Settings' })).toContain('IV-3a');
    expect(closureViolations({ ...good, screen: 'ErrorLockLost', returnTo: 'MainMenu' })).toContain('IV-3b');
    expect(closureViolations({ ...good, returnTo: 'Playing' })).toContain('IV-3c');
    expect(closureViolations({ ...good, screen: 'Ended' })).toContain('IV-4');
    expect(closureViolations({ ...good, loading: { done: 0, total: 0 } })).toContain('IV-5');
    expect(closureViolations({ ...good, screen: 'Loading', loading: { done: 2, total: 1 } })).toContain('IV-5r');
    const resumingSettings = {
      ...good,
      screen: 'Paused' as const,
      returnTo: 'Playing' as const,
      pause: { reason: 'hidden' as const, view: 'settings' as const, resuming: true },
    };
    expect(closureViolations(resumingSettings)).toContain('IV-7');
  });

  it('T-AF-137: every returned state has the eight own data properties in order and frozen members', () => {
    const names = ['screen', 'returnTo', 'pause', 'session', 'storage', 'loading', 'result', 'storageNoticeDismissed'];
    let checked = 0;
    for (const s of grid()) {
      for (const e of ALPHA) {
        const r = reduceWithCatalog(CAT2, s, e);
        if (r.state === s) continue;
        expect(Reflect.ownKeys(r.state)).toEqual(names);
        for (const name of names) {
          const d = Object.getOwnPropertyDescriptor(r.state, name);
          expect(d !== undefined && 'value' in d && !('get' in d) && !('set' in d)).toBe(true);
        }
        if (r.state.pause !== null) {
          expect(Object.keys(r.state.pause)).toEqual(['reason', 'view', 'resuming']);
          expect(Object.isFrozen(r.state.pause)).toBe(true);
        }
        if (r.state.loading !== null) {
          expect(Object.keys(r.state.loading)).toEqual(['done', 'total']);
          expect(Object.isFrozen(r.state.loading)).toBe(true);
        }
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
    // An input with an extra own field never propagates it through a screen builder.
    const polluted = Object.freeze({ ...initialAppStateWith(CAT2), screen: 'MainMenu' as const, extra: 1 });
    const out = reduceWithCatalog(CAT2, polluted, { type: 'OpenSettings' });
    expect(Reflect.ownKeys(out.state)).toEqual(names);
  }, 30000);

  it('T-AF-142: a fault storm changes the state at most once', () => {
    let changed = 0;
    let states = 0;
    const fault = { type: 'RuntimeFault' };
    const sources = [...EXP2.states.values()];
    for (const s of [...grid(), ...sources]) {
      const first = reduceWithCatalog(CAT2, s, fault);
      const second = reduceWithCatalog(CAT2, first.state, fault);
      const third = reduceWithCatalog(CAT2, second.state, fault);
      expect(second.state).toBe(first.state);
      expect(third.state).toBe(first.state);
      states += 1;
      if (first.state !== s) changed += 1;
    }
    expect(states).toBe(GRID_STATES + sources.length);
    expect(changed).toBeGreaterThan(0);
  }, 30000);
});

describe('replay and flood (T-AF-112, T-AF-113)', () => {
  // A local xorshift32: Math.random is linted in tests too.
  const xorshift = (seed: number): (() => number) => {
    let x = seed >>> 0 || 1;
    return () => {
      x ^= x << 13;
      x >>>= 0;
      x ^= x >>> 17;
      x ^= x << 5;
      x >>>= 0;
      return x;
    };
  };

  it('T-AF-112: the same recorded events give the same states and effects, and the invariants hold', () => {
    let steps = 0;
    for (let seed = 1; seed <= 200; seed += 1) {
      const next = xorshift(seed * 2654435761);
      const events: unknown[] = [];
      for (let i = 0; i < 200; i += 1) events.push(ALPHA[next() % ALPHA.length]);
      const runs: string[] = [];
      for (let pass = 0; pass < 2; pass += 1) {
        let s = initialAppStateWith(CAT2);
        const log: string[] = [];
        for (const e of events) {
          const r = reduceWithCatalog(CAT2, s, e);
          expect(invariants(r.state, CAT2), 'seed ' + seed).toEqual([]);
          log.push(JSON.stringify([r.state, r.effects]));
          s = r.state;
          steps += 1;
        }
        runs.push(log.join('\n'));
      }
      expect(runs[0]).toBe(runs[1]);
    }
    expect(steps).toBe(200 * 200 * 2);
  }, 30000);

  it('T-AF-113: a flood of hostile and ignored events costs a comparison (hang guard, not performance)', () => {
    const hostile = [{ type: '__proto__' }, null, undefined, 5, 'StartGame', { type: 'Nonsense' }, {}];
    let count = 0;
    for (const screen of SCREENS) {
      const base = initialAppStateWith(CAT2);
      const s: AppState = Object.freeze({ ...base, screen });
      for (let i = 0; i < 50000; i += 1) {
        const e = hostile[i % hostile.length];
        const r = reduceWithCatalog(CAT2, s, e);
        if (r.state !== s || r.effects.length !== 0) throw new Error('flood changed a state');
        count += 1;
      }
    }
    expect(count).toBe(13 * 50000);
  }, 2000);
});

// ---- nfr-design tests (security-design-app-flow section 10).
// T-AFD-5 and T-AFD-7 live in app-reducer.test.ts.
describe('reachability closure (T-AFD-1)', () => {
  it('T-AFD-1: every screen is reached, nothing throws, states are frozen, one dead end', () => {
    const start = initialAppState();
    const states = new Map<string, AppState>([[keyOf(start), start]]);
    const queue: AppState[] = [start];
    let transitions = 0;
    for (let head = 0; head < queue.length; head += 1) {
      const s = queue[head];
      if (s === undefined) continue;
      for (const event of ALPHA) {
        const r = reduce(s, event as AppEvent);
        transitions += 1;
        const key = keyOf(r.state);
        if (!states.has(key)) {
          states.set(key, r.state);
          queue.push(r.state);
        }
      }
    }
    const screens = new Set<string>();
    let exits = 0;
    let withoutExit = 0;
    for (const s of states.values()) {
      screens.add(s.screen);
      expect(Object.isFrozen(s), s.screen).toBe(true);
      expect(Object.isFrozen(s.session), s.screen).toBe(true);
      const hasExit = ALPHA.some((event) => reduce(s, event as AppEvent).state !== s);
      if (hasExit) exits += 1;
      else {
        withoutExit += 1;
        expect(s.screen).toBe('ErrorUnsupported');
      }
    }
    expect([...screens].sort()).toEqual([...SCREENS].sort());
    expect(screens.size).toBe(13);
    expect(states.size).toBeGreaterThanOrEqual(300);
    expect(transitions).toBe(states.size * ALPHA.length);
    expect(exits + withoutExit).toBe(states.size);
    expect(withoutExit).toBeGreaterThan(0);
    expect(exits).toBeGreaterThan(0);
  }, 30000);
});

describe('host loop and release race (T-AFD-2, T-AFD-3)', () => {
  /**
   * The host model NC-AFD-2 of security-design-app-flow section 9: a FIFO queue; every lock request
   * is answered by a grant or by a refusal (two runs); a release is answered by a lock-false only
   * while the lock is held; BeginLoad is answered by LoadReady; StartRound by the Combat phase
   * event. The lock is held or not at the start (two runs). Returns the reduce calls one outside
   * event causes.
   */
  function chain(
    catalog: Catalog,
    from: AppState,
    first: unknown,
    grant: boolean,
    held: boolean,
  ): number {
    const queue: unknown[] = [first];
    let state = from;
    let locked = held;
    let calls = 0;
    while (queue.length > 0) {
      if (calls >= 64) return 64;
      const event = queue.shift();
      const r = reduceWithCatalog(catalog, state, event);
      calls += 1;
      state = r.state;
      for (const x of r.effects) {
        if (x.type === 'RequestPointerLock') {
          if (grant) locked = true;
          queue.push(
            grant ? { type: 'PointerLockChanged', locked: true } : { type: 'LockRequestRefused' },
          );
        } else if (x.type === 'ReleasePointerLock') {
          if (locked) {
            locked = false;
            queue.push({ type: 'PointerLockChanged', locked: false });
          }
        } else if (x.type === 'BeginLoad') {
          queue.push({ type: 'LoadReady' });
        } else if (x.type === 'StartRound') {
          queue.push({ type: 'EnginePhaseChanged', phase: 'Combat' });
        }
      }
    }
    return calls;
  }

  it('T-AFD-2: the NC-AFD-2 host model terminates, longest chain 4, none at the cap of 64', () => {
    const histogram = new Map<number, number>();
    let chains = 0;
    for (const s of EXP2.states.values()) {
      for (const event of ALPHA) {
        for (const grant of [true, false]) {
          for (const held of [true, false]) {
            const n = chain(CAT2, s, event, grant, held);
            chains += 1;
            histogram.set(n, (histogram.get(n) ?? 0) + 1);
          }
        }
      }
    }
    expect(chains).toBe(EXP2.states.size * ALPHA.length * 4);
    // Recorded from a run of the committed reducer; the design measured the same longest chain (4)
    // over its own, smaller exploration (35,904 chains). A new length is a reducer change.
    expect([...histogram.keys()].sort((x, y) => x - y)).toEqual([1, 2, 4]);
    expect(Math.max(...histogram.keys())).toBe(4);
    expect(histogram.get(64) ?? 0).toBe(0);
    expect(histogram.get(4)).toBeGreaterThan(0);
    expect(histogram.get(1)).toBe(96256);
    expect(histogram.get(2)).toBe(5184);
    expect(histogram.get(4)).toBe(128);
    expect(chains).toBe(101568);
  }, 30000);

  it('T-AFD-3: after every ReleasePointerLock transition a lock-false changes nothing', () => {
    let releases = 0;
    for (const e of EXP2.edges) {
      if (!e.result.effects.some((x) => x.type === 'ReleasePointerLock')) continue;
      for (const lost of [
        { type: 'PointerLockChanged', locked: false },
        { type: 'PointerLockChanged', locked: false, cause: 'focus-lost' },
      ]) {
        const again = reduceWithCatalog(CAT2, e.result.state, lost);
        const where = e.fromState.screen + ' ' + JSON.stringify(e.event);
        expect(again.state, where).toBe(e.result.state);
        expect(again.effects.length).toBe(0);
      }
      releases += 1;
    }
    expect(releases).toBeGreaterThan(0);
  });

  it('T-AFD-3: the first pause reason wins whichever of the two pause events arrives first', () => {
    let s = initialAppStateWith(CAT2);
    for (const e of [
      { type: 'PlatformReported', supported: true, missing: [], storage: 'ok' },
      { type: 'StartGame' },
      { type: 'LoadReady' },
      { type: 'PointerLockChanged', locked: true },
      { type: 'EnginePhaseChanged', phase: 'Combat' },
    ]) {
      s = reduceWithCatalog(CAT2, s, e).state;
    }
    expect(s.screen).toBe('Playing');
    const lost = { type: 'PointerLockChanged', locked: false };
    const hidden = { type: 'VisibilityChanged', hidden: true };
    const lockFirst = reduceWithCatalog(CAT2, reduceWithCatalog(CAT2, s, lost).state, hidden);
    expect(lockFirst.state.pause?.reason).toBe('lock-released');
    const hiddenFirst = reduceWithCatalog(CAT2, reduceWithCatalog(CAT2, s, hidden).state, lost);
    expect(hiddenFirst.state.pause?.reason).toBe('hidden');
  });
});

describe('repeat sensitivity and effect lists (T-AFD-4, T-AFD-6)', () => {
  // Pinned from a run (exploration of the real catalog, 46 events). A new row is a reducer change.
  // 'release' rows converge: the host releases again and the next lock-false changes nothing.
  // 'resume-request' repeats a gesture request. 'state-relative' rows are intended (F-AFD-1).
  const EXPECTED: Readonly<Record<string, string>> = Object.freeze({
    'About PointerLockChanged:true': 'release',
    'Controls PointerLockChanged:true': 'release',
    'Ended PointerLockChanged:true': 'release',
    'ErrorLockLost ResumeClicked': 'resume-request',
    'ErrorMapLoad PointerLockChanged:true': 'release',
    'MainMenu PointerLockChanged:true': 'release',
    'Paused/confirm-menu EscPressed': 'state-relative',
    'Paused/confirm-menu PointerLockChanged:true': 'release',
    'Paused/confirm-restart EscPressed': 'state-relative',
    'Paused/confirm-restart PointerLockChanged:true': 'release',
    'Paused/menu PointerLockChanged:true': 'release',
    'Paused/settings EscPressed': 'state-relative',
    'Paused/settings PointerLockChanged:true': 'release',
    'Settings PointerLockChanged:true': 'release',
  });

  it('T-AFD-4: applying one event twice changes the outcome in exactly the 14 pinned cases', () => {
    const found = new Map<string, string>();
    let pairs = 0;
    for (const s of EXP1.states.values()) {
      for (const event of ALPHA) {
        const first = reduceWithCatalog(CAT1, s, event);
        const second = reduceWithCatalog(CAT1, first.state, event);
        pairs += 1;
        const stateChanged = second.state !== first.state;
        if (!stateChanged && second.effects.length === 0) continue;
        const type = typeOf(event) ?? '';
        const locked: unknown =
          typeof event === 'object' && event !== null ? Reflect.get(event, 'locked') : undefined;
        const view = s.pause === null ? '' : '/' + s.pause.view + (s.pause.resuming ? '*' : '');
        const suffix = typeof locked === 'boolean' ? ':' + String(locked) : '';
        const key = s.screen + view + ' ' + type + suffix;
        const kinds = second.effects.map((x) => x.type);
        let kind = 'unclassified';
        if (stateChanged && type === 'EscPressed') {
          kind = 'state-relative';
        } else if (!stateChanged && kinds.length === 1 && kinds[0] === 'ReleasePointerLock') {
          kind = 'release';
        } else if (!stateChanged && kinds.length === 1 && kinds[0] === 'RequestPointerLock') {
          kind = 'resume-request';
        }
        found.set(key, kind);
      }
    }
    expect(pairs).toBe(EXP1.states.size * ALPHA.length);
    expect(Object.fromEntries([...found].sort())).toEqual(EXPECTED);
    expect(found.size).toBe(14);
    let relative = 0;
    for (const kind of found.values()) if (kind === 'state-relative') relative += 1;
    expect(relative).toBe(3);
  });

  it('T-AFD-6: every effect list has at most 3 effects and is frozen, with frozen effects', () => {
    let longest = 0;
    let lists = 0;
    for (const exp of [EXP2, EXP1]) {
      for (const e of exp.edges) {
        lists += 1;
        expect(Object.isFrozen(e.result.effects)).toBe(true);
        expect(e.result.effects.length).toBeLessThanOrEqual(3);
        longest = Math.max(longest, e.result.effects.length);
        for (const x of e.result.effects) expect(Object.isFrozen(x)).toBe(true);
      }
    }
    expect(lists).toBe(EXP2.edges.length + EXP1.edges.length);
    expect(longest).toBe(3);
  });
});
