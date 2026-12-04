// Types and closed vocabularies of app-flow (domain-entities-app-flow sections 3, 5, 6 and 10;
// security-design-app-flow SDD-AF-13).
//
// The unit has no state of its own: AppState is a frozen value replaced by a pure reducer. The
// closed lists below are the source of the unions that carry no payload, so a list and its union
// agree by construction. The event and effect unions have payloads; their name lists are checked
// at compile time against the union (the two *_COMPLETE constants) and again by a scan test.
// Every import here is type-only; the maps catalog is named in a type query (SDD-AF-8).

import type { MAP_CATALOG, MapId } from '../maps/index';
import type { SessionConfig } from '../match-setup/index';
import type { StorageStatus } from '../settings/index';
import type { GameView, RoundResultView } from '../round-engine/index';

export type { GameView, RoundResultView, StorageStatus };

/** The catalog type of the published reducer. Tests may pass a fixture of the same type. */
export type Catalog = typeof MAP_CATALOG;

export const SCREENS = Object.freeze([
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
] as const);
export type Screen = (typeof SCREENS)[number];

export const PAUSE_REASONS = Object.freeze(['lock-released', 'hidden'] as const);
export type PauseReason = (typeof PAUSE_REASONS)[number];

export const PAUSE_VIEWS = Object.freeze([
  'menu',
  'settings',
  'confirm-restart',
  'confirm-menu',
] as const);
export type PauseView = (typeof PAUSE_VIEWS)[number];

export const FOCUS_TARGETS = Object.freeze([
  'heading',
  'play-game',
  'settings-first',
  'back',
  'canvas',
  'resume',
  'cancel',
  'play-again',
  'click-to-resume',
  'retry',
  'opener-settings',
  'opener-controls',
  'opener-about',
] as const);
export type FocusTarget = (typeof FOCUS_TARGETS)[number];

export interface PauseState {
  readonly reason: PauseReason;
  readonly view: PauseView;
  /** True after Resume was asked and before the lock result arrives. Only with view 'menu'. */
  readonly resuming: boolean;
}

export interface LoadingProgress {
  readonly done: number;
  /** 0 means unknown until the first accepted LoadProgress. */
  readonly total: number;
}

export interface AppState {
  readonly screen: Screen;
  readonly returnTo: Screen | null;
  readonly pause: PauseState | null;
  readonly session: SessionConfig<MapId>;
  readonly storage: StorageStatus;
  readonly loading: LoadingProgress | null;
  readonly result: RoundResultView | null;
  readonly storageNoticeDismissed: boolean;
}

/** Patch of a SetupChanged event. Any value may arrive; the resolver judges it. */
export interface PatchLike {
  readonly mapId?: unknown;
  readonly botCount?: unknown;
  readonly difficulty?: unknown;
}

export type AppEvent =
  | {
      readonly type: 'PlatformReported';
      readonly supported: boolean;
      readonly missing: readonly string[];
      readonly storage: 'ok' | 'blocked';
    }
  | { readonly type: 'StorageChanged'; readonly status: StorageStatus }
  | { readonly type: 'DismissStorageNotice' }
  | { readonly type: 'SetupChanged'; readonly patch: PatchLike }
  | { readonly type: 'StartGame' }
  | { readonly type: 'OpenSettings' }
  | { readonly type: 'OpenControls' }
  | { readonly type: 'OpenAbout' }
  | { readonly type: 'Back' }
  | { readonly type: 'EscPressed' }
  | { readonly type: 'LoadProgress'; readonly done: number; readonly total: number }
  | { readonly type: 'LoadReady' }
  | { readonly type: 'LoadFailed' }
  | { readonly type: 'EnginePhaseChanged'; readonly phase: 'Combat' | 'AwaitingLock' }
  | { readonly type: 'PointerLockChanged'; readonly locked: boolean; readonly cause?: 'focus-lost' }
  | { readonly type: 'LockRequestRefused' }
  | { readonly type: 'VisibilityChanged'; readonly hidden: boolean }
  | { readonly type: 'ResumeClicked' }
  | { readonly type: 'OpenPauseMenu' }
  | { readonly type: 'RestartRequested' }
  | { readonly type: 'ToMainMenu' }
  | { readonly type: 'ConfirmAccepted' }
  | { readonly type: 'Cancelled' }
  | { readonly type: 'RoundEnded'; readonly result: RoundResultView }
  | { readonly type: 'PlayAgain' }
  | { readonly type: 'Retry' }
  | { readonly type: 'RuntimeFault' };

export type AppEffect =
  | { readonly type: 'BeginLoad'; readonly config: SessionConfig<MapId> }
  | { readonly type: 'StartRound'; readonly config: SessionConfig<MapId> }
  | { readonly type: 'ResetRound' }
  | { readonly type: 'DisposeRound' }
  | { readonly type: 'RequestPointerLock' }
  | { readonly type: 'ReleasePointerLock' }
  | { readonly type: 'FocusElement'; readonly target: FocusTarget };

export interface ReduceResult {
  readonly state: AppState;
  readonly effects: readonly AppEffect[];
}

export const EVENT_NAMES = Object.freeze([
  'PlatformReported',
  'StorageChanged',
  'DismissStorageNotice',
  'SetupChanged',
  'StartGame',
  'OpenSettings',
  'OpenControls',
  'OpenAbout',
  'Back',
  'EscPressed',
  'LoadProgress',
  'LoadReady',
  'LoadFailed',
  'EnginePhaseChanged',
  'PointerLockChanged',
  'LockRequestRefused',
  'VisibilityChanged',
  'ResumeClicked',
  'OpenPauseMenu',
  'RestartRequested',
  'ToMainMenu',
  'ConfirmAccepted',
  'Cancelled',
  'RoundEnded',
  'PlayAgain',
  'Retry',
  'RuntimeFault',
] as const satisfies readonly AppEvent['type'][]);

export const EFFECT_NAMES = Object.freeze([
  'BeginLoad',
  'StartRound',
  'ResetRound',
  'DisposeRound',
  'RequestPointerLock',
  'ReleasePointerLock',
  'FocusElement',
] as const satisfies readonly AppEffect['type'][]);

// Compile-time completeness: each constant below is assignable only while every union member is
// named in its list. A missing name makes the type `never` and the assignment fails to compile.
type EventListComplete = [Exclude<AppEvent['type'], (typeof EVENT_NAMES)[number]>] extends [never]
  ? true
  : never;
type EffectListComplete = [Exclude<AppEffect['type'], (typeof EFFECT_NAMES)[number]>] extends [
  never,
]
  ? true
  : never;
export const EVENT_LIST_COMPLETE: EventListComplete = true;
export const EFFECT_LIST_COMPLETE: EffectListComplete = true;

export const APP_CONFIG = Object.freeze({
  /** Judgement constant (OI-AF-4): the real load has materials + 2 steps (10 for Map 1). */
  MAX_LOAD_STEPS: 1000,
} as const);
