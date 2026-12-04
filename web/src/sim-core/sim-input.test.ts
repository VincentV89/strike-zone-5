// Tests for input normalisation and the multi-tick rule (T-I1 to T-I6, decisions D-10, D-17).

import { describe, expect, it } from 'vitest';
import { createRng } from './rng';
import { NEUTRAL_INPUT, continuationInput, normalizeSimInput } from './sim-input';
import type { SimInput } from './sim-input';

const FIELDS: readonly (keyof SimInput)[] = [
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

const FLAGS: readonly (keyof SimInput)[] = [
  'fireHeld',
  'firePressed',
  'scopeHeld',
  'reloadPressed',
  'jumpPressed',
  'sprintHeld',
  'crouchHeld',
  'pointerLocked',
];

function one(key: keyof SimInput, value: unknown): SimInput {
  return normalizeSimInput({ [key]: value });
}

describe('NEUTRAL_INPUT (T-I5)', () => {
  it('is frozen, has 13 fields and equals normalizeSimInput of an empty object', () => {
    expect(Object.isFrozen(NEUTRAL_INPUT)).toBe(true);
    expect(Object.keys(NEUTRAL_INPUT).sort()).toEqual([...FIELDS].sort());
    expect(normalizeSimInput({})).toEqual(NEUTRAL_INPUT);
    expect(normalizeSimInput({})).not.toBe(NEUTRAL_INPUT);
  });
});

describe('axes (T-I1)', () => {
  it('clamps to [-1, 1] and keeps values inside', () => {
    for (const key of ['moveForward', 'moveRight'] as const) {
      expect(one(key, 5)[key]).toBe(1);
      expect(one(key, -5)[key]).toBe(-1);
      expect(one(key, 0.5)[key]).toBe(0.5);
      expect(one(key, -1)[key]).toBe(-1);
      expect(one(key, 1e308)[key]).toBe(1);
    }
  });

  it('turns anything that is not a finite number into 0', () => {
    for (const key of ['moveForward', 'moveRight'] as const) {
      for (const bad of [Number.NaN, Infinity, -Infinity, '1', true, null, undefined, {}, [], 1n]) {
        expect(one(key, bad)[key]).toBe(0);
      }
    }
  });

  it('does not clamp the vector length: diagonal speed is the player job', () => {
    const input = normalizeSimInput({ moveForward: 1, moveRight: 1 });
    expect(input.moveForward).toBe(1);
    expect(input.moveRight).toBe(1);
  });
});

describe('look deltas (T-I1)', () => {
  it('keeps any finite number unchanged, including big spikes and the DOM sign convention', () => {
    for (const key of ['lookDeltaX', 'lookDeltaY'] as const) {
      expect(one(key, 12.5)[key]).toBe(12.5);
      expect(one(key, -300)[key]).toBe(-300);
      expect(one(key, 1e9)[key]).toBe(1e9);
    }
  });

  it('turns anything that is not a finite number into 0', () => {
    for (const key of ['lookDeltaX', 'lookDeltaY'] as const) {
      for (const bad of [Number.NaN, Infinity, -Infinity, '5', false, null, undefined, {}]) {
        expect(one(key, bad)[key]).toBe(0);
      }
    }
  });
});

describe('flags (T-I1, T-I3)', () => {
  it('a flag is true only for exactly true', () => {
    for (const key of FLAGS) {
      expect(one(key, true)[key]).toBe(true);
      for (const bad of [1, 'true', 'yes', {}, [], null, undefined, 0, false, Number.NaN]) {
        expect(one(key, bad)[key]).toBe(false);
      }
    }
  });

  it('firePressed implies fireHeld (D-17)', () => {
    expect(normalizeSimInput({ firePressed: true }).fireHeld).toBe(true);
    expect(normalizeSimInput({ firePressed: true, fireHeld: false }).fireHeld).toBe(true);
    expect(normalizeSimInput({ fireHeld: true }).firePressed).toBe(false);
    expect(normalizeSimInput({ fireHeld: true }).fireHeld).toBe(true);
    expect(normalizeSimInput({ firePressed: 1 }).fireHeld).toBe(false);
  });
});

describe('selectSlot (T-I1)', () => {
  it('keeps exactly 0, 1, 2 and 3 and turns everything else into 0', () => {
    for (const slot of [0, 1, 2, 3]) expect(one('selectSlot', slot).selectSlot).toBe(slot);
    for (const bad of [4, -1, 1.5, '2', true, null, undefined, Number.NaN, Infinity, {}]) {
      expect(one('selectSlot', bad).selectSlot).toBe(0);
    }
  });
});

describe('non-object input (T-I1)', () => {
  it('gives neutral input and never throws', () => {
    for (const raw of [null, undefined, 'text', 42, true, [], () => 1, Symbol('s'), 10n]) {
      expect(normalizeSimInput(raw)).toEqual(NEUTRAL_INPUT);
    }
  });

  it('ignores extra keys and returns exactly the 13 fields', () => {
    const input = normalizeSimInput({ moveForward: 1, extra: 'x', another: 2 });
    expect(Object.keys(input).sort()).toEqual([...FIELDS].sort());
    expect(input.moveForward).toBe(1);
  });

  it('a complete valid frame round-trips to an equal object', () => {
    const frame: SimInput = {
      moveForward: 1,
      moveRight: -1,
      lookDeltaX: 4.5,
      lookDeltaY: -2,
      fireHeld: true,
      firePressed: true,
      scopeHeld: true,
      reloadPressed: true,
      jumpPressed: true,
      sprintHeld: true,
      crouchHeld: true,
      selectSlot: 3,
      pointerLocked: true,
    };
    expect(normalizeSimInput(frame)).toEqual(frame);
    expect(normalizeSimInput(frame)).not.toBe(frame);
  });
});

describe('idempotence over random raw input (T-I2)', () => {
  it('normalize(normalize(x)) deep-equals normalize(x) for 1000 hostile values', () => {
    const rng = createRng(4242);
    const pool: readonly unknown[] = [
      Number.NaN,
      Infinity,
      -Infinity,
      1e308,
      -3,
      -1,
      -0,
      0,
      0.5,
      1,
      2,
      3,
      4,
      true,
      false,
      'x',
      '',
      null,
      undefined,
      {},
      [],
    ];
    for (let i = 0; i < 1000; i += 1) {
      const raw: Record<string, unknown> = {};
      for (const key of FIELDS) {
        if (rng.nextInt(4) !== 0) raw[key] = pool[rng.nextInt(pool.length)];
      }
      raw['extra' + rng.nextInt(5)] = 'junk';
      const once = normalizeSimInput(raw);
      expect(normalizeSimInput(once)).toEqual(once);
      for (const key of FIELDS) {
        const v = once[key];
        if (key === 'moveForward' || key === 'moveRight') {
          expect(Number.isFinite(v) && (v as number) >= -1 && (v as number) <= 1).toBe(true);
        } else if (key === 'lookDeltaX' || key === 'lookDeltaY') {
          expect(Number.isFinite(v)).toBe(true);
        } else if (key === 'selectSlot') {
          expect([0, 1, 2, 3]).toContain(v);
        } else {
          expect(typeof v).toBe('boolean');
        }
      }
    }
  });
});

describe('continuationInput (T-I4)', () => {
  const full: SimInput = {
    moveForward: 0.5,
    moveRight: -0.25,
    lookDeltaX: 9,
    lookDeltaY: -9,
    fireHeld: true,
    firePressed: true,
    scopeHeld: true,
    reloadPressed: true,
    jumpPressed: true,
    sprintHeld: true,
    crouchHeld: true,
    selectSlot: 2,
    pointerLocked: true,
  };

  it('clears exactly the six edge and delta fields and keeps the rest', () => {
    expect(continuationInput(full)).toEqual({
      ...full,
      firePressed: false,
      reloadPressed: false,
      jumpPressed: false,
      selectSlot: 0,
      lookDeltaX: 0,
      lookDeltaY: 0,
    });
  });

  it('returns a new object with exactly 13 own keys, never a spread of the argument', () => {
    const polluted = { ...full, extra: 'x' } as SimInput;
    const result = continuationInput(polluted);
    expect(result).not.toBe(polluted);
    expect(Object.keys(result).sort()).toEqual([...FIELDS].sort());
  });

  it('is stable when applied twice', () => {
    const once = continuationInput(full);
    expect(continuationInput(once)).toEqual(once);
  });
});
