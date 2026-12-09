import type { Vec3 } from '../core/math';
import { rayAABB } from '../physics/aabb';
import type { CollisionWorld } from '../physics/collisionWorld';
import type { CharacterHitboxes, HitPart } from './hitboxes';

export interface HitscanTarget {
  id: string;
  alive: boolean;
  hitboxes: CharacterHitboxes;
}

export type ShotResult =
  | { kind: 'miss'; end: Vec3 }
  | { kind: 'world'; point: Vec3; normal: Vec3; distance: number; boxId: number }
  | { kind: 'target'; targetId: string; part: HitPart; point: Vec3; distance: number };

/**
 * Resolves a hitscan ray: the nearest of static geometry and live character hitboxes wins.
 * Exactly one result is returned, so a shot can damage at most one target, once.
 * `ignoreId` excludes the shooter's own hitboxes.
 */
export function resolveHitscan(
  world: CollisionWorld,
  origin: Vec3,
  dir: Vec3,
  maxDistance: number,
  targets: readonly HitscanTarget[],
  ignoreId?: string,
): ShotResult {
  const staticHit = world.raycast(origin, dir, maxDistance);
  let bestDist = staticHit ? staticHit.distance : maxDistance;
  let best: ShotResult | null = null;
  for (const t of targets) {
    if (!t.alive || t.id === ignoreId) continue;
    // Head first: when both are crossed at the same distance the head (nearer face) wins.
    const head = rayAABB(origin, dir, t.hitboxes.head, bestDist);
    const body = rayAABB(origin, dir, t.hitboxes.body, bestDist);
    let part: HitPart | null = null;
    let dist = Infinity;
    if (head && head.t < dist) {
      dist = head.t;
      part = 'head';
    }
    if (body && body.t < dist - 1e-6) {
      dist = body.t;
      part = 'body';
    }
    if (part && dist < bestDist) {
      bestDist = dist;
      best = {
        kind: 'target',
        targetId: t.id,
        part,
        distance: dist,
        point: {
          x: origin.x + dir.x * dist,
          y: origin.y + dir.y * dist,
          z: origin.z + dir.z * dist,
        },
      };
    }
  }
  if (best) return best;
  if (staticHit) {
    return {
      kind: 'world',
      point: staticHit.point,
      normal: staticHit.normal,
      distance: staticHit.distance,
      boxId: staticHit.boxId,
    };
  }
  return {
    kind: 'miss',
    end: {
      x: origin.x + dir.x * maxDistance,
      y: origin.y + dir.y * maxDistance,
      z: origin.z + dir.z * maxDistance,
    },
  };
}
