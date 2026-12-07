import type { Vec3 } from '../core/math';
import type { NavGrid } from './navGrid';

/** Optional extra traversal cost per world position (used to bias flanking routes). */
export type ExtraCostFn = (x: number, z: number) => number;

export interface PathOptions {
  extraCost?: ExtraCostFn | null;
  /** Hard cap on node expansions to bound frame time. */
  maxExpansions?: number;
  /** Skip string-pulling (useful for route-diversity analysis). */
  raw?: boolean;
}

const SQRT2 = Math.SQRT2;

/** Binary min-heap keyed by f-score, storing cell indices. */
class MinHeap {
  private items: Int32Array;
  private keys: Float32Array;
  size = 0;

  constructor(capacity: number) {
    this.items = new Int32Array(capacity);
    this.keys = new Float32Array(capacity);
  }

  clear(): void {
    this.size = 0;
  }

  push(item: number, key: number): void {
    if (this.size >= this.items.length) {
      const grown = new Int32Array(this.items.length * 2);
      grown.set(this.items);
      this.items = grown;
      const grownKeys = new Float32Array(this.keys.length * 2);
      grownKeys.set(this.keys);
      this.keys = grownKeys;
    }
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.keys[parent]! <= key) break;
      this.items[i] = this.items[parent]!;
      this.keys[i] = this.keys[parent]!;
      i = parent;
    }
    this.items[i] = item;
    this.keys[i] = key;
  }

  pop(): number {
    const top = this.items[0]!;
    const lastItem = this.items[--this.size]!;
    const lastKey = this.keys[this.size]!;
    let i = 0;
    for (;;) {
      const left = i * 2 + 1;
      if (left >= this.size) break;
      const right = left + 1;
      const child = right < this.size && this.keys[right]! < this.keys[left]! ? right : left;
      if (this.keys[child]! >= lastKey) break;
      this.items[i] = this.items[child]!;
      this.keys[i] = this.keys[child]!;
      i = child;
    }
    this.items[i] = lastItem;
    this.keys[i] = lastKey;
    return top;
  }
}

/** A* search over a NavGrid (8-connected, no corner cutting) with string-pull smoothing. */
export class Pathfinder {
  private readonly g: Float32Array;
  private readonly parent: Int32Array;
  private readonly visited: Uint32Array;
  private readonly closed: Uint32Array;
  private readonly heap: MinHeap;
  private search = 0;
  /** Number of A* searches executed (for performance instrumentation and tests). */
  searches = 0;

  constructor(readonly grid: NavGrid) {
    const n = grid.cellCount;
    this.g = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.visited = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.heap = new MinHeap(1024);
  }

  /** Returns world-space waypoints (excluding the start) or null when unreachable. */
  findPath(start: Vec3, goal: Vec3, options: PathOptions = {}): Vec3[] | null {
    const grid = this.grid;
    const startCell = grid.nearestWalkable(start.x, start.z, 6);
    const goalCell = grid.nearestWalkable(goal.x, goal.z, 12);
    if (startCell < 0 || goalCell < 0) return null;
    this.searches++;
    const cells = this.searchCells(startCell, goalCell, options);
    if (!cells) return null;
    const points: Vec3[] = cells.map((c) => ({ x: grid.centerX(c), y: 0, z: grid.centerZ(c) }));
    // End exactly at the requested goal when it is itself walkable.
    if (grid.isWalkable(goal.x, goal.z) && points.length > 0) {
      points[points.length - 1] = { x: goal.x, y: 0, z: goal.z };
    }
    if (options.raw) return points;
    return smoothPath(grid, start, points);
  }

  /** Raw A* returning the list of cell indices from start (exclusive) to goal (inclusive). */
  searchCells(startCell: number, goalCell: number, options: PathOptions = {}): number[] | null {
    const grid = this.grid;
    if (startCell === goalCell) return [goalCell];
    const extraCost = options.extraCost ?? null;
    const maxExpansions = options.maxExpansions ?? grid.cellCount;
    const width = grid.width;
    const depth = grid.depth;
    const walk = grid.walkable;
    const gx = grid.cellX(goalCell);
    const gz = grid.cellZ(goalCell);
    const cs = grid.cellSize;

    this.search++;
    if (this.search === 0xffffffff) {
      this.visited.fill(0);
      this.closed.fill(0);
      this.search = 1;
    }
    const stamp = this.search;
    const heap = this.heap;
    heap.clear();

    const heuristic = (cell: number): number => {
      const dx = Math.abs((cell % width) - gx);
      const dz = Math.abs(Math.floor(cell / width) - gz);
      return (dx + dz + (SQRT2 - 2) * Math.min(dx, dz)) * cs;
    };

    this.g[startCell] = 0;
    this.parent[startCell] = -1;
    this.visited[startCell] = stamp;
    heap.push(startCell, heuristic(startCell));
    let expansions = 0;

    while (heap.size > 0) {
      const current = heap.pop();
      if (this.closed[current] === stamp) continue;
      this.closed[current] = stamp;
      if (current === goalCell) return this.reconstruct(goalCell);
      if (++expansions > maxExpansions) return null;
      const cx = current % width;
      const cz = (current - cx) / width;
      const baseG = this.g[current]!;
      for (let dz = -1; dz <= 1; dz++) {
        const nz = cz + dz;
        if (nz < 0 || nz >= depth) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= width) continue;
          const neighbour = nz * width + nx;
          if (walk[neighbour] !== 1 || this.closed[neighbour] === stamp) continue;
          const diagonal = dx !== 0 && dz !== 0;
          if (diagonal && (walk[cz * width + nx] !== 1 || walk[nz * width + cx] !== 1)) continue;
          let step = (diagonal ? SQRT2 : 1) * cs;
          if (extraCost) step += extraCost(grid.centerX(neighbour), grid.centerZ(neighbour)) * cs;
          const tentative = baseG + step;
          if (this.visited[neighbour] === stamp && tentative >= this.g[neighbour]!) continue;
          this.visited[neighbour] = stamp;
          this.g[neighbour] = tentative;
          this.parent[neighbour] = current;
          heap.push(neighbour, tentative + heuristic(neighbour));
        }
      }
    }
    return null;
  }

  private reconstruct(goalCell: number): number[] {
    const cells: number[] = [];
    let c = goalCell;
    while (c >= 0 && this.parent[c] !== -1) {
      cells.push(c);
      c = this.parent[c]!;
    }
    cells.reverse();
    return cells;
  }
}

/** Removes intermediate waypoints that have a walkable straight line between them. */
export function smoothPath(grid: NavGrid, start: Vec3, points: Vec3[]): Vec3[] {
  if (points.length <= 1) return points;
  const result: Vec3[] = [];
  let anchor: Vec3 = start;
  let i = 0;
  while (i < points.length) {
    let furthest = i;
    for (let j = points.length - 1; j > i; j--) {
      const p = points[j]!;
      if (grid.lineWalkable(anchor.x, anchor.z, p.x, p.z)) {
        furthest = j;
        break;
      }
    }
    const next = points[furthest]!;
    result.push(next);
    anchor = next;
    i = furthest + 1;
  }
  return result;
}

/**
 * Builds a cost function that penalises cells close to the straight line between `from` and
 * `to`, pushing A* onto an alternative route (flanking). Cells near either endpoint are exempt.
 */
export function flankCost(from: Vec3, to: Vec3, corridorWidth = 7, penalty = 6): ExtraCostFn {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const lenSq = dx * dx + dz * dz || 1;
  const exempt = 5;
  return (x: number, z: number): number => {
    const t = Math.max(0, Math.min(1, ((x - from.x) * dx + (z - from.z) * dz) / lenSq));
    const px = from.x + dx * t;
    const pz = from.z + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (Math.hypot(x - to.x, z - to.z) < exempt || Math.hypot(x - from.x, z - from.z) < exempt) return 0;
    return d < corridorWidth ? penalty * (1 - d / corridorWidth) : 0;
  };
}
