// The per-tick input frame and its boundary gate (decisions D-10, D-17, SDD-SIM-2 to SDD-SIM-4).
//
// The input sampler (input-platform) produces raw frames. round-engine calls normalizeSimInput at
// step 1 of the tick pipeline. The function is total: it never throws and always returns a new,
// complete, valid object with exactly the 13 SimInput fields.
//
// Producer obligation (OB-8): a frame must be a plain object with own data properties. A class
// instance with prototype getters, a Proxy or Object.create(frame) reads as neutral input by
// design, because only own data properties are ever read.

export type SlotSelection = 0 | 1 | 2 | 3;

export interface SimInput {
  readonly moveForward: number;
  readonly moveRight: number;
  readonly lookDeltaX: number;
  readonly lookDeltaY: number;
  readonly fireHeld: boolean;
  readonly firePressed: boolean;
  readonly scopeHeld: boolean;
  readonly reloadPressed: boolean;
  readonly jumpPressed: boolean;
  readonly sprintHeld: boolean;
  readonly crouchHeld: boolean;
  readonly selectSlot: SlotSelection;
  readonly pointerLocked: boolean;
}

export const NEUTRAL_INPUT: SimInput = Object.freeze({
  moveForward: 0,
  moveRight: 0,
  lookDeltaX: 0,
  lookDeltaY: 0,
  fireHeld: false,
  firePressed: false,
  scopeHeld: false,
  reloadPressed: false,
  jumpPressed: false,
  sprintHeld: false,
  crouchHeld: false,
  selectSlot: 0,
  pointerLocked: false,
});

// The one safe-read primitive. It returns the value of an OWN DATA property and undefined for
// everything else: a missing key, an inherited value, a prototype getter, an own accessor (the
// getter is never invoked), a revoked Proxy and a throwing trap. Only the read sits inside the
// try. The conversion of the value stays outside, so a bug in a conversion fails a test and does
// not turn into silent neutral input.
function readOwn(raw: unknown, key: string): unknown {
  if (typeof raw !== 'object' || raw === null) return undefined;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(raw, key);
    if (descriptor === undefined) return undefined;
    // A data descriptor has a 'value' key and an accessor descriptor has get and set, so the test
    // below tells them apart without Object.hasOwn (ES2022): an engine without it must not turn
    // every field into silent neutral input (SEC-SC-13, AM-SDD-SC-1).
    return Object.getOwnPropertyDescriptor(descriptor, 'value') !== undefined
      ? descriptor.value
      : undefined;
  } catch {
    return undefined;
  }
}

function axis(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
}

function finiteOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function slot(value: unknown): SlotSelection {
  return value === 0 || value === 1 || value === 2 || value === 3 ? value : 0;
}

/**
 * Returns a new SimInput for any value. Axes are clamped to [-1, 1]. Look deltas keep any finite
 * number. A flag is true only when the value is exactly true. fireHeld also holds when
 * firePressed does (D-17). selectSlot is 0, 1, 2 or 3. The result passes through this function
 * unchanged (idempotent).
 */
export function normalizeSimInput(raw: unknown): SimInput {
  const firePressed = readOwn(raw, 'firePressed') === true;
  return {
    moveForward: axis(readOwn(raw, 'moveForward')),
    moveRight: axis(readOwn(raw, 'moveRight')),
    lookDeltaX: finiteOrZero(readOwn(raw, 'lookDeltaX')),
    lookDeltaY: finiteOrZero(readOwn(raw, 'lookDeltaY')),
    fireHeld: readOwn(raw, 'fireHeld') === true || firePressed,
    firePressed,
    scopeHeld: readOwn(raw, 'scopeHeld') === true,
    reloadPressed: readOwn(raw, 'reloadPressed') === true,
    jumpPressed: readOwn(raw, 'jumpPressed') === true,
    sprintHeld: readOwn(raw, 'sprintHeld') === true,
    crouchHeld: readOwn(raw, 'crouchHeld') === true,
    selectSlot: slot(readOwn(raw, 'selectSlot')),
    pointerLocked: readOwn(raw, 'pointerLocked') === true,
  };
}

/**
 * The input for ticks 2 to n of one rendered frame. Edge fields and look deltas are consumed by
 * the first tick, so they are cleared here; state fields are kept. The result is built from the
 * fixed field list and never spreads its argument.
 */
export function continuationInput(input: SimInput): SimInput {
  return {
    moveForward: input.moveForward,
    moveRight: input.moveRight,
    lookDeltaX: 0,
    lookDeltaY: 0,
    fireHeld: input.fireHeld,
    firePressed: false,
    scopeHeld: input.scopeHeld,
    reloadPressed: false,
    jumpPressed: false,
    sprintHeld: input.sprintHeld,
    crouchHeld: input.crouchHeld,
    selectSlot: 0,
    pointerLocked: input.pointerLocked,
  };
}
