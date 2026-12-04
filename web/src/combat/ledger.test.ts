// DamageLedger (T-WC-84, T-WC-106, T-WC-112; rule BR-WC-76; decision SDD-WC-14).

import { describe, expect, it } from 'vitest';
import { InvariantError } from '../sim-core/index';
import { COMBAT_CONFIG } from './combat-config';
import { DamageLedger } from './ledger';

describe('DamageLedger (T-WC-84)', () => {
  it('is true the first time and false for a repeat; other shots and other targets are new', () => {
    const l = new DamageLedger();
    expect(l.tryApply(1, 'a')).toBe(true);
    expect(l.tryApply(1, 'a')).toBe(false);
    expect(l.tryApply(1, 'b')).toBe(true);
    expect(l.tryApply(2, 'a')).toBe(true);
    expect(l.size).toBe(3);
  });

  it('gives false for an invalid id and stores nothing', () => {
    const l = new DamageLedger();
    const badShots: unknown[] = [-1, 1.5, NaN, Infinity, 2 ** 53, '1', null, undefined, {}];
    const badTargets: unknown[] = ['', 'x'.repeat(65), 5, null, undefined, {}, ['a']];
    for (const shot of badShots) expect(l.tryApply(shot as number, 'a')).toBe(false);
    for (const target of badTargets) expect(l.tryApply(1, target as string)).toBe(false);
    expect(l.size).toBe(0);
  });

  it('clear forgets everything, so the same pair applies again', () => {
    const l = new DamageLedger();
    l.tryApply(1, 'a');
    l.clear();
    expect(l.size).toBe(0);
    expect(l.tryApply(1, 'a')).toBe(true);
  });

  it('keeps two ledgers apart', () => {
    const a = new DamageLedger();
    const b = new DamageLedger();
    a.tryApply(1, 'x');
    expect(b.size).toBe(0);
    expect(b.tryApply(1, 'x')).toBe(true);
  });

  it('accepts shot id 0 and a 64 unit id', () => {
    const l = new DamageLedger();
    expect(l.tryApply(0, 'x'.repeat(64))).toBe(true);
  });
});

describe('keys cannot collide (T-WC-112)', () => {
  it('keeps (1, "2:x") apart from (12, "x"), and (12, "3:x") apart from (123, "x")', () => {
    const l = new DamageLedger();
    expect(l.tryApply(1, '2:x')).toBe(true);
    expect(l.tryApply(12, 'x')).toBe(true);
    expect(l.tryApply(12, '3:x')).toBe(true);
    expect(l.tryApply(123, 'x')).toBe(true);
    expect(l.size).toBe(4);
  });

  it('is not fooled by prototype key names', () => {
    const l = new DamageLedger();
    for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
      expect(l.tryApply(0, id)).toBe(true);
      expect(l.tryApply(0, id)).toBe(false);
    }
    expect(l.size).toBe(5);
  });
});

describe('entry limit (T-WC-106)', () => {
  it('throws a literal message with the cap at the 16,385th new key, loses nothing before it, and a repeat still gives false', () => {
    const l = new DamageLedger();
    for (let i = 0; i < COMBAT_CONFIG.MAX_LEDGER_ENTRIES; i += 1) expect(l.tryApply(i, 't')).toBe(true);
    expect(l.size).toBe(COMBAT_CONFIG.MAX_LEDGER_ENTRIES);
    expect(l.tryApply(5, 't')).toBe(false);
    let thrown: unknown = null;
    try {
      l.tryApply(COMBAT_CONFIG.MAX_LEDGER_ENTRIES, 't');
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(InvariantError);
    expect((thrown as Error).message).toBe('DamageLedger: entry limit reached: 16384');
    expect(l.size).toBe(COMBAT_CONFIG.MAX_LEDGER_ENTRIES);
    l.clear();
    expect(l.tryApply(COMBAT_CONFIG.MAX_LEDGER_ENTRIES, 't')).toBe(true);
  });
});
