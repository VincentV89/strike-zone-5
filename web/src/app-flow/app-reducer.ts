// The reducer of app-flow (business-logic-model-app-flow 6; business-rules-app-flow BR-AF-01 to
// BR-AF-75; security-design-app-flow SDD-AF-1 to SDD-AF-12).
//
// reduce(state, event) is pure and total. It returns a frozen { state, effects } and the identical
// state object with the shared empty effect list when the event changes nothing. Shapes fixed by
// the NFR design:
//   - every AppState is made by one of five literal sites (app-state.ts and initialAppStateWith
//     here: a typed local, then Object.freeze; no spread anywhere), and a transition that changes
//     the screen writes all four companion members from the target screen through a screen
//     builder of app-state.ts (closure property CP-AF-1);
//   - companion members (pause, loading, returnTo) are read only where a rule consults them, and
//     a null one means the unchanged state (guard sites G-1 to G-3);
//   - resolveSessionConfig is called in one place, `resolved`;
//   - statement order of reduceWithCatalog: R0 decode, R1 ErrorUnsupported absorbs, R2 events that
//     do not depend on the screen, R3 a lock seen on a lock-free screen, R4 one handler per
//     screen, R5 the unchanged state.

import { MAP_CATALOG } from '../maps/index';
import type { MapId } from '../maps/index';
import { resolveSessionConfig } from '../match-setup/index';
import type { SessionConfig } from '../match-setup/index';
import {
  DISPOSE_ROUND,
  RELEASE_LOCK,
  REQUEST_LOCK,
  RESET_ROUND,
  NO_EFFECTS,
  beginLoad,
  done,
  effects,
  endedOf,
  focus,
  loadingOf,
  lockLostOf,
  menuChild,
  pausedOf,
  plain,
  playReturn,
  same,
  sameSession,
  startRound,
  withDismissed,
  withSession,
  withStorage,
} from './app-state';
import type { PlayScreen } from './app-state';
import { APP_CONFIG } from './app-types';
import type {
  AppEvent,
  AppState,
  Catalog,
  FocusTarget,
  PauseState,
  ReduceResult,
  Screen,
  StorageStatus,
} from './app-types';
import { decodeEvent } from './event-gate';
import type { DecodedEvent } from './event-gate';

/** The one call of the resolver (SDD-AF-6). Its result is fresh, frozen and total. */
function resolved(catalog: Catalog, raw: unknown): SessionConfig<MapId> {
  return resolveSessionConfig(raw, catalog).config;
}

/** Keeps the identity of the current session when the resolved one is equal to it. */
function stable(state: AppState, config: SessionConfig<MapId>): SessionConfig<MapId> {
  return sameSession(config, state.session) ? state.session : config;
}

function isLockFree(screen: Screen): boolean {
  return (
    screen === 'MainMenu' ||
    screen === 'Settings' ||
    screen === 'Controls' ||
    screen === 'About' ||
    screen === 'Ended' ||
    screen === 'ErrorMapLoad'
  );
}

function isFaultScreen(screen: Screen): boolean {
  return (
    screen === 'Loading' ||
    screen === 'Countdown' ||
    screen === 'Playing' ||
    screen === 'Paused' ||
    screen === 'ErrorLockLost'
  );
}

function fault(state: AppState): ReduceResult {
  return done(plain(state, 'ErrorMapLoad'), effects(DISPOSE_ROUND, RELEASE_LOCK));
}

/** Entering the main menu from a round or an error resets the session to the defaults. */
function toMainMenu(catalog: Catalog, state: AppState): ReduceResult {
  const session = stable(state, resolved(catalog, undefined));
  return done(plain(state, 'MainMenu', session), effects(DISPOSE_ROUND, focus('play-game')));
}

/** RoundEnded and BadRoundEnded in the three screens that accept them; null for any other event. */
function roundEnded(state: AppState, d: DecodedEvent): ReduceResult | null {
  if (d.type === 'BadRoundEnded') return fault(state);
  if (d.type === 'RoundEnded') return done(endedOf(state, d.result), effects(RELEASE_LOCK));
  return null;
}

// ---- handlers, one per screen
function boot(state: AppState, d: DecodedEvent): ReduceResult {
  if (d.type !== 'PlatformReported') return same(state);
  if (!d.supported) return done(plain(state, 'ErrorUnsupported'), effects(focus('heading')));
  const menu = plain(state, 'MainMenu');
  const next = d.storage === 'blocked' ? withStorage(menu, 'blocked') : menu;
  return done(next, effects(focus('play-game')));
}

function mainMenu(catalog: Catalog, state: AppState, d: DecodedEvent): ReduceResult {
  switch (d.type) {
    case 'SetupChanged': {
      const patch = d.patch;
      const merged = {
        mapId: patch.mapId === undefined ? state.session.mapId : patch.mapId,
        botCount: patch.botCount === undefined ? state.session.botCount : patch.botCount,
        difficulty: patch.difficulty === undefined ? state.session.difficulty : patch.difficulty,
      };
      const config = resolved(catalog, merged);
      return sameSession(config, state.session) ? same(state) : same(withSession(state, config));
    }
    case 'StartGame': {
      const session = stable(state, resolved(catalog, state.session));
      return done(loadingOf(state, 0, 0, session), effects(REQUEST_LOCK, beginLoad(session)));
    }
    case 'OpenSettings':
      return done(menuChild(state, 'Settings'), effects(focus('settings-first')));
    case 'OpenControls':
      return done(menuChild(state, 'Controls'), effects(focus('back')));
    case 'OpenAbout':
      return done(menuChild(state, 'About'), effects(focus('back')));
    default:
      return same(state);
  }
}

function menuChildScreen(state: AppState, d: DecodedEvent): ReduceResult {
  if (d.type !== 'Back' && d.type !== 'EscPressed') return same(state);
  const opener: FocusTarget =
    state.screen === 'Settings'
      ? 'opener-settings'
      : state.screen === 'Controls'
        ? 'opener-controls'
        : 'opener-about';
  return done(plain(state, 'MainMenu'), effects(focus(opener)));
}

function loadingScreen(catalog: Catalog, state: AppState, d: DecodedEvent): ReduceResult {
  switch (d.type) {
    case 'LoadProgress': {
      const current = state.loading;
      if (current === null) return same(state); // G-1
      if (d.total < 1 || d.total > APP_CONFIG.MAX_LOAD_STEPS) return same(state);
      if (d.done < 0 || d.done > d.total || d.done < current.done) return same(state);
      if (current.total !== 0 && d.total !== current.total) return same(state);
      if (d.done === current.done && d.total === current.total) return same(state);
      // "+ 0" turns a negative zero into a zero.
      return same(loadingOf(state, d.done + 0, d.total + 0, state.session));
    }
    case 'LoadReady': {
      const session = stable(state, resolved(catalog, state.session));
      return done(plain(state, 'Countdown', session), effects(startRound(session)));
    }
    case 'LoadFailed':
      return done(plain(state, 'ErrorMapLoad'), effects(RELEASE_LOCK));
    default:
      return same(state);
  }
}

/** Lock loss and hidden tab in Countdown and Playing (BR-AF-41 to BR-AF-43). */
function gameplay(state: AppState, d: DecodedEvent, from: PlayScreen): ReduceResult {
  if (d.type === 'PointerLockChanged' && !d.locked) {
    return d.cause === 'focus-lost'
      ? same(lockLostOf(state, from))
      : same(pausedOf(state, from, 'lock-released', 'menu', false));
  }
  if (d.type === 'VisibilityChanged' && d.hidden) {
    return done(pausedOf(state, from, 'hidden', 'menu', false), effects(RELEASE_LOCK));
  }
  return same(state);
}

function countdown(state: AppState, d: DecodedEvent): ReduceResult {
  if (d.type === 'EnginePhaseChanged') {
    return d.phase === 'Combat'
      ? done(plain(state, 'Playing'), effects(focus('canvas')))
      : same(lockLostOf(state, 'Playing'));
  }
  return gameplay(state, d, 'Countdown');
}

function playing(state: AppState, d: DecodedEvent): ReduceResult {
  return roundEnded(state, d) ?? gameplay(state, d, 'Playing');
}

function paused(catalog: Catalog, state: AppState, d: DecodedEvent): ReduceResult {
  const ended = roundEnded(state, d);
  if (ended !== null) return ended;
  const pause = state.pause;
  const back = playReturn(state.returnTo);
  if (pause === null || back === null) return same(state); // G-2
  if (d.type === 'EnginePhaseChanged') {
    return back === 'Countdown'
      ? same(pausedOf(state, 'Playing', pause.reason, pause.view, pause.resuming))
      : same(state);
  }
  if (d.type === 'PointerLockChanged' && d.locked) {
    if (pause.view === 'menu' && pause.resuming) {
      return done(plain(state, back), back === 'Playing' ? effects(focus('canvas')) : NO_EFFECTS);
    }
    return done(state, effects(RELEASE_LOCK));
  }
  if (pause.view === 'menu') return pausedMenu(state, d, pause, back);
  if (pause.view === 'settings') {
    return d.type === 'Back' || d.type === 'EscPressed'
      ? same(pausedOf(state, back, pause.reason, 'menu', false))
      : same(state);
  }
  return pausedConfirm(catalog, state, d, pause, back);
}

function pausedMenu(
  state: AppState,
  d: DecodedEvent,
  pause: PauseState,
  back: PlayScreen,
): ReduceResult {
  if (d.type === 'ResumeClicked' || d.type === 'EscPressed') {
    return pause.resuming
      ? same(state)
      : done(pausedOf(state, back, pause.reason, 'menu', true), effects(REQUEST_LOCK));
  }
  if (d.type === 'LockRequestRefused') {
    return pause.resuming ? same(lockLostOf(state, back)) : same(state);
  }
  if (pause.resuming) return same(state);
  if (d.type === 'OpenSettings') {
    return same(pausedOf(state, back, pause.reason, 'settings', false));
  }
  if (d.type === 'RestartRequested') {
    return same(pausedOf(state, back, pause.reason, 'confirm-restart', false));
  }
  if (d.type === 'ToMainMenu') {
    return same(pausedOf(state, back, pause.reason, 'confirm-menu', false));
  }
  return same(state);
}

function pausedConfirm(
  catalog: Catalog,
  state: AppState,
  d: DecodedEvent,
  pause: PauseState,
  back: PlayScreen,
): ReduceResult {
  if (d.type === 'Cancelled' || d.type === 'Back' || d.type === 'EscPressed') {
    return same(pausedOf(state, back, pause.reason, 'menu', false));
  }
  if (d.type !== 'ConfirmAccepted') return same(state);
  if (pause.view === 'confirm-restart') {
    return done(plain(state, 'Countdown'), effects(RESET_ROUND, REQUEST_LOCK));
  }
  return toMainMenu(catalog, state);
}

function ended(catalog: Catalog, state: AppState, d: DecodedEvent): ReduceResult {
  if (d.type === 'PlayAgain') {
    return done(plain(state, 'Countdown'), effects(RESET_ROUND, REQUEST_LOCK));
  }
  return d.type === 'ToMainMenu' ? toMainMenu(catalog, state) : same(state);
}

function errorLockLost(state: AppState, d: DecodedEvent): ReduceResult {
  const finished = roundEnded(state, d);
  if (finished !== null) return finished;
  const back = playReturn(state.returnTo);
  if (back === null) return same(state); // G-3
  switch (d.type) {
    case 'EnginePhaseChanged':
      return back === 'Countdown' ? same(lockLostOf(state, 'Playing')) : same(state);
    case 'ResumeClicked':
      return done(state, effects(REQUEST_LOCK));
    case 'PointerLockChanged':
      if (!d.locked) return same(state);
      return done(plain(state, back), back === 'Playing' ? effects(focus('canvas')) : NO_EFFECTS);
    case 'OpenPauseMenu':
      return same(pausedOf(state, back, 'lock-released', 'menu', false));
    default:
      return same(state);
  }
}

function errorMapLoad(catalog: Catalog, state: AppState, d: DecodedEvent): ReduceResult {
  if (d.type === 'Retry') {
    const session = stable(state, resolved(catalog, state.session));
    return done(
      loadingOf(state, 0, 0, session),
      effects(DISPOSE_ROUND, REQUEST_LOCK, beginLoad(session)),
    );
  }
  return d.type === 'ToMainMenu' ? toMainMenu(catalog, state) : same(state);
}

/** reduce against an explicit catalog. Not exported by the barrel; the unit's tests use it. */
export function reduceWithCatalog(catalog: Catalog, state: AppState, event: unknown): ReduceResult {
  const d = decodeEvent(event); // R0
  if (d === null) return same(state);
  if (state.screen === 'ErrorUnsupported') return same(state); // R1
  switch (d.type) {
    // R2: events that do not depend on the screen
    case 'StorageChanged': {
      const next: StorageStatus = state.storage === 'blocked' ? 'blocked' : d.status;
      return next === state.storage ? same(state) : same(withStorage(state, next));
    }
    case 'DismissStorageNotice':
      return state.storageNoticeDismissed ? same(state) : same(withDismissed(state));
    case 'RuntimeFault':
      return isFaultScreen(state.screen) ? fault(state) : same(state);
    default:
      break;
  }
  // R3: a lock granted where nothing may hold it
  if (d.type === 'PointerLockChanged' && d.locked && isLockFree(state.screen)) {
    return done(state, effects(RELEASE_LOCK));
  }
  switch (state.screen) {
    // R4
    case 'Boot':
      return boot(state, d);
    case 'MainMenu':
      return mainMenu(catalog, state, d);
    case 'Settings':
    case 'Controls':
    case 'About':
      return menuChildScreen(state, d);
    case 'Loading':
      return loadingScreen(catalog, state, d);
    case 'Countdown':
      return countdown(state, d);
    case 'Playing':
      return playing(state, d);
    case 'Paused':
      return paused(catalog, state, d);
    case 'Ended':
      return ended(catalog, state, d);
    case 'ErrorLockLost':
      return errorLockLost(state, d);
    case 'ErrorMapLoad':
      return errorMapLoad(catalog, state, d);
    default:
      return same(state); // R5
  }
}

/** The published reducer: reduceWithCatalog bound to the real catalog. */
export function reduce(state: AppState, event: AppEvent): ReduceResult {
  return reduceWithCatalog(MAP_CATALOG, state, event);
}

export function initialAppStateWith(catalog: Catalog): AppState {
  const initial: AppState = {
    screen: 'Boot',
    returnTo: null,
    pause: null,
    session: resolved(catalog, undefined),
    storage: 'ok',
    loading: null,
    result: null,
    storageNoticeDismissed: false,
  };
  return Object.freeze(initial);
}

export function initialAppState(): AppState {
  return initialAppStateWith(MAP_CATALOG);
}
