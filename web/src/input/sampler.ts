// The key and mouse sampler (rules BR-IP-20 to BR-IP-25, decisions FD-IP-1, FD-IP-2, SDD-IP-1,
// SDD-IP-3, SDD-IP-4, SDD-IP-9, SDD-IP-10).
//
// The sampler listens on one EventTarget (the DOM type is used as a type only, so this file runs
// under Node tests) and hands out one SimInput per tick. It tracks keys, buttons, edges and look
// movement only while the pointer is locked. Any lock change clears all of it.
//
// Browser events expose code, button and movementX or movementY as prototype accessors, so
// readField uses plain property reads (Reflect.get) and never the own-data read of sim-core. Every
// handler body runs in try. A failure reaches options.onError as a fresh Error with a constant
// message and is never written to the console.

import { InvariantError, NEUTRAL_INPUT } from '../sim-core/index';
import type { SimInput } from '../sim-core/index';
import { bindingForKeyCode } from './bindings';
import {
  EMPTY_INPUT_STATE,
  applyKeyEvent,
  applyLook,
  applyMouseButton,
  takeFrame,
  withKeys,
  withPointer,
} from './input-state';
import type { InputState } from './input-state';
import type { PointerLockPort } from './pointer-lock';

export interface SamplerOptions {
  readonly onError?: (error: unknown) => void;
}

export interface Sampler {
  /** One frame for a tick that will run. Drains edges and look movement. */
  sample(): SimInput;
  /** Releases every key and button and drops edges and look movement. */
  reset(): void;
  /** Removes every listener. Idempotent. */
  dispose(): void;
}

type EventField = 'code' | 'button' | 'movementX' | 'movementY';

type Site =
  | 'keydown'
  | 'keyup'
  | 'mousedown'
  | 'mouseup'
  | 'mousemove'
  | 'contextmenu'
  | 'is-locked'
  | 'dispose';

// The only place that reads an event field. Called inside a handler try.
function readField(event: object, name: EventField): unknown {
  return Reflect.get(event, name);
}

// A target or lock that is not what the code expects is a programmer error. A null target throws
// inside the try and counts as unusable.
function isUsable(source: EventTarget, lock: PointerLockPort): boolean {
  try {
    return (
      typeof source.addEventListener === 'function' &&
      typeof source.removeEventListener === 'function' &&
      typeof lock.isLocked === 'function' &&
      typeof lock.onChange === 'function'
    );
  } catch {
    return false;
  }
}

/**
 * Builds a sampler. Creation is atomic: if a registration fails, everything added so far is
 * removed and one InvariantError with a constant message is thrown.
 */
export function createSampler(source: EventTarget, lock: PointerLockPort, options?: SamplerOptions): Sampler {
  if (!isUsable(source, lock)) throw new InvariantError('createSampler: source or lock is not usable');
  const sink = options?.onError;
  let state: InputState = EMPTY_INPUT_STATE;
  let disposed = false;

  const report = (site: Site): void => {
    if (sink === undefined) return;
    try {
      sink(new Error(`input handler failed: ${site}`));
    } catch {
      // A throwing sink is dropped, so a hostile handler cannot break input.
    }
  };

  const lockedNow = (): boolean => {
    try {
      return lock.isLocked() === true;
    } catch {
      report('is-locked');
      return false;
    }
  };

  // The shared skeleton of the six handlers: nothing after dispose, nothing while unlocked, and a
  // failure is reported instead of raised. The state is assigned last inside body.
  const handle = (site: Site, body: () => void): void => {
    if (disposed || !lockedNow()) return;
    try {
      body();
    } catch {
      report(site);
    }
  };

  const prevent = (event: Event, site: Site): void => {
    try {
      event.preventDefault();
    } catch {
      report(site);
    }
  };

  const onKeyDown = (event: Event): void => {
    handle('keydown', () => {
      const code = readField(event, 'code');
      state = withKeys(state, applyKeyEvent(state.keys, { code, down: true }));
      if (bindingForKeyCode(code) !== undefined) prevent(event, 'keydown');
    });
  };
  const onKeyUp = (event: Event): void => {
    handle('keyup', () => {
      const code = readField(event, 'code');
      state = withKeys(state, applyKeyEvent(state.keys, { code, down: false }));
    });
  };
  const onMouseDown = (event: Event): void => {
    handle('mousedown', () => {
      const button = readField(event, 'button');
      state = withPointer(state, applyMouseButton(state.pointer, { button, down: true }));
    });
  };
  const onMouseUp = (event: Event): void => {
    handle('mouseup', () => {
      const button = readField(event, 'button');
      state = withPointer(state, applyMouseButton(state.pointer, { button, down: false }));
    });
  };
  const onMouseMove = (event: Event): void => {
    handle('mousemove', () => {
      const dx = readField(event, 'movementX');
      const dy = readField(event, 'movementY');
      state = withPointer(state, applyLook(state.pointer, dx, dy));
    });
  };
  const onContextMenu = (event: Event): void => {
    handle('contextmenu', () => {
      prevent(event, 'contextmenu');
    });
  };
  // Either direction of a lock change drops everything tracked (FD-IP-2).
  const onLockChange = (): void => {
    if (!disposed) state = EMPTY_INPUT_STATE;
  };

  const undo: (() => void)[] = [];
  try {
    source.addEventListener('keydown', onKeyDown);
    undo.push(() => source.removeEventListener('keydown', onKeyDown));
    source.addEventListener('keyup', onKeyUp);
    undo.push(() => source.removeEventListener('keyup', onKeyUp));
    source.addEventListener('mousedown', onMouseDown);
    undo.push(() => source.removeEventListener('mousedown', onMouseDown));
    source.addEventListener('mouseup', onMouseUp);
    undo.push(() => source.removeEventListener('mouseup', onMouseUp));
    source.addEventListener('mousemove', onMouseMove);
    undo.push(() => source.removeEventListener('mousemove', onMouseMove));
    source.addEventListener('contextmenu', onContextMenu);
    undo.push(() => source.removeEventListener('contextmenu', onContextMenu));
    undo.push(lock.onChange(onLockChange));
  } catch {
    disposed = true;
    for (const off of undo.splice(0).reverse()) {
      try {
        off();
      } catch {
        // Best effort: the construction already failed.
      }
    }
    throw new InvariantError('createSampler: could not register listeners');
  }

  return {
    sample(): SimInput {
      if (disposed) return NEUTRAL_INPUT;
      const taken = takeFrame(state, lockedNow());
      state = taken.next;
      return taken.frame;
    },
    reset(): void {
      if (!disposed) state = EMPTY_INPUT_STATE;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      state = EMPTY_INPUT_STATE;
      for (const off of undo.splice(0).reverse()) {
        try {
          off();
        } catch {
          report('dispose');
        }
      }
    },
  };
}
