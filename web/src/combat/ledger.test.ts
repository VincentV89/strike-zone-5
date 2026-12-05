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

// T-WCN-7 and T-WCD-6 (finding F-WCN-2, detector I-1, amendment AM-DSN-WC-3). The cap does not detect a
// missed clear(): a repeat is refused with false, nothing is stored and nothing throws.
describe('missed clear is silent; the cap does not detect it (T-WCN-7, T-WCD-6)', () => {
  const applyRound = (l: DamageLedger, firstShot: number, count: number): number => {
    let applied = 0;
    for (let s = firstShot; s < firstShot + count; s += 1) if (l.tryApply(s, 'b1')) applied += 1;
    return applied;
  };

  it('a replay of the same 50 shot ids without clear applies 0, keeps size 50 and does not throw', () => {
    const l = new DamageLedger();
    expect(applyRound(l, 0, 50)).toBe(50); // control: the first pass applied all 50
    expect(l.size).toBe(50);
    expect(() => applyRound(l, 0, 50)).not.toThrow();
    expect(applyRound(l, 0, 50)).toBe(0);
    expect(l.size).toBe(50);
    l.clear();
    expect(applyRound(l, 0, 50)).toBe(50);
    expect(l.size).toBe(50);
  });

  it('the cap fires only after unique ids pile up, never for a repeat (size stays 50 over 200 replays)', () => {
    const l = new DamageLedger();
    applyRound(l, 0, 50);
    for (let round = 0; round < 200; round += 1) expect(applyRound(l, 0, 50)).toBe(0);
    expect(l.size).toBe(50);
  });

  it('T-WCD-6: the detector arithmetic over clean, cleared, missed-clear and partial rounds', () => {
    // I-1 in test-local form: what a round applied against what it attempted, plus the ledger size.
    const round = (l: DamageLedger, first: number, n: number) => ({
      attempted: n,
      applied: applyRound(l, first, n),
      size: l.size,
    });
    const clean = round(new DamageLedger(), 0, 50);
    expect([clean.applied, clean.attempted, clean.size]).toEqual([50, 50, 50]);

    const cleared = new DamageLedger();
    applyRound(cleared, 0, 50);
    cleared.clear();
    const afterClear = round(cleared, 0, 50);
    expect([afterClear.applied, afterClear.attempted, afterClear.size]).toEqual([50, 50, 50]);

    const missed = new DamageLedger();
    applyRound(missed, 0, 50);
    const afterMiss = round(missed, 0, 50);
    expect([afterMiss.applied, afterMiss.attempted, afterMiss.size]).toEqual([0, 50, 50]);

    const partial = new DamageLedger();
    applyRound(partial, 0, 50);
    const afterPartial = round(partial, 25, 50);
    expect([afterPartial.applied, afterPartial.attempted, afterPartial.size]).toEqual([25, 50, 75]);
  });
});
