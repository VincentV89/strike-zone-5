import type { Vec3 } from '../core/math';
import type { NavGrid } from '../navigation/navGrid';
import type { CollisionWorld } from '../physics/collisionWorld';

export interface CoverQuery {
  from: Vec3;
  threat: Vec3;
  /** Search radius around `from`. */
  radius: number;
  /** 'cover' prefers nearby cover; 'retreat' prefers cover far from the threat. */
  mode: 'cover' | 'retreat';
  /** Points already claimed by other bots. */
  occupied?: readonly Vec3[];
  random?: () => number;
}

/** Height of the eye of a crouched/standing bot used to test whether a spot is hidden. */
const HIDDEN_TEST_HEIGHTS = [1.0, 1.5];

function nearObstacle(grid: NavGrid, index: number): boolean {
  const x = grid.cellX(index);
  const z = grid.cellZ(index);
  for (let dz = -2; dz <= 2; dz++) {
    for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx;
      const nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= grid.width || nz >= grid.depth) continue;
      if (grid.walkable[nz * grid.width + nx] === 0) return true;
    }
  }
  return false;
}

/** True when the threat (eye at threat.y + 1.6) cannot see a bot standing at `p`. */
export function isHiddenFrom(world: CollisionWorld, p: Vec3, threat: Vec3): boolean {
  const ty = threat.y + 1.6;
  for (const h of HIDDEN_TEST_HEIGHTS) {
    if (world.segmentClear(threat.x, ty, threat.z, p.x, p.y + h, p.z)) return false;
  }
  return true;
}

/**
 * Finds a walkable spot next to an obstacle that breaks line of sight to the threat.
 * Samples rings around `from`; returns null when no hidden spot exists in range.
 */
export function findCover(world: CollisionWorld, grid: NavGrid, query: CoverQuery): Vec3 | null {
  const random = query.random ?? Math.random;
  const occupied = query.occupied ?? [];
  let best: Vec3 | null = null;
  let bestScore = Infinity;
  const fromThreat = Math.hypot(query.from.x - query.threat.x, query.from.z - query.threat.z);
  const ringStep = 1.5;
  for (let r = 1.5; r <= query.radius; r += ringStep) {
    const samples = Math.max(8, Math.round((2 * Math.PI * r) / 2));
    const offset = random() * Math.PI * 2;
    for (let i = 0; i < samples; i++) {
      const a = offset + (i / samples) * Math.PI * 2;
      const x = query.from.x + Math.cos(a) * r;
      const z = query.from.z + Math.sin(a) * r;
      const index = grid.cellIndex(x, z);
      if (!grid.isWalkableIndex(index) || !nearObstacle(grid, index)) continue;
      const p = { x: grid.centerX(index), y: 0, z: grid.centerZ(index) };
      const distThreat = Math.hypot(p.x - query.threat.x, p.z - query.threat.z);
      if (distThreat < 4) continue;
      if (occupied.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 1.5)) continue;
      if (!grid.connected(query.from.x, query.from.z, p.x, p.z)) continue;
      if (!isHiddenFrom(world, p, query.threat)) continue;
      const score =
        query.mode === 'cover'
          ? r + Math.max(0, fromThreat - distThreat) * 0.5
          : r * 0.3 - (distThreat - fromThreat) * 1.2;
      if (score < bestScore) {
        bestScore = score;
        best = p;
      }
    }
    // For plain cover, the nearest ring that yields a result is good enough.
    if (best && query.mode === 'cover') break;
  }
  return best;
}
