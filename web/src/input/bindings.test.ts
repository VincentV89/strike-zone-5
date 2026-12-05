import { describe, expect, it } from 'vitest';
import { BINDINGS, bindingForKeyCode, bindingForMouseButton } from './bindings';

// Test-owned literal copy of the 15 RD-1 rows, in display order (T-IP-1).
const EXPECTED_IDS = [
  'move-forward',
  'move-left',
  'move-back',
  'move-right',
  'look',
  'fire',
  'scope',
  'reload',
  'weapon-1',
  'weapon-2',
  'weapon-3',
  'jump',
  'sprint',
  'crouch',
  'pause',
];

const EXPECTED_KEYS: readonly (readonly [string, string])[] = [
  ['move-forward', 'KeyW'],
  ['move-left', 'KeyA'],
  ['move-back', 'KeyS'],
  ['move-right', 'KeyD'],
  ['reload', 'KeyR'],
  ['weapon-1', 'Digit1'],
  ['weapon-2', 'Digit2'],
  ['weapon-3', 'Digit3'],
  ['jump', 'Space'],
  ['sprint', 'ShiftLeft'],
  ['crouch', 'ControlLeft'],
];

describe('BINDINGS', () => {
  it('T-IP-1: has the 15 RD-1 rows in display order', () => {
    expect(BINDINGS.map((row) => row.id)).toEqual(EXPECTED_IDS);
    expect(BINDINGS.length).toBe(15);
  });

  it('T-IP-1: every row has a non-empty label and action equal to its id', () => {
    for (const row of BINDINGS) {
      expect(row.inputLabel.length).toBeGreaterThan(0);
      expect(row.action).toBe(row.id);
    }
  });

  it('T-IP-2: ids, key codes and mouse buttons are unique', () => {
    const ids = BINDINGS.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    const codes: string[] = [];
    const buttons: number[] = [];
    for (const row of BINDINGS) {
      if (row.source === 'key' || row.source === 'browser') codes.push(row.code);
      if (row.source === 'mouse-button') buttons.push(row.button);
    }
    expect(new Set(codes).size).toBe(codes.length);
    expect(new Set(buttons).size).toBe(buttons.length);
  });

  it('T-IP-3: the table and every row are frozen and cannot be changed', () => {
    expect(Object.isFrozen(BINDINGS)).toBe(true);
    for (const row of BINDINGS) expect(Object.isFrozen(row)).toBe(true);
    expect(() => {
      (BINDINGS as unknown as unknown[]).push({});
    }).toThrow();
    const first = BINDINGS[0];
    expect(() => {
      (first as unknown as { code: string }).code = 'KeyZ';
    }).toThrow();
  });

  it('T-IP-54: eleven rows have source key, the Esc row is a browser row', () => {
    const keyRows = BINDINGS.filter((row) => row.source === 'key');
    expect(keyRows.length).toBe(11);
    const esc = BINDINGS.find((row) => row.id === 'pause');
    expect(esc?.source).toBe('browser');
  });
});

describe('bindingForKeyCode', () => {
  it('T-IP-4: returns the row of each bound key', () => {
    for (const [id, code] of EXPECTED_KEYS) {
      const row = bindingForKeyCode(code);
      expect(row?.id).toBe(id);
      expect(row?.source).toBe('key');
    }
  });

  it('T-IP-4: Esc is a browser row, so the key lookup returns undefined', () => {
    expect(bindingForKeyCode('Escape')).toBeUndefined();
  });

  it('T-IP-38: hostile and unbound values give undefined', () => {
    const corpus: unknown[] = [
      '__proto__',
      'constructor',
      'toString',
      'hasOwnProperty',
      'valueOf',
      '',
      'KeyW ',
      'keyw',
      'KEYW',
      'KeyQ',
      'Numpad1',
      0,
      1,
      NaN,
      null,
      undefined,
      {},
      [],
      ['KeyW'],
      { code: 'KeyW' },
      true,
      Symbol('KeyW'),
    ];
    for (const value of corpus) expect(bindingForKeyCode(value)).toBeUndefined();
  });

  it('T-IP-38: an object whose string form is a bound code is not a match', () => {
    const lookalike = { toString: () => 'KeyW' };
    expect(bindingForKeyCode(lookalike)).toBeUndefined();
  });
});

describe('bindingForMouseButton', () => {
  it('T-IP-4: button 0 is fire and button 2 is scope', () => {
    expect(bindingForMouseButton(0)?.id).toBe('fire');
    expect(bindingForMouseButton(2)?.id).toBe('scope');
  });

  it('T-IP-38: other buttons and hostile values give undefined', () => {
    const corpus: unknown[] = [
      1,
      3,
      4,
      5,
      -1,
      1.5,
      '0',
      '2',
      NaN,
      2 ** 53,
      Infinity,
      null,
      undefined,
      {},
      '__proto__',
      'constructor',
      true,
    ];
    for (const value of corpus) expect(bindingForMouseButton(value)).toBeUndefined();
  });
});
