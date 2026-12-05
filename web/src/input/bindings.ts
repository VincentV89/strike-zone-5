// The bindings table (decision FD-IP-6, rules BR-IP-1 to BR-IP-5, requirement RD-1).
//
// BINDINGS is the single source for input handling and for the Controls screen. It has exactly
// the 15 rows of RD-1, in display order. Key matching uses KeyboardEvent.code, so it does not
// depend on the keyboard layout. This file imports nothing and is the only non-test file that
// holds key-code literals (scan rule ST-IP-5).
//
// The lookups compare with === against the frozen rows. No object is used as a dictionary, so a
// hostile string such as '__proto__' or 'constructor' cannot reach an inherited value (SEC-IP-13).

export type ActionId =
  | 'move-forward'
  | 'move-back'
  | 'move-left'
  | 'move-right'
  | 'look'
  | 'fire'
  | 'scope'
  | 'reload'
  | 'weapon-1'
  | 'weapon-2'
  | 'weapon-3'
  | 'jump'
  | 'sprint'
  | 'crouch'
  | 'pause';

export type Binding =
  | {
      readonly id: ActionId;
      readonly action: ActionId;
      readonly source: 'key';
      readonly code: string;
      readonly inputLabel: string;
    }
  | {
      readonly id: ActionId;
      readonly action: 'fire' | 'scope';
      readonly source: 'mouse-button';
      readonly button: 0 | 2;
      readonly inputLabel: string;
    }
  | {
      readonly id: ActionId;
      readonly action: 'look';
      readonly source: 'mouse-move';
      readonly inputLabel: string;
    }
  | {
      readonly id: ActionId;
      readonly action: 'pause';
      readonly source: 'browser';
      readonly code: 'Escape';
      readonly inputLabel: string;
    };

export type KeyBinding = Extract<Binding, { readonly source: 'key' }>;
export type MouseButtonBinding = Extract<Binding, { readonly source: 'mouse-button' }>;

export const BINDINGS: readonly Binding[] = Object.freeze([
  Object.freeze({ id: 'move-forward', action: 'move-forward', source: 'key', code: 'KeyW', inputLabel: 'W' }),
  Object.freeze({ id: 'move-left', action: 'move-left', source: 'key', code: 'KeyA', inputLabel: 'A' }),
  Object.freeze({ id: 'move-back', action: 'move-back', source: 'key', code: 'KeyS', inputLabel: 'S' }),
  Object.freeze({ id: 'move-right', action: 'move-right', source: 'key', code: 'KeyD', inputLabel: 'D' }),
  Object.freeze({ id: 'look', action: 'look', source: 'mouse-move', inputLabel: 'Mouse' }),
  Object.freeze({
    id: 'fire',
    action: 'fire',
    source: 'mouse-button',
    button: 0,
    inputLabel: 'Left mouse button',
  }),
  Object.freeze({
    id: 'scope',
    action: 'scope',
    source: 'mouse-button',
    button: 2,
    inputLabel: 'Right mouse button (hold)',
  }),
  Object.freeze({ id: 'reload', action: 'reload', source: 'key', code: 'KeyR', inputLabel: 'R' }),
  Object.freeze({ id: 'weapon-1', action: 'weapon-1', source: 'key', code: 'Digit1', inputLabel: '1' }),
  Object.freeze({ id: 'weapon-2', action: 'weapon-2', source: 'key', code: 'Digit2', inputLabel: '2' }),
  Object.freeze({ id: 'weapon-3', action: 'weapon-3', source: 'key', code: 'Digit3', inputLabel: '3' }),
  Object.freeze({ id: 'jump', action: 'jump', source: 'key', code: 'Space', inputLabel: 'Space' }),
  Object.freeze({ id: 'sprint', action: 'sprint', source: 'key', code: 'ShiftLeft', inputLabel: 'Left Shift' }),
  Object.freeze({
    id: 'crouch',
    action: 'crouch',
    source: 'key',
    code: 'ControlLeft',
    inputLabel: 'Left Ctrl (hold)',
  }),
  Object.freeze({ id: 'pause', action: 'pause', source: 'browser', code: 'Escape', inputLabel: 'Esc' }),
]);

/** The row of a bound key (source 'key'), or undefined for anything else, Esc included. */
export function bindingForKeyCode(code: unknown): KeyBinding | undefined {
  if (typeof code !== 'string') return undefined;
  for (const row of BINDINGS) {
    if (row.source === 'key' && row.code === code) return row;
  }
  return undefined;
}

/** The row of a bound mouse button (0 fire, 2 scope), or undefined for any other value. */
export function bindingForMouseButton(button: unknown): MouseButtonBinding | undefined {
  for (const row of BINDINGS) {
    if (row.source === 'mouse-button' && row.button === button) return row;
  }
  return undefined;
}
