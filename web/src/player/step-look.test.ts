// Mouse look through stepPlayer (T-PL-1 to T-PL-8, T-PL-63; rules BR-PL-01 to BR-PL-07, BR-PL-52;
// story-mouse-look, story-sniper-scope criterion 2; decisions D-PL-3, D-PL-4, D-PL-5, D-PL-25).

import { describe, expect, it } from 'vitest';
import type { Aabb, Rng, SimInput } from '../sim-core/index';
import { EventLog, NEUTRAL_INPUT, createRng } from '../sim-core/index';
import { DEFAULT_SETTINGS } from '../settings/index';
import type { Settings } from '../settings/index';
import type { CollisionWorld } from '../world-collision/index';
import { createCollisionWorld } from '../world-collision/index';
import { PLAYER_CONFIG } from './player-config';
import { createPlayer } from './player-state';
import type { MutablePlayer, PlayerState } from './player-state';
import { playerView } from './player-view';
import { stepPlayer } from './step-player';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const WORLD = createCollisionWorld([box(-50, -1, -50, 50, 0, 50)], box(-50, -1, -50, 50, 20, 50));
const INPUT = { ...NEUTRAL_INPUT, pointerLocked: true };
const input = (over: Partial<SimInput>): SimInput => ({ ...INPUT, ...over });
const writable = (p: PlayerState): MutablePlayer => p as MutablePlayer;
const PER_COUNT = PLAYER_CONFIG.LOOK_DEG_PER_COUNT;

interface Rig {
  readonly p: PlayerState;
  readonly world: CollisionWorld;
  readonly rng: Rng;
  readonly log: EventLog;
  tick: number;
  settings: Settings;
}

function rig(settings: Settings = DEFAULT_SETTINGS): Rig {
  const p = createPlayer({ pos: { x: 0, y: 0, z: 0 }, facing: { x: 0, y: 0, z: -1 } }, settings);
  return { p, world: WORLD, rng: createRng(5), log: new EventLog(), tick: 0, settings };
}

let shotIds = 0;
function step(r: Rig, frame: Partial<SimInput>, settings: Settings = r.settings): void {
  stepPlayer(r.p, input(frame), r.world, settings, r.rng, () => shotIds++, r.log, r.tick);
  r.tick += 1;
}

// Switch to the sniper and let its 42-tick draw finish: the next tick can scope.
function readySniper(r: Rig): void {
  step(r, { selectSlot: 3 });
  for (let i = 0; i < 41; i += 1) step(r, {});
}

describe('look maths (BR-PL-01, BR-PL-02; T-PL-1, T-PL-2)', () => {
  it('turns right for positive counts: yaw falls by N x 0.1 at sensitivity 1 (T-PL-1)', () => {
    const r = rig();
    step(r, { lookDeltaX: 100 });
    expect(r.p.yawDeg).toBeCloseTo(-100 * PER_COUNT, 9);
    step(r, { lookDeltaX: -250 });
    expect(r.p.yawDeg).toBeCloseTo(-100 * PER_COUNT + 250 * PER_COUNT, 9);
    expect(r.p.pitchDeg).toBe(0);
  });

  it('looks down for positive counts: pitch falls by M x k, up raises it (T-PL-2)', () => {
    const r = rig();
    step(r, { lookDeltaY: 100 });
    expect(r.p.pitchDeg).toBeCloseTo(-100 * PER_COUNT, 9);
    step(r, { lookDeltaY: -300 });
    expect(r.p.pitchDeg).toBeCloseTo(200 * PER_COUNT, 9);
    expect(r.p.yawDeg).toBe(0);
  });

  it('gives 3,600 counts per turn at sensitivity 1', () => {
    const r = rig();
    for (let i = 0; i < 36; i += 1) step(r, { lookDeltaX: 100 });
    expect(Math.abs(r.p.yawDeg)).toBeLessThan(1e-9);
  });

  it('is deterministic: the same counts give the same angles bit for bit', () => {
    const a = rig();
    const b = rig();
    const rng = createRng(3);
    for (let i = 0; i < 500; i += 1) {
      const frame = { lookDeltaX: Math.round(rng.next() * 400 - 200), lookDeltaY: Math.round(rng.next() * 400 - 200) };
      step(a, frame);
      step(b, frame);
    }
    expect([a.p.yawDeg, a.p.pitchDeg]).toEqual([b.p.yawDeg, b.p.pitchDeg]);
  });
});

describe('the pitch clamp and the yaw range (BR-PL-02, BR-PL-03; T-PL-3, T-PL-4)', () => {
  it('stops at exactly 89 and -89 after 100,000 counts either way (T-PL-3)', () => {
    const r = rig();
    step(r, { lookDeltaY: -100000 });
    expect(r.p.pitchDeg).toBe(89);
    for (let i = 0; i < 20; i += 1) step(r, { lookDeltaY: -10000 });
    expect(r.p.pitchDeg).toBe(89);
    step(r, { lookDeltaY: 100000 });
    expect(r.p.pitchDeg).toBe(-89);
    expect(playerView(r.p).pitchDeg).toBe(-89);
  });

  it('keeps yaw in [-180, 180) for a grid of start values and deltas, 1e300 included (T-PL-4)', () => {
    const starts = [-180, -179.9999999, -90, 0, 90, 179.9999999];
    const deltas = [0, 1, -1, 37, -1799.5, 1800, 3600, 99999, 1e5, -1e5, 1e300, -1e300];
    for (const start of starts) {
      for (const delta of deltas) {
        const r = rig();
        writable(r.p).yawDeg = start;
        step(r, { lookDeltaX: delta });
        expect(r.p.yawDeg >= -180 && r.p.yawDeg < 180, start + ' ' + delta).toBe(true);
      }
    }
  });

  it('clamps each per-tick delta to +-10,000 counts, so 1e300 acts as 10,000 (T-PL-7)', () => {
    for (const sign of [1, -1]) {
      const huge = rig();
      const limit = rig();
      step(huge, { lookDeltaX: sign * 1e300, lookDeltaY: sign * 1e300 });
      step(limit, {
        lookDeltaX: sign * PLAYER_CONFIG.LOOK_DELTA_LIMIT,
        lookDeltaY: sign * PLAYER_CONFIG.LOOK_DELTA_LIMIT,
      });
      expect([huge.p.yawDeg, huge.p.pitchDeg]).toEqual([limit.p.yawDeg, limit.p.pitchDeg]);
    }
  });

  it('turns a non-finite delta into no look at all', () => {
    const r = rig();
    writable(r.p).yawDeg = 33;
    writable(r.p).pitchDeg = 12;
    for (const bad of [NaN, Infinity, -Infinity]) step(r, { lookDeltaX: bad, lookDeltaY: bad });
    expect([r.p.yawDeg, r.p.pitchDeg]).toEqual([33, 12]);
  });
});

describe('neutral input and pause (BR-PL-07; T-PL-8)', () => {
  it('leaves yaw and pitch exactly unchanged over 300 neutral ticks', () => {
    const r = rig();
    step(r, { lookDeltaX: 123, lookDeltaY: -77 });
    const [yaw, pitch] = [r.p.yawDeg, r.p.pitchDeg];
    for (let i = 0; i < 300; i += 1) step(r, {});
    expect(r.p.yawDeg).toBe(yaw);
    expect(r.p.pitchDeg).toBe(pitch);
  });

  it('keeps a still player at yaw +0 over 10,000 ticks (T-PL-125)', () => {
    const r = rig();
    for (let i = 0; i < 10000; i += 1) step(r, {});
    expect(Object.is(r.p.yawDeg, 0)).toBe(true);
    expect(Object.is(r.p.pitchDeg, 0)).toBe(true);
  });

  it('does nothing for a tick that is not stepped (round-engine pauses by not calling)', () => {
    const r = rig();
    step(r, { lookDeltaX: 50 });
    const view = playerView(r.p);
    r.tick += 500;
    expect(playerView(r.p)).toEqual(view);
  });
});

describe('sensitivity from settings (BR-PL-04; T-PL-5, T-PL-63)', () => {
  const yawFor = (sensitivity: unknown): number => {
    const r = rig();
    step(r, { lookDeltaX: 100 }, { ...DEFAULT_SETTINGS, mouseSensitivity: sensitivity as number });
    return r.p.yawDeg;
  };

  it('scales with 0.1, 1 and 5, clamps 99 to 5 and gives the default for NaN', () => {
    expect(yawFor(0.1)).toBeCloseTo(-100 * PER_COUNT * 0.1, 9);
    expect(yawFor(1)).toBeCloseTo(-100 * PER_COUNT, 9);
    expect(yawFor(5)).toBeCloseTo(-100 * PER_COUNT * 5, 9);
    expect(yawFor(99)).toBeCloseTo(-100 * PER_COUNT * 5, 9);
    expect(yawFor(NaN)).toBeCloseTo(-100 * PER_COUNT, 9);
    expect(yawFor('2')).toBeCloseTo(-100 * PER_COUNT, 9);
    expect(yawFor(Infinity)).toBeCloseTo(-100 * PER_COUNT, 9);
  });

  it('applies a change made between two ticks from the next stepped tick (T-PL-63)', () => {
    const r = rig();
    step(r, { lookDeltaX: 100 }, { ...DEFAULT_SETTINGS, mouseSensitivity: 1, fieldOfView: 75 });
    const first = r.p.yawDeg;
    step(r, { lookDeltaX: 100 }, { ...DEFAULT_SETTINGS, mouseSensitivity: 2, fieldOfView: 100 });
    expect(r.p.yawDeg - first).toBeCloseTo(-100 * PER_COUNT * 2, 9);
    expect(r.p.baseFovDeg).toBe(100);
    expect(playerView(r.p).fovDeg).toBe(100);
  });
});

describe('scoped sensitivity (BR-PL-05; T-PL-6)', () => {
  it('scales by 20 / FOV with the sniper scoped, for FOV 60, 75 and 100', () => {
    for (const fieldOfView of [60, 75, 100]) {
      const settings = { ...DEFAULT_SETTINGS, fieldOfView };
      const r = rig(settings);
      readySniper(r);
      const before = r.p.yawDeg;
      step(r, { scopeHeld: true, lookDeltaX: 100 });
      expect(playerView(r.p).scoped).toBe(true);
      expect(r.p.yawDeg - before).toBeCloseTo(-100 * PER_COUNT * (20 / fieldOfView), 9);
    }
  });

  it('is unscaled while the rifle or the pistol is held, and 2.667 degrees per 100 counts at FOV 75', () => {
    const r = rig();
    step(r, { scopeHeld: true, lookDeltaX: 100 });
    expect(r.p.yawDeg).toBeCloseTo(-10, 9);
    const sniper = rig();
    readySniper(sniper);
    step(sniper, { scopeHeld: true, lookDeltaX: 100 });
    expect(sniper.p.yawDeg).toBeCloseTo(-100 * PER_COUNT * (20 / 75), 9);
    expect(sniper.p.yawDeg).toBeCloseTo(-2.6667, 3);
  });

  it('returns to the normal sensitivity when the scope is released', () => {
    const r = rig();
    readySniper(r);
    step(r, { scopeHeld: true });
    const before = r.p.yawDeg;
    step(r, { lookDeltaX: 100 });
    expect(r.p.yawDeg - before).toBeCloseTo(-10, 9);
  });
});
