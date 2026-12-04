// Tests for the geometry factories and predicates (T-V2, rules BR-U4 to BR-U7).

import { describe, expect, it } from 'vitest';
import { InvariantError } from './errors';
import {
  aabb,
  aabbCenter,
  aabbContainsPoint,
  aabbFromCenter,
  aabbOverlaps,
  aabbSize,
  capsule,
  ray,
  rayAt,
} from './geometry';
import { ZERO, length, vec3 } from './vec3';

const unitBox = () => aabb(vec3(0, 0, 0), vec3(1, 1, 1));

describe('aabb', () => {
  it('builds a box and copies its corners', () => {
    const min = vec3(0, 0, 0);
    const box = aabb(min, vec3(2, 3, 4));
    expect(box).toEqual({ min: { x: 0, y: 0, z: 0 }, max: { x: 2, y: 3, z: 4 } });
    expect(box.min).not.toBe(min);
  });

  it('accepts a flat box (min equals max on an axis)', () => {
    expect(() => aabb(vec3(0, 0, 0), vec3(1, 0, 1))).not.toThrow();
  });

  it('throws InvariantError when min is above max on any axis or a value is NaN', () => {
    expect(() => aabb(vec3(1, 0, 0), vec3(0, 1, 1))).toThrow(InvariantError);
    expect(() => aabb(vec3(0, 1, 0), vec3(1, 0, 1))).toThrow(InvariantError);
    expect(() => aabb(vec3(0, 0, 1), vec3(1, 1, 0))).toThrow(InvariantError);
    expect(() => aabb(vec3(Number.NaN, 0, 0), vec3(1, 1, 1))).toThrow(InvariantError);
    expect(() => aabb(vec3(0, 0, 0), vec3(1, Number.NaN, 1))).toThrow(InvariantError);
  });

  it('builds from a centre and half extents, center and size round-trip', () => {
    const box = aabbFromCenter(vec3(10, 5, -2), vec3(1, 2, 3));
    expect(box.min).toEqual({ x: 9, y: 3, z: -5 });
    expect(box.max).toEqual({ x: 11, y: 7, z: 1 });
    expect(aabbCenter(box)).toEqual({ x: 10, y: 5, z: -2 });
    expect(aabbSize(box)).toEqual({ x: 2, y: 4, z: 6 });
  });

  it('rejects a negative or NaN half extent', () => {
    expect(() => aabbFromCenter(ZERO, vec3(-1, 1, 1))).toThrow(InvariantError);
    expect(() => aabbFromCenter(ZERO, vec3(1, Number.NaN, 1))).toThrow(InvariantError);
    expect(() => aabbFromCenter(ZERO, vec3(0, 0, 0))).not.toThrow();
  });
});

describe('aabbOverlaps is strict', () => {
  it('boxes that only touch on a face do not overlap', () => {
    const floor = aabb(vec3(-5, -1, -5), vec3(5, 0, 5));
    const standing = aabb(vec3(-0.35, 0, -0.35), vec3(0.35, 1.8, 0.35));
    expect(aabbOverlaps(floor, standing)).toBe(false);
    expect(aabbOverlaps(standing, floor)).toBe(false);
  });

  it('boxes that share volume overlap, and overlap is symmetric', () => {
    const a = unitBox();
    const b = aabb(vec3(0.5, 0.5, 0.5), vec3(1.5, 1.5, 1.5));
    expect(aabbOverlaps(a, b)).toBe(true);
    expect(aabbOverlaps(b, a)).toBe(true);
  });

  it('separated boxes do not overlap on any axis', () => {
    const a = unitBox();
    expect(aabbOverlaps(a, aabb(vec3(2, 0, 0), vec3(3, 1, 1)))).toBe(false);
    expect(aabbOverlaps(a, aabb(vec3(0, 2, 0), vec3(1, 3, 1)))).toBe(false);
    expect(aabbOverlaps(a, aabb(vec3(0, 0, 2), vec3(1, 1, 3)))).toBe(false);
  });
});

describe('aabbContainsPoint is inclusive', () => {
  it('contains interior, face, edge and corner points', () => {
    const box = unitBox();
    for (const p of [vec3(0.5, 0.5, 0.5), vec3(0, 0.5, 0.5), vec3(1, 1, 0.5), vec3(1, 1, 1)]) {
      expect(aabbContainsPoint(box, p)).toBe(true);
    }
  });

  it('excludes points outside on each axis', () => {
    const box = unitBox();
    for (const p of [vec3(-0.001, 0.5, 0.5), vec3(0.5, 1.001, 0.5), vec3(0.5, 0.5, 2)]) {
      expect(aabbContainsPoint(box, p)).toBe(false);
    }
  });
});

describe('capsule', () => {
  it('accepts the player capsule and a sphere-like capsule', () => {
    expect(capsule(0.35, 1.8)).toEqual({ radius: 0.35, height: 1.8 });
    expect(capsule(0.5, 1)).toEqual({ radius: 0.5, height: 1 });
  });

  it('throws InvariantError for a bad radius or a height below 2 * radius', () => {
    expect(() => capsule(0, 1)).toThrow(InvariantError);
    expect(() => capsule(-0.1, 1)).toThrow(InvariantError);
    expect(() => capsule(Number.NaN, 1)).toThrow(InvariantError);
    expect(() => capsule(Infinity, Infinity)).toThrow(InvariantError);
    expect(() => capsule(0.35, 0.5)).toThrow(InvariantError);
    expect(() => capsule(0.35, Number.NaN)).toThrow(InvariantError);
    expect(() => capsule(0.35, Infinity)).toThrow(InvariantError);
  });
});

describe('ray', () => {
  it('normalises the direction and copies the origin', () => {
    const origin = vec3(1, 2, 3);
    const r = ray(origin, vec3(0, 0, 10));
    expect(r.dir).toEqual({ x: 0, y: 0, z: 1 });
    expect(length(r.dir)).toBeCloseTo(1, 12);
    expect(r.origin).toEqual(origin);
    expect(r.origin).not.toBe(origin);
  });

  it('rayAt moves along the direction', () => {
    const r = ray(vec3(1, 0, 0), vec3(0, 2, 0));
    expect(rayAt(r, 0)).toEqual({ x: 1, y: 0, z: 0 });
    expect(rayAt(r, 5)).toEqual({ x: 1, y: 5, z: 0 });
    expect(rayAt(r, -2)).toEqual({ x: 1, y: -2, z: 0 });
  });

  it('throws InvariantError for a zero, NaN, infinite or overflowing direction', () => {
    for (const dir of [ZERO, vec3(Number.NaN, 0, 0), vec3(Infinity, 0, 0), vec3(1e200, 1e200, 0)]) {
      expect(() => ray(vec3(0, 0, 0), dir)).toThrow(InvariantError);
    }
  });
});
