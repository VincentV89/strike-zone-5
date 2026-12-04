// T-RN-11 (solver against the transcribed formula and the real nearPlaneClears), T-RN-12 (values
// at 16:9 and 32:9), T-RN-13 (unusable input), T-RN-14 (monotonic, floor). The one import of the
// player barrel is test-only (D-RN-17, RQ-RN-3). Status: written, run only under a Bun stand-in.

import { describe, expect, it } from 'vitest';
import { nearPlaneClears } from '../player/index';
import { maxClearNear, nearIsClear, solveNear } from './near-plane';
import { RENDERER_CONFIG } from './renderer-config';

const FLOOR = RENDERER_CONFIG.NEAR_MIN_M;
const PREFERRED = RENDERER_CONFIG.NEAR_PREFERRED_M;

describe('solveNear (BR-RN-26)', () => {
  it('clears the wall test on the whole grid, as the real player function judges it', () => {
    let cases = 0;
    let capped = 0;
    for (let fov = 10; fov <= 120; fov += 1) {
      for (let step = 0; step <= 150; step += 1) {
        const aspect = 0.5 + step * 0.05;
        const near = solveNear(fov, aspect);
        cases += 1;
        expect(near).toBeLessThanOrEqual(PREFERRED);
        expect(near).toBeGreaterThanOrEqual(FLOOR);
        expect(nearIsClear(near, fov, aspect)).toBe(nearPlaneClears(near, fov, aspect));
        if (near > FLOOR + 1e-12) expect(nearPlaneClears(near, fov, aspect)).toBe(true);
        if (near < PREFERRED) capped += 1;
      }
    }
    expect(cases).toBe(111 * 151);
    expect(capped).toBeGreaterThan(0);
    expect(capped).toBeLessThan(cases);
  });

  it('agrees with the real function on both sides of the clearance boundary', () => {
    let clear = 0;
    let unclear = 0;
    for (let fov = 20; fov <= 110; fov += 10) {
      for (const aspect of [0.75, 1.78, 3.56, 8]) {
        const boundary = maxClearNear(fov, aspect);
        for (const near of [boundary * 0.999, boundary * 1.001, boundary * 0.5, boundary * 2]) {
          const mine = nearIsClear(near, fov, aspect);
          expect(mine).toBe(nearPlaneClears(near, fov, aspect));
          if (mine) clear += 1;
          else unclear += 1;
        }
      }
    }
    expect(clear).toBeGreaterThan(0);
    expect(unclear).toBeGreaterThan(0);
  });

  it('gives the preferred near plane at 16:9 and 32:9 for FOV 100 (T-RN-12)', () => {
    expect(solveNear(100, 16 / 9)).toBe(PREFERRED);
    expect(solveNear(100, 32 / 9)).toBe(PREFERRED);
    expect(solveNear(75, 16 / 9)).toBe(PREFERRED);
    expect(solveNear(20, 16 / 9)).toBe(PREFERRED);
  });

  it('shrinks below the preferred value only where the wall test needs it', () => {
    const near = solveNear(120, 12);
    expect(near).toBeLessThan(PREFERRED);
    expect(near).toBeGreaterThan(FLOOR);
    expect(nearIsClear(near, 120, 12)).toBe(true);
    expect(nearIsClear(PREFERRED, 120, 12)).toBe(false);
  });

  it('returns the preferred value for unusable input (T-RN-13)', () => {
    const bad: unknown[] = [Number.NaN, Infinity, -Infinity, 0, -5, '75', null, undefined, {}];
    for (const fov of [...bad, 180, 200]) expect(solveNear(fov, 1.78)).toBe(PREFERRED);
    for (const aspect of bad) expect(solveNear(75, aspect)).toBe(PREFERRED);
  });

  it('is non-increasing in aspect and never below the floor (T-RN-14)', () => {
    for (const fov of [30, 75, 100, 120]) {
      let previous = Infinity;
      for (let step = 0; step <= 400; step += 1) {
        const near = solveNear(fov, 0.5 + step * 0.1);
        expect(near).toBeLessThanOrEqual(previous);
        expect(near).toBeGreaterThanOrEqual(FLOOR);
        previous = near;
      }
    }
  });

  it('reports the floor result as unclear above the solvable aspect', () => {
    const near = solveNear(120, 25);
    expect(near).toBe(FLOOR);
    expect(nearIsClear(near, 120, 25)).toBe(false);
  });
});

describe('nearIsClear is an accept form', () => {
  it('is false for NaN, wrong types and out-of-domain numbers', () => {
    expect(nearIsClear(Number.NaN, 75, 1.78)).toBe(false);
    expect(nearIsClear(0.05, Number.NaN, 1.78)).toBe(false);
    expect(nearIsClear(0.05, 75, Number.NaN)).toBe(false);
    expect(nearIsClear('0.05', 75, 1.78)).toBe(false);
    expect(nearIsClear(0, 75, 1.78)).toBe(false);
    expect(nearIsClear(-1, 75, 1.78)).toBe(false);
    expect(nearIsClear(0.05, 180, 1.78)).toBe(false);
    expect(nearIsClear(0.05, 75, 0)).toBe(false);
    expect(nearIsClear(0.05, 75, 1.78)).toBe(true);
  });
});
