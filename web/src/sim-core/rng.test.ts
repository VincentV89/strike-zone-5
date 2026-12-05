// Tests for the seeded generator: golden vectors, determinism, forking, ranges, statistics and
// argument errors (T-R1 to T-R7, SEC-SC-10).
//
// GOLDEN VECTORS. For seeds 0, 1, 42 and 4294967295 the table below holds the first 8 outputs of
// seedState(seed >>> 0).nextU32() as 32-bit integers. They were recorded by running the product
// rng.ts (never typed by hand and never copied from another implementation) on Bun 1.4.0
// (JavaScriptCore) and cross-checked on Node 24.19.0 (V8): both printed identical integers.
// Editing any value is a breaking change for every seeded test in the project. Any later edit
// must be listed in the delivery notes with the reason.

import { describe, expect, it } from 'vitest';
import { InvariantError } from './errors';
import { childKey, createRng, hashLabel, mix32, seedState } from './rng';

const GOLDEN: ReadonlyArray<readonly [number, readonly number[]]> = [
  [0, [591558436, 2737234123, 107644106, 1338548054, 2499804003, 2743868851, 1211391675, 2275834961]],
  [1, [792534090, 3215351813, 160231488, 1151041103, 1990438114, 272676157, 1346144161, 1089960743]],
  [
    42,
    [2476999517, 2284424721, 914527439, 3398404915, 1005869237, 3374281156, 3607449440, 1027529781],
  ],
  [
    4294967295,
    [401775837, 815230463, 1635982147, 2773186149, 285779518, 3244976120, 1405599885, 3008500766],
  ],
];

function draws(rng: { next(): number }, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) out.push(rng.next());
  return out;
}

describe('golden vectors (T-R1)', () => {
  it('has the four seeds with eight outputs each', () => {
    expect(GOLDEN.map(([seed]) => seed)).toEqual([0, 1, 42, 4294967295]);
    for (const [, outputs] of GOLDEN) expect(outputs).toHaveLength(8);
  });

  for (const [seed, outputs] of GOLDEN) {
    it('seedState(' + seed + ') produces the recorded integers', () => {
      const gen = seedState(seed >>> 0);
      expect(outputs.map(() => gen.nextU32())).toEqual([...outputs]);
    });

    it('createRng(' + seed + ').next() is the recorded integer over 2^32', () => {
      const rng = createRng(seed);
      expect(outputs.map(() => rng.next())).toEqual(outputs.map((n) => n / 4294967296));
    });
  }

  it('passes a statistical sanity check: mean near 0.5 and eight even buckets', () => {
    const rng = createRng(12345);
    const buckets = new Array<number>(8).fill(0);
    let sum = 0;
    const n = 100000;
    for (let i = 0; i < n; i += 1) {
      const v = rng.next();
      sum += v;
      const index = Math.floor(v * 8);
      buckets[index] = (buckets[index] ?? 0) + 1;
    }
    expect(Math.abs(sum / n - 0.5)).toBeLessThan(0.01);
    for (const count of buckets) expect(Math.abs(count - n / 8)).toBeLessThan((n / 8) * 0.05);
  });
});

describe('mixing functions', () => {
  it('mix32 returns an unsigned 32-bit integer and mixes neighbours apart', () => {
    for (const x of [0, 1, 2, 4294967295, 123456789]) {
      const h = mix32(x);
      expect(Number.isInteger(h) && h >= 0 && h <= 4294967295).toBe(true);
    }
    expect(mix32(0)).toBe(0);
    expect(mix32(1)).not.toBe(mix32(2));
  });

  it('hashLabel is 32-bit FNV-1a over code units', () => {
    expect(hashLabel('')).toBe(0x811c9dc5);
    expect(hashLabel('a')).toBe(0xe40c292c);
    expect(hashLabel('a')).not.toBe(hashLabel('b'));
  });

  it('childKey depends on the order of the labels', () => {
    const ab = childKey(childKey(7, 'a'), 'b');
    const ba = childKey(childKey(7, 'b'), 'a');
    expect(ab).not.toBe(ba);
  });
});

describe('determinism (T-R2)', () => {
  it('the same seed gives the same 10000 draws', () => {
    expect(draws(createRng(2024), 10000)).toEqual(draws(createRng(2024), 10000));
  });

  it('different seeds differ in the first four draws', () => {
    for (const [a, b] of [
      [0, 1],
      [1, 2],
      [42, 43],
      [0, 4294967295],
    ] as const) {
      expect(draws(createRng(a), 4)).not.toEqual(draws(createRng(b), 4));
    }
  });

  it('seeds that differ by 2^32 share a stream (documented)', () => {
    expect(draws(createRng(4294967296), 4)).toEqual(draws(createRng(0), 4));
    expect(draws(createRng(-1), 4)).toEqual(draws(createRng(4294967295), 4));
  });
});

describe('fork (T-R3, T-R4)', () => {
  it('does not change the parent sequence', () => {
    const plain = createRng(99);
    const forked = createRng(99);
    const expected = draws(plain, 20);
    const actual: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      forked.fork('label-' + i).next();
      actual.push(forked.next());
    }
    expect(actual).toEqual(expected);
  });

  it('is a pure function of the parent key and the label, not of parent draws', () => {
    const early = createRng(5);
    const late = createRng(5);
    draws(late, 1000);
    expect(draws(early.fork('weapons:player'), 8)).toEqual(draws(late.fork('weapons:player'), 8));
  });

  it('gives the same sequence for the same label and a different one for another label', () => {
    const parent = createRng(5);
    expect(draws(parent.fork('a'), 8)).toEqual(draws(parent.fork('a'), 8));
    expect(draws(parent.fork('a'), 8)).not.toEqual(draws(parent.fork('b'), 8));
  });

  it('a nested fork differs when the label order differs', () => {
    const parent = createRng(5);
    expect(draws(parent.fork('a').fork('b'), 8)).not.toEqual(draws(parent.fork('b').fork('a'), 8));
  });

  it('draws from one fork do not change a sibling', () => {
    const parent = createRng(5);
    const first = parent.fork('x');
    const second = parent.fork('y');
    const untouched = createRng(5).fork('y');
    draws(first, 500);
    expect(draws(second, 8)).toEqual(draws(untouched, 8));
  });

  it('treats prototype-like labels as plain strings', () => {
    const parent = createRng(5);
    const seen = new Set<string>();
    for (const label of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
      seen.add(draws(parent.fork(label), 4).join(','));
    }
    expect(seen.size).toBe(5);
  });
});

describe('nextInt (T-R5)', () => {
  it('stays inside [0, n) and returns integers', () => {
    const rng = createRng(77);
    for (const n of [1, 2, 3, 20, 4294967296]) {
      for (let i = 0; i < 2000; i += 1) {
        const v = rng.nextInt(n);
        expect(Number.isInteger(v) && v >= 0 && v < n).toBe(true);
      }
    }
  });

  it('uses exactly one draw per call', () => {
    const a = createRng(3);
    const b = createRng(3);
    a.nextInt(10);
    a.nextInt(10);
    b.next();
    b.next();
    expect(a.next()).toBe(b.next());
  });

  it('fills eight buckets within 5 percent of 12500 over 100000 draws', () => {
    const rng = createRng(31337);
    const counts = new Array<number>(8).fill(0);
    for (let i = 0; i < 100000; i += 1) {
      const v = rng.nextInt(8);
      counts[v] = (counts[v] ?? 0) + 1;
    }
    for (const count of counts) expect(Math.abs(count - 12500)).toBeLessThanOrEqual(625);
  });
});

describe('nextGaussian (T-R6)', () => {
  it('has mean near 0, variance near 1 and support inside (-6, 6)', () => {
    const rng = createRng(2718);
    const n = 100000;
    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < n; i += 1) {
      const g = rng.nextGaussian();
      expect(g > -6 && g < 6).toBe(true);
      sum += g;
      sumSq += g * g;
    }
    const mean = sum / n;
    const variance = sumSq / n - mean * mean;
    expect(Math.abs(mean)).toBeLessThan(0.02);
    expect(Math.abs(variance - 1)).toBeLessThan(0.03);
  });

  it('uses exactly twelve draws per call', () => {
    const a = createRng(8);
    const b = createRng(8);
    a.nextGaussian();
    draws(b, 12);
    expect(a.next()).toBe(b.next());
  });
});

describe('argument errors (T-R7)', () => {
  it('next() is always in [0, 1)', () => {
    const rng = createRng(0);
    for (let i = 0; i < 20000; i += 1) {
      const v = rng.next();
      expect(v >= 0 && v < 1).toBe(true);
    }
  });

  it('createRng rejects a seed that is not a finite integer', () => {
    for (const bad of [Number.NaN, 1.5, Infinity, -Infinity, 'x', null, undefined, {}]) {
      expect(() => createRng(bad as unknown as number)).toThrow(InvariantError);
    }
  });

  it('fork rejects an empty or non-string label', () => {
    const rng = createRng(1);
    for (const bad of ['', 5, null, undefined, {}]) {
      expect(() => rng.fork(bad as unknown as string)).toThrow(InvariantError);
    }
  });

  it('nextInt rejects 0, negatives, fractions and values above 2^32', () => {
    const rng = createRng(1);
    for (const bad of [0, -1, 2.5, 4294967297, Number.NaN, Infinity, '3']) {
      expect(() => rng.nextInt(bad as unknown as number)).toThrow(InvariantError);
    }
  });

  it('a rejected call does not consume a draw', () => {
    const a = createRng(4);
    const b = createRng(4);
    expect(() => a.nextInt(0)).toThrow(InvariantError);
    expect(() => a.fork('')).toThrow(InvariantError);
    expect(a.next()).toBe(b.next());
  });
});

describe('fork keys for the label shapes the project uses (T-NFR-SC-2)', () => {
  function projectLabels(): string[] {
    const labels = new Set<string>([
      'assets',
      'bot-spawns',
      'noise',
      'variation',
      'player',
      'spread',
      'weapons',
      'settings',
      'harness',
    ]);
    for (let n = 1; n <= 64; n += 1) {
      const padded = n < 10 ? '0' + n : String(n);
      labels.add('bot-' + n);
      labels.add('bot-' + padded);
      labels.add('bot:' + n);
      labels.add('texture:' + n);
    }
    return Array.from(labels);
  }

  it('gives pairwise distinct child keys under each of five parent keys', () => {
    const labels = projectLabels();
    // 9 names, bot-1 to bot-64 (64), bot-01 to bot-09 (9; bot-10 and up repeat the first shape),
    // bot:1 to bot:64 (64) and texture:1 to texture:64 (64).
    expect(labels.length).toBe(210);
    for (const parent of [0, 1, 42, 4294967295, 123456789]) {
      const keys = new Set<number>();
      for (const label of labels) keys.add(childKey(parent, label));
      expect(keys.size, 'parent ' + parent).toBe(labels.length);
    }
  });
});
