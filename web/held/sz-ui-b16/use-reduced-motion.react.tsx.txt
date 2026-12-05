import { useSyncExternalStore } from 'react';
import { readReducedMotion } from './format';

const QUERY = '(prefers-reduced-motion: reduce)';

function hasMatchMedia(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function';
}

// Three stable module-level functions: React keeps one subscription per mounted hook instance and
// never resubscribes (recalled behaviour, unverified). Nothing here runs at import time.
function subscribe(onChange: () => void): () => void {
  if (!hasMatchMedia()) {
    return () => {};
  }
  const query = window.matchMedia(QUERY);
  query.addEventListener('change', onChange);
  return () => {
    query.removeEventListener('change', onChange);
  };
}

function getSnapshot(): boolean {
  if (!hasMatchMedia()) {
    return false;
  }
  return readReducedMotion(window.matchMedia(QUERY));
}

function getServerSnapshot(): boolean {
  return false;
}

/**
 * True when the user asks for reduced motion. All motion in sz-ui is CSS and the tokens go to 0ms
 * under the media query, so sz-ui's own components never call this hook. The hud unit calls it once
 * at its root, because each call allocates one MediaQueryList.
 */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
