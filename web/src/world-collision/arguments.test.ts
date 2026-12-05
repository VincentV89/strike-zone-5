// Argument table of world-collision (T-WN-55), check order (T-WN-66), deep-frozen results
// (T-WN-56, T-WN-68) and the barrel (T-WN-40). One assertion per cell of the table in
// security-requirements-world-navigation section 5.1.

import { describe, expect, it } from 'vitest';
import type { Aabb, Capsule, Vec3 } from '../sim-core/index';
import { InvariantError } from '../sim-core/index';
import * as barrel from './index';
import { COLLISION_CONFIG } from './collision-config';
import { moveCapsule } from './move';
import { hasLineOfSight, raycast } from './raycast';
import { groundHeight } from './ground';
import { isCapsuleClear, sweepCapsule } from './sweep';
import { createCollisionWorld } from './world';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const SHAPE: Capsule = { radius: 0.35, height: 1.8 };
const BOUNDS = box(-50, -1, -50, 50, 20, 50);
const WORLD = createCollisionWorld([box(-50, -1, -50, 50, 0, 50), box(5, 0, -10, 5.5, 3, 10)], BOUNDS);
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const MAX = COLLISION_CONFIG.MAX_COORDINATE;
const OPTS = { stepHeight: COLLISION_CONFIG.STEP_HEIGHT };
const DT = 1 / 60;

const BAD_COORDINATE = [NaN, Infinity, -Infinity, MAX + 1, -MAX - 1, 1e300];
const GOOD_COORDINATE = [-5, 0, -0, 5, MAX, -MAX];

let cells = 0;
function mustThrow(label: string, run: () => unknown): void {
  cells += 1;
  expect(run, label).toThrow(InvariantError);
}
function mustPass(label: string, run: () => unknown): void {
  cells += 1;
  let out: unknown;
  expect(() => {
    out = run();
  }, label).not.toThrow();
  if (typeof out === 'number') expect(Number.isFinite(out), label).toBe(true);
}

// A point with one coordinate replaced.
const withAxis = (axis: 'x' | 'y' | 'z', value: number): Vec3 => {
  const base = { x: 1, y: 1, z: 1 };
  return { ...base, [axis]: value };
};
const AXES: readonly ('x' | 'y' | 'z')[] = ['x', 'y', 'z'];

describe('A rows: coordinates (T-WN-55)', () => {
  it('moveCapsule.pos, raycast.origin, hasLineOfSight, isCapsuleClear, sweepCapsule, groundHeight', () => {
    const before = cells;
    for (const axis of AXES) {
      for (const bad of BAD_COORDINATE) {
        const p = withAxis(axis, bad);
        const label = axis + '=' + String(bad);
        mustThrow('moveCapsule.pos ' + label, () => moveCapsule(WORLD, p, v(1, 0, 0), SHAPE, DT, OPTS));
        mustThrow('raycast.origin ' + label, () => raycast(WORLD, p, v(1, 0, 0), 10));
        mustThrow('hasLineOfSight.from ' + label, () => hasLineOfSight(WORLD, p, v(2, 2, 2)));
        mustThrow('hasLineOfSight.to ' + label, () => hasLineOfSight(WORLD, v(2, 2, 2), p));
        mustThrow('isCapsuleClear.pos ' + label, () => isCapsuleClear(WORLD, p, SHAPE));
        mustThrow('sweepCapsule.from ' + label, () => sweepCapsule(WORLD, p, v(2, 2, 2), SHAPE));
        mustThrow('sweepCapsule.to ' + label, () => sweepCapsule(WORLD, v(2, 2, 2), p, SHAPE));
        mustThrow('groundHeight.pos ' + label, () => groundHeight(WORLD, p, SHAPE, 0.4, 0.4));
      }
      for (const good of GOOD_COORDINATE) {
        const p = withAxis(axis, good);
        const label = axis + '=' + String(good);
        mustPass('moveCapsule.pos ' + label, () => moveCapsule(WORLD, p, v(1, 0, 0), SHAPE, DT, OPTS).pos.x);
        mustPass('raycast.origin ' + label, () => raycast(WORLD, p, v(1, 0, 0), 10));
        mustPass('hasLineOfSight.from ' + label, () => hasLineOfSight(WORLD, p, v(2, 2, 2)));
        mustPass('isCapsuleClear.pos ' + label, () => isCapsuleClear(WORLD, p, SHAPE));
        mustPass('groundHeight.pos ' + label, () => groundHeight(WORLD, p, SHAPE, 0.4, 0.4));
      }
    }
    // 3 axes x (6 bad x 8 functions + 6 good x 5 functions) = 234 assertions.
    expect(cells - before).toBe(234);
  });
});

describe('B rows: vectors and scalars (T-WN-55)', () => {
  it('moveCapsule.vel: NaN and infinities throw, any finite magnitude is valid', () => {
    for (const axis of AXES) {
      for (const bad of [NaN, Infinity, -Infinity]) {
        mustThrow('vel ' + axis, () => moveCapsule(WORLD, v(0, 0, 0), withAxis(axis, bad), SHAPE, DT, OPTS));
      }
      for (const good of [-3, 0, 7, 1e9, -1e300, Number.MAX_VALUE]) {
        mustPass('vel ' + axis, () => moveCapsule(WORLD, v(0, 0, 0), withAxis(axis, good), SHAPE, DT, OPTS).pos.y);
      }
    }
  });

  it('moveCapsule.dt: NaN, infinities and negatives throw; zero and huge values are valid', () => {
    for (const bad of [NaN, Infinity, -Infinity, -DT, -1e300]) {
      mustThrow('dt', () => moveCapsule(WORLD, v(0, 0, 0), v(1, 0, 0), SHAPE, bad, OPTS));
    }
    for (const good of [0, -0, 1e-12, 1, 1e300, Number.MAX_VALUE]) {
      mustPass('dt', () => moveCapsule(WORLD, v(0, 0, 0), v(1, 0, 0), SHAPE, good, OPTS).pos.x);
    }
  });

  it('stepHeight, maxUp and maxDown: negatives, non-finite and beyond max throw; zero is valid', () => {
    for (const bad of [NaN, Infinity, -Infinity, -0.1, MAX + 1]) {
      mustThrow('stepHeight', () => moveCapsule(WORLD, v(0, 0, 0), v(1, 0, 0), SHAPE, DT, { stepHeight: bad }));
      mustThrow('maxUp', () => groundHeight(WORLD, v(0, 0, 0), SHAPE, bad, 0.4));
      mustThrow('maxDown', () => groundHeight(WORLD, v(0, 0, 0), SHAPE, 0.4, bad));
    }
    mustPass('stepHeight zero', () => moveCapsule(WORLD, v(0, 0, 0), v(1, 0, 0), SHAPE, DT, { stepHeight: 0 }).pos.x);
    mustPass('maxUp zero', () => groundHeight(WORLD, v(0, 0, 0), SHAPE, 0, 0.4));
    mustPass('maxDown zero', () => groundHeight(WORLD, v(0, 0, 0), SHAPE, 0.4, 0));
    mustPass('stepHeight max', () => moveCapsule(WORLD, v(0, 0, 0), v(1, 0, 0), SHAPE, DT, { stepHeight: MAX }).pos.x);
  });

  it('shape: radius and height outside the accepted domain throw in all four functions', () => {
    const bad: Capsule[] = [
      { radius: NaN, height: 1.8 },
      { radius: Infinity, height: 1.8 },
      { radius: -0.35, height: 1.8 },
      { radius: 0, height: 1.8 },
      { radius: COLLISION_CONFIG.MIN_CAPSULE_RADIUS / 2, height: 1.8 },
      { radius: MAX + 1, height: MAX + 1 },
      { radius: 0.35, height: NaN },
      { radius: 0.35, height: Infinity },
      { radius: 0.35, height: -1 },
      { radius: 0.35, height: 0 },
      { radius: 0.35, height: 0.69 },
      { radius: 0.35, height: MAX + 1 },
    ];
    for (const shape of bad) {
      const label = JSON.stringify(shape);
      mustThrow('move ' + label, () => moveCapsule(WORLD, v(0, 0, 0), v(1, 0, 0), shape, DT, OPTS));
      mustThrow('clear ' + label, () => isCapsuleClear(WORLD, v(0, 0, 0), shape));
      mustThrow('sweep ' + label, () => sweepCapsule(WORLD, v(0, 0, 0), v(1, 0, 0), shape));
      mustThrow('ground ' + label, () => groundHeight(WORLD, v(0, 0, 0), shape, 0.4, 0.4));
    }
    const edge: Capsule = {
      radius: COLLISION_CONFIG.MIN_CAPSULE_RADIUS,
      height: 2 * COLLISION_CONFIG.MIN_CAPSULE_RADIUS,
    };
    mustPass('edge shape', () => isCapsuleClear(WORLD, v(0, 0, 0), edge));
  });

  it('raycast.dir components and maxDist follow the table', () => {
    for (const axis of AXES) {
      for (const bad of [NaN, Infinity, -Infinity]) {
        mustThrow('dir ' + axis, () => raycast(WORLD, v(0, 1, 0), withAxis(axis, bad), 10));
      }
    }
    mustThrow('zero vector', () => raycast(WORLD, v(0, 1, 0), v(0, 0, 0), 10));
    mustThrow('maxDist NaN', () => raycast(WORLD, v(0, 1, 0), v(1, 0, 0), NaN));
    mustPass('zero component', () => raycast(WORLD, v(0, 1, 0), v(0, 0, 1), 10));
    cells += 1;
    expect(raycast(WORLD, v(0, 1, 0), v(1, 0, 0), Infinity)?.distance).toBeCloseTo(5, 6);
    for (const nullish of [-Infinity, -1, 0]) {
      cells += 1;
      expect(raycast(WORLD, v(0, 1, 0), v(1, 0, 0), nullish)).toBeNull();
    }
  });
});

describe('check order (T-WN-66)', () => {
  const message = (run: () => unknown): string => {
    try {
      run();
    } catch (e) {
      return (e as Error).message;
    }
    return 'no throw';
  };

  it('the earlier row decides when two arguments are bad', () => {
    expect(message(() => moveCapsule(WORLD, v(NaN, 0, 0), v(NaN, 0, 0), SHAPE, NaN, OPTS))).toBe(
      'moveCapsule: pos is not a bounded finite point',
    );
    expect(message(() => moveCapsule(WORLD, v(0, 0, 0), v(NaN, 0, 0), SHAPE, NaN, OPTS))).toBe(
      'moveCapsule: vel is not a finite vector',
    );
    expect(message(() => moveCapsule(WORLD, v(0, 0, 0), v(0, 0, 0), SHAPE, NaN, { stepHeight: NaN }))).toBe(
      'moveCapsule: dt is not a finite number at or above zero',
    );
    expect(message(() => hasLineOfSight(WORLD, v(NaN, 0, 0), v(NaN, 0, 0)))).toBe(
      'hasLineOfSight: from is not a bounded finite point',
    );
    expect(message(() => groundHeight(WORLD, v(0, 0, 0), { radius: 0, height: 0 }, NaN, NaN))).toBe(
      'groundHeight: maxUp is not a finite number in range',
    );
  });

  it('every throw comes before a sentinel return', () => {
    expect(message(() => raycast(WORLD, v(NaN, 0, 0), v(1, 0, 0), 0))).toBe(
      'raycast: origin is not a bounded finite point',
    );
    expect(message(() => raycast(WORLD, v(0, 0, 0), v(0, 0, 0), -5))).toBe('raycast: dir has no usable length');
    expect(message(() => raycast(WORLD, v(0, 0, 0), v(1, 0, 0), NaN))).toBe('raycast: maxDist is not a number');
  });

  it('keeps messages free of received values: a literal plus at most one integer', () => {
    const text = message(() => moveCapsule(WORLD, v(123456.789 + MAX, 0, 0), v(0, 0, 0), SHAPE, DT, OPTS));
    expect(text).not.toContain('123456');
    expect(text).toMatch(/^[A-Za-z][A-Za-z0-9 ,.:'()_-]*$/);
  });
});

describe('results are deep-frozen and fresh (T-WN-56, T-WN-68)', () => {
  function assertDeepFrozen(value: unknown, label: string): number {
    let count = 0;
    const seen: unknown[] = [];
    const walk = (x: unknown): void => {
      if (typeof x !== 'object' || x === null || seen.includes(x)) return;
      seen.push(x);
      count += 1;
      expect(Object.isFrozen(x), label).toBe(true);
      for (const key of Object.getOwnPropertyNames(x)) walk((x as Record<string, unknown>)[key]);
    };
    walk(value);
    return count;
  }

  it('freezes every object reachable from every result type, one case per result type', () => {
    const results: [string, unknown][] = [
      ['CollisionWorld', createCollisionWorld([box(0, 0, 0, 1, 1, 1)], BOUNDS)],
      ['MoveResult', moveCapsule(WORLD, v(0, 0, 0), v(1, 0, 0), SHAPE, DT, OPTS)],
      ['RayHit', raycast(WORLD, v(0, 1, 0), v(1, 0, 0), 100)],
      ['SweepHit', sweepCapsule(WORLD, v(0, 0, 0), v(9, 0, 0), SHAPE)],
    ];
    expect(results.length).toBe(4);
    for (const [label, value] of results) {
      expect(value, label).not.toBeNull();
      expect(assertDeepFrozen(value, label), label).toBeGreaterThan(1);
    }
  });

  it('never returns an object of the caller: mutating an input afterwards changes nothing', () => {
    const pos = { x: 0, y: 0, z: 0 };
    const vel = { x: 1, y: 0, z: 0 };
    const a = moveCapsule(WORLD, pos, vel, SHAPE, DT, OPTS);
    const copy = JSON.stringify(a);
    pos.x = 99;
    vel.x = 99;
    expect(JSON.stringify(a)).toBe(copy);
    expect(a.pos).not.toBe(pos);
    expect(a.vel).not.toBe(vel);
  });
});

describe('barrel (T-WN-40)', () => {
  it('exports exactly the pinned value names', () => {
    const names = Object.getOwnPropertyNames(barrel).sort();
    expect(names).toEqual(
      [
        'COLLISION_CONFIG',
        'createCollisionWorld',
        'groundHeight',
        'hasLineOfSight',
        'isCapsuleClear',
        'moveCapsule',
        'raycast',
        'sweepCapsule',
      ].sort(),
    );
  });

  it('exports the same functions the files define, and the five types', () => {
    expect(barrel.moveCapsule).toBe(moveCapsule);
    expect(barrel.raycast).toBe(raycast);
    expect(barrel.createCollisionWorld).toBe(createCollisionWorld);
    const world: barrel.CollisionWorld = WORLD;
    const result: barrel.MoveResult = barrel.moveCapsule(world, v(0, 0, 0), v(0, 0, 0), SHAPE, 0, OPTS);
    const hit: barrel.RayHit | null = barrel.raycast(world, v(0, 1, 0), v(1, 0, 0), 1);
    const sweep: barrel.SweepHit | null = barrel.sweepCapsule(world, v(0, 0, 0), v(0, 0, 0), SHAPE);
    const options: barrel.MoveOptions = OPTS;
    expect([result.grounded, hit, sweep, options.stepHeight].length).toBe(4);
  });

  it('keeps the helper block and the internal files out of the barrel', () => {
    for (const name of ['fail', 'failAt', 'at', 'readOwn', 'isBounded', 'gather', 'limitDisplacement']) {
      expect(Object.getOwnPropertyNames(barrel), name).not.toContain(name);
    }
  });
});

// One-read snapshots (AM-DSN-WN-1; T-WND-1, T-WND-2). Each first-party argument object is read
// once per field per call: a getter that answers differently from the second read on cannot change
// the result. Plain property access stays (DV-WN-1); the accessors below only count and flip.
function counted<T extends Record<string, number>>(
  value: T,
  flipAfter: number,
  bad: number,
): { readonly obj: T; readonly reads: Record<string, number> } {
  const reads: Record<string, number> = {};
  const obj: Record<string, number> = {};
  for (const key of Object.keys(value)) {
    reads[key] = 0;
    Object.defineProperty(obj, key, {
      enumerable: true,
      get: () => {
        reads[key] = (reads[key] ?? 0) + 1;
        return (reads[key] ?? 0) > flipAfter ? bad : (value[key] as number);
      },
    });
  }
  return { obj: obj as T, reads };
}

function allFinite(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).every((inner) => allFinite(inner));
  }
  return true;
}

interface ReadCase {
  readonly name: string;
  // Arguments by name; `run` receives the (possibly counted) objects.
  readonly values: Record<string, Record<string, number>>;
  readonly run: (o: Record<string, never>) => unknown;
}

const SHAPE_VALUES = { radius: SHAPE.radius, height: SHAPE.height };
const READ_CASES: readonly ReadCase[] = [
  {
    name: 'moveCapsule',
    values: { pos: { x: 0, y: 0, z: 0 }, vel: { x: 3, y: 0, z: 1 }, shape: SHAPE_VALUES, opts: OPTS },
    run: (o) => moveCapsule(WORLD, o.pos, o.vel, o.shape, DT, o.opts),
  },
  {
    name: 'raycast',
    values: { origin: { x: 0, y: 1.5, z: 0 }, dir: { x: 1, y: 0, z: 0.1 } },
    run: (o) => raycast(WORLD, o.origin, o.dir, 30),
  },
  {
    name: 'hasLineOfSight',
    values: { from: { x: 0, y: 1.5, z: 0 }, to: { x: 8, y: 1.5, z: 2 } },
    run: (o) => hasLineOfSight(WORLD, o.from, o.to),
  },
  {
    name: 'isCapsuleClear',
    values: { pos: { x: 0, y: 0, z: 0 }, shape: SHAPE_VALUES },
    run: (o) => isCapsuleClear(WORLD, o.pos, o.shape),
  },
  {
    name: 'sweepCapsule',
    values: { from: { x: 0, y: 0, z: 0 }, to: { x: 8, y: 0, z: 0 }, shape: SHAPE_VALUES },
    run: (o) => sweepCapsule(WORLD, o.from, o.to, o.shape),
  },
  {
    name: 'groundHeight',
    values: { pos: { x: 0, y: 0.2, z: 0 }, shape: SHAPE_VALUES },
    run: (o) => groundHeight(WORLD, o.pos, o.shape, 0.5, 0.5),
  },
];

function runCase(c: ReadCase, flipAfter: number, bad: number): { result: unknown; threw: unknown; reads: Record<string, Record<string, number>> } {
  const args: Record<string, Record<string, number>> = {};
  const reads: Record<string, Record<string, number>> = {};
  for (const [name, value] of Object.entries(c.values)) {
    const made = counted(value, flipAfter, bad);
    args[name] = made.obj;
    reads[name] = made.reads;
  }
  try {
    return { result: c.run(args as never), threw: undefined, reads };
  } catch (e) {
    return { result: undefined, threw: e, reads };
  }
}

describe('one-read snapshots of first-party arguments (AM-DSN-WN-1, T-WND-1, T-WND-2)', () => {
  it('reads every field of every argument object exactly once (T-WND-1)', () => {
    let evaluated = 0;
    for (const c of READ_CASES) {
      const out = runCase(c, Infinity, NaN);
      expect(out.threw, c.name).toBeUndefined();
      for (const [arg, fields] of Object.entries(out.reads)) {
        for (const [field, n] of Object.entries(fields)) {
          expect(n, c.name + '.' + arg + '.' + field).toBe(1);
          evaluated += 1;
        }
      }
    }
    expect(evaluated).toBe(39);
  });

  it('flip after N reads, N = 0 to 14, bad values NaN and 1e300: an InvariantError or the plain result (T-WND-2)', () => {
    let evaluated = 0;
    let threw = 0;
    let equal = 0;
    for (const c of READ_CASES) {
      const base = runCase(c, Infinity, NaN);
      for (const bad of [NaN, 1e300]) {
        for (let flipAfter = 0; flipAfter <= 14; flipAfter += 1) {
          const flipped = runCase(c, flipAfter, bad);
          const label = c.name + ' flip after ' + flipAfter + ' to ' + bad;
          if (flipped.threw !== undefined) {
            expect(flipped.threw, label).toBeInstanceOf(InvariantError);
            expect(flipAfter, label + ' throws only when the first read is bad').toBe(0);
            threw += 1;
          } else {
            expect(allFinite(flipped.result), label).toBe(true);
            expect(flipped.result, label).toEqual(base.result);
            equal += 1;
          }
          evaluated += 1;
        }
      }
    }
    expect(evaluated).toBe(READ_CASES.length * 30);
    expect(threw).toBe(READ_CASES.length * 2);
    expect(equal).toBe(READ_CASES.length * 28);
  });

  it('negative control: a function that reads a coordinate twice is caught by the same detector (T-WND-2)', () => {
    const twoRead = (p: Vec3): number => {
      const first = p.x;
      if (!(first >= -MAX && first <= MAX)) throw new InvariantError('first read is bad');
      return p.x + 1;
    };
    const flipped = counted({ x: 2, y: 0, z: 0 }, 1, NaN);
    expect(allFinite(twoRead(flipped.obj))).toBe(false);
    expect(flipped.reads.x).toBe(2);
    expect(allFinite(twoRead(v(2, 0, 0)))).toBe(true);
  });
});
