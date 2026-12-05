// Tests of resolveEndCondition (BR-RE-41, BR-RE-42, BR-RE-44; T-RE-41, T-RE-42, T-RE-44).

import { describe, expect, it } from 'vitest';
import { InvariantError } from '../sim-core/index';
import { resolveEndCondition } from './end-condition';
import type { EndConditionInput } from './end-condition';

const MESSAGE = 'resolveEndCondition: input is out of domain';

function input(playerHealth: unknown, botsAlive: unknown, remainingTicks: unknown): EndConditionInput {
  // The function is typed for good input; the hostile corpus goes in through this one cast.
  return { playerHealth, botsAlive, remainingTicks } as unknown as EndConditionInput;
}

describe('resolveEndCondition (BR-RE-41, T-RE-41)', () => {
  it('gives the result of all eight combinations of the three conditions', () => {
    const rows: ReadonlyArray<readonly [boolean, boolean, boolean, string | null, string | null]> = [
      // playerDead, noBots, timeUp, result, reason
      [false, false, false, null, null],
      [false, false, true, 'Defeat', 'Time expired'],
      [false, true, false, 'Victory', 'All enemies down'],
      [false, true, true, 'Victory', 'All enemies down'],
      [true, false, false, 'Defeat', 'Eliminated'],
      [true, false, true, 'Defeat', 'Eliminated'],
      [true, true, false, 'Defeat', 'Eliminated'],
      [true, true, true, 'Defeat', 'Eliminated'],
    ];
    expect(rows.length).toBe(8);
    for (const [dead, none, up, result, reason] of rows) {
      const got = resolveEndCondition(input(dead ? 0 : 100, none ? 0 : 3, up ? 0 : 5));
      if (result === null) expect(got).toBeNull();
      else expect(got).toEqual({ result, reason });
    }
  });

  it('health at or below 0 is eliminated, also a negative health and a negative timer', () => {
    expect(resolveEndCondition(input(0, 2, 10))?.reason).toBe('Eliminated');
    expect(resolveEndCondition(input(-5, 2, 10))?.reason).toBe('Eliminated');
    expect(resolveEndCondition(input(1, 2, -3))?.reason).toBe('Time expired');
    expect(resolveEndCondition(input(0.5, 2, 0.5))).toBeNull();
  });

  it('is pure: the input is not changed and two calls give equal frozen results', () => {
    const s = Object.freeze({ playerHealth: 0, botsAlive: 0, remainingTicks: 0 });
    const a = resolveEndCondition(s);
    const b = resolveEndCondition(s);
    expect(a).toEqual(b);
    expect(a).toEqual({ result: 'Defeat', reason: 'Eliminated' });
    expect(Object.isFrozen(a)).toBe(true);
    expect(s).toEqual({ playerHealth: 0, botsAlive: 0, remainingTicks: 0 });
  });

  it('ignores extra fields', () => {
    const got = resolveEndCondition({
      playerHealth: 10,
      botsAlive: 0,
      remainingTicks: 9,
      extra: 'ignored',
    } as never);
    expect(got).toEqual({ result: 'Victory', reason: 'All enemies down' });
  });
});

describe('resolveEndCondition domain (BR-RE-42, GT-RE-11, T-RE-42)', () => {
  const bad: readonly unknown[] = [
    undefined,
    null,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    '5',
    true,
    5n,
    {},
    [],
  ];

  it('throws one literal for a bad health, a bad timer or a bad bot count', () => {
    let thrown = 0;
    for (const v of bad) {
      expect(() => resolveEndCondition(input(v, 1, 5))).toThrow(MESSAGE);
      expect(() => resolveEndCondition(input(5, 1, v))).toThrow(MESSAGE);
      thrown += 2;
    }
    for (const v of [...bad, -1, 1.5, 2 ** 53]) {
      expect(() => resolveEndCondition(input(5, v, 5))).toThrow(InvariantError);
      thrown += 1;
    }
    expect(thrown).toBe(bad.length * 3 + 3);
  });

  it('throws the same literal for an input that is not an object', () => {
    for (const whole of [undefined, null, 5, 'x', true]) {
      expect(() => resolveEndCondition(whole as never)).toThrow(MESSAGE);
    }
  });

  it('a health of Number.MAX_VALUE and a timer of -Number.MAX_VALUE are inside the domain', () => {
    expect(resolveEndCondition(input(Number.MAX_VALUE, 1, -Number.MAX_VALUE))?.reason).toBe(
      'Time expired',
    );
  });
});
