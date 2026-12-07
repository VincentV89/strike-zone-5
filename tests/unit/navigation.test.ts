import { describe, expect, it } from 'vitest';
import { aabb } from '../../src/physics/aabb';
import { NavGrid } from '../../src/navigation/navGrid';
import { Pathfinder, flankCost } from '../../src/navigation/pathfinder';
import { PathScheduler } from '../../src/navigation/pathScheduler';

const bounds = { minX: -20, maxX: 20, minZ: -20, maxZ: 20 };
// A wall across the middle with a gap at x in [8, 12].
const boxes = [aabb(-20, -1, -20, 20, 0, 20), aabb(-20, 0, -0.5, 8, 3, 0.5), aabb(12, 0, -0.5, 20, 3, 0.5)];

describe('NavGrid', () => {
  const grid = new NavGrid(boxes, bounds);

  it('marks obstacle footprints (inflated by agent radius) as blocked', () => {
    expect(grid.isWalkable(0, 0)).toBe(false);
    expect(grid.isWalkable(0, 0.8)).toBe(false);
    expect(grid.isWalkable(0, 1.5)).toBe(true);
    expect(grid.isWalkable(10, 0)).toBe(true);
  });

  it('does not treat the floor or high platforms as obstacles', () => {
    const g = new NavGrid([aabb(-20, -1, -20, 20, 0, 20), aabb(-5, 3, -5, 5, 3.3, 5)], bounds);
    expect(g.isWalkable(0, 0)).toBe(true);
  });

  it('finds the nearest walkable cell', () => {
    const idx = grid.nearestWalkable(0, 0);
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(Math.abs(grid.centerZ(idx))).toBeGreaterThan(0.5);
  });

  it('line walkability respects obstacles', () => {
    expect(grid.lineWalkable(-10, -5, -10, 5)).toBe(false);
    expect(grid.lineWalkable(10, -5, 10, 5)).toBe(true);
  });

  it('labels connected regions', () => {
    expect(grid.connected(-10, -10, -10, 10)).toBe(true);
    const sealed = new NavGrid([...boxes, aabb(7, 0, -0.5, 13, 3, 0.5)], bounds);
    expect(sealed.connected(-10, -10, -10, 10)).toBe(false);
  });
});

describe('Pathfinder', () => {
  const grid = new NavGrid(boxes, bounds);
  const pf = new Pathfinder(grid);

  it('routes through the gap and never crosses blocked cells', () => {
    const path = pf.findPath({ x: -10, y: 0, z: -10 }, { x: -10, y: 0, z: 10 });
    expect(path).not.toBeNull();
    let prev = { x: -10, z: -10 };
    for (const p of path!) {
      expect(grid.lineWalkable(prev.x, prev.z, p.x, p.z)).toBe(true);
      prev = p;
    }
    expect(path!.some((p) => p.x > 7)).toBe(true);
    const last = path![path!.length - 1]!;
    expect(last.x).toBeCloseTo(-10);
    expect(last.z).toBeCloseTo(10);
  });

  it('returns null when the goal is unreachable', () => {
    const sealedGrid = new NavGrid([...boxes, aabb(7, 0, -0.5, 13, 3, 0.5)], bounds);
    expect(new Pathfinder(sealedGrid).findPath({ x: -10, y: 0, z: -10 }, { x: -10, y: 0, z: 10 })).toBeNull();
  });

  it('a flank cost field produces a different route from the direct one', () => {
    const open = new NavGrid([aabb(-20, -1, -20, 20, 0, 20), aabb(-3, 0, -3, 3, 3, 3)], bounds);
    const finder = new Pathfinder(open);
    const from = { x: 0, y: 0, z: -15 };
    const to = { x: 0, y: 0, z: 15 };
    const direct = finder.findPath(from, to, { raw: true })!;
    const flank = finder.findPath(from, to, { raw: true, extraCost: flankCost(from, to) })!;
    const maxOffset = (path: typeof direct): number => Math.max(...path.map((p) => Math.abs(p.x)));
    expect(maxOffset(flank)).toBeGreaterThan(maxOffset(direct) + 2);
  });

  it('respects the expansion cap', () => {
    expect(pf.findPath({ x: -10, y: 0, z: -10 }, { x: -10, y: 0, z: 10 }, { maxExpansions: 5 })).toBeNull();
  });
});

describe('PathScheduler', () => {
  it('caps searches per update and serves repeated requests from cache', () => {
    const grid = new NavGrid(boxes, bounds);
    const pf = new Pathfinder(grid);
    const scheduler = new PathScheduler(pf, 2);
    const results: Array<number> = [];
    for (let i = 0; i < 5; i++) {
      scheduler.request({
        requesterId: i,
        start: { x: -10 + i, y: 0, z: -10 },
        goal: { x: -10, y: 0, z: 10 },
        onComplete: (p) => results.push(p ? p.length : -1),
      });
    }
    scheduler.update(1 / 60);
    expect(scheduler.searchesLastFrame).toBe(2);
    expect(scheduler.pending).toBe(3);
    scheduler.update(1 / 60);
    scheduler.update(1 / 60);
    expect(results.length).toBe(5);
    scheduler.request({ requesterId: 9, start: { x: -10, y: 0, z: -10 }, goal: { x: -10, y: 0, z: 10 }, onComplete: () => undefined });
    scheduler.update(1 / 60);
    expect(scheduler.cacheHits).toBe(1);
  });

  it('a newer request from the same requester replaces the queued one', () => {
    const grid = new NavGrid(boxes, bounds);
    const scheduler = new PathScheduler(new Pathfinder(grid), 1);
    let first = 0;
    let second = 0;
    scheduler.request({ requesterId: 1, start: { x: -10, y: 0, z: -10 }, goal: { x: 0, y: 0, z: -10 }, onComplete: () => first++ });
    scheduler.request({ requesterId: 1, start: { x: -10, y: 0, z: -10 }, goal: { x: 5, y: 0, z: -10 }, onComplete: () => second++ });
    scheduler.update(1 / 60);
    expect(first).toBe(0);
    expect(second).toBe(1);
  });

  it('a throwing callback does not break the queue', () => {
    const originalError = console.error;
    console.error = () => undefined;
    const grid = new NavGrid(boxes, bounds);
    const scheduler = new PathScheduler(new Pathfinder(grid), 3);
    let ok = 0;
    scheduler.request({ requesterId: 1, start: { x: -10, y: 0, z: -10 }, goal: { x: 0, y: 0, z: -10 }, onComplete: () => { throw new Error('x'); } });
    scheduler.request({ requesterId: 2, start: { x: -10, y: 0, z: -10 }, goal: { x: 0, y: 0, z: -12 }, onComplete: () => ok++ });
    scheduler.update(1 / 60);
    console.error = originalError;
    expect(ok).toBe(1);
  });
});
