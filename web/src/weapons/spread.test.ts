// Spread growth, the cone sampler and scope sensitivity (T-WC-43, T-WC-50 to T-WC-54, T-WC-104,
// T-WC-118; rules BR-WC-43, BR-WC-50 to BR-WC-52, SDD-WC-5).

import { describe, expect, it } from 'vitest';
import type { Rng, Vec3 } from '../sim-core/index';
import { createRng, degToRad, dot, length, normalize } from '../sim-core/index';
import { scopeSensitivityScale } from './scope';
import { sampleSpread, spreadDeg } from './spread';
import { WEAPON_CONFIG, WEAPON_SPECS } from './weapon-specs';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

// A scripted Rng: next returns the values in turn (cycling) and counts the calls.
function scripted(values: readonly unknown[]): { rng: Rng; calls: () => number } {
  let calls = 0;
  const rng: Rng = {
    next: () => {
      const value = values[calls % values.length];
      calls += 1;
      return value as number;
    },
    nextInt: () => 0,
    nextGaussian: () => 0,
    fork: () => rng,
  };
  return { rng, calls: () => calls };
}

function angleDeg(a: Vec3, b: Vec3): number {
  const c = Math.min(1, Math.max(-1, dot(normalize(a), normalize(b))));
  return (Math.acos(c) * 180) / Math.PI;
}

const AXES: readonly Vec3[] = [
  v(0, 0, -1),
  v(1, 0, 0),
  v(0.6, 0.0, 0.8),
  normalize(v(0, Math.sin(degToRad(89)), -Math.cos(degToRad(89)))),
  normalize(v(0, -Math.sin(degToRad(89)), -Math.cos(degToRad(89)))),
  v(0, 1, 0),
  v(0, -1, 0),
];

describe('spreadDeg (T-WC-50)', () => {
  it('grows 1.0 to 3.0 for the rifle with the cap reached at the 9th shot', () => {
    const rifle = WEAPON_SPECS['assault-rifle'];
    const expected = [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3, 3];
    expected.forEach((deg, n) => expect(spreadDeg(rifle, n, false)).toBeCloseTo(deg, 12));
    expect(spreadDeg(rifle, 8, false)).toBe(3);
  });

  it('grows 0.5, 0.9, 1.3, 1.7, 2.0, 2.0 for the pistol (tolerance 1e-12, step 0.4 is not exact)', () => {
    const pistol = WEAPON_SPECS.pistol;
    [0.5, 0.9, 1.3, 1.7, 2, 2].forEach((deg, n) =>
      expect(Math.abs(spreadDeg(pistol, n, false) - deg)).toBeLessThan(1e-12),
    );
  });

  it('keeps the sniper at 4.0 unscoped and 0.1 scoped with no growth', () => {
    const sniper = WEAPON_SPECS.sniper;
    for (const n of [0, 1, 5, 1000]) {
      expect(spreadDeg(sniper, n, false)).toBe(4);
      expect(spreadDeg(sniper, n, true)).toBe(0.1);
    }
  });

  it('ignores scoped for a weapon without a scoped spread', () => {
    expect(spreadDeg(WEAPON_SPECS.pistol, 0, true)).toBe(0.5);
  });

  it('counts a burst that is not a non-negative safe integer as 0 and never gives NaN', () => {
    const rifle = WEAPON_SPECS['assault-rifle'];
    const sniper = WEAPON_SPECS.sniper;
    for (const bad of [-1, 1.5, NaN, Infinity, -Infinity, 2 ** 53, '3', null, undefined]) {
      expect(spreadDeg(rifle, bad as unknown as number, false)).toBe(1);
      expect(spreadDeg(sniper, bad as unknown as number, false)).toBe(4);
    }
  });
});

describe('sampleSpread cone and draws (T-WC-52, T-WC-53, T-WC-54)', () => {
  it('returns a unit vector inside the cone for every axis and half-angle (10,000 seeded samples each)', () => {
    const rng = createRng(77);
    for (const axis of AXES) {
      for (const half of [0.1, 1, 3, 4]) {
        let worst = 0;
        for (let i = 0; i < 10000; i += 1) {
          const dir = sampleSpread(axis, half, rng);
          expect(Math.abs(length(dir) - 1)).toBeLessThan(1e-12);
          worst = Math.max(worst, angleDeg(dir, axis));
        }
        expect(worst).toBeLessThanOrEqual(half + 1e-9);
        expect(worst).toBeGreaterThan(half * 0.9);
      }
    }
  });

  it('draws exactly 32 numbers on every path', () => {
    const axis = v(0, 0, -1);
    for (const half of [0, -1, NaN, Infinity, -Infinity, 4, 1e300, '4', null, undefined]) {
      const { rng, calls } = scripted([0.5]);
      sampleSpread(axis, half as unknown as number, rng);
      expect(calls(), String(half)).toBe(32);
    }
  });

  it('gives the axis itself for a half-angle of 0 and for non-usable half-angles', () => {
    const axis = normalize(v(0.3, 0.2, -0.9));
    for (const half of [0, -5, NaN, Infinity, '2' as unknown as number]) {
      const dir = sampleSpread(axis, half, createRng(3));
      expect(Math.abs(dir.x - axis.x)).toBeLessThan(1e-12);
      expect(Math.abs(dir.y - axis.y)).toBeLessThan(1e-12);
      expect(Math.abs(dir.z - axis.z)).toBeLessThan(1e-12);
    }
  });

  it('uses the centre when every pair is rejected (draws that leave the disc)', () => {
    const axis = normalize(v(0.3, 0.2, -0.9));
    const { rng, calls } = scripted([1, 1]);
    const dir = sampleSpread(axis, 4, rng);
    expect(calls()).toBe(32);
    expect(angleDeg(dir, axis)).toBeLessThan(1e-9);
  });

  it('returns a fresh zero vector for an unusable axis, after the 32 draws', () => {
    for (const axis of [v(0, 0, 0), v(NaN, 0, 0), v(Infinity, 0, 0), v(1e-20, 0, 0)]) {
      const { rng, calls } = scripted([0.25]);
      const dir = sampleSpread(axis, 4, rng);
      expect(dir).toEqual({ x: 0, y: 0, z: 0 });
      expect(calls()).toBe(32);
    }
  });

  it('cuts a huge half-angle to the cap and stays a unit vector', () => {
    const rng = createRng(5);
    for (let i = 0; i < 2000; i += 1) {
      const dir = sampleSpread(v(0, 0, -1), 1e300, rng);
      expect(Math.abs(length(dir) - 1)).toBeLessThan(1e-12);
      expect(angleDeg(dir, v(0, 0, -1))).toBeLessThanOrEqual(Math.atan(degToRad(WEAPON_CONFIG.MAX_SPREAD_HALF_ANGLE_DEG)) * (180 / Math.PI) + 1e-6);
    }
  });

  it('is uniform over the disc: the share inside radius 0.5 is near 0.25 and the sequence repeats per seed', () => {
    const axis = v(0, 0, -1);
    const half = 4;
    const tanHalf = Math.tan(degToRad(half));
    let inner = 0;
    const rng = createRng(1234);
    const first: Vec3[] = [];
    const total = 100000;
    for (let i = 0; i < total; i += 1) {
      const dir = sampleSpread(axis, half, rng);
      if (i < 5) first.push(dir);
      const radius = Math.hypot(dir.x, dir.y) / Math.abs(dir.z) / tanHalf;
      if (radius <= 0.5) inner += 1;
    }
    const share = inner / total;
    expect(share).toBeGreaterThan(0.24);
    expect(share).toBeLessThan(0.26);
    const again = createRng(1234);
    first.forEach((dir) => expect(sampleSpread(axis, half, again)).toEqual(dir));
  });

  it('does not change the axis it was given', () => {
    const axis = Object.freeze(v(0, 0, -1));
    expect(() => sampleSpread(axis, 4, createRng(1))).not.toThrow();
    expect(axis).toEqual({ x: 0, y: 0, z: -1 });
  });
});

describe('sampleSpread with a hostile Rng (T-WC-104, T-WC-118)', () => {
  const hostile: ReadonlyArray<readonly [string, unknown]> = [
    ['bigint', 5n],
    ['symbol', Symbol('d')],
    ['null', null],
    ['true', true],
    ['numeric string', '0.5'],
    ['object with a throwing valueOf', { valueOf: () => { throw new Error('boom'); } }],
    ['NaN', NaN],
    ['+Infinity', Infinity],
    ['-Infinity', -Infinity],
    ['-5', -5],
    ['5', 5],
    ['undefined', undefined],
    ['zero', 0],
  ];

  it('never throws, draws 32 numbers, returns a unit vector inside the cone', () => {
    const axis = normalize(v(0.2, 0.5, -0.8));
    for (const [label, value] of hostile) {
      for (const half of [0.1, 4, 90]) {
        const { rng, calls } = scripted([value]);
        let dir: Vec3 = v(0, 0, 0);
        expect(() => {
          dir = sampleSpread(axis, half, rng);
        }, label).not.toThrow();
        expect(calls(), label).toBe(32);
        expect(Math.abs(length(dir) - 1), label).toBeLessThan(1e-12);
        expect(angleDeg(dir, axis), label).toBeLessThanOrEqual(Math.atan(degToRad(half)) * (180 / Math.PI) + 1e-9);
      }
    }
  });

  it('does not coerce a numeric string: the pair is rejected and the centre is used', () => {
    const axis = normalize(v(0.2, 0.5, -0.8));
    const { rng } = scripted(['0.5']);
    expect(angleDeg(sampleSpread(axis, 4, rng), axis)).toBeLessThan(1e-9);
  });
});

describe('scopeSensitivityScale (T-WC-43)', () => {
  it('is 20 / 75 for the default field of view while scoped and 1 otherwise', () => {
    expect(scopeSensitivityScale(true, 75)).toBe(20 / 75);
    expect(scopeSensitivityScale(false, 75)).toBe(1);
  });

  it('gives 1 for every base that is not a finite number above 0, and for a non-boolean scoped', () => {
    for (const bad of [0, -75, NaN, '75', null, undefined, Infinity, 5e-324]) {
      expect(scopeSensitivityScale(true, bad as unknown as number), String(bad)).toBe(1);
    }
    for (const bad of [1, 'true', null, undefined]) {
      expect(scopeSensitivityScale(bad as unknown as boolean, 75)).toBe(1);
    }
  });

  it('scales with the base field of view', () => {
    expect(scopeSensitivityScale(true, 100)).toBe(0.2);
    expect(scopeSensitivityScale(true, 20)).toBe(1);
  });
});
