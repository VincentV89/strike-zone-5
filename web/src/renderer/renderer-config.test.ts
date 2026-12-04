// T-RN-40 (constants frozen and consistent), T-RN-126 (readProp and attempt table), helpers.
// Status: written, run only under a Bun stand-in (no installed Vitest).

import { describe, expect, it } from 'vitest';
import {
  RENDERER_CONFIG,
  attempt,
  bump,
  isFiniteNumber,
  lengthOf,
  readAt,
  readProp,
} from './renderer-config';

function deepFrozen(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return true;
  if (!Object.isFrozen(value)) return false;
  return Object.values(value).every(deepFrozen);
}

describe('RENDERER_CONFIG (T-RN-40, BR-RN-72)', () => {
  it('is deep frozen', () => {
    expect(deepFrozen(RENDERER_CONFIG)).toBe(true);
    expect(Object.isFrozen(RENDERER_CONFIG.NEAR_CLEARANCE)).toBe(true);
    expect(Object.isFrozen(RENDERER_CONFIG.DEFAULT_BOUNDS.min)).toBe(true);
  });

  it('has consistent ranges', () => {
    const c = RENDERER_CONFIG;
    expect(c.NEAR_MIN_M).toBeLessThan(c.NEAR_PREFERRED_M);
    expect(c.NEAR_SAFETY).toBeGreaterThan(0);
    expect(c.NEAR_SAFETY).toBeLessThan(1);
    expect(c.FOV_MIN_DEG).toBeLessThan(c.FOV_MAX_DEG);
    expect(c.ASPECT_MIN).toBeLessThan(c.ASPECT_MAX);
    expect(c.RENDER_SCALE_MIN).toBeLessThan(c.RENDER_SCALE_MAX);
    expect(c.RENDER_SCALE_MAX).toBeLessThanOrEqual(1);
    expect(c.SHADOW_SIZE_MIN).toBeLessThan(c.SHADOW_SIZE_MAX);
    expect(c.MAX_BACKING_PIXELS).toBeLessThanOrEqual(c.MAX_BACKING_DIM * c.MAX_BACKING_DIM);
    expect(c.TELEPORT_SNAP_M).toBeGreaterThan(c.SPRINT_STEP_M);
    expect(c.PITCH_LIMIT_DEG).toBeLessThan(90);
    expect(c.FAR_MIN_M).toBeLessThan(c.FAR_MAX_M);
    expect(c.MAX_PIXEL_RATIO).toBe(1);
    expect(c.NEAR_CLEARANCE.RADIUS).toBeGreaterThan(c.NEAR_CLEARANCE.EYE_BELOW_TOP);
    expect(c.DEFAULT_CSS_SIZE.WIDTH).toBeGreaterThanOrEqual(1);
    expect(c.DEFAULT_CSS_SIZE.HEIGHT).toBeGreaterThanOrEqual(1);
    expect(c.DEFAULT_COLOUR).toBeLessThanOrEqual(0xffffff);
  });
});

class WithGetter {
  get value(): number {
    return 7;
  }
}

describe('readProp (T-RN-126, GT-RN-1, AM-SDD-RN-6)', () => {
  it('reads objects and gives undefined for everything else', () => {
    expect(readProp({ a: 1 }, 'a')).toBe(1);
    expect(readProp(null, 'a')).toBeUndefined();
    expect(readProp(undefined, 'a')).toBeUndefined();
    expect(readProp(5, 'toFixed')).toBeUndefined();
    expect(readProp('text', 'length')).toBeUndefined();
    expect(readProp(() => 1, 'name')).toBeUndefined();
  });

  it('reads array length, prototype getters and inherited values', () => {
    expect(readProp([1, 2, 3], 'length')).toBe(3);
    expect(readProp(new WithGetter(), 'value')).toBe(7);
    expect(readProp(Object.create({ inherited: 4 }), 'inherited')).toBe(4);
    expect(readProp({}, 'constructor')).toBe(Object);
    expect(readProp({}, '__proto__')).toBe(Object.prototype);
  });

  it('contains a throwing getter and a revoked proxy', () => {
    const hostile = {
      get boom(): number {
        throw new Error('getter');
      },
    };
    expect(readProp(hostile, 'boom')).toBeUndefined();
    const revocable = Proxy.revocable({ a: 1 }, {});
    revocable.revoke();
    expect(readProp(revocable.proxy, 'a')).toBeUndefined();
    const trapped = new Proxy(
      {},
      {
        get() {
          throw new Error('trap');
        },
      },
    );
    expect(readProp(trapped, 'a')).toBeUndefined();
  });

  it('reads a getter once per call', () => {
    let reads = 0;
    const counted = {
      get once(): number {
        reads += 1;
        return reads;
      },
    };
    expect(readProp(counted, 'once')).toBe(1);
    expect(reads).toBe(1);
  });
});

describe('attempt and list helpers', () => {
  it('attempt reports whether the function returned and never throws', () => {
    let ran = 0;
    expect(
      attempt(() => {
        ran += 1;
      }),
    ).toBe(true);
    expect(
      attempt(() => {
        throw new Error('x');
      }),
    ).toBe(false);
    expect(
      attempt(() => {
        throw 5;
      }),
    ).toBe(false);
    expect(ran).toBe(1);
  });

  it('readAt and lengthOf read list-likes through readProp', () => {
    expect(readAt(['a', 'b'], 1)).toBe('b');
    expect(readAt(['a'], 4)).toBeUndefined();
    expect(readAt(null, 0)).toBeUndefined();
    expect(lengthOf([1, 2])).toBe(2);
    expect(lengthOf({ length: -1 })).toBe(-1);
    expect(lengthOf({ length: 1.5 })).toBe(-1);
    expect(lengthOf('abc')).toBe(-1);
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    expect(lengthOf(revoked.proxy)).toBe(-1);
  });

  it('isFiniteNumber is an accept form', () => {
    expect(isFiniteNumber(1)).toBe(true);
    expect(isFiniteNumber(-0)).toBe(true);
    for (const bad of [Number.NaN, Infinity, -Infinity, '1', null, undefined, {}, 1n]) {
      expect(isFiniteNumber(bad)).toBe(false);
    }
  });

  it('bump counts and saturates at the literal limit', () => {
    expect(bump(0)).toBe(1);
    expect(bump(41)).toBe(42);
    expect(RENDERER_CONFIG.COUNTER_SATURATION).toBe(9007199254740991);
    expect(bump(9007199254740990)).toBe(9007199254740991);
    expect(bump(9007199254740991)).toBe(9007199254740991);
  });
});
