// Tests of harness-config.ts (BR-SH-06, BR-SH-63, BR-SH-81, BR-SH-85; gates GT-SH-1, GT-SH-2).

import { describe, expect, it } from 'vitest';
import { InvariantError } from '../sim-core/index';
import {
  HARNESS_CONFIG,
  MESSAGES,
  attempt,
  cutUnits,
  describeCaught,
  escapeMarkdown,
  fail,
  isCount,
  isDataOnly,
  isList,
  isRecordId,
  isScriptId,
  numText,
  readOwn,
  singleLine,
} from './harness-config';

describe('HARNESS_CONFIG and MESSAGES', () => {
  it('is frozen and holds the matrix counts of req-test-bot-counts', () => {
    expect(Object.isFrozen(HARNESS_CONFIG)).toBe(true);
    expect([...HARNESS_CONFIG.MATRIX_COUNTS]).toEqual([1, 5, 10, 20]);
    expect(HARNESS_CONFIG.MAX_FINDINGS).toBe(50);
  });

  it('holds the twelve closed literals of BR-SH-81', () => {
    expect(MESSAGES).toHaveLength(12);
    expect(new Set(MESSAGES).size).toBe(12);
    expect(Object.isFrozen(MESSAGES)).toBe(true);
  });
});

describe('fail', () => {
  it('throws an InvariantError with exactly the given literal', () => {
    for (const message of MESSAGES) {
      let caught: unknown;
      try {
        fail(message);
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(InvariantError);
      expect((caught as Error).message).toBe(message);
    }
  });
});

describe('readOwn and isList', () => {
  it('reads own data properties only', () => {
    expect(readOwn({ a: 1 }, 'a')).toBe(1);
    expect(readOwn(Object.create({ a: 1 }), 'a')).toBeUndefined();
    let calls = 0;
    const accessor = {
      get a(): number {
        calls += 1;
        return 5;
      },
    };
    expect(readOwn(accessor, 'a')).toBeUndefined();
    expect(calls).toBe(0);
    expect(readOwn(null, 'a')).toBeUndefined();
    expect(readOwn('text', 'length')).toBeUndefined();
  });

  it('reads a revoked proxy and a throwing trap as absent', () => {
    const revocable = Proxy.revocable({ a: 1 }, {});
    revocable.revoke();
    expect(readOwn(revocable.proxy, 'a')).toBeUndefined();
    expect(isList(revocable.proxy)).toBe(false);
    const hostile = new Proxy({}, {
      getOwnPropertyDescriptor() {
        throw new Error('trap');
      },
    });
    expect(readOwn(hostile, 'a')).toBeUndefined();
  });

  it('isList is true only for arrays', () => {
    expect(isList([])).toBe(true);
    expect(isList({ length: 0 })).toBe(false);
    expect(isList('abc')).toBe(false);
  });
});

describe('cutUnits and describeCaught (GT-SH-2)', () => {
  it('cuts by UTF-16 units and drops a trailing high surrogate', () => {
    expect(cutUnits('abcdef', 3)).toBe('abc');
    expect(cutUnits('ab', 3)).toBe('ab');
    const pair = 'a\u{1F600}';
    expect(cutUnits(pair, 2)).toBe('a');
    expect(cutUnits(pair, 3)).toBe(pair);
  });

  it('reads the name of any error and the message of an InvariantError only', () => {
    const plain = describeCaught(new TypeError('secret text'));
    expect(plain).toEqual({ name: 'TypeError', message: '' });
    const invariant = describeCaught(new InvariantError('a literal'));
    expect(invariant.name).toBe('InvariantError');
    expect(invariant.message).toBe('a literal');
    expect(describeCaught(new InvariantError('x'.repeat(500))).message).toHaveLength(HARNESS_CONFIG.MESSAGE_CUT);
  });

  it('never stringifies a thrown value and survives hostile ones', () => {
    expect(describeCaught('a string')).toEqual({ name: 'unknown', message: '' });
    expect(describeCaught(null)).toEqual({ name: 'unknown', message: '' });
    expect(describeCaught(Symbol('s'))).toEqual({ name: 'unknown', message: '' });
    const hostile = {
      get name(): string {
        throw new Error('getter');
      },
    };
    expect(describeCaught(hostile)).toEqual({ name: 'unknown', message: '' });
    const longName = { name: 'N'.repeat(300) };
    expect(describeCaught(longName).name).toHaveLength(HARNESS_CONFIG.NAME_CUT);
  });

  it('attempt returns a value or a described failure with the label', () => {
    expect(attempt('step', () => 7)).toEqual({ ok: true, value: 7 });
    const failed = attempt('drain', () => {
      throw new InvariantError('boom');
    });
    expect(failed).toEqual({ ok: false, label: 'drain', name: 'InvariantError', message: 'boom' });
  });
});

describe('isDataOnly (GT-SH-3)', () => {
  it('accepts flat data objects and one nested level', () => {
    expect(isDataOnly({ a: 1, b: 'x' }, 1)).toBe(true);
    expect(isDataOnly({ a: { x: 1, y: 2 } }, 1)).toBe(true);
    expect(isDataOnly({ a: { b: { c: 1 } } }, 1)).toBe(false);
  });

  it('rejects accessors, symbols, many keys and non-objects', () => {
    expect(isDataOnly({ get a(): number { return 1; } }, 1)).toBe(false);
    expect(isDataOnly({ [Symbol('s')]: 1 }, 1)).toBe(false);
    const wide: Record<string, number> = {};
    for (let i = 0; i < HARNESS_CONFIG.KEYS_PER_LEVEL + 1; i++) wide['k' + i] = i;
    expect(isDataOnly(wide, 1)).toBe(false);
    expect(isDataOnly(null, 1)).toBe(false);
    expect(isDataOnly(5, 1)).toBe(false);
  });
});

describe('numbers, ids and text hygiene', () => {
  it('numText keeps negative zero apart from zero', () => {
    expect(numText(0)).toBe('0');
    expect(numText(-0)).toBe('-0');
    expect(numText(1.5)).toBe('1.5');
  });

  it('isCount accepts integers in range only', () => {
    expect(isCount(5, 1, 10)).toBe(true);
    for (const bad of [0, 11, 1.5, Number.NaN, '5', null, undefined, Number.POSITIVE_INFINITY]) {
      expect(isCount(bad, 1, 10)).toBe(false);
    }
  });

  it('checks script ids and record ids with no regular expression', () => {
    for (const ok of ['MS-SH-1', 'MS-VERIFY-INSTALL', 'MS-IP-5']) expect(isScriptId(ok)).toBe(true);
    for (const bad of ['MS-', 'ms-sh-1', 'MS--1', 'MS-SH_1', 'XX-SH-1', 5, 'MS-' + 'A'.repeat(70)]) {
      expect(isScriptId(bad)).toBe(false);
    }
    for (const ok of ['a', 'verify:node-engine', 'perf-60fps-5-bots', 'A.b_c']) expect(isRecordId(ok)).toBe(true);
    for (const bad of ['', '-a', ' a', 'a b', 'a'.repeat(65), 7]) expect(isRecordId(bad)).toBe(false);
  });

  it('singleLine replaces controls and bidi marks, cuts by code point', () => {
    expect(singleLine('a\nb\tc\u0000d', 40)).toBe('a b c d');
    expect(singleLine('x\u202Ey\u2028z\u200B', 40)).toBe('x y z ');
    expect(singleLine('a\uD800b', 40)).toBe('a b');
    expect(singleLine('\u{1F600}\u{1F600}\u{1F600}', 2)).toBe('\u{1F600}\u{1F600}');
    expect(singleLine('x'.repeat(10_000), 120)).toHaveLength(120);
  });

  it('escapeMarkdown escapes the eleven characters', () => {
    const raw = '\\|`<>[]*_#~';
    const escaped = escapeMarkdown(raw);
    expect(escaped).toHaveLength(raw.length * 2);
    for (let i = 0; i < raw.length; i++) {
      expect(escaped.charAt(i * 2)).toBe('\\');
      expect(escaped.charAt(i * 2 + 1)).toBe(raw.charAt(i));
    }
    expect(escapeMarkdown('plain-text 1.2')).toBe('plain-text 1.2');
  });
});
