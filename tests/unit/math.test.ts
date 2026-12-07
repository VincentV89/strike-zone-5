import { describe, expect, it } from 'vitest';
import {
  approachAngle,
  composeMat4,
  directionFromYawPitch,
  fpsViewMat4,
  fpsWorldMat4,
  invertMat4,
  mat4,
  multiplyMat4,
  pitchTowards,
  transformPointMat4,
  vec3,
  wrapAngle,
  yawTowards,
} from '../../src/core/math';
import { Rng } from '../../src/core/rng';
import { EventBus } from '../../src/core/events';

describe('math', () => {
  it('yaw 0 looks down -Z and positive pitch looks up', () => {
    const d = directionFromYawPitch(vec3(), 0, 0);
    expect(d.x).toBeCloseTo(0);
    expect(d.z).toBeCloseTo(-1);
    const up = directionFromYawPitch(vec3(), 0, Math.PI / 4);
    expect(up.y).toBeGreaterThan(0.7);
  });

  it('yawTowards / pitchTowards invert directionFromYawPitch', () => {
    const from = vec3(1, 2, 3);
    for (const [yaw, pitch] of [
      [0.3, 0.1],
      [-2.5, -0.4],
      [3, 0.7],
    ] as const) {
      const d = directionFromYawPitch(vec3(), yaw, pitch);
      const to = vec3(from.x + d.x * 10, from.y + d.y * 10, from.z + d.z * 10);
      expect(wrapAngle(yawTowards(from, to) - yaw)).toBeCloseTo(0, 5);
      expect(pitchTowards(from, to)).toBeCloseTo(pitch, 5);
    }
  });

  it('wrapAngle keeps angles in (-PI, PI]', () => {
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(0.5)).toBeCloseTo(0.5);
  });

  it('approachAngle takes the shortest arc and never overshoots', () => {
    expect(approachAngle(3, -3, 0.1)).toBeCloseTo(wrapAngle(3.1));
    expect(approachAngle(0, 0.05, 0.1)).toBeCloseTo(0.05);
  });

  it('fps view matrix is the inverse of the camera world matrix', () => {
    const pos = vec3(4, 1.6, -7);
    const view = fpsViewMat4(mat4(), pos, 0.8, -0.3);
    const world = fpsWorldMat4(mat4(), pos, 0.8, -0.3);
    const product = multiplyMat4(mat4(), view, world);
    for (let i = 0; i < 16; i++) expect(product[i]).toBeCloseTo(i % 5 === 0 ? 1 : 0, 5);
  });

  it('camera forward in view space is -Z', () => {
    const pos = vec3(0, 0, 0);
    const yaw = 1.1;
    const pitch = 0.2;
    const view = fpsViewMat4(mat4(), pos, yaw, pitch);
    const d = directionFromYawPitch(vec3(), yaw, pitch);
    const p = transformPointMat4(vec3(), view, d);
    expect(p.x).toBeCloseTo(0, 5);
    expect(p.y).toBeCloseTo(0, 5);
    expect(p.z).toBeCloseTo(-1, 5);
  });

  it('composeMat4 local -Z axis follows directionFromYawPitch', () => {
    const m = composeMat4(mat4(), 0, 0, 0, 0.7, 0.4, 0, 1, 1, 1);
    const p = transformPointMat4(vec3(), m, vec3(0, 0, -1));
    const d = directionFromYawPitch(vec3(), 0.7, 0.4);
    expect(p.x).toBeCloseTo(d.x, 5);
    expect(p.y).toBeCloseTo(d.y, 5);
    expect(p.z).toBeCloseTo(d.z, 5);
  });

  it('invertMat4 returns null for singular matrices', () => {
    expect(invertMat4(mat4(), new Float32Array(16))).toBeNull();
  });
});

describe('Rng', () => {
  it('is deterministic for a seed and produces values in [0,1)', () => {
    const a = new Rng(123);
    const b = new Rng(123);
    for (let i = 0; i < 100; i++) {
      const v = a.next();
      expect(v).toBe(b.next());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('pick throws on empty arrays', () => {
    expect(() => new Rng(1).pick([])).toThrow();
  });

  it('int stays within bounds', () => {
    const r = new Rng(5);
    for (let i = 0; i < 200; i++) {
      const v = r.int(2, 7);
      expect(v).toBeGreaterThanOrEqual(2);
      expect(v).toBeLessThan(7);
    }
  });
});

describe('EventBus', () => {
  it('delivers payloads and supports unsubscribe', () => {
    const bus = new EventBus<{ ping: number }>();
    const got: number[] = [];
    const off = bus.on('ping', (n) => got.push(n));
    bus.emit('ping', 1);
    off();
    bus.emit('ping', 2);
    expect(got).toEqual([1]);
  });

  it('isolates listener failures', () => {
    const bus = new EventBus<{ ping: number }>();
    const got: number[] = [];
    const originalError = console.error;
    console.error = () => undefined;
    bus.on('ping', () => {
      throw new Error('boom');
    });
    bus.on('ping', (n) => got.push(n));
    bus.emit('ping', 7);
    console.error = originalError;
    expect(got).toEqual([7]);
  });
});
