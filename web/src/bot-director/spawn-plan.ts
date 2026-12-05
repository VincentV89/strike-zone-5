// The spawn plan: which bot spawn points a roster uses (rules BR-BD-04, BR-BD-08 to BR-BD-10;
// decisions DD-BD-2, SDD-BD-3; amendments AM-SDD-BD-3, AM-SDD-BD-7; security design section 5.4).
//
// planSpawns is pure, total and reads no caller object: it takes the frozen snapshot that
// spawn-bots.ts made at the trust boundary. A candidate is far when its horizontal squared
// distance from the player spawn is at least spawnStandoffM squared (no square root), otherwise
// near. The far list is shuffled by removal with draws from the child Rng, the near list is
// ordered farthest first by repeated selection, and far comes before near. A candidate is picked
// when it is at least minSpawnSpacingM from every earlier pick in 3-D, using the same expression
// as the maps validator (x, y, z order, squared, no tolerance).
//
// The shuffle is by removal and the near list by selection, not by swap and sort: the shared scan
// kit allows an element access only at a literal, a counted-loop variable or inside at.

import type { Rng } from '../sim-core/index';
import { DIRECTOR_CONFIG, at, pickIndex } from './director-config';

/** One usable spawn: a bounded finite position and the two horizontal facing components. */
export interface SpawnCandidate {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly fx: number;
  readonly fz: number;
}

/** The player spawn as a horizontal point. */
export interface SpawnAnchor {
  readonly x: number;
  readonly z: number;
}

export interface SpawnPlan {
  /** Indices into the candidate list, in roster order. At most `count` of them. */
  readonly picks: readonly number[];
  /** Candidates in the list (all of them are usable; spawn-bots skips the others). */
  readonly usable: number;
  readonly far: number;
  readonly near: number;
  readonly standoffApplied: boolean;
  /** Draws made from the child Rng: max(0, far - 1), whatever the spacing check rejects. */
  readonly draws: number;
}

function horizontalSq(c: SpawnCandidate, anchor: SpawnAnchor): number {
  const dx = c.x - anchor.x;
  const dz = c.z - anchor.z;
  return dx * dx + dz * dz;
}

/**
 * Total. `picks` may be shorter than `count` (the caller throws then). With no anchor there is no
 * standoff: every candidate is far and the near list is empty.
 */
export function planSpawns(
  cands: readonly SpawnCandidate[],
  count: number,
  anchor: SpawnAnchor | null,
  rng: Rng,
): SpawnPlan {
  const total = cands.length;
  const standoffSq = DIRECTOR_CONFIG.spawnStandoffM * DIRECTOR_CONFIG.spawnStandoffM;
  const minSq = DIRECTOR_CONFIG.minSpawnSpacingM * DIRECTOR_CONFIG.minSpawnSpacingM;

  // 1. Far and near lists of candidate indices, in ascending index order.
  const pool: number[] = [];
  const nearPool: number[] = [];
  for (let i = 0; i < total; i++) {
    const c = at(cands, i);
    if (anchor === null || horizontalSq(c, anchor) >= standoffSq) pool.push(i);
    else nearPool.push(i);
  }
  const far = pool.length;
  const near = nearPool.length;

  // 2. Far list by removal: far - 1 draws with the arguments far, far - 1, ..., 2.
  const order: number[] = [];
  const shuffles = far > 0 ? far - 1 : 0;
  for (let k = 0; k < shuffles; k++) {
    const taken = pool.splice(pickIndex(rng, pool.length), 1);
    order.push(at(taken, 0));
  }
  if (far > 0) order.push(at(pool, 0));

  // 3. Near list by repeated selection: farthest first, the lowest index on a tie.
  if (anchor !== null) {
    for (let r = 0; r < near; r++) {
      const left = nearPool.length;
      let best = 0;
      let bestSq = horizontalSq(at(cands, at(nearPool, 0)), anchor);
      for (let b = 1; b < left; b++) {
        const sq = horizontalSq(at(cands, at(nearPool, b)), anchor);
        if (sq > bestSq) {
          best = b;
          bestSq = sq;
        }
      }
      order.push(at(nearPool.splice(best, 1), 0));
    }
  }

  // 4. Spacing: a candidate joins the picks when it is far enough from every earlier pick.
  const picks: number[] = [];
  const candidates = order.length;
  for (let o = 0; o < candidates; o++) {
    if (picks.length >= count) break;
    const index = at(order, o);
    const c = at(cands, index);
    const placed = picks.length;
    let apart = true;
    for (let p = 0; p < placed; p++) {
      const q = at(cands, at(picks, p));
      const dx = c.x - q.x;
      const dy = c.y - q.y;
      const dz = c.z - q.z;
      if (!(dx * dx + dy * dy + dz * dz >= minSq)) {
        apart = false;
        break;
      }
    }
    if (apart) picks.push(index);
  }

  return Object.freeze({
    picks: Object.freeze(picks),
    usable: total,
    far,
    near,
    standoffApplied: anchor !== null,
    draws: shuffles,
  });
}
