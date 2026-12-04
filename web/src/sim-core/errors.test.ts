// Tests for the error helpers and for the messages of every throw site (T-X1 to T-X3, ST-7,
// requirement SEC-SC-07, amendment AM-4).

import { describe, expect, it } from 'vitest';
import { createManualClock } from './clock';
import { secondsToTicks } from './constants';
import { EventLog } from './event-log';
import { InvariantError, assertNever, err, invariant, ok, typeLabel } from './errors';
import { aabb, aabbFromCenter, capsule, ray } from './geometry';
import { createRng } from './rng';
import { clamp } from './scalar';
import { FixedStepper } from './stepper';
import { vec3 } from './vec3';

const SENTINEL_TEXT = 'sentinel-7f3a91';
const SENTINEL_NUMBER = 987654.321;

describe('InvariantError (T-X1)', () => {
  it('is an Error with the name InvariantError and works with instanceof', () => {
    const e = new InvariantError('boom');
    expect(e).toBeInstanceOf(Error);
    expect(e).toBeInstanceOf(InvariantError);
    expect(e.name).toBe('InvariantError');
    expect(Object.hasOwn(e, 'name')).toBe(true);
    expect(e.message).toBe('boom');
  });
});

describe('invariant (T-X2)', () => {
  it('returns when the condition holds and throws with the message when it does not', () => {
    expect(() => invariant(true, 'm')).not.toThrow();
    expect(() => invariant(1, 'm')).not.toThrow();
    expect(() => invariant(false, 'm')).toThrow(InvariantError);
    expect(() => invariant(false, 'm')).toThrow('m');
    expect(() => invariant(0, 'zero')).toThrow('zero');
    expect(() => invariant(null, 'null')).toThrow('null');
  });

  it('uses a constant message for a missing, empty or non-string message', () => {
    for (const bad of [undefined, '', 42, null, {}]) {
      let message = '';
      try {
        invariant(false, bad as unknown as string);
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toBe('invariant violated');
    }
  });

  it('cuts a long message at 200 units', () => {
    const exact = 'x'.repeat(200);
    const long = 'x'.repeat(10000);
    expect(() => invariant(false, exact)).toThrow(exact);
    let message = '';
    try {
      invariant(false, long);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toHaveLength(200);
  });

  it('drops a trailing high surrogate so the result stays well formed', () => {
    const text = 'a'.repeat(199) + String.fromCodePoint(0x1f600) + 'tail';
    let message = '';
    try {
      invariant(false, text);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toHaveLength(199);
    const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
    expect(lone.test(message)).toBe(false);
  });

  it('keeps a surrogate pair that fits inside the limit', () => {
    const text = 'a'.repeat(198) + String.fromCodePoint(0x1f600) + 'tail';
    let message = '';
    try {
      invariant(false, text);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toHaveLength(200);
    expect(message.endsWith(String.fromCodePoint(0x1f600))).toBe(true);
  });
});

describe('ok, err and assertNever (T-X3)', () => {
  it('build the two Result shapes', () => {
    expect(ok(5)).toEqual({ ok: true, value: 5 });
    expect(err('bad')).toEqual({ ok: false, error: 'bad' });
  });

  it('assertNever throws InvariantError with a type label only', () => {
    expect(() => assertNever('x' as never)).toThrow(InvariantError);
    let message = '';
    try {
      assertNever(SENTINEL_TEXT as never);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain('string');
    expect(message).not.toContain(SENTINEL_TEXT);
  });

  it('assertNever with a cyclic object throws InvariantError, not TypeError', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => assertNever(cyclic as never)).toThrow(InvariantError);
  });
});

describe('typeLabel', () => {
  it('returns one of twelve fixed labels', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const table: ReadonlyArray<readonly [unknown, string]> = [
      ['s', 'string'],
      [1, 'number'],
      [Number.NaN, 'NaN'],
      [Infinity, 'Infinity'],
      [-Infinity, 'Infinity'],
      [null, 'null'],
      [[], 'array'],
      [{}, 'object'],
      [undefined, 'undefined'],
      [true, 'boolean'],
      [() => 1, 'function'],
      [10n, 'bigint'],
      [Symbol('s'), 'symbol'],
      [revoked.proxy, 'object'],
    ];
    for (const [value, label] of table) expect(typeLabel(value)).toBe(label);
  });
});

describe('every throw site (ST-7)', () => {
  // Object and array sentinels are invalid for every site. Scalar sentinels are listed per site,
  // because the number 987654.321 is a valid clock time and the text is a valid label.
  const containers: readonly unknown[] = [{ text: SENTINEL_TEXT }, [SENTINEL_TEXT]];
  const both: readonly unknown[] = [SENTINEL_TEXT, SENTINEL_NUMBER];
  const textOnly: readonly unknown[] = [SENTINEL_TEXT];
  const numberOnly: readonly unknown[] = [SENTINEL_NUMBER];

  const sites: ReadonlyArray<
    readonly [string, string, (bad: unknown) => unknown, readonly unknown[]]
  > = [
    ['createRng', 'seed', (bad) => createRng(bad as number), both],
    ['Rng.fork', 'label', (bad) => createRng(1).fork(bad as string), numberOnly],
    ['Rng.nextInt', 'maxExclusive', (bad) => createRng(1).nextInt(bad as number), both],
    [
      'FixedStepper',
      'maxCatchUpSteps',
      (bad) => new FixedStepper({ maxCatchUpSteps: bad as number }),
      both,
    ],
    ['createManualClock', 'startMs', (bad) => createManualClock(bad as number), textOnly],
    ['ManualClock.advance', 'ms', (bad) => createManualClock().advance(bad as number), textOnly],
    ['secondsToTicks', 'seconds', (bad) => secondsToTicks(bad as number), textOnly],
    ['clamp', 'lo', (bad) => clamp(1, bad as number, 0), textOnly],
    ['capsule', 'radius', (bad) => capsule(bad as number, 1), both],
    ['ray', 'dir', () => ray(vec3(0, 0, 0), vec3(0, 0, 0)), []],
    ['aabb', 'min', () => aabb(vec3(1, 0, 0), vec3(0, 0, 0)), []],
    ['aabbFromCenter', 'half extent', () => aabbFromCenter(vec3(0, 0, 0), vec3(-1, 0, 0)), []],
    ['EventLog.all', 'retainAll', () => new EventLog().all, []],
  ];

  for (const [site, argument, call, scalars] of sites) {
    it(site + ' throws InvariantError with a short message that names the argument', () => {
      const bads = scalars.length === 0 ? [undefined] : [...scalars, ...containers];
      for (const bad of bads) {
        let caught: unknown;
        try {
          call(bad);
        } catch (e) {
          caught = e;
        }
        expect(caught).toBeInstanceOf(InvariantError);
        const message = (caught as Error).message;
        expect(message.length).toBeLessThanOrEqual(200);
        expect(message).toContain(argument);
        expect(message).not.toContain(SENTINEL_TEXT);
        expect(message).not.toContain('987654');
      }
    });
  }

  it('a revoked proxy passed to a throwing function still gives InvariantError with label object', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    let caught: unknown;
    try {
      createRng(revoked.proxy as unknown as number);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(InvariantError);
    expect((caught as Error).message).toContain('object');
  });
});
