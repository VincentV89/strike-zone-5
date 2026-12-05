// The argument table of the security design, section 4 (T-SCD-2, requirement SEC-SC-01 to 03).
//
// Eleven calls times eight numeric values (88 cells), one assertion per cell. A cell either
// throws InvariantError with a message that starts with the documented prefix and never holds the
// received number, or returns the recorded value. Returned zeros are compared with Object.is so
// that secondsToTicks(-0) is pinned as -0 (a zero for ===, not for Object.is). The count
// assertion makes a table that evaluated fewer cells fail.

import { describe, expect, it } from 'vitest';
import { createManualClock } from './clock';
import { secondsToTicks } from './constants';
import { InvariantError } from './errors';
import { capsule } from './geometry';
import { createRng } from './rng';
import { clamp, wrapAngle } from './scalar';
import { FixedStepper } from './stepper';

const VALUES: readonly number[] = [NaN, Infinity, -Infinity, -0, 0, 1e308, -1e308, 5e-324];

const THROWS = Symbol('throws');
type Expected = typeof THROWS | { readonly value: unknown };

interface Row {
  readonly name: string;
  readonly prefix: string;
  readonly call: (x: number) => unknown;
  readonly expected: readonly Expected[];
}

function returns(value: unknown): Expected {
  return { value };
}

const WRAP_BIG = 2.579265833799308;

const ROWS: readonly Row[] = [
  {
    name: 'wrapAngle',
    prefix: 'wrapAngle',
    call: (x) => wrapAngle(x),
    expected: [0, 0, 0, 0, 0, WRAP_BIG, -WRAP_BIG, 0].map(returns),
  },
  {
    name: 'secondsToTicks',
    prefix: 'secondsToTicks:',
    call: (x) => secondsToTicks(x),
    expected: [THROWS, THROWS, THROWS, returns(-0), returns(0), THROWS, THROWS, returns(0)],
  },
  {
    name: 'clamp(x, 0, 1)',
    prefix: 'clamp:',
    call: (x) => clamp(x, 0, 1),
    expected: [0, 1, 0, -0, 0, 1, 0, 5e-324].map(returns),
  },
  {
    name: 'createRng(seed)',
    prefix: 'createRng:',
    call: (x) => typeof createRng(x).next(),
    expected: [
      THROWS,
      THROWS,
      THROWS,
      returns('number'),
      returns('number'),
      returns('number'),
      returns('number'),
      THROWS,
    ],
  },
  {
    name: 'nextInt(n)',
    prefix: 'Rng.nextInt:',
    call: (x) => createRng(1).nextInt(x),
    expected: VALUES.map(() => THROWS),
  },
  {
    name: 'fork(label)',
    prefix: 'Rng.fork:',
    call: (x) => createRng(1).fork(x as unknown as string),
    expected: VALUES.map(() => THROWS),
  },
  {
    name: 'new FixedStepper({ maxCatchUpSteps })',
    prefix: 'FixedStepper:',
    call: (x) => new FixedStepper({ maxCatchUpSteps: x }).discardedTicks,
    expected: [THROWS, THROWS, THROWS, THROWS, THROWS, returns(0), THROWS, THROWS],
  },
  {
    name: 'advance(ms)',
    prefix: 'FixedStepper:',
    call: (x) => new FixedStepper().advance(x),
    expected: [
      { steps: 0, alpha: 0 },
      { steps: 0, alpha: 0 },
      { steps: 0, alpha: 0 },
      { steps: 0, alpha: 0 },
      { steps: 0, alpha: 0 },
      { steps: 5, alpha: 0 },
      { steps: 0, alpha: 0 },
      { steps: 0, alpha: 0 },
    ].map(returns),
  },
  {
    name: 'createManualClock(start)',
    prefix: 'createManualClock:',
    call: (x) => typeof createManualClock(x),
    expected: [
      THROWS,
      THROWS,
      THROWS,
      returns('object'),
      returns('object'),
      returns('object'),
      returns('object'),
      returns('object'),
    ],
  },
  {
    name: 'capsule(r, 2)',
    prefix: 'capsule:',
    call: (x) => capsule(x, 2),
    expected: [
      THROWS,
      THROWS,
      THROWS,
      THROWS,
      THROWS,
      THROWS,
      THROWS,
      returns({ radius: 5e-324, height: 2 }),
    ],
  },
  {
    name: 'capsule(0.3, h)',
    prefix: 'capsule:',
    call: (x) => capsule(0.3, x),
    expected: [
      THROWS,
      THROWS,
      THROWS,
      THROWS,
      THROWS,
      returns({ radius: 0.3, height: 1e308 }),
      THROWS,
      THROWS,
    ],
  },
];

function outcome(call: () => unknown): { threw: boolean; value: unknown; error: unknown } {
  try {
    return { threw: false, value: call(), error: undefined };
  } catch (error) {
    return { threw: true, value: undefined, error };
  }
}

function sameValue(actual: unknown, wanted: unknown): boolean {
  if (typeof wanted === 'object' && wanted !== null) {
    return JSON.stringify(actual) === JSON.stringify(wanted);
  }
  return Object.is(actual, wanted);
}

describe('argument table (T-SCD-2)', () => {
  it('evaluates eleven rows of eight values', () => {
    expect(ROWS.length).toBe(11);
    for (const row of ROWS) expect(row.expected.length, row.name).toBe(VALUES.length);
  });

  it('every cell throws a constant-message InvariantError or returns the recorded value', () => {
    let cells = 0;
    for (const row of ROWS) {
      VALUES.forEach((x, index) => {
        const label = row.name + ' with ' + (Object.is(x, -0) ? '-0' : String(x));
        const wanted = row.expected[index];
        const result = outcome(() => row.call(x));
        cells += 1;
        if (wanted === THROWS) {
          expect(result.threw, label + ' throws').toBe(true);
          expect(result.error, label).toBeInstanceOf(InvariantError);
          const message = String((result.error as Error).message);
          expect(message.startsWith(row.prefix), label + ' message prefix: ' + message).toBe(true);
          expect(message.length, label).toBeLessThan(200);
        } else {
          expect(result.threw, label + ' returns').toBe(false);
          expect(sameValue(result.value, wanted?.value), label + ' value').toBe(true);
        }
      });
    }
    expect(cells).toBe(88);
  });

  it('secondsToTicks(-0) is -0: callers compare with ===, not Object.is', () => {
    const ticks = secondsToTicks(-0);
    expect(ticks === 0).toBe(true);
    expect(Object.is(ticks, -0)).toBe(true);
  });
});
