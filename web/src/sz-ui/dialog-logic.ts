// Decisions of the Dialog (LG-SZ-11, AM-SZ-S11, AM-SZ-S15). Core file with no imports and no global
// names, so it runs under Node and counts toward coverage. dialog.react.tsx and focus.dom.ts only
// delegate to it.
//
// Principle: React state decides whether the dialog exists, and the DOM element mirrors it. A
// native close that React did not ask for is undone, never trusted.
//
// Browser behaviour behind this logic (a `close` event queued as a task, `cancel` on a second Esc)
// is recalled and unverified. MS-SZ-1 is the only check of it.

/** Two events closer than this many milliseconds belong to one key press. Unverified (MS-SZ-1). */
export const SAME_ESC_WINDOW_MS = 100;

export type EscapeAction = 'none' | 'resume' | 'back' | 'cancel';

/** The part of HTMLDialogElement that the logic needs. */
export interface DialogLike {
  readonly isConnected: boolean;
  readonly open: boolean;
  showModal(): void;
  /** Plain (non-modal) open, used only as the fallback of openWithFallback. */
  show?(): void;
  close(): void;
}

export interface GuardState {
  /** Event time of the last handled cancel; negative infinity when there was none. */
  readonly lastCancelStamp: number;
  /** Closes we issued whose close event has not arrived yet: 0 or 1. */
  readonly pendingOwnCloses: number;
}

export type NativeEvent =
  | { readonly kind: 'cancel'; readonly stamp: number }
  | { readonly kind: 'close'; readonly stamp: number; readonly isOpen: boolean };

export interface Decision {
  readonly state: GuardState;
  /** Call openDialog before anything else. */
  readonly reshow: boolean;
  /** Call onEscape(escapeAction) exactly once. */
  readonly escape: boolean;
  /** Cancel events only. */
  readonly preventDefault: boolean;
}

export function createGuardState(): GuardState {
  return { lastCancelStamp: Number.NEGATIVE_INFINITY, pendingOwnCloses: 0 };
}

function safeStamp(stamp: unknown): number {
  return typeof stamp === 'number' && Number.isFinite(stamp) ? stamp : Number.NEGATIVE_INFINITY;
}

/** An action counts only when it is exactly resume, back or cancel. */
function countsAsEscape(action: unknown): boolean {
  return action === 'resume' || action === 'back' || action === 'cancel';
}

function readState(state: GuardState): GuardState {
  try {
    const pending = state.pendingOwnCloses;
    return {
      lastCancelStamp: safeStamp(state.lastCancelStamp),
      pendingOwnCloses: typeof pending === 'number' && pending > 0 ? 1 : 0,
    };
  } catch {
    return createGuardState();
  }
}

function nothing(state: GuardState): Decision {
  return { state, reshow: false, escape: false, preventDefault: false };
}

export function decideNative(
  state: GuardState,
  event: NativeEvent,
  escapeAction: EscapeAction,
): Decision {
  const current = readState(state);
  try {
    if (event.kind === 'cancel') {
      return {
        state: { lastCancelStamp: safeStamp(event.stamp), pendingOwnCloses: current.pendingOwnCloses },
        reshow: false,
        escape: countsAsEscape(escapeAction),
        preventDefault: true,
      };
    }
    if (event.kind !== 'close') {
      return nothing(current);
    }
    // Rule 1 runs first so the counter is consumed by the event it belongs to. If the open-state
    // rule ran first, a stale event would leave the counter at 1 and swallow the next genuine close.
    if (current.pendingOwnCloses > 0) {
      return {
        state: { lastCancelStamp: current.lastCancelStamp, pendingOwnCloses: 0 },
        reshow: event.isOpen !== true,
        escape: false,
        preventDefault: false,
      };
    }
    if (event.isOpen === true) {
      return nothing(current);
    }
    const gap = safeStamp(event.stamp) - current.lastCancelStamp;
    const samePress = gap >= 0 && gap < SAME_ESC_WINDOW_MS;
    return {
      state: current,
      reshow: true,
      escape: countsAsEscape(escapeAction) && !samePress,
      preventDefault: false,
    };
  } catch {
    return nothing(current);
  }
}

/** Opens the dialog modally. Never throws. Returns whether the dialog is open afterwards. */
export function openDialog(dialog: DialogLike): boolean {
  try {
    if (!dialog.isConnected) {
      return false;
    }
    if (dialog.open) {
      return true;
    }
    dialog.showModal();
    return dialog.open === true;
  } catch {
    return false;
  }
}

export type OpenResult = 'modal' | 'plain' | 'failed';

/**
 * Opens the dialog modally and, when that fails, plainly (AM-SDD-SZ-12). Never throws. A plain
 * dialog is visible and its buttons work, but a non-modal dialog is recalled not to fire `cancel`
 * on Esc, so Esc-to-resume is lost in that mode (decided only by MS-SZ-1). `failed` leaves an
 * invisible dialog: prevention is a platform probe one level up (OB-SDD-SZ-6, residual RR-SZ-8).
 */
export function openWithFallback(dialog: DialogLike): OpenResult {
  if (openDialog(dialog)) {
    return 'modal';
  }
  try {
    if (!dialog.isConnected || typeof dialog.show !== 'function') {
      return 'failed';
    }
    dialog.show();
    return dialog.open === true ? 'plain' : 'failed';
  } catch {
    return 'failed';
  }
}

/** Closes an open dialog and records that one close event is expected. Never throws. */
export function closeOwned(dialog: DialogLike, state: GuardState): GuardState {
  try {
    if (dialog.open !== true) {
      return state;
    }
    dialog.close();
  } catch {
    return state;
  }
  return { lastCancelStamp: safeStamp(readState(state).lastCancelStamp), pendingOwnCloses: 1 };
}

/** The element that had focus before the dialog opened, or null when that was the body or nothing. */
export function chooseOpener<T>(active: T | null, body: T | null): T | null {
  if (active === null || active === undefined || active === body) {
    return null;
  }
  return active;
}

/** Focus goes back only to an opener that is still in the document and is not the body. */
export function shouldRestoreFocus<T extends { readonly isConnected: boolean }>(
  opener: T | null | undefined,
  body: T | null,
): boolean {
  if (opener === null || opener === undefined || opener === body) {
    return false;
  }
  try {
    return opener.isConnected === true;
  } catch {
    return false;
  }
}

/** True when the view inside the open dialog changed. The first run has no previous key. */
export function shouldRefocus(previousViewKey: string | undefined, viewKey: string): boolean {
  return previousViewKey !== undefined && previousViewKey !== viewKey;
}
