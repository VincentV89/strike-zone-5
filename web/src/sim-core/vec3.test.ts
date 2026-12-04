// Tests for the vector helpers (T-V1, rules BR-U1, BR-U3, BR-U8, SEC-SC-05).

import { describe, expect, it } from 'vitest';
import {
  UP,
  ZERO,
  add,
  cross,
  distance,
  distanceSq,
  dot,
  length,
  lengthSq,
  lerpVec3,
  normalize,
  scale,
  sub,
  vec3,
  vec3Equals,
} from './vec3';
import type { Vec3 } from './vec3';

const X: Vec3 = Object.freeze({ x: 1, y: 0, z: 0 });
const Y: Vec3 = Object.freeze({ x: 0, y: 1, z: 0 });
const Z: Vec3 = Object.freeze({ x: 0, y: 0, z: 1 });

describe('constants', () => {
  it('ZERO and UP are frozen and y is up', () => {
    expect(Object.isFrozen(ZERO)).toBe(true);
    expect(Object.isFrozen(UP)).toBe(true);
    expect(ZERO).toEqual({ x: 0, y: 0, z: 0 });
    expect(UP).toEqual({ x: 0, y: 1, z: 0 });
  });
});

describe('arithmetic', () => {
  it('builds, adds, subtracts and scales', () => {
    const a = vec3(1, 2, 3);
    const b = vec3(4, 5, 6);
    expect(a).toEqual({ x: 1, y: 2, z: 3 });
    expect(add(a, b)).toEqual({ x: 5, y: 7, z: 9 });
    expect(sub(b, a)).toEqual({ x: 3, y: 3, z: 3 });
    expect(scale(a, 2)).toEqual({ x: 2, y: 4, z: 6 });
  });

  it('computes dot, length and distance', () => {
    expect(dot(vec3(1, 2, 3), vec3(4, 5, 6))).toBe(32);
    expect(dot(X, Y)).toBe(0);
    expect(lengthSq(vec3(3, 4, 0))).toBe(25);
    expect(length(vec3(3, 4, 0))).toBe(5);
    expect(distanceSq(vec3(1, 1, 1), vec3(4, 5, 1))).toBe(25);
    expect(distance(vec3(1, 1, 1), vec3(4, 5, 1))).toBe(5);
  });

  it('uses the right-handed cross product', () => {
    expect(cross(X, Y)).toEqual(Z);
    expect(cross(Y, Z)).toEqual(X);
    expect(cross(Z, X)).toEqual(Y);
    expect(cross(Y, X)).toEqual({ x: 0, y: 0, z: -1 });
  });

  it('interpolates without clamping t', () => {
    expect(lerpVec3(vec3(0, 0, 0), vec3(10, 20, 30), 0.5)).toEqual({ x: 5, y: 10, z: 15 });
    expect(lerpVec3(vec3(0, 0, 0), vec3(10, 0, 0), 2)).toEqual({ x: 20, y: 0, z: 0 });
  });

  it('compares with a tolerance', () => {
    expect(vec3Equals(vec3(1, 2, 3), vec3(1, 2, 3))).toBe(true);
    expect(vec3Equals(vec3(1, 2, 3), vec3(1 + 1e-10, 2, 3))).toBe(true);
    expect(vec3Equals(vec3(1, 2, 3), vec3(1 + 1e-6, 2, 3))).toBe(false);
    expect(vec3Equals(vec3(1, 2, 3), vec3(1 + 1e-6, 2, 3), 1e-5)).toBe(true);
  });
});

describe('normalize (rule BR-U8)', () => {
  it('returns a unit vector in the same direction', () => {
    const n = normalize(vec3(0, 3, 4));
    expect(n.x).toBe(0);
    expect(n.y).toBeCloseTo(0.6, 12);
    expect(n.z).toBeCloseTo(0.8, 12);
    expect(length(n)).toBeCloseTo(1, 12);
  });

  it('returns a zero vector for ZERO, NaN, infinite, overflowing and tiny input', () => {
    for (const v of [
      ZERO,
      vec3(Number.NaN, 1, 1),
      vec3(Infinity, 0, 0),
      vec3(1e200, 1e200, 1e200),
      vec3(1e-13, 0, 0),
    ]) {
      expect(normalize(v)).toEqual({ x: 0, y: 0, z: 0 });
    }
  });

  it('never returns the frozen constant, so the result can be a plain mutable-by-type value', () => {
    expect(normalize(ZERO)).not.toBe(ZERO);
    expect(Object.isFrozen(normalize(ZERO))).toBe(false);
  });
});

describe('immutability (D-9)', () => {
  it('no helper changes a frozen argument and no result aliases an input or a constant', () => {
    const a: Vec3 = Object.freeze({ x: 1, y: 2, z: 3 });
    const b: Vec3 = Object.freeze({ x: -4, y: 5, z: 0.5 });
    const results: Vec3[] = [
      add(a, b),
      sub(a, b),
      scale(a, 3),
      cross(a, b),
      normalize(a),
      normalize(ZERO),
      lerpVec3(a, b, 0.3),
      vec3(1, 2, 3),
    ];
    for (const r of results) {
      for (const source of [a, b, ZERO, UP]) expect(r).not.toBe(source);
    }
    expect(a).toEqual({ x: 1, y: 2, z: 3 });
    expect(b).toEqual({ x: -4, y: 5, z: 0.5 });
  });

  it('an emitted vector value is unchanged after the helpers produce new vectors', () => {
    const pos = vec3(1, 2, 3);
    const event = { type: 'Footstep', tick: 1, entityId: 'bot:1', pos };
    add(pos, vec3(1, 1, 1));
    scale(pos, 10);
    normalize(pos);
    expect(event.pos).toBe(pos);
    expect(pos).toEqual({ x: 1, y: 2, z: 3 });
  });
});
