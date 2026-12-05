// Pure input state and frame building (rules BR-IP-6 to BR-IP-19, decisions SDD-IP-2, SDD-IP-5).
//
// Every function here is pure and total. A reducer returns the same state reference when nothing
// changes and a fresh frozen literal otherwise. No function reads a DOM event: the sampler
// extracts four values and passes them in as unknown, so this file can be fuzzed with plain
// values. Nothing is spread and no object is used as a dictionary.

import { NEUTRAL_INPUT } from '../sim-core/index';
import type { SimInput, SlotSelection } from '../sim-core/index';
import { bindingForKeyCode, bindingForMouseButton } from './bindings';

export interface KeyState {
  /** Held key codes: sorted, unique, only codes of bound key rows. */
  readonly held: readonly string[];
  readonly jump: boolean;
  readonly reload: boolean;
  readonly slot: SlotSelection;
}

export interface PointerState {
  readonly fireDown: boolean;
  readonly scopeDown: boolean;
  readonly firePressed: boolean;
  /** DOM sign: + is right. */
  readonly lookX: number;
  /** DOM sign: + is down. */
  readonly lookY: number;
}

export interface InputState {
  readonly keys: KeyState;
  readonly pointer: PointerState;
}

// A look component above this magnitude is skipped like a non-finite one (SEC-IP-04, amendment
// AM-NFR-IP-2). Judgement constant; a real device cannot report 10,000 px in one event.
const LOOK_EVENT_LIMIT = 10000;

export const EMPTY_INPUT_STATE: InputState = Object.freeze({
  keys: Object.freeze({ held: Object.freeze([]), jump: false, reload: false, slot: 0 }),
  pointer: Object.freeze({ fireDown: false, scopeDown: false, firePressed: false, lookX: 0, lookY: 0 }),
});

function makeKeys(held: readonly string[], jump: boolean, reload: boolean, slot: SlotSelection): KeyState {
  return Object.freeze({ held, jump, reload, slot });
}

function makePointer(
  fireDown: boolean,
  scopeDown: boolean,
  firePressed: boolean,
  lookX: number,
  lookY: number,
): PointerState {
  return Object.freeze({ fireDown, scopeDown, firePressed, lookX, lookY });
}

/** A copy of the state with other key state. Same reference when the key state is the same. */
export function withKeys(state: InputState, keys: KeyState): InputState {
  return keys === state.keys ? state : Object.freeze({ keys, pointer: state.pointer });
}

/** A copy of the state with other pointer state. Same reference when it is the same. */
export function withPointer(state: InputState, pointer: PointerState): InputState {
  return pointer === state.pointer ? state : Object.freeze({ keys: state.keys, pointer });
}

// Inserts a code that is not in the list yet, keeping the list sorted. At most 11 entries.
function insertSorted(held: readonly string[], code: string): readonly string[] {
  const out: string[] = [];
  let placed = false;
  for (const entry of held) {
    if (!placed && code < entry) {
      out.push(code);
      placed = true;
    }
    out.push(entry);
  }
  if (!placed) out.push(code);
  return Object.freeze(out);
}

function removeCode(held: readonly string[], code: string): readonly string[] {
  const out: string[] = [];
  for (const entry of held) {
    if (entry !== code) out.push(entry);
  }
  return Object.freeze(out);
}

// The edge that a first key-down of a bound key sets. Held-only keys leave the edges alone.
function edgesFor(action: string, keys: KeyState, held: readonly string[]): KeyState {
  switch (action) {
    case 'jump':
      return makeKeys(held, true, keys.reload, keys.slot);
    case 'reload':
      return makeKeys(held, keys.jump, true, keys.slot);
    case 'weapon-1':
      return makeKeys(held, keys.jump, keys.reload, 1);
    case 'weapon-2':
      return makeKeys(held, keys.jump, keys.reload, 2);
    case 'weapon-3':
      return makeKeys(held, keys.jump, keys.reload, 3);
    default:
      return makeKeys(held, keys.jump, keys.reload, keys.slot);
  }
}

/**
 * Applies one key event. Total: a non-string code, an unbound code, Esc, an auto-repeat down and
 * an up of a key that is not held all return the same state reference.
 */
export function applyKeyEvent(state: KeyState, event: { code: unknown; down: boolean }): KeyState {
  const binding = bindingForKeyCode(event.code);
  if (binding === undefined) return state;
  const held = state.held.includes(binding.code);
  if (event.down) {
    if (held) return state;
    return edgesFor(binding.action, state, insertSorted(state.held, binding.code));
  }
  if (!held) return state;
  return makeKeys(removeCode(state.held, binding.code), state.jump, state.reload, state.slot);
}

/** Applies one mouse button event. Buttons other than 0 (fire) and 2 (scope) are ignored. */
export function applyMouseButton(state: PointerState, event: { button: unknown; down: boolean }): PointerState {
  const binding = bindingForMouseButton(event.button);
  if (binding === undefined) return state;
  if (binding.action === 'fire') {
    if (event.down) {
      if (state.fireDown) return state;
      return makePointer(true, state.scopeDown, true, state.lookX, state.lookY);
    }
    if (!state.fireDown) return state;
    return makePointer(false, state.scopeDown, state.firePressed, state.lookX, state.lookY);
  }
  // The only other mouse button row is scope: it follows the button, press and release alike.
  if (event.down === state.scopeDown) return state;
  return makePointer(state.fireDown, event.down, state.firePressed, state.lookX, state.lookY);
}

function acceptLook(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= LOOK_EVENT_LIMIT;
}

// A sum that would not be finite keeps the old value. Sums start at +0 and +0 + -0 is +0, so an
// idle mouse never gives -0.
function addLook(current: number, delta: unknown): number {
  if (!acceptLook(delta)) return current;
  const sum = current + delta;
  return Number.isFinite(sum) ? sum : current;
}

/** Adds the two movement components. A bad component is skipped alone. */
export function applyLook(state: PointerState, dx: unknown, dy: unknown): PointerState {
  const lookX = addLook(state.lookX, dx);
  const lookY = addLook(state.lookY, dy);
  if (lookX === state.lookX && lookY === state.lookY) return state;
  return makePointer(state.fireDown, state.scopeDown, state.firePressed, lookX, lookY);
}

interface HeldFlags {
  readonly forward: number;
  readonly right: number;
  readonly sprint: boolean;
  readonly crouch: boolean;
}

// Reads the held codes back through the bindings table, so this file holds no key literal.
function heldFlags(held: readonly string[]): HeldFlags {
  let forward = 0;
  let right = 0;
  let sprint = false;
  let crouch = false;
  for (const code of held) {
    const binding = bindingForKeyCode(code);
    if (binding === undefined) continue;
    switch (binding.action) {
      case 'move-forward':
        forward += 1;
        break;
      case 'move-back':
        forward -= 1;
        break;
      case 'move-right':
        right += 1;
        break;
      case 'move-left':
        right -= 1;
        break;
      case 'sprint':
        sprint = true;
        break;
      case 'crouch':
        crouch = true;
        break;
      default:
        break;
    }
  }
  return { forward, right, sprint, crouch };
}

/**
 * Builds the frame for one tick. While locked the frame is a fresh frozen literal with exactly
 * the 13 SimInput own data fields (obligation OB-8 of sim-core). While unlocked it is the shared
 * NEUTRAL_INPUT and the next state is empty, so nothing tracked before can leak into a later lock.
 * The next state keeps holds and clears edges and look sums (BR-IP-17).
 */
export function takeFrame(state: InputState, locked: boolean): { frame: SimInput; next: InputState } {
  if (!locked) return { frame: NEUTRAL_INPUT, next: EMPTY_INPUT_STATE };
  const flags = heldFlags(state.keys.held);
  const { keys, pointer } = state;
  const frame: SimInput = {
    moveForward: flags.forward,
    moveRight: flags.right,
    lookDeltaX: pointer.lookX,
    lookDeltaY: pointer.lookY,
    fireHeld: pointer.fireDown || pointer.firePressed,
    firePressed: pointer.firePressed,
    scopeHeld: pointer.scopeDown,
    reloadPressed: keys.reload,
    jumpPressed: keys.jump,
    sprintHeld: flags.sprint,
    crouchHeld: flags.crouch,
    selectSlot: keys.slot,
    pointerLocked: true,
  };
  const next: InputState = Object.freeze({
    keys: makeKeys(keys.held, false, false, 0),
    pointer: makePointer(pointer.fireDown, pointer.scopeDown, false, 0, 0),
  });
  return { frame: Object.freeze(frame), next };
}
