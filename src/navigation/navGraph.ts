import { distance, type Vec3 } from '../core/math';
import { MinHeap } from './binaryHeap';

export interface NavNode {
  id: number;
  pos: Vec3;
  neighbors: number[];
  costs: number[];
}

export interface PathOptions {
  /** Extra multiplicative cost applied when entering a node (≥ 1). */
  nodeCostMultiplier?: (nodeId: number) => number;
  /** Nodes that may not be entered. */
  blocked?: (nodeId: number) => boolean;
  /** Abort after expanding this many nodes (keeps worst-case cost bounded). */
  maxExpansions?: number;
}

/**
 * Navigation waypoint graph with A* and Dijkstra search. Node positions are walkable feet
 * positions. A coarse spatial hash accelerates nearest-node lookups.
 */
export class NavGraph {
  readonly nodes: NavNode[];
  private readonly bucketSize = 4;
  private readonly buckets = new Map<number, number[]>();
  private readonly g: Float64Array;
  private readonly parent: Int32Array;
  private readonly visit: Uint32Array;
  private readonly closed: Uint32Array;
  private stamp = 0;
  private readonly heap = new MinHeap();
  /** Number of A* searches run — exposed for AI budget diagnostics. */
  searches = 0;

  constructor(nodes: NavNode[]) {
    this.nodes = nodes;
    this.g = new Float64Array(nodes.length);
    this.parent = new Int32Array(nodes.length);
    this.visit = new Uint32Array(nodes.length);
    this.closed = new Uint32Array(nodes.length);
    for (const n of nodes) {
      const key = this.bucketKey(
        Math.floor(n.pos.x / this.bucketSize),
        Math.floor(n.pos.z / this.bucketSize),
      );
      let list = this.buckets.get(key);
      if (!list) {
        list = [];
        this.buckets.set(key, list);
      }
      list.push(n.id);
    }
  }

  private bucketKey(bx: number, bz: number): number {
    return (bx + 1000) * 4096 + (bz + 1000);
  }

  node(id: number): NavNode {
    const n = this.nodes[id];
    if (!n) throw new Error(`Unknown nav node ${id}`);
    return n;
  }

  /** Nodes within `radius` (XZ) of `pos`. */
  nodesNear(pos: Vec3, radius: number): number[] {
    const out: number[] = [];
    const b0x = Math.floor((pos.x - radius) / this.bucketSize);
    const b1x = Math.floor((pos.x + radius) / this.bucketSize);
    const b0z = Math.floor((pos.z - radius) / this.bucketSize);
    const b1z = Math.floor((pos.z + radius) / this.bucketSize);
    const r2 = radius * radius;
    for (let bx = b0x; bx <= b1x; bx++) {
      for (let bz = b0z; bz <= b1z; bz++) {
        const list = this.buckets.get(this.bucketKey(bx, bz));
        if (!list) continue;
        for (const id of list) {
          const p = (this.nodes[id] as NavNode).pos;
          const dx = p.x - pos.x;
          const dz = p.z - pos.z;
          if (dx * dx + dz * dz <= r2) out.push(id);
        }
      }
    }
    return out;
  }

  /**
   * Nearest node to `pos`, penalising vertical separation so a bot on a walkway snaps to the
   * walkway rather than the floor below. Returns -1 when the graph is empty.
   */
  nearest(pos: Vec3, filter?: (id: number) => boolean): number {
    let best = -1;
    let bestScore = Infinity;
    for (const radius of [3, 8, 20, 200]) {
      for (const id of this.nodesNear(pos, radius)) {
        if (filter && !filter(id)) continue;
        const p = (this.nodes[id] as NavNode).pos;
        const score = Math.hypot(p.x - pos.x, p.z - pos.z) + Math.abs(p.y - pos.y) * 4;
        if (score < bestScore) {
          bestScore = score;
          best = id;
        }
      }
      if (best >= 0) return best;
    }
    return best;
  }

  private nextStamp(): number {
    this.stamp++;
    if (this.stamp >= 0xffffffff) {
      this.visit.fill(0);
      this.closed.fill(0);
      this.stamp = 1;
    }
    return this.stamp;
  }

  /** A* shortest path from start to goal as a list of node ids, or null if unreachable. */
  findPath(start: number, goal: number, opts: PathOptions = {}): number[] | null {
    this.searches++;
    if (start < 0 || goal < 0) return null;
    if (start === goal) return [start];
    const s = this.nextStamp();
    const goalPos = this.node(goal).pos;
    const heap = this.heap;
    heap.clear();
    this.g[start] = 0;
    this.parent[start] = -1;
    this.visit[start] = s;
    heap.push(start, distance(this.node(start).pos, goalPos));
    const maxExpansions = opts.maxExpansions ?? Infinity;
    let expansions = 0;
    while (heap.size > 0) {
      const current = heap.pop();
      if (this.closed[current] === s) continue;
      this.closed[current] = s;
      if (current === goal) return this.reconstruct(goal);
      if (++expansions > maxExpansions) return null;
      const node = this.nodes[current] as NavNode;
      const gCur = this.g[current] as number;
      for (let k = 0; k < node.neighbors.length; k++) {
        const nb = node.neighbors[k] as number;
        if (this.closed[nb] === s) continue;
        if (opts.blocked && nb !== goal && opts.blocked(nb)) continue;
        const mult = opts.nodeCostMultiplier ? opts.nodeCostMultiplier(nb) : 1;
        const tentative = gCur + (node.costs[k] as number) * mult;
        if (this.visit[nb] !== s || tentative < (this.g[nb] as number)) {
          this.visit[nb] = s;
          this.g[nb] = tentative;
          this.parent[nb] = current;
          heap.push(nb, tentative + distance((this.nodes[nb] as NavNode).pos, goalPos));
        }
      }
    }
    return null;
  }

  private reconstruct(goal: number): number[] {
    const path: number[] = [];
    let c = goal;
    while (c !== -1) {
      path.push(c);
      c = this.parent[c] as number;
    }
    return path.reverse();
  }

  /** Single-source shortest path distances (Infinity for unreachable nodes). */
  dijkstra(start: number, opts: Pick<PathOptions, 'blocked'> = {}): Float64Array {
    const dist = new Float64Array(this.nodes.length).fill(Infinity);
    if (start < 0) return dist;
    const heap = new MinHeap();
    dist[start] = 0;
    heap.push(start, 0);
    while (heap.size > 0) {
      const current = heap.pop();
      const node = this.nodes[current] as NavNode;
      const d = dist[current] as number;
      for (let k = 0; k < node.neighbors.length; k++) {
        const nb = node.neighbors[k] as number;
        if (opts.blocked && opts.blocked(nb)) continue;
        const nd = d + (node.costs[k] as number);
        if (nd < (dist[nb] as number)) {
          dist[nb] = nd;
          heap.push(nb, nd);
        }
      }
    }
    return dist;
  }

  pathLength(path: number[]): number {
    let len = 0;
    for (let i = 1; i < path.length; i++)
      len += distance(this.node(path[i - 1] as number).pos, this.node(path[i] as number).pos);
    return len;
  }
}
