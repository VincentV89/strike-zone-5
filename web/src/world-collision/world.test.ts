// createCollisionWorld (T-WN-2, T-WN-3, T-WN-60, T-WN-64; rules BR-WN-W1 to W3).

import { describe, expect, it } from 'vitest';
import type { Aabb } from '../sim-core/index';
import { InvariantError } from '../sim-core/index';
import { COLLISION_CONFIG } from './collision-config';
import { createCollisionWorld } from './world';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const BOUNDS = box(-10, -1, -10, 10, 10, 10);
const FLOOR = box(-10, -1, -10, 10, 0, 10);

function message(run: () => unknown): string {
  try {
    run();
  } catch (e) {
    expect(e).toBeInstanceOf(InvariantError);
    return (e as Error).message;
  }
  return 'no throw';
}

describe('createCollisionWorld: valid input', () => {
  it('keeps the order of the solids and the bounds', () => {
    const solids = [FLOOR, box(1, 0, 1, 2, 1, 2)];
    const world = createCollisionWorld(solids, BOUNDS);
    expect(world.solids.length).toBe(2);
    expect(world.solids[1]).toEqual(solids[1]);
    expect(world.bounds).toEqual(BOUNDS);
  });

  it('accepts overlapping solids, solids outside the bounds and zero solids (BR-WN-W3)', () => {
    expect(() => createCollisionWorld([FLOOR, FLOOR, box(50, 0, 50, 60, 1, 60)], BOUNDS)).not.toThrow();
    expect(createCollisionWorld([], BOUNDS).solids.length).toBe(0);
  });

  it('accepts a box whose extent is exactly the minimum, built from cumulative sums', () => {
    const e = COLLISION_CONFIG.MIN_SOLID_EXTENT;
    expect(() => createCollisionWorld([box(0.2, 0.2, 0.2, 0.2 + e, 0.2 + e, 0.2 + e)], BOUNDS)).not.toThrow();
    expect(() => createCollisionWorld([box(0.2, 0.2, 0.2, 0.3, 0.3, 0.3)], BOUNDS)).not.toThrow();
  });

  it('builds a world with exactly MAX_SOLIDS solids and rejects one more (T-WN-64)', () => {
    const many: Aabb[] = [];
    for (let i = 0; i < COLLISION_CONFIG.MAX_SOLIDS; i += 1) many.push(box(0, 0, 0, 1, 1, 1));
    expect(createCollisionWorld(many, BOUNDS).solids.length).toBe(COLLISION_CONFIG.MAX_SOLIDS);
    many.push(box(0, 0, 0, 1, 1, 1));
    expect(message(() => createCollisionWorld(many, BOUNDS))).toBe(
      'createCollisionWorld: solids is not a list within the solid limit',
    );
  });
});

describe('createCollisionWorld: rejected input (BR-WN-W1)', () => {
  it('rejects non-finite, inverted and too-thin boxes, naming only the index', () => {
    const bad: Aabb[] = [
      box(0, 0, 0, NaN, 1, 1),
      box(0, 0, 0, Infinity, 1, 1),
      box(1, 0, 0, 0, 1, 1),
      box(0, 0, 0, 0.05, 1, 1),
      box(0, 0, 0, 1, 0.05, 1),
      box(0, 0, 0, 1, 1, 0.05),
    ];
    for (const b of bad) {
      expect(message(() => createCollisionWorld([FLOOR, b], BOUNDS))).toBe(
        'createCollisionWorld: solid is not a valid box: 1',
      );
    }
  });

  it('rejects coordinates beyond MAX_COORDINATE and accepts exactly the limit (AM-NFR-WN-8)', () => {
    const m = COLLISION_CONFIG.MAX_COORDINATE;
    expect(message(() => createCollisionWorld([box(0, 0, 0, m + 1, 1, 1)], BOUNDS))).toContain(
      'solid is not a valid box',
    );
    expect(() => createCollisionWorld([box(0, 0, 0, m, 1, 1)], BOUNDS)).not.toThrow();
    expect(message(() => createCollisionWorld([], box(-m - 1, 0, 0, 1, 1, 1)))).toBe(
      'createCollisionWorld: bounds is not a box',
    );
    expect(() => createCollisionWorld([], box(-m, -m, -m, m, m, m))).not.toThrow();
  });

  it('rejects bounds without positive size on every axis', () => {
    for (const b of [box(0, 0, 0, 0, 1, 1), box(0, 0, 0, 1, 0, 1), box(0, 0, 0, 1, 1, 0)]) {
      expect(message(() => createCollisionWorld([], b))).toBe('createCollisionWorld: bounds are not a valid box');
    }
  });

  it('rejects a solids argument that is not a real list, and a huge length without iterating', () => {
    const fake = { length: 1, 0: FLOOR } as unknown as Aabb[];
    expect(message(() => createCollisionWorld(fake, BOUNDS))).toBe(
      'createCollisionWorld: solids is not a list within the solid limit',
    );
    const huge: Aabb[] = [];
    huge.length = 4_294_967_295;
    expect(message(() => createCollisionWorld(huge, BOUNDS))).toBe(
      'createCollisionWorld: solids is not a list within the solid limit',
    );
  });

  it('rejects a hole in the list and hostile objects with the same constant message', () => {
    const sparse: Aabb[] = [FLOOR];
    sparse[2] = FLOOR;
    expect(message(() => createCollisionWorld(sparse, BOUNDS))).toBe(
      'createCollisionWorld: solid is not a valid box: 1',
    );
    const getterBox = {
      min: FLOOR.min,
      get max() {
        return FLOOR.max;
      },
    } as unknown as Aabb;
    expect(message(() => createCollisionWorld([getterBox], BOUNDS))).toBe(
      'createCollisionWorld: solid is not a valid box: 0',
    );
    const inherited = Object.create(FLOOR) as Aabb;
    expect(message(() => createCollisionWorld([inherited], BOUNDS))).toBe(
      'createCollisionWorld: solid is not a valid box: 0',
    );
    const revoked = Proxy.revocable(FLOOR, {});
    revoked.revoke();
    expect(message(() => createCollisionWorld([revoked.proxy], BOUNDS))).toBe(
      'createCollisionWorld: solid is not a valid box: 0',
    );
    expect(message(() => createCollisionWorld([FLOOR], revoked.proxy))).toBe(
      'createCollisionWorld: bounds is not a box',
    );
    const stringCoordinate = { min: { x: '0', y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } } as unknown as Aabb;
    expect(message(() => createCollisionWorld([stringCoordinate], BOUNDS))).toBe(
      'createCollisionWorld: solid is not a valid box: 0',
    );
  });
});

describe('createCollisionWorld: immutable copy (BR-WN-W2)', () => {
  it('is deeply frozen and later changes to the input have no effect', () => {
    const mutable = { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } };
    const solids = [mutable as Aabb];
    const world = createCollisionWorld(solids, BOUNDS);
    mutable.max.x = 99;
    solids.push(FLOOR);
    expect(world.solids.length).toBe(1);
    expect(world.solids[0]?.max.x).toBe(1);
    expect(Object.isFrozen(world)).toBe(true);
    expect(Object.isFrozen(world.solids)).toBe(true);
    expect(Object.isFrozen(world.solids[0])).toBe(true);
    expect(Object.isFrozen(world.solids[0]?.min)).toBe(true);
    expect(Object.isFrozen(world.bounds)).toBe(true);
    expect(Object.isFrozen(world.bounds.max)).toBe(true);
  });
});
