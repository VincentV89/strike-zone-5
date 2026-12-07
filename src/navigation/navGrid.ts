import type { Aabb } from '../physics/aabb';
import type { Rect } from '../maps/mapTypes';

export interface NavGridOptions {
  cellSize?: number;
  /** Agent radius used to inflate obstacles. */
  agentRadius?: number;
  /** Obstacles whose bottom is above this height (platforms, roofs) do not block the ground. */
  clearance?: number;
  /** Boxes whose top is at or below this height are treated as floor. */
  floorTolerance?: number;
}

/**
 * Ground-level navigation grid derived from the same boxes as collision.
 * A cell is walkable when its centre is not inside any obstacle inflated by the agent radius.
 */
export class NavGrid {
  readonly cellSize: number;
  readonly originX: number;
  readonly originZ: number;
  readonly width: number;
  readonly depth: number;
  readonly walkable: Uint8Array;
  private regions: Int32Array | null = null;

  constructor(boxes: readonly Aabb[], bounds: Rect, options: NavGridOptions = {}) {
    this.cellSize = options.cellSize ?? 0.5;
    const radius = options.agentRadius ?? 0.4;
    const clearance = options.clearance ?? 1.9;
    const floorTolerance = options.floorTolerance ?? 0.2;
    this.originX = bounds.minX;
    this.originZ = bounds.minZ;
    this.width = Math.ceil((bounds.maxX - bounds.minX) / this.cellSize);
    this.depth = Math.ceil((bounds.maxZ - bounds.minZ) / this.cellSize);
    if (this.width <= 0 || this.depth <= 0) throw new Error('NavGrid bounds are empty');
    this.walkable = new Uint8Array(this.width * this.depth).fill(1);

    // Cells within one radius of the outer bounds are never walkable.
    for (let z = 0; z < this.depth; z++) {
      for (let x = 0; x < this.width; x++) {
        const cx = this.originX + (x + 0.5) * this.cellSize;
        const cz = this.originZ + (z + 0.5) * this.cellSize;
        if (cx < bounds.minX + radius || cx > bounds.maxX - radius || cz < bounds.minZ + radius || cz > bounds.maxZ - radius) {
          this.walkable[z * this.width + x] = 0;
        }
      }
    }

    for (const box of boxes) {
      if (box.maxY <= floorTolerance || box.minY >= clearance) continue;
      const x0 = Math.max(0, Math.floor((box.minX - radius - this.originX) / this.cellSize - 0.5));
      const x1 = Math.min(this.width - 1, Math.ceil((box.maxX + radius - this.originX) / this.cellSize - 0.5));
      const z0 = Math.max(0, Math.floor((box.minZ - radius - this.originZ) / this.cellSize - 0.5));
      const z1 = Math.min(this.depth - 1, Math.ceil((box.maxZ + radius - this.originZ) / this.cellSize - 0.5));
      for (let z = z0; z <= z1; z++) {
        const cz = this.originZ + (z + 0.5) * this.cellSize;
        if (cz <= box.minZ - radius || cz >= box.maxZ + radius) continue;
        for (let x = x0; x <= x1; x++) {
          const cx = this.originX + (x + 0.5) * this.cellSize;
          if (cx <= box.minX - radius || cx >= box.maxX + radius) continue;
          this.walkable[z * this.width + x] = 0;
        }
      }
    }
  }

  get cellCount(): number {
    return this.width * this.depth;
  }

  cellIndex(x: number, z: number): number {
    const cx = Math.floor((x - this.originX) / this.cellSize);
    const cz = Math.floor((z - this.originZ) / this.cellSize);
    if (cx < 0 || cz < 0 || cx >= this.width || cz >= this.depth) return -1;
    return cz * this.width + cx;
  }

  cellX(index: number): number {
    return index % this.width;
  }

  cellZ(index: number): number {
    return Math.floor(index / this.width);
  }

  centerX(index: number): number {
    return this.originX + (this.cellX(index) + 0.5) * this.cellSize;
  }

  centerZ(index: number): number {
    return this.originZ + (this.cellZ(index) + 0.5) * this.cellSize;
  }

  isWalkableIndex(index: number): boolean {
    return index >= 0 && index < this.walkable.length && this.walkable[index] === 1;
  }

  isWalkable(x: number, z: number): boolean {
    return this.isWalkableIndex(this.cellIndex(x, z));
  }

  /** Nearest walkable cell to (x, z) searching outward in square rings; -1 if none within range. */
  nearestWalkable(x: number, z: number, maxRadiusCells = 16): number {
    const start = this.cellIndex(
      Math.min(Math.max(x, this.originX), this.originX + this.width * this.cellSize - 1e-6),
      Math.min(Math.max(z, this.originZ), this.originZ + this.depth * this.cellSize - 1e-6),
    );
    if (start < 0) return -1;
    if (this.walkable[start] === 1) return start;
    const sx = this.cellX(start);
    const sz = this.cellZ(start);
    let best = -1;
    let bestDist = Infinity;
    for (let r = 1; r <= maxRadiusCells; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const cx = sx + dx;
          const cz = sz + dz;
          if (cx < 0 || cz < 0 || cx >= this.width || cz >= this.depth) continue;
          const idx = cz * this.width + cx;
          if (this.walkable[idx] !== 1) continue;
          const d = dx * dx + dz * dz;
          if (d < bestDist) {
            bestDist = d;
            best = idx;
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /** True if every sample along the straight segment lies on walkable cells. */
  lineWalkable(ax: number, az: number, bx: number, bz: number): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.sqrt(dx * dx + dz * dz);
    const steps = Math.max(1, Math.ceil(len / (this.cellSize * 0.35)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (!this.isWalkable(ax + dx * t, az + dz * t)) return false;
    }
    return true;
  }

  /** Connected-component label per cell (-1 for blocked). Computed lazily and cached. */
  regionLabels(): Int32Array {
    if (this.regions) return this.regions;
    const labels = new Int32Array(this.cellCount).fill(-1);
    const queue = new Int32Array(this.cellCount);
    let label = 0;
    for (let i = 0; i < this.cellCount; i++) {
      if (this.walkable[i] !== 1 || labels[i] !== -1) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      labels[i] = label;
      while (head < tail) {
        const c = queue[head++]!;
        const cx = c % this.width;
        const cz = (c - cx) / this.width;
        const neighbours = [
          cx > 0 ? c - 1 : -1,
          cx < this.width - 1 ? c + 1 : -1,
          cz > 0 ? c - this.width : -1,
          cz < this.depth - 1 ? c + this.width : -1,
        ];
        for (const n of neighbours) {
          if (n < 0 || this.walkable[n] !== 1 || labels[n] !== -1) continue;
          labels[n] = label;
          queue[tail++] = n;
        }
      }
      label++;
    }
    this.regions = labels;
    return labels;
  }

  /** True when both world points sit in the same connected walkable region. */
  connected(ax: number, az: number, bx: number, bz: number): boolean {
    const labels = this.regionLabels();
    const a = this.nearestWalkable(ax, az, 4);
    const b = this.nearestWalkable(bx, bz, 4);
    return a >= 0 && b >= 0 && labels[a] === labels[b];
  }
}
