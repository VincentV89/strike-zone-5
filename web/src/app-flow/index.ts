// Public surface of app-flow (contract-app-flow; domain-entities-app-flow section 9).
//
// Other features import this unit only through this file: `../app-flow/index`. The bare directory
// form fails the import-graph check. A new export is a contract change for ui-screens and
// game-runtime: update the name lists in public-surface.test.ts in the same review.
// reduceWithCatalog, initialAppStateWith, decodeEvent, readProp, isEmptyList, APP_CONFIG and the
// closed name lists are not exported.

export { reduce, initialAppState } from './app-reducer';
export {
  focusTargetFor,
  isSimulationRunning,
  loadingPercent,
  storageNoticeVisible,
} from './app-selectors';
export type {
  AppEffect,
  AppEvent,
  AppState,
  FocusTarget,
  GameView,
  LoadingProgress,
  PauseReason,
  PauseState,
  PauseView,
  ReduceResult,
  RoundResultView,
  Screen,
} from './app-types';
