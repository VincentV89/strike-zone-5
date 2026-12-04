// Tier D of the flank search: a bounded best-first enumeration of simple routes
// (business logic model 5.5; decision D-WN-12, D-WN-25).
//
// Open entries are partial simple routes ordered by (length so far + shortest distance to the goal,
// then node sequence). Entries whose bound exceeds the length cap are not pushed. At most
// FLANK_ENUM_EXPANSIONS entries are popped. The search stops when FLANK_POOL_SIZE accepted routes
// were collected. There is no recursion. For graphs of at most 7 nodes the budget covers every
// simple partial route (1,957 in a complete graph of 7 nodes), so the search is exhaustive there.

import { NAV_CONFIG, at } from './nav-config';
import type { NavLink } from './graph';
import { heapPop, heapPush } from './pathfind';

export interface EnumInput {
  readonly lists: readonly (readonly NavLink[])[];
  readonly start: number;
  readonly goal: number;
  /** Shortest distance from every node to the goal. Infinity when unreachable. */
  readonly distToGoal: readonly number[];
  /** Longest route accepted (m). */
  readonly maxLength: number;
  /** Final test of a complete route. */
  readonly accept: (route: readonly number[], length: number) => boolean;
}

interface OpenRoute {
  readonly seq: readonly number[];
  readonly length: number;
  readonly bound: number;
}

/** Lexicographic order of two node sequences. A prefix sorts first. */
export function compareSequences(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const d = at(a, i) - at(b, i);
    if (d !== 0) return d;
  }
  return a.length - b.length;
}

function partialLess(a: OpenRoute, b: OpenRoute): boolean {
  if (a.bound !== b.bound) return a.bound < b.bound;
  return compareSequences(a.seq, b.seq) < 0;
}

/** Accepted complete routes in discovery order, at most FLANK_POOL_SIZE of them. */
export function enumerateRoutes(input: EnumInput): number[][] {
  const found: number[][] = [];
  const heap: OpenRoute[] = [];
  const startBound = at(input.distToGoal, input.start);
  if (!(startBound <= input.maxLength)) return found;
  heapPush(heap, { seq: [input.start], length: 0, bound: startBound }, partialLess);
  let expansions = 0;
  while (heap.length > 0 && expansions < NAV_CONFIG.FLANK_ENUM_EXPANSIONS) {
    const entry = heapPop(heap, partialLess);
    expansions += 1;
    const last = at(entry.seq, entry.seq.length - 1);
    if (last === input.goal) {
      if (input.accept(entry.seq, entry.length)) {
        found.push(entry.seq.slice());
        if (found.length >= NAV_CONFIG.FLANK_POOL_SIZE) break;
      }
      continue;
    }
    for (const link of at(input.lists, last)) {
      if (entry.seq.includes(link.to)) continue;
      const length = entry.length + link.cost;
      const bound = length + at(input.distToGoal, link.to);
      if (!(bound <= input.maxLength + 1e-9)) continue;
      heapPush(heap, { seq: entry.seq.concat([link.to]), length, bound }, partialLess);
    }
  }
  return found;
}
