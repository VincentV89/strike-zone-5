import type { Vec3 } from '../core/math';
import type { ExtraCostFn, Pathfinder } from './pathfinder';

export interface PathRequest {
  requesterId: number;
  start: Vec3;
  goal: Vec3;
  extraCost?: ExtraCostFn | null;
  onComplete: (path: Vec3[] | null) => void;
}

interface CacheEntry {
  path: Vec3[];
  expiresAt: number;
}

/**
 * Time-slices path searches: at most `maxSearchesPerFrame` A* runs execute per update, the
 * rest wait in a FIFO queue. One pending request per requester (newer replaces older).
 * Unbiased paths between the same cells are cached for a few seconds.
 */
export class PathScheduler {
  private queue: PathRequest[] = [];
  private cache = new Map<string, CacheEntry>();
  private now = 0;
  searchesLastFrame = 0;
  cacheHits = 0;

  constructor(
    private readonly pathfinder: Pathfinder,
    readonly maxSearchesPerFrame = 3,
    private readonly cacheTtlSeconds = 6,
    private readonly maxCacheEntries = 256,
  ) {}

  get pending(): number {
    return this.queue.length;
  }

  request(request: PathRequest): void {
    const existing = this.queue.findIndex((r) => r.requesterId === request.requesterId);
    if (existing >= 0) this.queue.splice(existing, 1);
    this.queue.push(request);
  }

  cancel(requesterId: number): void {
    this.queue = this.queue.filter((r) => r.requesterId !== requesterId);
  }

  clear(): void {
    this.queue.length = 0;
    this.cache.clear();
  }

  update(dt: number): void {
    this.now += dt;
    this.searchesLastFrame = 0;
    while (this.queue.length > 0 && this.searchesLastFrame < this.maxSearchesPerFrame) {
      const request = this.queue.shift()!;
      const key = request.extraCost ? null : this.cacheKey(request.start, request.goal);
      if (key) {
        const hit = this.cache.get(key);
        if (hit && hit.expiresAt > this.now) {
          this.cacheHits++;
          this.safeComplete(request, hit.path.map((p) => ({ ...p })));
          continue;
        }
      }
      this.searchesLastFrame++;
      let path: Vec3[] | null = null;
      try {
        path = this.pathfinder.findPath(request.start, request.goal, {
          extraCost: request.extraCost,
          maxExpansions: 40000,
        });
      } catch (err) {
        console.error('[nav] path search failed', err);
      }
      if (key && path) {
        if (this.cache.size >= this.maxCacheEntries) {
          const oldest = this.cache.keys().next().value;
          if (oldest !== undefined) this.cache.delete(oldest);
        }
        this.cache.set(key, { path: path.map((p) => ({ ...p })), expiresAt: this.now + this.cacheTtlSeconds });
      }
      this.safeComplete(request, path);
    }
  }

  private safeComplete(request: PathRequest, path: Vec3[] | null): void {
    try {
      request.onComplete(path);
    } catch (err) {
      console.error('[nav] path callback failed', err);
    }
  }

  private cacheKey(start: Vec3, goal: Vec3): string {
    const grid = this.pathfinder.grid;
    return `${grid.cellIndex(start.x, start.z)}:${grid.cellIndex(goal.x, goal.z)}`;
  }
}
