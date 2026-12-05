// Local gather (business logic model 4.1a, rule BR-WN-C1, decision D-WN-24, amendment AM-NFR-WN-9).
//
// Each public query first collects the indices of the solids whose box meets the query volume,
// in ascending index order, and then runs its exact tests on that list only. Because the order is
// ascending and the filter only drops boxes that cannot take part, every "first overlapping solid",
// "lowest index on ties" and "highest top" outcome equals the outcome of an unfiltered scan.
// The result is a plain array of indices (never an N-sized typed array) and never leaves a call.

import { COLLISION_CONFIG } from './collision-config';
import type { CollisionWorld } from './world';

export function gather(
  world: CollisionWorld,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): number[] {
  const eps = COLLISION_CONFIG.CONTACT_EPS;
  const out: number[] = [];
  let index = 0;
  for (const s of world.solids) {
    if (
      s.max.x >= minX - eps &&
      s.min.x <= maxX + eps &&
      s.max.y >= minY - eps &&
      s.min.y <= maxY + eps &&
      s.max.z >= minZ - eps &&
      s.min.z <= maxZ + eps
    ) {
      out.push(index);
    }
    index += 1;
  }
  return out;
}

/** Every solid index in ascending order. Used only for the rare push-out of an overlapping start pose. */
export function allIndices(world: CollisionWorld): number[] {
  const out: number[] = [];
  const n = world.solids.length;
  for (let i = 0; i < n; i += 1) out.push(i);
  return out;
}
