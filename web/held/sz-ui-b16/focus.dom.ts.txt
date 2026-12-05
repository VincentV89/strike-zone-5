// Thin DOM shim for the Dialog (security-design-sz-ui 6.3). Each function touches the document
// inside try and returns null or false on failure. It holds no decision: the decisions live in
// dialog-logic.ts, which is tested without a DOM.
import { chooseOpener, shouldRestoreFocus } from './dialog-logic';

/** The element that has focus now, unless that is the body or nothing. */
export function readOpener(): HTMLElement | null {
  try {
    const chosen = chooseOpener<Element>(document.activeElement, document.body);
    return chosen instanceof HTMLElement ? chosen : null;
  } catch {
    return null;
  }
}

/** Focuses the element with this id, but only when `root` contains it (AM-SZ-S8). */
export function focusById(root: HTMLElement, id: string): boolean {
  try {
    const element = document.getElementById(id);
    if (element === null || !root.contains(element)) {
      return false;
    }
    element.focus();
    return true;
  } catch {
    return false;
  }
}

export function focusElement(element: HTMLElement | null): boolean {
  try {
    if (element === null) {
      return false;
    }
    element.focus();
    return true;
  } catch {
    return false;
  }
}

/** Returns focus to the opener, but only when it is still in the document and is not the body. */
export function restoreOpener(opener: HTMLElement | null): boolean {
  try {
    if (!shouldRestoreFocus<HTMLElement>(opener, document.body)) {
      return false;
    }
    return focusElement(opener);
  } catch {
    return false;
  }
}
