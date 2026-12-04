// Tests for the scalar helpers (T-V3, ST-8, rule BR-U11).

import { describe, expect, it } from 'vitest';
import { InvariantError } from './errors';
import { clamp, degToRad, lerp, radToDeg, wrapAngle } from './scalar';

describe('clamp', () => {
  it('limits a value to [lo, hi]', () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(clamp(0.25, 0, 1)).toBe(0.25);
    expect(clamp(3, 3, 3)).toBe(3);
  });

  it('returns lo for NaN and clamps infinities', () => {
    expect(clamp(Number.NaN, -2, 2)).toBe(-2);
    expect(clamp(Infinity, -2, 2)).toBe(2);
    expect(clamp(-Infinity, -2, 2)).toBe(-2);
  });

  it('throws InvariantError when lo is above hi or a bound is NaN', () => {
    expect(() => clamp(1, 2, 1)).toThrow(InvariantError);
    expect(() => clamp(1, Number.NaN, 1)).toThrow(InvariantError);
    expect(() => clamp(1, 0, Number.NaN)).toThrow(InvariantError);
  });
});

describe('lerp', () => {
  it('interpolates and does not clamp t', () => {
    expect(lerp(0, 10, 0)).toBe(0);
    expect(lerp(0, 10, 1)).toBe(10);
    expect(lerp(0, 10, 0.25)).toBe(2.5);
    expect(lerp(0, 10, 2)).toBe(20);
    expect(lerp(0, 10, -1)).toBe(-10);
  });
});

describe('wrapAngle (ST-8)', () => {
  it('lands in [-pi, pi) for a sweep from -10 pi to 10 pi', () => {
    const steps = 4000;
    for (let i = 0; i <= steps; i += 1) {
      const a = -10 * Math.PI + (20 * Math.PI * i) / steps;
      const w = wrapAngle(a);
      expect(w >= -Math.PI && w < Math.PI).toBe(true);
      // Same direction as the input.
      expect(Math.cos(w)).toBeCloseTo(Math.cos(a), 9);
      expect(Math.sin(w)).toBeCloseTo(Math.sin(a), 9);
    }
  });

  it('keeps an angle that is already in range', () => {
    expect(wrapAngle(0)).toBe(0);
    expect(wrapAngle(1)).toBeCloseTo(1, 12);
    expect(wrapAngle(-1)).toBeCloseTo(-1, 12);
  });

  it('maps both +pi and -pi to -pi (the interval is half open)', () => {
    expect(wrapAngle(Math.PI)).toBe(-Math.PI);
    expect(wrapAngle(-Math.PI)).toBe(-Math.PI);
  });

  it('stays in range for a tiny negative angle', () => {
    for (const a of [-1e-300, -1e-20, -1e-17, -Number.EPSILON]) {
      const w = wrapAngle(a);
      expect(w >= -Math.PI && w < Math.PI).toBe(true);
    }
  });

  it('stays in range for huge finite input', () => {
    for (const a of [1e15, -1e15, 1e300, -1e300, Number.MAX_VALUE, -Number.MAX_VALUE]) {
      const w = wrapAngle(a);
      expect(Number.isFinite(w) && w >= -Math.PI && w < Math.PI).toBe(true);
    }
  });

  it('returns 0 for a non-finite input', () => {
    for (const a of [Number.NaN, Infinity, -Infinity]) expect(wrapAngle(a)).toBe(0);
  });
});

describe('angle conversion', () => {
  it('converts degrees and radians', () => {
    expect(degToRad(180)).toBeCloseTo(Math.PI, 12);
    expect(degToRad(90)).toBeCloseTo(Math.PI / 2, 12);
    expect(radToDeg(Math.PI)).toBeCloseTo(180, 10);
    expect(radToDeg(degToRad(75))).toBeCloseTo(75, 10);
  });
});
