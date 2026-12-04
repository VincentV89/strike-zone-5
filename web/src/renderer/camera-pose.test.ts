// T-RN-22 to T-RN-31 (pose interpolation, snaps, FOV, hostile input), T-RN-128 (exact endpoints).
// Views are plain literals typed as unknown on purpose: the renderer reads them through readProp.
// Status: written, run only under a Bun stand-in.

import { describe, expect, it } from 'vitest';
import { createRng } from '../sim-core/index';
import {
  computeCameraPose,
  forwardFromAngles,
  isUsableFrame,
  lerpVec3,
  sanitiseAlpha,
  shortestArcDeg,
} from './camera-pose';
import { RENDERER_CONFIG } from './renderer-config';

interface ViewInit {
  tick?: number;
  mapId?: string;
  eye?: { x: number; y: number; z: number };
  yaw?: number;
  pitch?: number;
  fov?: number;
}

function view(init: ViewInit = {}): unknown {
  return {
    tick: init.tick ?? 10,
    mapId: init.mapId ?? 'desert-compound',
    player: {
      eye: init.eye ?? { x: 0, y: 1.65, z: 0 },
      yawDeg: init.yaw ?? 0,
      pitchDeg: init.pitch ?? 0,
      fovDeg: init.fov ?? 75,
    },
  };
}

const BASE_FOV = 75;
const ASPECT = 16 / 9;
const FAR = 100;
const pose = (prev: unknown, curr: unknown, alpha: unknown) =>
  computeCameraPose(prev, curr, alpha, BASE_FOV, ASPECT, FAR);

describe('sanitiseAlpha (BR-RN-24)', () => {
  it('maps non-numbers and non-finite values to 1 and clamps the rest', () => {
    for (const bad of [Number.NaN, Infinity, -Infinity, '0.5', null, undefined, {}, 1n]) {
      expect(sanitiseAlpha(bad)).toBe(1);
    }
    expect(sanitiseAlpha(-3)).toBe(0);
    expect(sanitiseAlpha(0)).toBe(0);
    expect(sanitiseAlpha(0.25)).toBe(0.25);
    expect(sanitiseAlpha(1)).toBe(1);
    expect(sanitiseAlpha(9)).toBe(1);
  });
});

describe('shortestArcDeg (BR-RN-20)', () => {
  it('goes through 180 and never through 0', () => {
    expect(shortestArcDeg(179, -179, 0.5)).toBe(180);
    expect(shortestArcDeg(-179, 179, 0.5)).toBe(-180);
    expect(shortestArcDeg(10, 20, 0.25)).toBe(12.5);
  });

  it('sends an exact 180 degree difference in the negative direction', () => {
    expect(shortestArcDeg(0, 180, 0.5)).toBe(-90);
    expect(shortestArcDeg(0, -180, 0.5)).toBe(-90);
  });

  it('returns the start at t = 0 and the end modulo 360 at t = 1', () => {
    expect(shortestArcDeg(33, -150, 0)).toBe(33);
    for (const [from, to] of [[179, -179], [-170, 170], [0, 90], [350, 10], [-720, 725]] as const) {
      const end = shortestArcDeg(from, to, 1);
      const delta = (((end - to) % 360) + 360) % 360;
      expect(Math.min(delta, 360 - delta)).toBeLessThan(1e-9);
    }
  });

  it('is total', () => {
    expect(shortestArcDeg(Number.NaN, 30, 0.5)).toBe(30);
    expect(shortestArcDeg(20, Number.NaN, 0.5)).toBe(20);
    expect(shortestArcDeg(Number.NaN, Number.NaN, 0.5)).toBe(0);
    expect(shortestArcDeg(10, 20, Number.NaN)).toBeCloseTo(shortestArcDeg(10, 20, 1), 12);
  });
});

describe('lerpVec3 (T-RN-128, AM-SDD-RN-2)', () => {
  it('returns each endpoint exactly across wide magnitudes', () => {
    const rng = createRng(20260);
    let cases = 0;
    for (let exponent = -10; exponent <= 20; exponent += 1) {
      for (let k = 0; k < 40; k += 1) {
        const a = (rng.next() - 0.5) * 10 ** exponent;
        const b = (rng.next() - 0.5) * 10 ** (exponent + (k % 5) - 2);
        const start = lerpVec3({ x: a, y: b, z: a }, { x: b, y: a, z: b }, 0);
        const end = lerpVec3({ x: a, y: b, z: a }, { x: b, y: a, z: b }, 1);
        expect(start).toEqual({ x: a, y: b, z: a });
        expect(end).toEqual({ x: b, y: a, z: b });
        cases += 1;
      }
    }
    expect(cases).toBe(31 * 40);
    expect(lerpVec3({ x: 1e16, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 1).x).toBe(1);
  });

  it('stays inside the interval for random t', () => {
    const rng = createRng(77);
    for (let i = 0; i < 2000; i += 1) {
      const a = (rng.next() - 0.5) * 1e6;
      const b = (rng.next() - 0.5) * 1e6;
      const t = rng.next();
      const x = lerpVec3({ x: a, y: 0, z: 0 }, { x: b, y: 0, z: 0 }, t).x;
      const tolerance = 8 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b));
      expect(x).toBeGreaterThanOrEqual(Math.min(a, b) - tolerance);
      expect(x).toBeLessThanOrEqual(Math.max(a, b) + tolerance);
    }
  });

  it('repairs a non-finite component from the other operand and is frozen', () => {
    const out = lerpVec3({ x: Number.NaN, y: 2, z: 3 }, { x: 5, y: Infinity, z: 7 }, 0.5);
    expect(out).toEqual({ x: 5, y: 2, z: 5 });
    expect(Object.isFrozen(out)).toBe(true);
    expect(lerpVec3({ x: 1, y: 1, z: 1 }, { x: 3, y: 3, z: 3 }, 0.5)).toEqual({ x: 2, y: 2, z: 2 });
  });
});

describe('forwardFromAngles (BR-RN-23)', () => {
  it('follows the committed player convention', () => {
    const near = (a: number, b: number): void => expect(Math.abs(a - b)).toBeLessThan(1e-12);
    const f0 = forwardFromAngles(0, 0);
    near(f0.x, 0);
    near(f0.y, 0);
    near(f0.z, -1);
    const left = forwardFromAngles(90, 0);
    near(left.x, -1);
    near(left.z, 0);
    const back = forwardFromAngles(180, 0);
    near(back.z, 1);
    const up = forwardFromAngles(0, 90);
    near(up.y, 1);
    const down = forwardFromAngles(0, -30);
    near(down.y, -0.5);
  });

  it('gives unit length over a grid and tolerates unusable angles', () => {
    for (let yaw = -360; yaw <= 360; yaw += 15) {
      for (let pitch = -89; pitch <= 89; pitch += 11) {
        const f = forwardFromAngles(yaw, pitch);
        expect(Math.abs(Math.hypot(f.x, f.y, f.z) - 1)).toBeLessThan(1e-12);
      }
    }
    expect(forwardFromAngles(Number.NaN, 'x')).toEqual({ x: -0, y: 0, z: -1 });
  });
});

describe('isUsableFrame', () => {
  it('accepts a frame with a player object, a safe-integer tick and a string map id', () => {
    expect(isUsableFrame(view())).toBe(true);
    expect(isUsableFrame(view({ tick: 0 }))).toBe(true);
  });

  it('rejects everything else', () => {
    const bad: unknown[] = [
      null,
      undefined,
      5,
      'view',
      {},
      { tick: -1, mapId: 'm', player: {} },
      { tick: 1.5, mapId: 'm', player: {} },
      { tick: Number.NaN, mapId: 'm', player: {} },
      { tick: 2 ** 53, mapId: 'm', player: {} },
      { tick: 1, mapId: 5, player: {} },
      { tick: 1, mapId: 'm' },
      { tick: 1, mapId: 'm', player: null },
      { tick: 1, mapId: 'm', player: 7 },
    ];
    for (const value of bad) expect(isUsableFrame(value)).toBe(false);
  });
});

describe('computeCameraPose (T-RN-22 to T-RN-31)', () => {
  it('returns prev values at t = 0 and curr values at t = 1', () => {
    const prev = view({ tick: 5, eye: { x: 0, y: 1, z: 0 }, yaw: 10, pitch: -20 });
    const curr = view({ tick: 6, eye: { x: 0.1, y: 1.1, z: 0.1 }, yaw: 20, pitch: 20 });
    const start = pose(prev, curr, 0);
    const end = pose(prev, curr, 1);
    expect(start?.eye).toEqual({ x: 0, y: 1, z: 0 });
    expect(start?.yawDeg).toBe(10);
    expect(start?.pitchDeg).toBe(-20);
    expect(end?.eye).toEqual({ x: 0.1, y: 1.1, z: 0.1 });
    expect(end?.yawDeg).toBe(20);
    expect(end?.pitchDeg).toBe(20);
    const mid = pose(prev, curr, 0.5);
    expect(mid?.eye.x).toBeCloseTo(0.05, 12);
    expect(mid?.yawDeg).toBeCloseTo(15, 12);
    expect(mid?.pitchDeg).toBeCloseTo(0, 12);
  });

  it('interpolates yaw over the short way across the wrap', () => {
    const out = pose(view({ tick: 5, yaw: 179 }), view({ tick: 6, yaw: -179 }), 0.5);
    expect(out?.yawDeg).toBe(180);
  });

  it('clamps pitch to the look limit', () => {
    const out = pose(view({ tick: 5, pitch: 120 }), view({ tick: 6, pitch: 140 }), 1);
    expect(out?.pitchDeg).toBe(RENDERER_CONFIG.PITCH_LIMIT_DEG);
    const low = pose(view({ tick: 5, pitch: -120 }), view({ tick: 6, pitch: -140 }), 1);
    expect(low?.pitchDeg).toBe(-RENDERER_CONFIG.PITCH_LIMIT_DEG);
  });

  it('snaps to curr when the tick goes backwards (T-RN-23)', () => {
    const out = pose(view({ tick: 90, yaw: 10 }), view({ tick: 3, yaw: 100 }), 0.25);
    expect(out?.yawDeg).toBe(100);
  });

  it('snaps to curr when the map id differs (T-RN-24)', () => {
    const out = pose(view({ tick: 5, mapId: 'a', yaw: 10 }), view({ tick: 6, mapId: 'b', yaw: 100 }), 0.25);
    expect(out?.yawDeg).toBe(100);
  });

  it('snaps above the teleport distance and interpolates below it (T-RN-25)', () => {
    const limit = RENDERER_CONFIG.TELEPORT_SNAP_M;
    const near = pose(view({ tick: 5, eye: { x: 0, y: 0, z: 0 } }), view({ tick: 6, eye: { x: limit, y: 0, z: 0 } }), 0.5);
    expect(near?.eye.x).toBeCloseTo(limit / 2, 12);
    const far = pose(
      view({ tick: 5, eye: { x: 0, y: 0, z: 0 } }),
      view({ tick: 6, eye: { x: limit * 1.01, y: 0, z: 0 } }),
      0.5,
    );
    expect(far?.eye.x).toBeCloseTo(limit * 1.01, 12);
    const vertical = pose(view({ tick: 5, eye: { x: 0, y: 0, z: 0 } }), view({ tick: 6, eye: { x: 0, y: 50, z: 0 } }), 0.5);
    expect(vertical?.eye.y).toBe(25);
  });

  it('replaces an unusable prev by curr (T-RN-47 side)', () => {
    const curr = view({ tick: 6, yaw: 33 });
    for (const prev of [null, undefined, 5, {}, view({ tick: -1 })]) {
      const out = pose(prev, curr, 0.25);
      expect(out?.yawDeg).toBe(33);
    }
  });

  it('takes the FOV from the view inside [10, 120], else from the base (T-RN-27)', () => {
    const curr = (fov: number) => view({ tick: 6, fov });
    expect(pose(null, curr(20), 1)?.fovDeg).toBe(20);
    expect(pose(null, curr(75), 1)?.fovDeg).toBe(75);
    expect(pose(null, curr(10), 1)?.fovDeg).toBe(10);
    expect(pose(null, curr(120), 1)?.fovDeg).toBe(120);
    for (const bad of [9.99, 120.01, 0, -5, Number.NaN, Infinity]) {
      expect(pose(null, curr(bad), 1)?.fovDeg).toBe(BASE_FOV);
    }
  });

  it('solves the near plane from the chosen FOV and the aspect', () => {
    const out = pose(null, view(), 1);
    expect(out?.near).toBe(RENDERER_CONFIG.NEAR_PREFERRED_M);
    const wide = computeCameraPose(null, view({ fov: 120 }), 1, BASE_FOV, 12, FAR);
    expect(wide?.near).toBeLessThan(RENDERER_CONFIG.NEAR_PREFERRED_M);
    expect(out?.far).toBe(FAR);
    expect(out?.aspect).toBe(ASPECT);
  });

  it('returns null, never a NaN, when a pose number is not finite (T-RN-29, T-RN-30)', () => {
    const hostile: ViewInit[] = [
      { eye: { x: Number.NaN, y: 1, z: 1 } },
      { eye: { x: 1, y: Infinity, z: 1 } },
      { eye: { x: 1, y: 1, z: -Infinity } },
      { yaw: Number.NaN },
      { pitch: Infinity },
    ];
    for (const init of hostile) expect(pose(null, view(init), 1)).toBeNull();
    const broken = { tick: 1, mapId: 'm', player: { eye: null, yawDeg: 'x', pitchDeg: {}, fovDeg: 5 } };
    expect(pose(null, broken, 1)).toBeNull();
  });

  it('survives hostile objects without throwing', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const throwing = {
      get tick(): number {
        throw new Error('tick');
      },
      mapId: 'm',
      player: {},
    };
    for (const value of [revoked.proxy, throwing, [], () => 1]) {
      expect(() => pose(value, value, 0.5)).not.toThrow();
      expect(pose(value, value, 0.5)).toBeNull();
    }
  });

  it('is deterministic, frozen and holds no reference to the view (T-RN-31)', () => {
    const prev = view({ tick: 5, eye: { x: 1, y: 2, z: 3 } });
    const curr = view({ tick: 6, eye: { x: 1.1, y: 2.1, z: 3.1 } });
    const a = pose(prev, curr, 0.3);
    const b = pose(prev, curr, 0.3);
    expect(a).toEqual(b);
    expect(a).not.toBeNull();
    expect(Object.isFrozen(a)).toBe(true);
    expect(Object.isFrozen(a?.eye)).toBe(true);
    const player = (curr as { player: { eye: unknown } }).player;
    expect(a?.eye).not.toBe(player.eye);
  });
});
