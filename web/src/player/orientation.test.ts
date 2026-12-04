// Angles, directions and the near-plane test (T-PL-4, T-PL-33, T-PL-45, T-PL-107, T-PL-108,
// T-PL-115, T-PL-116, T-PL-125; rules BR-PL-03, BR-PL-08, BR-PL-41, BR-PL-42; decisions SD-PL-11,
// SD-PL-14, SDD-PL-4, SDD-PL-13).

import { describe, expect, it } from 'vitest';
import { createRng, degToRad, length } from '../sim-core/index';
import {
  clampPitch,
  directionFromAngles,
  horizontalBasis,
  nearPlaneClears,
  viewPitch,
  wrapDeg,
  yawFromFacing,
} from './orientation';
import { PLAYER_CONFIG } from './player-config';

const inRange = (x: number): boolean => x >= -180 && x < 180;

// Doubles around a centre by whole units in the last place, built with a typed array (never with
// bit patterns below zero for the centre 0, which is stepped with denormals instead).
function neighbours(centre: number, count: number): number[] {
  const f = new Float64Array(1);
  const b = new BigInt64Array(f.buffer);
  const out: number[] = [centre];
  for (let step = 1; step <= count; step += 1) {
    f[0] = centre;
    b[0] = (b[0] ?? 0n) + BigInt(step);
    out.push(f[0]);
    f[0] = centre;
    b[0] = (b[0] ?? 0n) - BigInt(step);
    out.push(f[0]);
  }
  return out;
}

describe('wrapDeg (T-PL-4, T-PL-108, T-PL-125)', () => {
  it('returns an in-range value bit-identical (200,000 seeded values)', () => {
    const rng = createRng(2024);
    for (let i = 0; i < 200000; i += 1) {
      const x = rng.next() * 360 - 180;
      expect(Object.is(wrapDeg(x), x)).toBe(true);
    }
  });

  it('keeps -180 and wraps 180 to -180, ends of the range included', () => {
    expect(wrapDeg(-180)).toBe(-180);
    expect(wrapDeg(180)).toBe(-180);
    expect(wrapDeg(0)).toBe(0);
    expect(Object.is(wrapDeg(-0), -0)).toBe(true);
    expect(wrapDeg(179.99999999999997)).toBe(179.99999999999997);
  });

  it('lands in [-180, 180) for the neighbours of the ends and of the multiples of 360', () => {
    // Not 0: the bit pattern below +0 is a NaN. Zero is stepped with denormals below.
    const centres = [-180, 180, -540, 540, 360, -360, 1e16, -1e16, 1e300, -1e300];
    for (const centre of centres) {
      for (const x of neighbours(centre, 60)) {
        const wrapped = wrapDeg(x);
        expect(inRange(wrapped), String(x) + ' -> ' + String(wrapped)).toBe(true);
      }
    }
    for (let i = 1; i <= 60; i += 1) {
      const tiny = i * Number.MIN_VALUE;
      expect(inRange(wrapDeg(tiny))).toBe(true);
      expect(inRange(wrapDeg(-tiny))).toBe(true);
    }
  });

  it('wraps by whole turns for ordinary values', () => {
    expect(wrapDeg(540)).toBe(-180);
    expect(wrapDeg(-540)).toBe(-180);
    expect(wrapDeg(190)).toBeCloseTo(-170, 12);
    expect(wrapDeg(-190)).toBeCloseTo(170, 12);
    expect(wrapDeg(725)).toBeCloseTo(5, 12);
  });

  it('gives NaN for NaN and both infinities, so the finite-state gate sees them', () => {
    expect(Number.isNaN(wrapDeg(NaN))).toBe(true);
    expect(Number.isNaN(wrapDeg(Infinity))).toBe(true);
    expect(Number.isNaN(wrapDeg(-Infinity))).toBe(true);
  });

  it('lands in range for 100,000 random magnitudes up to 1e6', () => {
    const rng = createRng(7);
    for (let i = 0; i < 100000; i += 1) {
      expect(inRange(wrapDeg((rng.next() * 2 - 1) * 1e6))).toBe(true);
    }
  });
});

describe('clampPitch and viewPitch (BR-PL-02, BR-PL-63)', () => {
  it('clamps to exactly the limit and keeps NaN as NaN', () => {
    expect(clampPitch(1000)).toBe(89);
    expect(clampPitch(-1000)).toBe(-89);
    expect(clampPitch(12.5)).toBe(12.5);
    expect(Number.isNaN(clampPitch(NaN))).toBe(true);
    expect(clampPitch(Infinity)).toBe(89);
  });

  it('adds the recoil offset and clamps the sum', () => {
    expect(viewPitch(10, 5)).toBe(15);
    expect(viewPitch(88, 5)).toBe(89);
    expect(viewPitch(-89, 0)).toBe(-89);
  });
});

describe('yawFromFacing (T-PL-107; SD-PL-11, AM-NFR-PL-8)', () => {
  it('matches the forward vector of the yaw for unit vectors every 7.5 degrees', () => {
    for (let deg = -180; deg < 180; deg += 7.5) {
      const rad = degToRad(deg);
      const yaw = yawFromFacing(-Math.sin(rad), -Math.cos(rad));
      expect(yaw).toBeCloseTo(deg, 9);
      expect(inRange(yaw)).toBe(true);
    }
  });

  it('gives the documented values for the axes', () => {
    expect(yawFromFacing(1, 0)).toBeCloseTo(-90, 12);
    expect(yawFromFacing(-1, 0)).toBeCloseTo(90, 12);
    expect(yawFromFacing(0, 1)).toBe(-180);
    expect(yawFromFacing(-1e-17, 1)).toBe(-180);
    expect(yawFromFacing(0, -1)).toBe(0);
  });

  it('turns -0 into +0', () => {
    expect(Object.is(yawFromFacing(0, -1), 0)).toBe(true);
    expect(Object.is(yawFromFacing(-0, -1), 0)).toBe(true);
  });

  it('is scale invariant and ignores nothing but the two components it is given', () => {
    expect(yawFromFacing(2, 0)).toBeCloseTo(-90, 12);
    expect(yawFromFacing(1e-5, -1e-5)).toBeCloseTo(yawFromFacing(1, -1), 12);
    expect(Number.isFinite(yawFromFacing(1e300, 1e300))).toBe(true);
    expect(Number.isFinite(yawFromFacing(1e308, -1e308))).toBe(true);
  });

  it('gives yaw 0 for an unusable facing', () => {
    expect(yawFromFacing(0, 0)).toBe(0);
    expect(yawFromFacing(1e-7, 1e-7)).toBe(0);
    expect(yawFromFacing(NaN, 1)).toBe(0);
    expect(yawFromFacing(1, Infinity)).toBe(0);
    expect(yawFromFacing(-Infinity, 1)).toBe(0);
    expect(yawFromFacing('1', 0)).toBe(0);
    expect(yawFromFacing(1, null)).toBe(0);
    expect(yawFromFacing(undefined, undefined)).toBe(0);
    expect(yawFromFacing(true, 1)).toBe(0);
  });
});

describe('horizontalBasis and directionFromAngles (T-PL-45; BR-PL-08)', () => {
  it('yaw 0 faces -Z and the right vector is +X', () => {
    const b = horizontalBasis(0);
    expect([b.forwardX, b.forwardZ, b.rightX, b.rightZ].map((n) => n + 0)).toEqual([0, -1, 1, 0]);
  });

  it('positive yaw turns left: yaw 90 faces -X, yaw -90 faces +X, yaw 180 faces +Z', () => {
    const left = horizontalBasis(90);
    expect(left.forwardX).toBeCloseTo(-1, 12);
    expect(left.forwardZ).toBeCloseTo(0, 12);
    expect(left.rightX).toBeCloseTo(0, 12);
    expect(left.rightZ).toBeCloseTo(-1, 12);
    const right = horizontalBasis(-90);
    expect(right.forwardX).toBeCloseTo(1, 12);
    expect(right.forwardZ).toBeCloseTo(0, 12);
    const back = horizontalBasis(180);
    expect(back.forwardX).toBeCloseTo(0, 12);
    expect(back.forwardZ).toBeCloseTo(1, 12);
  });

  it('builds a unit view direction with pitch positive looking up', () => {
    const flat = directionFromAngles(0, 0);
    expect(flat.x + 0).toBe(0);
    expect(flat.y).toBe(0);
    expect(flat.z).toBe(-1);
    const up = directionFromAngles(0, 89);
    expect(up.y).toBeGreaterThan(0.999);
    for (const yaw of [-180, -135, -90, -45, 0, 30, 90, 179.5]) {
      for (const pitch of [-89, -45, 0, 45, 89]) {
        expect(Math.abs(length(directionFromAngles(yaw, pitch)) - 1)).toBeLessThan(1e-9);
      }
    }
    const diagonal = directionFromAngles(0, 45);
    expect(diagonal.y).toBeCloseTo(Math.SQRT1_2, 12);
    expect(diagonal.z).toBeCloseTo(-Math.SQRT1_2, 12);
  });
});

describe('nearPlaneClears (T-PL-33, T-PL-115, T-PL-116; SDD-PL-13)', () => {
  const near = PLAYER_CONFIG.CAMERA_NEAR_MAX_M;

  it('clears at the configured near plane for the supported FOV and aspect range', () => {
    for (let fov = 60; fov <= 100; fov += 5) {
      for (let tenth = 10; tenth <= 24; tenth += 1) {
        expect(nearPlaneClears(near, fov, tenth / 10), fov + ' ' + tenth).toBe(true);
      }
    }
    for (const aspect of [16 / 9, 21 / 9, PLAYER_CONFIG.CAMERA_MAX_ASPECT]) {
      for (const fov of [60, 75, 100]) expect(nearPlaneClears(near, fov, aspect)).toBe(true);
    }
  });

  it('fails the vertical bound at 0.10 and the horizontal bound on a 32:9 window', () => {
    expect(nearPlaneClears(0.1, 100, 2.4)).toBe(false);
    expect(nearPlaneClears(0.1, 100, 1.78)).toBe(false);
    expect(nearPlaneClears(0.08, 100, 3.556)).toBe(false);
    expect(nearPlaneClears(0.07, 100, 3.556)).toBe(true);
  });

  it('matches the pinned limits: aspect 3.431 at near 0.08 and near 0.0775 at 32:9', () => {
    expect(nearPlaneClears(0.08, 100, 3.43)).toBe(true);
    expect(nearPlaneClears(0.08, 100, 3.44)).toBe(false);
    expect(nearPlaneClears(0.0775, 100, 3.556)).toBe(true);
    expect(nearPlaneClears(0.0776, 100, 3.556)).toBe(false);
  });

  it('fails closed for anything that is not a usable number', () => {
    const bad: unknown[] = [NaN, Infinity, -Infinity, 0, -1, '0.08', null, undefined, true, {}];
    for (const value of bad) {
      expect(nearPlaneClears(value as number, 100, 2), String(value)).toBe(false);
      expect(nearPlaneClears(0.08, value as number, 2), String(value)).toBe(false);
      expect(nearPlaneClears(0.08, 100, value as number), String(value)).toBe(false);
    }
    expect(nearPlaneClears(0.08, 180, 2)).toBe(false);
    expect(nearPlaneClears(0.08, 200, 2)).toBe(false);
    expect(nearPlaneClears(1e308, 100, 2)).toBe(false);
    expect(nearPlaneClears(0.08, 100, 1e308)).toBe(false);
  });
});
