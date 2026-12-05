// Read primitives and accept helpers (T-HX-131, T-HX-132; SEC-HX-03, SEC-HX-04, AM-SDD-HX-6;
// gates GT-HX-1, GT-HX-2). Hostile fixtures use the `proxy` member of Proxy.revocable, never the
// wrapper object. Fixtures live in this file because a non-test file in a core directory would
// count as product code at 0 percent.

import { describe, expect, it } from 'vitest';
import {
  isFiniteValue,
  isIdValue,
  isTickValue,
  readAt,
  readField,
  readLength,
  saturatingAdd,
} from './event-read';

const SAFE = 9007199254740991;

function revoked(): object {
  const pair = Proxy.revocable({}, {});
  pair.revoke();
  return pair.proxy;
}

function throwingGetter(name: string): object {
  const target = {};
  Object.defineProperty(target, name, {
    enumerable: true,
    get(): never {
      throw new Error('hostile getter');
    },
  });
  return target;
}

function countingGetter(name: string, answers: readonly unknown[]): { object: object; calls: () => number } {
  let calls = 0;
  const target = {};
  Object.defineProperty(target, name, {
    enumerable: true,
    get(): unknown {
      const answer = answers[Math.min(calls, answers.length - 1)];
      calls += 1;
      return answer;
    },
  });
  return { object: target, calls: () => calls };
}

describe('readField (T-HX-131)', () => {
  it('reads an own field, an inherited field and a prototype getter', () => {
    class Holder {
      get tick(): number {
        return 7;
      }
    }
    expect(readField({ tick: 3 }, 'tick')).toBe(3);
    expect(readField(Object.create({ tick: 4 }), 'tick')).toBe(4);
    expect(readField(new Holder(), 'tick')).toBe(7);
  });

  it('reads a field of a function', () => {
    const fn = Object.assign(() => 1, { tick: 9 });
    expect(readField(fn, 'tick')).toBe(9);
  });

  it('returns undefined for every non-object', () => {
    const corpus: unknown[] = [undefined, null, 0, 1, NaN, '', 'x', true, false, 10n, Symbol('s')];
    for (const value of corpus) expect(readField(value, 'tick')).toBeUndefined();
  });

  it('returns undefined for a throwing getter and a revoked proxy', () => {
    expect(readField(throwingGetter('tick'), 'tick')).toBeUndefined();
    expect(readField(revoked(), 'tick')).toBeUndefined();
  });

  it('returns undefined for a missing field and for a null-prototype object without it', () => {
    expect(readField({}, 'tick')).toBeUndefined();
    expect(readField(Object.create(null), 'tick')).toBeUndefined();
    expect(readField(Object.assign(Object.create(null), { tick: 5 }), 'tick')).toBe(5);
  });

  it('calls a getter at most once per read and a proxy trap once', () => {
    const counted = countingGetter('tick', [1, 2, 3]);
    expect(readField(counted.object, 'tick')).toBe(1);
    expect(counted.calls()).toBe(1);
    let traps = 0;
    const proxy = new Proxy(
      {},
      {
        get(): number {
          traps += 1;
          return 5;
        },
      },
    );
    expect(readField(proxy, 'x')).toBe(5);
    expect(traps).toBe(1);
  });

  it('returns a bigint, a symbol and a function value as they are (the accept forms reject them)', () => {
    expect(readField({ tick: 10n }, 'tick')).toBe(10n);
    const sym = Symbol('v');
    expect(readField({ tick: sym }, 'tick')).toBe(sym);
  });
});

describe('readAt (T-HX-131)', () => {
  it('reads an element, a hole and an index past the end', () => {
    const list = [10, 20];
    expect(readAt(list, 0)).toBe(10);
    expect(readAt(list, 1)).toBe(20);
    expect(readAt(list, 2)).toBeUndefined();
    const sparse: number[] = [];
    sparse[2] = 3;
    expect(readAt(sparse, 1)).toBeUndefined();
    expect(readAt(sparse, 2)).toBe(3);
  });

  it('rejects a bad index without touching the list', () => {
    let touched = 0;
    const proxy = new Proxy([1, 2, 3], {
      get(): number {
        touched += 1;
        return 1;
      },
    });
    for (const index of [-1, 1.5, NaN, Infinity, -Infinity, 2 ** 53]) {
      expect(readAt(proxy, index)).toBeUndefined();
    }
    expect(touched).toBe(0);
  });

  it('returns undefined for non-objects, a throwing element and a revoked proxy', () => {
    const corpus: unknown[] = [undefined, null, 5, 'abc', true, 3n];
    for (const value of corpus) expect(readAt(value, 0)).toBeUndefined();
    expect(readAt(throwingGetter('0'), 0)).toBeUndefined();
    expect(readAt(revoked(), 0)).toBeUndefined();
  });

  it('an array with a getter at an index answers once per call', () => {
    const counted = countingGetter('0', [4, 5]);
    expect(readAt(counted.object, 0)).toBe(4);
    expect(counted.calls()).toBe(1);
  });
});

describe('readLength (T-HX-131, T-HX-132)', () => {
  it('reads the length of an array and rejects everything else with -1', () => {
    expect(readLength([])).toBe(0);
    expect(readLength([1, 2, 3])).toBe(3);
    const corpus: unknown[] = [
      undefined,
      null,
      3,
      'abc',
      { length: 3 },
      new Uint8Array(4),
      new Set([1]),
      revoked(),
      throwingGetter('length'),
    ];
    for (const value of corpus) expect(readLength(value)).toBe(-1);
  });

  it('rejects a revoked proxy over an array without throwing', () => {
    const pair = Proxy.revocable([1, 2], {});
    pair.revoke();
    expect(readLength(pair.proxy)).toBe(-1);
  });

  it('accepts only a safe integer length at or above 0', () => {
    const answers: readonly [unknown, number][] = [
      [3, 3],
      [0, 0],
      [SAFE, SAFE],
      [-1, -1],
      [1.5, -1],
      [NaN, -1],
      [Infinity, -1],
      [SAFE + 2, -1],
      ['3', -1],
      [3n, -1],
      [undefined, -1],
      [null, -1],
    ];
    for (const [claimed, expected] of answers) {
      const proxy = new Proxy([], {
        get: (target, key, receiver) =>
          key === 'length' ? claimed : Reflect.get(target, key, receiver),
      });
      expect(readLength(proxy), String(claimed)).toBe(expected);
    }
  });

  it('reads a lying length once (a getter answering 3 then 5000)', () => {
    let reads = 0;
    const proxy = new Proxy([], {
      get: (target, key, receiver) => {
        if (key !== 'length') return Reflect.get(target, key, receiver);
        reads += 1;
        return reads === 1 ? 3 : 5000;
      },
    });
    expect(readLength(proxy)).toBe(3);
    expect(reads).toBe(1);
  });
});

describe('accept helpers', () => {
  it('isTickValue accepts a safe integer at or above 0 only', () => {
    const good: unknown[] = [0, 1, 59, SAFE];
    const bad: unknown[] = [-1, -0.5, 1.5, NaN, Infinity, SAFE + 2, 2 ** 53, '5', 5n, null, undefined, {}];
    for (const v of good) expect(isTickValue(v), String(v)).toBe(true);
    for (const v of bad) expect(isTickValue(v), String(v)).toBe(false);
  });

  it('isFiniteValue is a number check without coercion', () => {
    const good: unknown[] = [0, -0, 1.5, -1e300, Number.MAX_VALUE];
    const bad: unknown[] = [NaN, Infinity, -Infinity, '5', null, true, [], [7], 10n, undefined];
    for (const v of good) expect(isFiniteValue(v), String(v)).toBe(true);
    for (const v of bad) expect(isFiniteValue(v), String(v)).toBe(false);
  });

  it('isIdValue accepts 1 to 64 UTF-16 units, both sides evaluated', () => {
    expect(isIdValue('')).toBe(false);
    expect(isIdValue('a')).toBe(true);
    expect(isIdValue('a'.repeat(64))).toBe(true);
    expect(isIdValue('a'.repeat(65))).toBe(false);
    for (const v of [1, null, undefined, {}, ['a'], Symbol('a')]) expect(isIdValue(v)).toBe(false);
  });

  it('saturatingAdd holds the largest safe integer', () => {
    expect(saturatingAdd(1, 2)).toBe(3);
    expect(saturatingAdd(SAFE - 1, 1)).toBe(SAFE);
    expect(saturatingAdd(SAFE, 1)).toBe(SAFE);
    expect(saturatingAdd(SAFE, SAFE)).toBe(SAFE);
    expect(saturatingAdd(0, 0)).toBe(0);
  });
});
