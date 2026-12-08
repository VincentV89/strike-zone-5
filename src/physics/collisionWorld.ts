import type { Vec3 } from '../core/math';
import { overlaps, rayAABB, type AABB } from './aabb';

export interface StaticBox extends AABB {
  id: number;
  material: string;
  /** Boxes flagged `noNav` (stair steps, rails) never host navigation nodes. */
  noNav?: boolean;
}

export interface RayHit {
  distance: number;
  point: Vec3;
  normal: Vec3;
  /** Static box id, or -1 for the ground plane. */
  boxId: number;
}

/**
 * Static collision world made of axis-aligned boxes plus an infinite ground plane at y = 0.
 * A uniform XZ grid (spatial partition) accelerates ray casts and overlap queries.
 */
export class CollisionWorld {
  readonly boxes: StaticBox[];
  private readonly cellSize: number;
  private readonly originX: number;
  private readonly originZ: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly cells: number[][];
  private stamp = 0;
  private readonly stamps: Uint32Array;
  /** Running counter of ray casts — exposed for AI budget diagnostics. */
  rayCount = 0;

  constructor(boxes: StaticBox[], bounds: AABB, cellSize = 4) {
    this.boxes = boxes;
    this.cellSize = cellSize;
    this.originX = bounds.min.x - cellSize;
    this.originZ = bounds.min.z - cellSize;
    this.cols = Math.ceil((bounds.max.x - bounds.min.x) / cellSize) + 2;
    this.rows = Math.ceil((bounds.max.z - bounds.min.z) / cellSize) + 2;
    this.cells = Array.from({ length: this.cols * this.rows }, () => []);
    this.stamps = new Uint32Array(boxes.length);
    boxes.forEach((b, index) => {
      if (b.id !== index) throw new Error(`StaticBox id ${b.id} must equal its index ${index}`);
      const c0 = this.col(b.min.x);
      const c1 = this.col(b.max.x);
      const r0 = this.row(b.min.z);
      const r1 = this.row(b.max.z);
      for (let r = r0; r <= r1; r++)
        for (let c = c0; c <= c1; c++) this.cells[r * this.cols + c]?.push(index);
    });
  }

  private col(x: number): number {
    return Math.min(this.cols - 1, Math.max(0, Math.floor((x - this.originX) / this.cellSize)));
  }

  private row(z: number): number {
    return Math.min(this.rows - 1, Math.max(0, Math.floor((z - this.originZ) / this.cellSize)));
  }

  private nextStamp(): number {
    this.stamp = (this.stamp + 1) >>> 0;
    if (this.stamp === 0) {
      this.stamps.fill(0);
      this.stamp = 1;
    }
    return this.stamp;
  }

  /** All static boxes overlapping `query`. */
  queryAABB(query: AABB, out: StaticBox[] = []): StaticBox[] {
    out.length = 0;
    const s = this.nextStamp();
    const c0 = this.col(query.min.x);
    const c1 = this.col(query.max.x);
    const r0 = this.row(query.min.z);
    const r1 = this.row(query.max.z);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const cell = this.cells[r * this.cols + c];
        if (!cell) continue;
        for (const i of cell) {
          if (this.stamps[i] === s) continue;
          this.stamps[i] = s;
          const b = this.boxes[i] as StaticBox;
          if (overlaps(query, b)) out.push(b);
        }
      }
    }
    return out;
  }

  /** True if any static box overlaps `query` (ground excluded). */
  isBlocked(query: AABB): boolean {
    return this.queryAABB(query, scratch).length > 0;
  }

  /**
   * Casts a ray against static geometry and the ground plane. `dir` must be normalised.
   * Uses a 2D DDA walk over the grid so cost scales with ray length, not box count.
   */
  raycast(origin: Vec3, dir: Vec3, maxDist: number): RayHit | null {
    this.rayCount++;
    let best: RayHit | null = null;
    let bestT = maxDist;
    // Ground plane.
    if (dir.y < -1e-9 && origin.y >= 0) {
      const t = -origin.y / dir.y;
      if (t <= bestT) {
        bestT = t;
        best = {
          distance: t,
          point: { x: origin.x + dir.x * t, y: 0, z: origin.z + dir.z * t },
          normal: { x: 0, y: 1, z: 0 },
          boxId: -1,
        };
      }
    }
    const s = this.nextStamp();
    const cs = this.cellSize;
    let cx = this.col(origin.x);
    let cz = this.row(origin.z);
    const stepX = dir.x > 0 ? 1 : -1;
    const stepZ = dir.z > 0 ? 1 : -1;
    const fx = (origin.x - this.originX) / cs;
    const fz = (origin.z - this.originZ) / cs;
    const tDeltaX = Math.abs(dir.x) > 1e-12 ? cs / Math.abs(dir.x) : Infinity;
    const tDeltaZ = Math.abs(dir.z) > 1e-12 ? cs / Math.abs(dir.z) : Infinity;
    let tMaxX =
      Math.abs(dir.x) > 1e-12
        ? ((dir.x > 0 ? Math.floor(fx) + 1 - fx : fx - Math.floor(fx)) * cs) / Math.abs(dir.x)
        : Infinity;
    let tMaxZ =
      Math.abs(dir.z) > 1e-12
        ? ((dir.z > 0 ? Math.floor(fz) + 1 - fz : fz - Math.floor(fz)) * cs) / Math.abs(dir.z)
        : Infinity;
    let tCell: number;
    for (let guard = 0; guard < 4096; guard++) {
      const cell = this.cells[cz * this.cols + cx];
      if (cell) {
        for (const i of cell) {
          if (this.stamps[i] === s) continue;
          this.stamps[i] = s;
          const b = this.boxes[i] as StaticBox;
          const hit = rayAABB(origin, dir, b, bestT);
          if (hit && hit.t <= bestT) {
            bestT = hit.t;
            best = {
              distance: hit.t,
              point: {
                x: origin.x + dir.x * hit.t,
                y: origin.y + dir.y * hit.t,
                z: origin.z + dir.z * hit.t,
              },
              normal: hit.normal,
              boxId: i,
            };
          }
        }
      }
      // Advance to the next cell.
      if (tMaxX < tMaxZ) {
        tCell = tMaxX;
        tMaxX += tDeltaX;
        cx += stepX;
      } else {
        tCell = tMaxZ;
        tMaxZ += tDeltaZ;
        cz += stepZ;
      }
      if (tCell > bestT || cx < 0 || cz < 0 || cx >= this.cols || cz >= this.rows) break;
    }
    return best;
  }

  /** True when the straight segment a→b is not blocked by static geometry. */
  lineOfSight(a: Vec3, b: Vec3): boolean {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return true;
    const hit = this.raycast(a, { x: dx / len, y: dy / len, z: dz / len }, len);
    return hit === null || hit.distance >= len - 1e-3;
  }

  /** Height of the highest walkable surface under (x, z) at or below `maxY` (ground = 0). */
  supportHeight(x: number, z: number, maxY: number, radius = 0): number {
    let h = 0;
    const q = {
      min: { x: x - radius, y: -1, z: z - radius },
      max: { x: x + radius, y: maxY, z: z + radius },
    };
    for (const b of this.queryAABB(q, scratch)) {
      if (b.max.y <= maxY + 1e-6 && b.max.y > h) h = b.max.y;
    }
    return h;
  }
}

const scratch: StaticBox[] = [];
