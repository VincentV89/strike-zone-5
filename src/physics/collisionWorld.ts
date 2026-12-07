import { type Aabb, type RayHit, aabbOverlaps, createRayHit, rayAabb } from './aabb';

/**
 * Static collision world made of axis-aligned boxes, partitioned in a uniform XZ grid.
 * Provides overlap queries for character movement and DDA-accelerated raycasts for
 * hitscan, line-of-sight and camera checks.
 */
export class CollisionWorld {
  readonly boxes: readonly Aabb[];
  readonly minX: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxZ: number;
  readonly cellSize: number;
  private readonly nx: number;
  private readonly nz: number;
  private readonly cells: number[][];
  private readonly stamps: Uint32Array;
  private stamp = 1;
  private readonly scratchHit: RayHit = createRayHit();

  constructor(boxes: readonly Aabb[], cellSize = 4) {
    if (boxes.length === 0) throw new Error('CollisionWorld requires at least one box');
    if (!(cellSize > 0)) throw new Error('cellSize must be positive');
    this.boxes = boxes;
    this.cellSize = cellSize;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const b of boxes) {
      minX = Math.min(minX, b.minX);
      minZ = Math.min(minZ, b.minZ);
      maxX = Math.max(maxX, b.maxX);
      maxZ = Math.max(maxZ, b.maxZ);
    }
    this.minX = minX;
    this.minZ = minZ;
    this.maxX = maxX;
    this.maxZ = maxZ;
    this.nx = Math.max(1, Math.ceil((maxX - minX) / cellSize));
    this.nz = Math.max(1, Math.ceil((maxZ - minZ) / cellSize));
    this.cells = Array.from({ length: this.nx * this.nz }, () => [] as number[]);
    this.stamps = new Uint32Array(boxes.length);
    boxes.forEach((b, index) => {
      const x0 = this.cellX(b.minX), x1 = this.cellX(b.maxX);
      const z0 = this.cellZ(b.minZ), z1 = this.cellZ(b.maxZ);
      for (let cz = z0; cz <= z1; cz++) {
        for (let cx = x0; cx <= x1; cx++) this.cells[cz * this.nx + cx]!.push(index);
      }
    });
  }

  private cellX(x: number): number {
    return Math.min(this.nx - 1, Math.max(0, Math.floor((x - this.minX) / this.cellSize)));
  }

  private cellZ(z: number): number {
    return Math.min(this.nz - 1, Math.max(0, Math.floor((z - this.minZ) / this.cellSize)));
  }

  private nextStamp(): number {
    this.stamp++;
    if (this.stamp === 0xffffffff) {
      this.stamps.fill(0);
      this.stamp = 1;
    }
    return this.stamp;
  }

  /** Collects indices of boxes overlapping `query` into `out` (cleared first). */
  queryOverlaps(query: Aabb, out: number[], eps?: number): number[] {
    out.length = 0;
    const s = this.nextStamp();
    const x0 = this.cellX(query.minX), x1 = this.cellX(query.maxX);
    const z0 = this.cellZ(query.minZ), z1 = this.cellZ(query.maxZ);
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const cell = this.cells[cz * this.nx + cx]!;
        for (let i = 0; i < cell.length; i++) {
          const index = cell[i]!;
          if (this.stamps[index] === s) continue;
          this.stamps[index] = s;
          if (aabbOverlaps(query, this.boxes[index]!, eps)) out.push(index);
        }
      }
    }
    return out;
  }

  overlapsAny(query: Aabb): boolean {
    const x0 = this.cellX(query.minX), x1 = this.cellX(query.maxX);
    const z0 = this.cellZ(query.minZ), z1 = this.cellZ(query.maxZ);
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const cell = this.cells[cz * this.nx + cx]!;
        for (let i = 0; i < cell.length; i++) {
          if (aabbOverlaps(query, this.boxes[cell[i]!]!)) return true;
        }
      }
    }
    return false;
  }

  /**
   * Casts a ray (direction must be normalised) and returns the closest box hit within maxDist.
   * Uses a 2D DDA over grid cells so cost scales with distance travelled, not box count.
   */
  raycast(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
    out: RayHit,
  ): boolean {
    out.t = Infinity;
    out.boxIndex = -1;
    // Clip ray to the grid extents on XZ.
    let tStart = 0;
    let tEnd = maxDist;
    if (Math.abs(dx) < 1e-12) {
      if (ox < this.minX || ox > this.maxX) return false;
    } else {
      let t1 = (this.minX - ox) / dx, t2 = (this.maxX - ox) / dx;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tStart = Math.max(tStart, t1);
      tEnd = Math.min(tEnd, t2);
    }
    if (Math.abs(dz) < 1e-12) {
      if (oz < this.minZ || oz > this.maxZ) return false;
    } else {
      let t1 = (this.minZ - oz) / dz, t2 = (this.maxZ - oz) / dz;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tStart = Math.max(tStart, t1);
      tEnd = Math.min(tEnd, t2);
    }
    if (tStart > tEnd) return false;

    const cs = this.cellSize;
    const px = ox + dx * tStart;
    const pz = oz + dz * tStart;
    let ix = this.cellX(px);
    let iz = this.cellZ(pz);
    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;
    const tDeltaX = stepX !== 0 ? cs / Math.abs(dx) : Infinity;
    const tDeltaZ = stepZ !== 0 ? cs / Math.abs(dz) : Infinity;
    let tMaxX =
      stepX !== 0 ? tStart + ((this.minX + (ix + (stepX > 0 ? 1 : 0)) * cs - px) / dx) : Infinity;
    let tMaxZ =
      stepZ !== 0 ? tStart + ((this.minZ + (iz + (stepZ > 0 ? 1 : 0)) * cs - pz) / dz) : Infinity;

    const s = this.nextStamp();
    const hit = this.scratchHit;
    let best = maxDist;
    let found = false;
    for (let guard = 0; guard < 4096; guard++) {
      const cell = this.cells[iz * this.nx + ix]!;
      for (let i = 0; i < cell.length; i++) {
        const index = cell[i]!;
        if (this.stamps[index] === s) continue;
        this.stamps[index] = s;
        const t = rayAabb(ox, oy, oz, dx, dy, dz, this.boxes[index]!, best, hit);
        if (t >= 0 && t <= best) {
          best = t;
          found = true;
          out.t = hit.t;
          out.x = hit.x;
          out.y = hit.y;
          out.z = hit.z;
          out.nx = hit.nx;
          out.ny = hit.ny;
          out.nz = hit.nz;
          out.boxIndex = index;
        }
      }
      const tNext = Math.min(tMaxX, tMaxZ);
      if (found && best <= tNext) break;
      if (tNext > tEnd) break;
      if (tMaxX < tMaxZ) {
        ix += stepX;
        tMaxX += tDeltaX;
      } else {
        iz += stepZ;
        tMaxZ += tDeltaZ;
      }
      if (ix < 0 || iz < 0 || ix >= this.nx || iz >= this.nz) break;
    }
    return found;
  }

  /** True when the straight segment a->b is not blocked by any box. */
  segmentClear(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-6) return true;
    const hit = createRayHitCached;
    return !this.raycast(ax, ay, az, dx / len, dy / len, dz / len, len - 1e-3, hit);
  }

  /** Brute force raycast, used to validate the DDA path in tests. */
  raycastBruteForce(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
    out: RayHit,
  ): boolean {
    let best = maxDist;
    let found = false;
    const hit = createRayHit();
    this.boxes.forEach((box, index) => {
      const t = rayAabb(ox, oy, oz, dx, dy, dz, box, best, hit);
      if (t >= 0 && t <= best) {
        best = t;
        found = true;
        Object.assign(out, hit, { boxIndex: index });
      }
    });
    return found;
  }

  /**
   * Height of the highest walkable surface below (x, fromY, z), or -Infinity if none.
   * Used for spawning and nav-grid ground checks.
   */
  groundHeightAt(x: number, z: number, fromY: number): number {
    const hit = createRayHitCached;
    if (this.raycast(x, fromY, z, 0, -1, 0, fromY + 1000, hit)) return hit.y;
    return -Infinity;
  }
}

const createRayHitCached: RayHit = createRayHit();
