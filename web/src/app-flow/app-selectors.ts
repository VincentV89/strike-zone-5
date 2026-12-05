// The four pure selectors of app-flow (business-rules-app-flow BR-AF-18, 31, 39, 67;
// security-design-app-flow SDD-AF-9, SDD-AF-12). They run in the React render path, so each is
// total for every value the AppState type allows: a null companion member reads as "no
// information" and gives a closed default. Each uses a switch or plain comparisons, never a table
// lookup, and no Math function.

import type { AppState, FocusTarget } from './app-types';

/** True exactly for the screens on which the engine is stepped. */
export function isSimulationRunning(state: AppState): boolean {
  switch (state.screen) {
    case 'Countdown':
    case 'Playing':
      return true;
    default:
      return false;
  }
}

/**
 * Integer percent 0 to 100 of the load, by integer division (no Math.floor). Anything that is not
 * a sensible progress, including NaN, gives 0 (accept form).
 */
export function loadingPercent(state: AppState): number {
  const progress = state.loading;
  if (progress === null) return 0;
  const { done, total } = progress;
  if (!Number.isInteger(done) || !Number.isInteger(total)) return 0;
  if (!(total >= 1 && done >= 0 && done <= total)) return 0;
  const scaled = done * 100;
  return (scaled - (scaled % total)) / total;
}

/** The S-10c banner: blocked storage, not dismissed, on a menu screen or pause settings. */
export function storageNoticeVisible(state: AppState): boolean {
  if (state.storage !== 'blocked' || state.storageNoticeDismissed) return false;
  switch (state.screen) {
    case 'MainMenu':
    case 'Settings':
    case 'Controls':
    case 'About':
      return true;
    case 'Paused': {
      const pause = state.pause;
      return pause !== null && pause.view === 'settings';
    }
    default:
      return false;
  }
}

/** The element to focus on arrival at the screen (interaction-spec section 2). */
export function focusTargetFor(state: AppState): FocusTarget | null {
  switch (state.screen) {
    case 'ErrorUnsupported':
      return 'heading';
    case 'MainMenu':
      return 'play-game';
    case 'Settings':
      return 'settings-first';
    case 'Controls':
    case 'About':
      return 'back';
    case 'Playing':
      return 'canvas';
    case 'Ended':
      return 'play-again';
    case 'ErrorLockLost':
      return 'click-to-resume';
    case 'ErrorMapLoad':
      return 'retry';
    case 'Paused': {
      const pause = state.pause;
      if (pause === null) return null;
      if (pause.view === 'menu') return 'resume';
      return pause.view === 'settings' ? 'settings-first' : 'cancel';
    }
    default:
      return null;
  }
}
