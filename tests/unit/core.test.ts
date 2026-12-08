import { describe, expect, it, vi } from 'vitest';
import {
  anglesFromDirection,
  angleBetween,
  approach,
  approachAngle,
  clamp,
  directionFromAngles,
  distance,
  normalize,
  wrapAngle,
  yawTowards,
} from '../../src/core/math';
import { Rng } from '../../src/core/rng';
import { EventBus } from '../../src/core/events';

describe('math', () => {
  it('yaw 0 looks down -Z and yaw -90° looks down +X', () => {
    const f = directionFromAngles(0, 0);
    expect(f.z).toBeCloseTo(-1);
    const r = directionFromAngles(-Math.PI / 2, 0);
    expect(r.x).toBeCloseTo(1);
  });

  it('round-trips angles and directions', () => {
    const d = directionFromAngles(0.7, -0.3);
    const a = anglesFromDirection(d);
    expect(a.yaw).toBeCloseTo(0.7);
    expect(a.pitch).toBeCloseTo(-0.3);
    expect(yawTowards({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -5 })).toBeCloseTo(0);
  });

  it('wraps and approaches angles the short way', () => {
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(approachAngle(3, -3, 0.1)).toBeCloseTo(3.1);
    expect(approach(0, 10, 3)).toBe(3);
    expect(approach(10, 0, 3)).toBe(7);
    expect(clamp(5, 0, 2)).toBe(2);
  });

  it('handles degenerate vectors', () => {
    expect(normalize({ x: 0, y: 0, z: 0 })).toEqual({ x: 0, y: 0, z: 0 });
    expect(angleBetween({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })).toBe(0);
    expect(distance({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 0 })).toBe(5);
  });
});

describe('Rng', () => {
  it('is deterministic per seed', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    expect([a.next(), a.next(), a.next()]).toEqual([b.next(), b.next(), b.next()]);
  });

  it('produces values in range and a roughly normal gaussian', () => {
    const r = new Rng(7);
    let sum = 0;
    let sq = 0;
    for (let i = 0; i < 5000; i++) {
      const v = r.range(2, 3);
      expect(v).toBeGreaterThanOrEqual(2);
      expect(v).toBeLessThan(3);
      const g = r.gaussian();
      sum += g;
      sq += g * g;
    }
    expect(Math.abs(sum / 5000)).toBeLessThan(0.06);
    expect(Math.sqrt(sq / 5000)).toBeGreaterThan(0.93);
    expect(Math.sqrt(sq / 5000)).toBeLessThan(1.07);
  });

  it('rejects picking from an empty list', () => {
    expect(() => new Rng(1).pick([])).toThrow();
  });
});

describe('EventBus', () => {
  it('delivers, unsubscribes and isolates failing listeners', () => {
    const bus = new EventBus<{ ping: number }>();
    const seen: number[] = [];
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    bus.on('ping', () => {
      throw new Error('boom');
    });
    const off = bus.on('ping', (n) => seen.push(n));
    bus.emit('ping', 1);
    off();
    bus.emit('ping', 2);
    expect(seen).toEqual([1]);
    expect(errorSpy).toHaveBeenCalledTimes(2);
    errorSpy.mockRestore();
  });
});
