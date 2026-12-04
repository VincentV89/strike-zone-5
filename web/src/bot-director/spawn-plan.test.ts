// Tests of spawn-plan.ts (T-BD-06 to T-BD-09, T-BD-20, T-BD-124, T-BD-125, T-BD-135; rules
// BR-BD-04, BR-BD-08 to BR-BD-10; decisions DD-BD-2, SDD-BD-3).

import { describe, expect, it } from 'vitest';
import { createRng } from '../sim-core/index';
import type { Rng } from '../sim-core/index';
import { planSpawns } from './spawn-plan';
import type { SpawnAnchor, SpawnCandidate } from './spawn-plan';

const cand = (x: number, z: number, y = 0): SpawnCandidate => ({ x, y, z, fx: 0, fz: 1 });

interface Recorder extends Rng {
  readonly calls: { next: number; nextInt: number[]; nextGaussian: number; fork: number };
}

// A child Rng that records every call. nextInt answers from `answers` when given, else from a
// seeded Rng, so a test can script draws or run on real ones.
function recorder(seed: number, answers?: readonly number[]): Recorder {
  const inner = createRng(seed);
  const calls = { next: 0, nextInt: [] as number[], nextGaussian: 0, fork: 0 };
  const rec: Recorder = {
    calls,
    next: () => {
      calls.next += 1;
      return inner.next();
    },
    nextInt: (n) => {
      const k = calls.nextInt.length;
      calls.nextInt.push(n);
      const scripted = answers?.[k];
      return scripted === undefined ? inner.nextInt(n) : scripted;
    },
    nextGaussian: () => {
      calls.nextGaussian += 1;
      return inner.nextGaussian();
    },
    fork: () => {
      calls.fork += 1;
      return rec;
    },
  };
  return rec;
}

const ANCHOR: SpawnAnchor = { x: 0, z: 0 };
// Candidates on a line 10 m apart, far from the anchor at the origin.
const farLine = (n: number): SpawnCandidate[] => Array.from({ length: n }, (_, i) => cand(20 + i * 10, 0));

describe('standoff and fall-back (T-BD-06, T-BD-07, T-BD-08, BR-BD-08, BR-BD-09)', () => {
  it('far candidates come before near ones; near are ordered farthest first', () => {
    // Indices 0 to 2 are far, 3 to 12 are near. Two rays, along x (A) and along z (B), each with
    // distances 0.4, 2.7, 5, 7.3 and 9.6 m, in a scrambled order. Equal distances tie.
    const far = [cand(15, 0), cand(0, -20), cand(-30, 5)];
    const a = (d: number): SpawnCandidate => cand(d, 0);
    const b = (d: number): SpawnCandidate => cand(0, d);
    const near = [a(2.7), b(9.6), a(9.6), b(7.3), a(5), b(5), a(7.3), b(2.7), a(0.4), b(0.4)];
    const all = [...far, ...near];
    const plan = planSpawns(all, 5, ANCHOR, recorder(1));
    expect(plan.far).toBe(3);
    expect(plan.near).toBe(10);
    expect(plan.usable).toBe(13);
    expect(plan.standoffApplied).toBe(true);
    expect(plan.draws).toBe(2);
    expect(plan.picks.length).toBe(5);
    expect([...plan.picks.slice(0, 3)].sort((x, y) => x - y)).toEqual([0, 1, 2]);
    // The two farthest near candidates tie at 9.6 m: the lower index first (4, then 5).
    expect(plan.picks.slice(3)).toEqual([4, 5]);
  });

  it('a candidate exactly 10 m away is far, one a hair nearer is near', () => {
    const plan = planSpawns([cand(10, 0), cand(9.999999, 0), cand(0, -10), cand(7.07, 7.07)], 4, ANCHOR, recorder(2));
    expect(plan.far).toBe(2);
    expect(plan.near).toBe(2);
    // 10 m horizontally in x or z is far; the height does not count.
    const tall = planSpawns([cand(0, 0, 50), cand(10, 0, 0)], 2, ANCHOR, recorder(2));
    expect(tall.far).toBe(1);
    expect(tall.near).toBe(1);
  });

  it('without an anchor every candidate is far, no standoff applies and nothing throws', () => {
    const plan = planSpawns([cand(0, 0), cand(1, 0, 5), cand(0.5, 0, 20)], 3, null, recorder(3));
    expect(plan.standoffApplied).toBe(false);
    expect(plan.far).toBe(3);
    expect(plan.near).toBe(0);
    expect(plan.draws).toBe(2);
  });

  it('an anchor at a candidate position makes that candidate near with distance 0, tried last (T-BD-135)', () => {
    const cands = [cand(3, 0), cand(0, 0), cand(0, 4)];
    const plan = planSpawns(cands, 3, ANCHOR, recorder(4));
    expect(plan.far).toBe(0);
    expect(plan.near).toBe(3);
    // Distances 3, 0 and 4: the order is 4, 3, 0.
    expect(plan.picks).toEqual([2, 0, 1]);
  });
});

describe('spacing (T-BD-09, BR-BD-04)', () => {
  it('two candidates exactly 2.0 m apart can both be picked; 1.9999999 m cannot; the y axis counts', () => {
    let evaluated = 0;
    const picksOf = (b: SpawnCandidate): readonly number[] => {
      evaluated += 1;
      return planSpawns([cand(20, 0), b], 2, null, recorder(5, [0])).picks;
    };
    expect(picksOf(cand(22, 0)).length).toBe(2);
    expect(picksOf(cand(20, 2)).length).toBe(2);
    expect(picksOf(cand(20, 0, 2)).length).toBe(2);
    expect(picksOf(cand(21.9999999, 0)).length).toBe(1);
    expect(picksOf(cand(20, 0, 1.9999999)).length).toBe(1);
    // Diagonal: sqrt(2) apart in the plane is too close, sqrt(4.5) is far enough.
    expect(picksOf(cand(21, 1)).length).toBe(1);
    expect(picksOf(cand(21.5, 1.5)).length).toBe(2);
    expect(evaluated).toBe(7);
  });

  it('a candidate at the same position as an earlier pick is never picked', () => {
    const plan = planSpawns([cand(30, 30), cand(30, 30), cand(60, 30)], 3, null, recorder(6));
    expect(plan.picks.length).toBe(2);
  });

  it('fewer picks than count when the spacing leaves too few; a count of 0 picks nothing', () => {
    const tight = planSpawns([cand(20, 0), cand(21, 0), cand(22.5, 0), cand(40, 0)], 4, null, recorder(7));
    expect(tight.picks.length).toBeLessThan(4);
    expect(planSpawns(farLine(5), 0, null, recorder(7)).picks).toEqual([]);
    expect(planSpawns([], 3, ANCHOR, recorder(7))).toEqual({
      picks: [],
      usable: 0,
      far: 0,
      near: 0,
      standoffApplied: true,
      draws: 0,
    });
  });
});

describe('the draw ledger (T-BD-20, T-BD-124, T-BD-135, BR-BD-10)', () => {
  it('draws max(0, far - 1) times, whatever the spacing check rejects', () => {
    // Twelve far candidates inside one 1.5 m cluster: only one can be picked, 11 draws are made.
    const cluster = Array.from({ length: 12 }, (_, i) => cand(30 + (i % 4) * 0.4, (Math.floor(i / 4)) * 0.4));
    const rec = recorder(8);
    const plan = planSpawns(cluster, 5, ANCHOR, rec);
    expect(plan.picks.length).toBe(1);
    expect(plan.draws).toBe(11);
    expect(rec.calls.nextInt.length).toBe(11);
    // far = 0 and far = 1 make no draw.
    const none = recorder(8);
    expect(planSpawns([], 3, ANCHOR, none).draws).toBe(0);
    expect(none.calls.nextInt).toEqual([]);
    const single = recorder(8);
    expect(planSpawns([cand(30, 0)], 1, ANCHOR, single).draws).toBe(0);
    expect(single.calls.nextInt).toEqual([]);
  });

  it('only nextInt is called, with the arguments far, far - 1, ..., 2', () => {
    const rec = recorder(9);
    planSpawns(farLine(8), 8, ANCHOR, rec);
    expect(rec.calls.nextInt).toEqual([8, 7, 6, 5, 4, 3, 2]);
    expect(rec.calls.next).toBe(0);
    expect(rec.calls.nextGaussian).toBe(0);
    expect(rec.calls.fork).toBe(0);
  });

  it('every draw sequence gives a distinct permutation: far! orders for far 2 to 6', () => {
    let sequences = 0;
    for (let far = 2; far <= 6; far++) {
      const orders = new Set<string>();
      const total = Array.from({ length: far }, (_, i) => far - i).reduce((a, b) => a * b, 1);
      // Enumerate every draw sequence d0 in [0, far), d1 in [0, far - 1), ..., d(far-2) in [0, 2).
      const enumerate = (prefix: readonly number[]): void => {
        if (prefix.length === far - 1) {
          const rec = recorder(1, prefix);
          const plan = planSpawns(farLine(far), far, null, rec);
          expect(rec.calls.nextInt).toEqual(Array.from({ length: far - 1 }, (_, i) => far - i));
          expect(plan.draws).toBe(far - 1);
          expect(plan.picks.length).toBe(far);
          orders.add(plan.picks.join(','));
          sequences += 1;
          return;
        }
        const bound = far - prefix.length;
        for (let d = 0; d < bound; d++) enumerate([...prefix, d]);
      };
      enumerate([]);
      expect(orders.size, 'far ' + far).toBe(total);
    }
    expect(sequences).toBe(2 + 6 + 24 + 120 + 720);
  });

  it('64 far candidates and a count of 20 make 63 draws and return 20 picks', () => {
    const grid: SpawnCandidate[] = [];
    for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) grid.push(cand(30 + a * 5, b * 5));
    const rec = recorder(10);
    const plan = planSpawns(grid, 20, ANCHOR, rec);
    expect(plan.far).toBe(64);
    expect(plan.picks.length).toBe(20);
    expect(rec.calls.nextInt.length).toBe(63);
  });

  it('64 near candidates and a count of 20 return 20 picks and draw nothing', () => {
    const grid: SpawnCandidate[] = [];
    for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) grid.push(cand(-7 + a * 2, -7 + b * 2));
    const rec = recorder(11);
    const plan = planSpawns(grid, 20, ANCHOR, rec);
    expect(plan.near).toBe(64);
    expect(plan.far).toBe(0);
    expect(plan.picks.length).toBe(20);
    expect(rec.calls.nextInt).toEqual([]);
  });

  it('a draw that is not an integer in range counts as 0, so the call stays total (T-BD-103)', () => {
    const bad: readonly unknown[] = [Number.NaN, -1, 99, 1.5, Infinity, undefined, '1', 1n, null];
    let evaluated = 0;
    for (const value of bad) {
      const rng: Rng = { ...recorder(1), nextInt: () => value as number };
      const plan = planSpawns(farLine(4), 4, null, rng);
      // Every draw is taken as 0: the pool is emptied from the front, so the order is the index order.
      expect(plan.picks, String(value)).toEqual([0, 1, 2, 3]);
      evaluated += 1;
    }
    expect(evaluated).toBe(9);
  });

  it('an exception of the child Rng reaches the caller unchanged', () => {
    const boom = new Error('port');
    const rng: Rng = { ...recorder(1), nextInt: () => { throw boom; } };
    let caught: unknown;
    try {
      planSpawns(farLine(3), 3, null, rng);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBe(boom);
  });
});

describe('the near list is a stable selection by distance (T-BD-125, SDD-BD-3)', () => {
  it('equals an in-test stable sort by (-distance, index) over 2,000 seeded fixtures with ties', () => {
    const rng = createRng(0xbd25);
    let evaluated = 0;
    let ties = 0;
    for (let f = 0; f < 2000; f++) {
      // Cells of a 2.5 m lattice around the anchor, every one within 7.1 m, picked in random order.
      const cells: Array<readonly [number, number]> = [];
      for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) cells.push([a, b]);
      const take = 2 + rng.nextInt(7);
      const chosen: SpawnCandidate[] = [];
      for (let k = 0; k < take; k++) {
        const [a, b] = cells.splice(rng.nextInt(cells.length), 1)[0] ?? [0, 0];
        chosen.push(cand(a * 2.5, b * 2.5));
      }
      const distance = (c: SpawnCandidate): number => c.x * c.x + c.z * c.z;
      const expected = chosen
        .map((_, i) => i)
        .sort((x, y) => distance(chosen[y] as SpawnCandidate) - distance(chosen[x] as SpawnCandidate) || x - y);
      const rec = recorder(1);
      const plan = planSpawns(chosen, take, ANCHOR, rec);
      expect(plan.far).toBe(0);
      expect(plan.picks).toEqual(expected);
      expect(rec.calls.nextInt).toEqual([]);
      for (let i = 1; i < expected.length; i++) {
        if (distance(chosen[expected[i] as number] as SpawnCandidate) === distance(chosen[expected[i - 1] as number] as SpawnCandidate)) ties += 1;
      }
      evaluated += 1;
    }
    expect(evaluated).toBe(2000);
    expect(ties).toBeGreaterThan(500);
  });
});

describe('purity of the plan', () => {
  it('does not change its input, returns frozen values and repeats for equal inputs and equal seeds', () => {
    const cands = Object.freeze(farLine(10).map((c) => Object.freeze(c)));
    const a = planSpawns(cands, 6, ANCHOR, recorder(12));
    const b = planSpawns(cands, 6, ANCHOR, recorder(12));
    expect(a).toEqual(b);
    expect(Object.isFrozen(a)).toBe(true);
    expect(Object.isFrozen(a.picks)).toBe(true);
    expect(cands.length).toBe(10);
  });

  it('over seeds 1 to 8 the order of the far list is not the same for all', () => {
    const orders = new Set<string>();
    for (let seed = 1; seed <= 8; seed++) orders.add(planSpawns(farLine(10), 10, null, recorder(seed)).picks.join(','));
    expect(orders.size).toBeGreaterThan(1);
  });

  it('picks are distinct indices below the list length', () => {
    const plan = planSpawns(farLine(20), 20, ANCHOR, recorder(13));
    expect(new Set(plan.picks).size).toBe(20);
    for (const p of plan.picks) {
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThan(20);
    }
  });
});
