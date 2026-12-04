// Tests of spatial.ts (BR-AU-SPA-01 to 09, T-AU-SPA-1 to 10, T-AU-105, T-AU-106, T-AU-176;
// SD-AU-5, AM-SDD-AU-15).

import { describe, expect, it } from 'vitest';
import type { ListenerPose } from './audio-types';
import { attenuationAt, listenerFrom, panFor, placeCue } from './spatial';

const AT_ORIGIN: ListenerPose = { pos: { x: 0, y: 0, z: 0 }, yawDeg: 0 };
function listener(yawDeg: number): ListenerPose {
  return { pos: { x: 0, y: 0, z: 0 }, yawDeg };
}
function v(x: number, y: number, z: number) {
  return { x, y, z };
}

describe('listenerFrom (BR-AU-SPA-01)', () => {
  it('reads eye and yawDeg of view.player', () => {
    const view = { player: { eye: { x: 1, y: 1.65, z: -2 }, yawDeg: 30, extra: 1 } };
    expect(listenerFrom(view)).toEqual({ pos: { x: 1, y: 1.65, z: -2 }, yawDeg: 30 });
  });

  it('is null when anything is missing or not finite (T-AU-SPA-1)', () => {
    const bad = [
      null,
      {},
      { player: null },
      { player: { eye: { x: 0, y: 0, z: 0 } } },
      { player: { yawDeg: 0 } },
      { player: { eye: { x: NaN, y: 0, z: 0 }, yawDeg: 0 } },
      { player: { eye: { x: 0, y: 0, z: 0 }, yawDeg: Infinity } },
      { player: { eye: { x: 0, y: 0, z: 0 }, yawDeg: '0' } },
    ];
    for (const view of bad) expect(listenerFrom(view)).toBeNull();
  });

  it('never throws for a hostile view', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const thrower = {
      get player(): unknown {
        throw new Error('no');
      },
    };
    expect(listenerFrom(proxy)).toBeNull();
    expect(listenerFrom(thrower)).toBeNull();
  });
});

describe('pan (BR-AU-SPA-02, 03, 09)', () => {
  it('matches the functional-design table at yaw 0, 90, 180 and -90 (T-AU-SPA-2, 3)', () => {
    const cases: [number, [number, number], number][] = [
      [0, [10, 0], 1],
      [0, [-10, 0], -1],
      [0, [0, -10], 0],
      [0, [0, 10], 0],
      [90, [10, 0], 0],
      [90, [0, -10], 1],
      [90, [0, 10], -1],
      [180, [10, 0], -1],
      [180, [-10, 0], 1],
      [-90, [0, -10], -1],
      [-90, [0, 10], 1],
    ];
    for (const [yaw, [dx, dz], expected] of cases) {
      expect(panFor(listener(yaw), dx, dz)).toBeCloseTo(expected, 9);
    }
  });

  it('a source nearer than 0.5 m horizontally gives pan 0 (T-AU-SPA-4)', () => {
    expect(panFor(AT_ORIGIN, 0.3, 0)).toBe(0);
    expect(panFor(AT_ORIGIN, 0.49, 0)).toBe(0);
    expect(panFor(AT_ORIGIN, 0.5, 0)).toBe(1);
  });

  it('is finite, within [-1, 1] and never -0 for hostile numbers (T-AU-105)', () => {
    for (const [dx, dz] of [[NaN, 1], [1, NaN], [Infinity, 0], [0, -Infinity], [1e300, 1e300], [-0, -0]]) {
      const pan = panFor(listener(33), dx as number, dz as number);
      expect(Number.isFinite(pan)).toBe(true);
      expect(Math.abs(pan)).toBeLessThanOrEqual(1);
      expect(Object.is(pan, -0)).toBe(false);
    }
  });

  it('a vertical offset changes distance only, never pan (BR-AU-SPA-09)', () => {
    const near = placeCue(AT_ORIGIN, v(5, 0, 0));
    const above = placeCue(AT_ORIGIN, v(5, 12, 0));
    expect(above.pan).toBe(near.pan);
    expect(above.gain).toBeLessThan(near.gain);
  });
});

describe('attenuation (BR-AU-SPA-04, T-AU-106)', () => {
  it('equals the functional-design table', () => {
    const table: [number, number][] = [
      [0, 1],
      [2, 1],
      [10, 0.7432],
      [20, 0.4756],
      [35, 0.1858],
      [50, 0.0297],
      [59.99, 0],
    ];
    for (const [d, g] of table) expect(attenuationAt(d)).toBeCloseTo(g, 3);
    expect(attenuationAt(60)).toBe(0);
    expect(attenuationAt(100)).toBe(0);
  });

  it('crosses 0.01 at 54.2 m (the design says about 54.21)', () => {
    expect(attenuationAt(54.19)).toBeGreaterThan(0.01);
    expect(attenuationAt(54.21)).toBeLessThan(0.01);
  });

  it('non-finite distances give 0 and the curve never rises (T-AU-176)', () => {
    for (const d of [NaN, Infinity, -NaN]) expect(attenuationAt(d)).toBe(0);
    let last = 2;
    for (let i = 0; i <= 120; i++) {
      const g = attenuationAt(i);
      expect(g).toBeLessThanOrEqual(last);
      last = g;
    }
    for (let d = 60; d <= 200; d += 0.5) expect(attenuationAt(d)).toBe(0);
  });
});

describe('placeCue (BR-AU-SPA-04, 08; T-AU-105, T-AU-176)', () => {
  it('is audible inside 54 m and silent below gain 0.01', () => {
    expect(placeCue(AT_ORIGIN, v(0, 0, -10)).gain).toBeCloseTo(0.7432, 3);
    expect(placeCue(AT_ORIGIN, v(0, 0, -54.5)).gain).toBe(0);
    expect(placeCue(AT_ORIGIN, v(0, 0, -54)).gain).toBeGreaterThan(0.01);
  });

  it('nothing is audible at or above 60 m on any component or in 3-D (the cube corner is 102 m)', () => {
    const silent: [number, number, number][] = [
      [59.99, 59.99, 59.99],
      [59, 59, 59],
      [59, 0, 59],
      [40, 40, 40],
      [60, 0, 0],
      [0, 61, 0],
      [0, 0, 80],
      [100, 0, 0],
    ];
    for (const [x, y, z] of silent) expect(placeCue(AT_ORIGIN, v(x, y, z)).gain).toBe(0);
  });

  it('hostile coordinates give gain 0 and a safe pan (T-AU-105)', () => {
    const hostile = [59.99, 60, 1e154, 1e155, 1e308, -1e308, Infinity, NaN];
    for (const x of hostile) {
      const placed = placeCue(AT_ORIGIN, v(x, 0, 0));
      if (x === 59.99) expect(placed.gain).toBe(0);
      expect(Number.isFinite(placed.pan)).toBe(true);
      expect(Object.is(placed.pan, -0)).toBe(false);
    }
    const nanListener: ListenerPose = { pos: { x: NaN, y: 0, z: 0 }, yawDeg: 0 };
    expect(placeCue(nanListener, v(1, 0, 0)).gain).toBe(0);
  });

  it('pan and gain of a normal cue follow the pan table', () => {
    const placed = placeCue(AT_ORIGIN, v(10, 0, 0));
    expect(placed.pan).toBe(1);
    expect(placed.gain).toBeCloseTo(0.7432, 3);
    expect(Object.isFrozen(placed)).toBe(true);
  });
});
