import { describe, expect, it } from 'vitest';
import { NEUTRAL_INPUT, createRng, normalizeSimInput } from '../sim-core/index';
import type { SimInput } from '../sim-core/index';
import { BINDINGS } from './bindings';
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

const FRAME_KEYS = [
  'moveForward',
  'moveRight',
  'lookDeltaX',
  'lookDeltaY',
  'fireHeld',
  'firePressed',
  'scopeHeld',
  'reloadPressed',
  'jumpPressed',
  'sprintHeld',
  'crouchHeld',
  'selectSlot',
  'pointerLocked',
];

// Test-owned key codes. The table itself is checked in bindings.test.ts.
const W = 'KeyW';
const A = 'KeyA';
const S = 'KeyS';
const D = 'KeyD';

function press(state: InputState, ...codes: string[]): InputState {
  let next = state;
  for (const code of codes) next = withKeys(next, applyKeyEvent(next.keys, { code, down: true }));
  return next;
}

function release(state: InputState, ...codes: string[]): InputState {
  let next = state;
  for (const code of codes) next = withKeys(next, applyKeyEvent(next.keys, { code, down: false }));
  return next;
}

function button(state: InputState, which: unknown, down: boolean): InputState {
  return withPointer(state, applyMouseButton(state.pointer, { button: which, down }));
}

function look(state: InputState, dx: unknown, dy: unknown): InputState {
  return withPointer(state, applyLook(state.pointer, dx, dy));
}

function frameOf(state: InputState): SimInput {
  return takeFrame(state, true).frame;
}

describe('applyKeyEvent', () => {
  it('T-IP-5: each of the 11 key rows produces its frame field', () => {
    expect(frameOf(press(EMPTY_INPUT_STATE, W)).moveForward).toBe(1);
    expect(frameOf(press(EMPTY_INPUT_STATE, S)).moveForward).toBe(-1);
    expect(frameOf(press(EMPTY_INPUT_STATE, D)).moveRight).toBe(1);
    expect(frameOf(press(EMPTY_INPUT_STATE, A)).moveRight).toBe(-1);
    expect(frameOf(press(EMPTY_INPUT_STATE, 'KeyR')).reloadPressed).toBe(true);
    expect(frameOf(press(EMPTY_INPUT_STATE, 'Digit1')).selectSlot).toBe(1);
    expect(frameOf(press(EMPTY_INPUT_STATE, 'Digit2')).selectSlot).toBe(2);
    expect(frameOf(press(EMPTY_INPUT_STATE, 'Digit3')).selectSlot).toBe(3);
    expect(frameOf(press(EMPTY_INPUT_STATE, 'Space')).jumpPressed).toBe(true);
    expect(frameOf(press(EMPTY_INPUT_STATE, 'ShiftLeft')).sprintHeld).toBe(true);
    expect(frameOf(press(EMPTY_INPUT_STATE, 'ControlLeft')).crouchHeld).toBe(true);
  });

  it('T-IP-54: pressing all 11 bound keys holds 11 codes, sorted and unique', () => {
    const codes: string[] = [];
    for (const row of BINDINGS) if (row.source === 'key') codes.push(row.code);
    expect(codes.length).toBe(11);
    const state = press(EMPTY_INPUT_STATE, ...codes);
    expect(state.keys.held.length).toBe(11);
    expect(state.keys.held).toEqual([...codes].sort());
  });

  it('T-IP-7: a repeated down gives the same state reference and one edge', () => {
    const once = press(EMPTY_INPUT_STATE, 'Space');
    const again = press(once, 'Space');
    expect(again).toBe(once);
    const taken = takeFrame(once, true);
    expect(taken.frame.jumpPressed).toBe(true);
    expect(frameOf(press(taken.next, 'Space')).jumpPressed).toBe(false);
  });

  it('T-IP-7: the held list is sorted and unique whatever the press order', () => {
    const one = press(EMPTY_INPUT_STATE, D, W, A);
    const two = press(EMPTY_INPUT_STATE, A, D, W);
    expect(one.keys.held).toEqual(two.keys.held);
    expect(one.keys.held).toEqual([A, D, W]);
  });

  it('T-IP-6, T-IP-7: an up of a key that is not held, an unbound code and Esc change nothing', () => {
    const base = press(EMPTY_INPUT_STATE, W);
    expect(release(base, S)).toBe(base);
    expect(press(base, 'KeyQ')).toBe(base);
    expect(release(base, 'KeyQ')).toBe(base);
    expect(press(base, 'Escape')).toBe(base);
    expect(release(base, 'Escape')).toBe(base);
  });

  it('T-IP-11: a non-string code and hostile values change nothing', () => {
    const base = press(EMPTY_INPUT_STATE, W);
    const corpus: unknown[] = [undefined, null, 5, {}, [], '__proto__', 'constructor', '', NaN];
    for (const code of corpus) {
      expect(withKeys(base, applyKeyEvent(base.keys, { code, down: true }))).toBe(base);
      expect(withKeys(base, applyKeyEvent(base.keys, { code, down: false }))).toBe(base);
    }
  });

  it('BR-IP-8: an up never clears an edge and the last weapon key wins', () => {
    let state = press(EMPTY_INPUT_STATE, 'Space', 'KeyR', 'Digit1', 'Digit3', 'Digit2');
    state = release(state, 'Space', 'KeyR', 'Digit1', 'Digit3', 'Digit2');
    const frame = frameOf(state);
    expect(frame.jumpPressed).toBe(true);
    expect(frame.reloadPressed).toBe(true);
    expect(frame.selectSlot).toBe(2);
    expect(state.keys.held).toEqual([]);
  });

  it('T-IP-8: opposite movement keys cancel', () => {
    const both = frameOf(press(EMPTY_INPUT_STATE, W, S, A, D));
    expect(both.moveForward).toBe(0);
    expect(both.moveRight).toBe(0);
    expect(Object.is(both.moveForward, 0)).toBe(true);
    expect(Object.is(both.moveRight, 0)).toBe(true);
  });

  it('T-IP-29: W with D gives 1 and 1, and sprint with crouch both report true', () => {
    const diagonal = frameOf(press(EMPTY_INPUT_STATE, W, D));
    expect(diagonal.moveForward).toBe(1);
    expect(diagonal.moveRight).toBe(1);
    const both = frameOf(press(EMPTY_INPUT_STATE, 'ShiftLeft', 'ControlLeft'));
    expect(both.sprintHeld).toBe(true);
    expect(both.crouchHeld).toBe(true);
    expect(both.moveForward).toBe(0);
  });
});

describe('applyMouseButton', () => {
  it('T-IP-6: button 0 gives firePressed and fireHeld, button 2 gives scopeHeld', () => {
    const fired = frameOf(button(EMPTY_INPUT_STATE, 0, true));
    expect(fired.firePressed).toBe(true);
    expect(fired.fireHeld).toBe(true);
    expect(fired.scopeHeld).toBe(false);
    const scoped = frameOf(button(EMPTY_INPUT_STATE, 2, true));
    expect(scoped.scopeHeld).toBe(true);
    expect(scoped.fireHeld).toBe(false);
  });

  it('T-IP-6: other buttons and hostile values change nothing', () => {
    const corpus: unknown[] = [1, 3, 4, 5, -1, 1.5, '0', NaN, null, undefined, {}];
    for (const which of corpus) {
      expect(button(EMPTY_INPUT_STATE, which, true)).toBe(EMPTY_INPUT_STATE);
      expect(button(EMPTY_INPUT_STATE, which, false)).toBe(EMPTY_INPUT_STATE);
    }
  });

  it('BR-IP-11: a press while already down is not a new edge, an up clears the hold only', () => {
    const down = button(EMPTY_INPUT_STATE, 0, true);
    expect(button(down, 0, true)).toBe(down);
    const taken = takeFrame(down, true);
    expect(taken.frame.firePressed).toBe(true);
    expect(taken.next.pointer.fireDown).toBe(true);
    expect(taken.next.pointer.firePressed).toBe(false);
    const up = button(taken.next, 0, false);
    expect(up.pointer.fireDown).toBe(false);
    expect(button(up, 0, false)).toBe(up);
    const scopeDown = button(EMPTY_INPUT_STATE, 2, true);
    expect(button(scopeDown, 2, true)).toBe(scopeDown);
    expect(button(scopeDown, 2, false).pointer.scopeDown).toBe(false);
    expect(button(EMPTY_INPUT_STATE, 2, false)).toBe(EMPTY_INPUT_STATE);
  });

  it('T-IP-9: a press and release between two takes still reads as fired and held', () => {
    const state = button(button(EMPTY_INPUT_STATE, 0, true), 0, false);
    const frame = frameOf(state);
    expect(frame.firePressed).toBe(true);
    expect(frame.fireHeld).toBe(true);
    expect(takeFrame(state, true).next.pointer.fireDown).toBe(false);
  });

  it('T-IP-9: a jump tapped and released inside one frame is delivered once', () => {
    const state = release(press(EMPTY_INPUT_STATE, 'Space'), 'Space');
    const taken = takeFrame(state, true);
    expect(taken.frame.jumpPressed).toBe(true);
    expect(frameOf(taken.next).jumpPressed).toBe(false);
  });
});

describe('applyLook', () => {
  it('T-IP-10: sums keep the DOM sign', () => {
    const state = look(look(EMPTY_INPUT_STATE, 3, -4), 2, 1.5);
    const frame = frameOf(state);
    expect(frame.lookDeltaX).toBe(5);
    expect(frame.lookDeltaY).toBe(-2.5);
  });

  it('T-IP-10: NaN, Infinity and strings are skipped, a good component is kept', () => {
    const corpus: unknown[] = [NaN, Infinity, -Infinity, '5', null, undefined, {}, true];
    for (const bad of corpus) {
      expect(look(EMPTY_INPUT_STATE, bad, bad)).toBe(EMPTY_INPUT_STATE);
      const mixed = look(EMPTY_INPUT_STATE, bad, 2);
      expect(mixed.pointer.lookX).toBe(0);
      expect(mixed.pointer.lookY).toBe(2);
    }
  });

  it('T-IP-10: an idle frame has +0 and no -0 anywhere', () => {
    const state = look(EMPTY_INPUT_STATE, -0, -0);
    expect(state).toBe(EMPTY_INPUT_STATE);
    const frame = frameOf(state);
    for (const key of FRAME_KEYS) {
      const value = (frame as unknown as Record<string, unknown>)[key];
      if (typeof value === 'number') expect(Object.is(value, -0)).toBe(false);
    }
    const cancelled = frameOf(look(look(EMPTY_INPUT_STATE, 5, 5), -5, -5));
    expect(Object.is(cancelled.lookDeltaX, 0)).toBe(true);
    expect(Object.is(cancelled.lookDeltaY, 0)).toBe(true);
  });

  it('T-IP-10: a sum that would not be finite keeps the old value', () => {
    const near: InputState = withPointer(EMPTY_INPUT_STATE, {
      fireDown: false,
      scopeDown: false,
      firePressed: false,
      lookX: Number.MAX_VALUE,
      lookY: -Number.MAX_VALUE,
    });
    const next = look(near, 10000, -10000);
    expect(next.pointer.lookX).toBe(Number.MAX_VALUE);
    expect(next.pointer.lookY).toBe(-Number.MAX_VALUE);
    expect(next).toBe(near);
  });

  it('T-IP-42: 10,000 is accepted, anything beyond the limit is skipped', () => {
    expect(look(EMPTY_INPUT_STATE, 10000, -10000).pointer.lookX).toBe(10000);
    expect(look(EMPTY_INPUT_STATE, 10000, -10000).pointer.lookY).toBe(-10000);
    for (const value of [10000.0001, 1e300, -10001, -1e300]) {
      expect(look(EMPTY_INPUT_STATE, value, value)).toBe(EMPTY_INPUT_STATE);
    }
  });

  it('T-IP-42: a million events at the limit leave finite sums', () => {
    let pointer = EMPTY_INPUT_STATE.pointer;
    for (let i = 0; i < 1_000_000; i += 1) pointer = applyLook(pointer, 10000, -10000);
    expect(Number.isFinite(pointer.lookX)).toBe(true);
    expect(Number.isFinite(pointer.lookY)).toBe(true);
    expect(pointer.lookX).toBe(10000 * 1_000_000);
  });
});

describe('takeFrame', () => {
  it('T-IP-53: a locked frame is a fresh frozen plain object with the 13 fields in order', () => {
    const state = press(EMPTY_INPUT_STATE, W);
    const first = takeFrame(state, true).frame;
    const second = takeFrame(state, true).frame;
    expect(first).not.toBe(second);
    expect(Object.keys(first)).toEqual(FRAME_KEYS);
    expect(Object.getPrototypeOf(first)).toBe(Object.prototype);
    expect(Object.isFrozen(first)).toBe(true);
    for (const key of FRAME_KEYS) {
      const descriptor = Object.getOwnPropertyDescriptor(first, key);
      expect(descriptor?.writable).toBe(false);
      expect(descriptor !== undefined && 'value' in descriptor).toBe(true);
    }
    expect(first.pointerLocked).toBe(true);
  });

  it('T-IP-14, BR-IP-18: unlocked gives the shared NEUTRAL_INPUT and an empty next state', () => {
    const busy = look(press(button(EMPTY_INPUT_STATE, 0, true), W, 'Space'), 4, 4);
    const taken = takeFrame(busy, false);
    expect(taken.frame).toBe(NEUTRAL_INPUT);
    expect(taken.next).toBe(EMPTY_INPUT_STATE);
  });

  it('T-IP-17, BR-IP-17: after a take edges and look sums are 0 and holds remain', () => {
    const state = look(press(button(EMPTY_INPUT_STATE, 0, true), W, 'Space', 'KeyR', 'Digit2'), 6, 7);
    const taken = takeFrame(state, true);
    expect(taken.frame.lookDeltaX).toBe(6);
    expect(taken.next.pointer.lookX).toBe(0);
    expect(taken.next.pointer.lookY).toBe(0);
    expect(taken.next.keys.jump).toBe(false);
    expect(taken.next.keys.reload).toBe(false);
    expect(taken.next.keys.slot).toBe(0);
    expect(taken.next.pointer.firePressed).toBe(false);
    const second = frameOf(taken.next);
    expect(second.moveForward).toBe(1);
    expect(second.fireHeld).toBe(true);
    expect(second.firePressed).toBe(false);
    expect(second.jumpPressed).toBe(false);
    expect(second.selectSlot).toBe(0);
  });

  it('T-IP-30: every frame passes normalizeSimInput unchanged over a scripted sequence', () => {
    let state: InputState = EMPTY_INPUT_STATE;
    const script: ((s: InputState) => InputState)[] = [
      (s) => press(s, W, 'ShiftLeft'),
      (s) => look(s, 12, -7),
      (s) => button(s, 0, true),
      (s) => press(s, 'Space', 'Digit3'),
      (s) => button(s, 2, true),
      (s) => release(s, W),
      (s) => button(button(s, 0, false), 2, false),
    ];
    for (const step of script) {
      state = step(state);
      const taken = takeFrame(state, true);
      expect(normalizeSimInput(taken.frame)).toEqual(taken.frame);
      state = taken.next;
    }
  });

  it('T-IP-30: the empty locked frame equals the neutral frame except pointerLocked', () => {
    const frame = frameOf(EMPTY_INPUT_STATE);
    expect(frame).toEqual({ ...NEUTRAL_INPUT, pointerLocked: true });
  });

  it(
    'T-IP-43: hang guard, 100,000 takeFrame calls inside 2 seconds',
    () => {
      let state = press(EMPTY_INPUT_STATE, W, 'ShiftLeft');
      for (let i = 0; i < 100_000; i += 1) state = takeFrame(state, true).next;
      expect(state.keys.held.length).toBe(2);
    },
    2000,
  );
});

describe('withKeys and withPointer', () => {
  it('return the same state when the part is the same, a new state otherwise', () => {
    expect(withKeys(EMPTY_INPUT_STATE, EMPTY_INPUT_STATE.keys)).toBe(EMPTY_INPUT_STATE);
    expect(withPointer(EMPTY_INPUT_STATE, EMPTY_INPUT_STATE.pointer)).toBe(EMPTY_INPUT_STATE);
    const keys = applyKeyEvent(EMPTY_INPUT_STATE.keys, { code: W, down: true });
    const next = withKeys(EMPTY_INPUT_STATE, keys);
    expect(next).not.toBe(EMPTY_INPUT_STATE);
    expect(next.pointer).toBe(EMPTY_INPUT_STATE.pointer);
    expect(Object.isFrozen(next)).toBe(true);
  });
});

describe('seeded fuzz of the pure state', () => {
  it('T-IP-36: 2,000 sequences of 50 operations keep every invariant', () => {
    const rng = createRng(20240611);
    const codes: unknown[] = [
      W, A, S, D, 'KeyR', 'Digit1', 'Digit2', 'Digit3', 'Space', 'ShiftLeft', 'ControlLeft', 'Escape',
      'KeyQ', 'F5', '', '__proto__', 'constructor', 7, null, undefined, {},
    ];
    const buttons: unknown[] = [0, 1, 2, 3, 4, -1, 1.5, '0', NaN, null, {}];
    const moves: unknown[] = [0, -0, 1.5, -2, NaN, Infinity, -Infinity, 1e308, 10000, 10001, '5', null];
    const pick = (list: readonly unknown[]): unknown => list[rng.nextInt(list.length)];
    let operations = 0;
    for (let sequence = 0; sequence < 2000; sequence += 1) {
      let state: InputState = EMPTY_INPUT_STATE;
      for (let step = 0; step < 50; step += 1) {
        operations += 1;
        const kind = rng.nextInt(5);
        if (kind === 0) state = withKeys(state, applyKeyEvent(state.keys, { code: pick(codes), down: true }));
        else if (kind === 1) state = withKeys(state, applyKeyEvent(state.keys, { code: pick(codes), down: false }));
        else if (kind === 2) state = button(state, pick(buttons), rng.nextInt(2) === 0);
        else if (kind === 3) state = look(state, pick(moves), pick(moves));
        else {
          const taken = takeFrame(state, rng.nextInt(4) !== 0);
          expect(normalizeSimInput(taken.frame)).toEqual(taken.frame);
          for (const key of ['lookDeltaX', 'lookDeltaY', 'moveForward', 'moveRight'] as const) {
            expect(Object.is(taken.frame[key], -0)).toBe(false);
            expect(Number.isFinite(taken.frame[key])).toBe(true);
          }
          state = taken.next;
        }
        expect(state.keys.held.length).toBeLessThanOrEqual(11);
        expect(state.keys.held).toEqual([...new Set(state.keys.held)].sort());
        expect(Number.isFinite(state.pointer.lookX) && Number.isFinite(state.pointer.lookY)).toBe(true);
      }
    }
    expect(operations).toBe(100_000);
  });
});
