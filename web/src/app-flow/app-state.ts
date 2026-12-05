// State builders, effect constructors and small helpers of the reducer (security-design-app-flow
// SDD-AF-1, SDD-AF-2, SDD-AF-7). Split from app-reducer.ts at code generation because the reducer
// passed 400 lines (SDD-AF-14, AM-SDD-AF-10).
//
// Every AppState is made by one of five literal sites (build here; withStorage, withDismissed and
// withSession here; initialAppStateWith in app-reducer.ts): a typed local with the eight fields,
// then Object.freeze, no spread. A transition that changes the screen goes through a screen
// builder that writes all four companion members from the target screen (closure property
// CP-AF-1); the three copy helpers change one page-scoped field and copy the companions.
// Payload-free effects are shared frozen constants; the other effects and every effect list are
// fresh frozen values.

import type { MapId } from '../maps/index';
import type { SessionConfig } from '../match-setup/index';
import type {
  AppEffect,
  AppState,
  FocusTarget,
  LoadingProgress,
  PauseReason,
  PauseState,
  PauseView,
  ReduceResult,
  RoundResultView,
  Screen,
  StorageStatus,
} from './app-types';

export type PlayScreen = 'Countdown' | 'Playing';

// ---- effects
export const REQUEST_LOCK = Object.freeze({ type: 'RequestPointerLock' } as const);
export const RELEASE_LOCK = Object.freeze({ type: 'ReleasePointerLock' } as const);
export const DISPOSE_ROUND = Object.freeze({ type: 'DisposeRound' } as const);
export const RESET_ROUND = Object.freeze({ type: 'ResetRound' } as const);
export const NO_EFFECTS: readonly AppEffect[] = Object.freeze([]);

export function effects(...list: AppEffect[]): readonly AppEffect[] {
  return Object.freeze(list);
}

export function focus(target: FocusTarget): AppEffect {
  return Object.freeze({ type: 'FocusElement', target } as const);
}

export function beginLoad(config: SessionConfig<MapId>): AppEffect {
  return Object.freeze({ type: 'BeginLoad', config } as const);
}

export function startRound(config: SessionConfig<MapId>): AppEffect {
  return Object.freeze({ type: 'StartRound', config } as const);
}

export function done(state: AppState, list: readonly AppEffect[]): ReduceResult {
  return Object.freeze({ state, effects: list });
}

export function same(state: AppState): ReduceResult {
  return done(state, NO_EFFECTS);
}

// ---- state builders (SDD-AF-1, SDD-AF-2)
function build(
  state: AppState,
  screen: Screen,
  returnTo: Screen | null,
  pause: PauseState | null,
  loading: LoadingProgress | null,
  result: RoundResultView | null,
  session: SessionConfig<MapId>,
): AppState {
  const next: AppState = {
    screen,
    returnTo,
    pause,
    session,
    storage: state.storage,
    loading,
    result,
    storageNoticeDismissed: state.storageNoticeDismissed,
  };
  return Object.freeze(next);
}

export function plain(state: AppState, screen: Screen, session?: SessionConfig<MapId>): AppState {
  const target = session === undefined ? state.session : session;
  return build(state, screen, null, null, null, null, target);
}

export function menuChild(state: AppState, screen: Screen): AppState {
  return build(state, screen, 'MainMenu', null, null, null, state.session);
}

export function loadingOf(
  state: AppState,
  doneCount: number,
  total: number,
  session: SessionConfig<MapId>,
): AppState {
  const progress: LoadingProgress = { done: doneCount, total };
  return build(state, 'Loading', null, null, Object.freeze(progress), null, session);
}

export function pausedOf(
  state: AppState,
  returnTo: PlayScreen,
  reason: PauseReason,
  view: PauseView,
  resuming: boolean,
): AppState {
  const pause: PauseState = { reason, view, resuming: view === 'menu' && resuming };
  return build(state, 'Paused', returnTo, Object.freeze(pause), null, null, state.session);
}

export function lockLostOf(state: AppState, returnTo: PlayScreen): AppState {
  return build(state, 'ErrorLockLost', returnTo, null, null, null, state.session);
}

export function endedOf(state: AppState, result: RoundResultView): AppState {
  return build(state, 'Ended', null, null, null, result, state.session);
}

// The three copy helpers change one page-scoped field and copy the companions unchanged.
export function withStorage(state: AppState, storage: StorageStatus): AppState {
  const next: AppState = {
    screen: state.screen,
    returnTo: state.returnTo,
    pause: state.pause,
    session: state.session,
    storage,
    loading: state.loading,
    result: state.result,
    storageNoticeDismissed: state.storageNoticeDismissed,
  };
  return Object.freeze(next);
}

export function withDismissed(state: AppState): AppState {
  const next: AppState = {
    screen: state.screen,
    returnTo: state.returnTo,
    pause: state.pause,
    session: state.session,
    storage: state.storage,
    loading: state.loading,
    result: state.result,
    storageNoticeDismissed: true,
  };
  return Object.freeze(next);
}

export function withSession(state: AppState, session: SessionConfig<MapId>): AppState {
  const next: AppState = {
    screen: state.screen,
    returnTo: state.returnTo,
    pause: state.pause,
    session,
    storage: state.storage,
    loading: state.loading,
    result: state.result,
    storageNoticeDismissed: state.storageNoticeDismissed,
  };
  return Object.freeze(next);
}

// ---- small helpers
export function playReturn(returnTo: Screen | null): PlayScreen | null {
  return returnTo === 'Countdown' || returnTo === 'Playing' ? returnTo : null;
}

export function sameSession(a: SessionConfig<MapId>, b: SessionConfig<MapId>): boolean {
  return a.mapId === b.mapId && a.botCount === b.botCount && a.difficulty === b.difficulty;
}
