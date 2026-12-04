// Bot pose, walk, engage blend and death (BR-AV-10 to BR-AV-20, BR-AV-68, BR-AV-69; T-AV-11 to
// T-AV-24, T-AV-80 to T-AV-82, T-AV-134).

import { describe, expect, it } from 'vitest';
import { ACTOR_CONFIG } from './actor-config';
import type { BotFlashFrame, BotFrame } from './actor-config';
import { BotMotion, MotionContext, placeMuzzle, yawFromFacing } from './bot-motion';
import { lerpVec3, shortestArcDeg } from '../renderer/index';
import { BotSnap } from './view-gate';

function snap(x: number, z: number, opts: { alive?: boolean; engage?: boolean; fx?: number; fz?: number; usable?: boolean } = {}): BotSnap {
  const s = new BotSnap();
  s.usable = opts.usable ?? true;
  s.alive = opts.alive ?? true;
  s.engage = opts.engage ?? false;
  s.id = 'bot-01';
  s.pos.x = x;
  s.pos.y = 0;
  s.pos.z = z;
  s.facing.x = opts.fx ?? 0;
  s.facing.z = opts.fz ?? -1;
  s.facingOk = (s.facing.x ** 2 + s.facing.z ** 2) > 1e-12;
  return s;
}

function rec(): BotFrame {
  return { visible: false, x: 0, y: 0, z: 0, yawRad: 0, fallRad: 0, bobM: 0, rollRad: 0, gunPitchRad: 0, shade: 0 };
}

function ctx(display: number, dt: number, alpha = 1, rm = false): MotionContext {
  const c = new MotionContext();
  c.display = display;
  c.dt = dt;
  c.alpha = alpha;
  c.reducedMotion = rm;
  return c;
}

describe('yawFromFacing (BR-AV-12, NC-AVF-1)', () => {
  it('follows the player convention and never gives -0', () => {
    expect(yawFromFacing(0, -1)).toBe(0);
    expect(Object.is(yawFromFacing(0, -1), -0)).toBe(false);
    expect(yawFromFacing(-1, 0)).toBeCloseTo(90, 9);
    expect(yawFromFacing(1, 0)).toBeCloseTo(-90, 9);
    expect(Math.abs(yawFromFacing(0, 1))).toBeCloseTo(180, 9);
  });
});

describe('BotMotion.write (BR-AV-11 to BR-AV-15)', () => {
  it('interpolates position exactly at both endpoints and snaps over 1 m (BR-AV-11)', () => {
    const motion = new BotMotion();
    const r = rec();
    motion.write(0, r, snap(0.8, 0), snap(0, 0), true, ctx(0, 0, 0));
    expect(r.x).toBe(0);
    motion.write(0, r, snap(0.8, 0), snap(0, 0), true, ctx(1, 1, 1));
    expect(r.x).toBe(0.8);
    const m2 = new BotMotion();
    m2.write(0, r, snap(0.8, 0), snap(0, 0), true, ctx(0, 0, 0.5));
    expect(r.x).toBeCloseTo(0.4, 12);
    // A horizontal jump above 1 m (TELEPORT_SNAP_M) is not blended.
    const m3 = new BotMotion();
    m3.write(0, r, snap(10, 0), snap(0, 0), true, ctx(0, 0, 0.5));
    expect(r.x).toBe(10);
    // Exactly 1 m is still blended (the snap is strictly above 1).
    const m4 = new BotMotion();
    m4.write(0, r, snap(1, 0), snap(0, 0), true, ctx(0, 0, 0.5));
    expect(r.x).toBe(0.5);
  });

  it('a different bot at the index uses the current position', () => {
    const motion = new BotMotion();
    const r = rec();
    motion.write(0, r, snap(5, 5), snap(0, 0), false, ctx(0, 0, 0.5));
    expect(r.x).toBe(5);
  });

  it('hides a bot with an unusable position and sets the shade by roster index (BR-AV-20)', () => {
    const motion = new BotMotion();
    const r = rec();
    r.visible = true;
    motion.write(5, r, snap(0, 0, { usable: false }), snap(0, 0), true, ctx(0, 0));
    expect(r.visible).toBe(false);
    expect(r.shade).toBe(1);
  });

  it('keeps the last yaw for a zero facing (BR-AV-12)', () => {
    const motion = new BotMotion();
    const r = rec();
    motion.write(0, r, snap(0, 0, { fx: -1, fz: 0 }), snap(0, 0, { fx: -1, fz: 0 }), true, ctx(0, 0));
    const first = r.yawRad;
    expect(first).toBeCloseTo(Math.PI / 2, 9);
    motion.write(0, r, snap(0, 0, { fx: 0, fz: 0 }), snap(0, 0, { fx: 0, fz: 0 }), true, ctx(1, 1));
    expect(r.yawRad).toBeCloseTo(first, 12);
  });

  it('turns along the shortest arc across the 180 degree wrap', () => {
    const motion = new BotMotion();
    const r = rec();
    // 179 degrees to -179 degrees is a 2 degree turn through 180, not 358 the other way.
    const from = snap(0, 0, { fx: -Math.sin((179 * Math.PI) / 180), fz: -Math.cos((179 * Math.PI) / 180) });
    const to = snap(0, 0, { fx: -Math.sin((-179 * Math.PI) / 180), fz: -Math.cos((-179 * Math.PI) / 180) });
    motion.write(0, r, to, from, true, ctx(0, 0, 0.5));
    const deg = (r.yawRad * 180) / Math.PI;
    expect(Math.abs(Math.abs(deg) - 180)).toBeLessThan(1e-6);
  });

  it('walk bob accumulates distance, not time: a zero-step frame adds nothing (BR-AV-14)', () => {
    const motion = new BotMotion();
    const r = rec();
    motion.write(0, r, snap(0, 0), snap(0, 0), true, ctx(0, 0));
    motion.write(0, r, snap(0.1, 0), snap(0.1, 0), true, ctx(1, 1));
    const phase = motion.tracks[0]?.walkPhase ?? -1;
    expect(phase).toBeGreaterThan(0);
    motion.write(0, r, snap(0.1, 0), snap(0.1, 0), true, ctx(1, 0));
    expect(motion.tracks[0]?.walkPhase).toBe(phase);
    expect(r.bobM).toBeLessThanOrEqual(ACTOR_CONFIG.BOB_M);
    expect(r.bobM).toBeGreaterThan(0);
  });

  it('a stopped bot decays its bob over 6 ticks and a reduced motion bot has none', () => {
    const motion = new BotMotion();
    const r = rec();
    motion.write(0, r, snap(0, 0), snap(0, 0), true, ctx(0, 0));
    motion.write(0, r, snap(0.1, 0), snap(0.1, 0), true, ctx(1, 1));
    motion.write(0, r, snap(0.1, 0), snap(0.1, 0), true, ctx(2, 1));
    const stopped = motion.tracks[0]?.stopT ?? -1;
    expect(stopped).toBe(2);
    motion.write(0, r, snap(0.1, 0), snap(0.1, 0), true, ctx(8, 1));
    expect(r.bobM).toBe(0);
    const rm = new BotMotion();
    rm.write(0, r, snap(0, 0), snap(0, 0), true, ctx(0, 0, 1, true));
    rm.write(0, r, snap(0.1, 0), snap(0.1, 0), true, ctx(1, 1, 1, true));
    expect(r.bobM).toBe(0);
    expect(r.rollRad).toBe(0);
  });

  it('a teleport adds no walk phase', () => {
    const motion = new BotMotion();
    const r = rec();
    motion.write(0, r, snap(0, 0), snap(0, 0), true, ctx(0, 0));
    motion.write(0, r, snap(50, 0), snap(0, 0), true, ctx(1, 1));
    expect(motion.tracks[0]?.walkPhase).toBe(0);
  });

  it('engage blend is the closed form over 8 ticks and lifts the gun (BR-AV-15)', () => {
    const motion = new BotMotion();
    const r = rec();
    motion.write(0, r, snap(0, 0), snap(0, 0), true, ctx(10, 0));
    expect(r.gunPitchRad).toBeCloseTo((ACTOR_CONFIG.CARRY_PITCH_DEG * Math.PI) / 180, 12);
    motion.write(0, r, snap(0, 0, { engage: true }), snap(0, 0), true, ctx(10, 0));
    expect(r.gunPitchRad).toBeCloseTo((ACTOR_CONFIG.CARRY_PITCH_DEG * Math.PI) / 180, 12);
    motion.write(0, r, snap(0, 0, { engage: true }), snap(0, 0), true, ctx(14, 4));
    expect(r.gunPitchRad).toBeCloseTo(((ACTOR_CONFIG.CARRY_PITCH_DEG * Math.PI) / 180) * 0.5, 12);
    motion.write(0, r, snap(0, 0, { engage: true }), snap(0, 0), true, ctx(40, 6));
    expect(r.gunPitchRad).toBeCloseTo(0, 12);
    // Leaving Engage reverses from the current value (1) over 8 ticks: 0.5 four ticks later.
    motion.write(0, r, snap(0, 0), snap(0, 0), true, ctx(44, 4));
    motion.write(0, r, snap(0, 0), snap(0, 0), true, ctx(48, 4));
    expect(r.gunPitchRad).toBeCloseTo(((ACTOR_CONFIG.CARRY_PITCH_DEG * Math.PI) / 180) * 0.5, 12);
  });

  it('splitting the same timeline into different frame sequences gives equal frames (BR-AV-69, T-AV-81)', () => {
    const a = new BotMotion();
    const b = new BotMotion();
    const ra = rec();
    const rb = rec();
    const bot = (e: boolean): BotSnap => snap(0, 0, { engage: e });
    a.write(0, ra, bot(false), bot(false), true, ctx(10, 0));
    b.write(0, rb, bot(false), bot(false), true, ctx(10, 0));
    a.write(0, ra, bot(true), bot(true), true, ctx(11, 1));
    a.write(0, ra, bot(true), bot(true), true, ctx(12, 1));
    a.write(0, ra, bot(true), bot(true), true, ctx(13, 1));
    b.write(0, rb, bot(true), bot(true), true, ctx(11, 1));
    b.write(0, rb, bot(true), bot(true), true, ctx(13, 2));
    expect(ra.gunPitchRad).toBeCloseTo(rb.gunPitchRad, 12);
  });
});

describe('death reaction (BR-AV-16 to BR-AV-19)', () => {
  it('a bot seen alive then dead plays a 36-tick fall of 90 degrees with the lift keeping it above the floor', () => {
    const motion = new BotMotion();
    const r = rec();
    motion.write(0, r, snap(0, 0), snap(0, 0), true, ctx(10, 0));
    expect(r.fallRad).toBe(0);
    motion.noteKill(0, 12);
    motion.write(0, r, snap(0, 0, { alive: false }), snap(0, 0), true, ctx(12, 2));
    expect(r.fallRad).toBe(0);
    let lastFall = 0;
    for (let d = 12; d <= 48; d += 1) {
      motion.write(0, r, snap(0, 0, { alive: false }), snap(0, 0), true, ctx(d, 1));
      expect(r.fallRad).toBeGreaterThanOrEqual(lastFall);
      lastFall = r.fallRad;
      expect(r.y).toBeGreaterThanOrEqual(0);
    }
    expect(r.fallRad).toBeCloseTo(Math.PI / 2, 12);
    expect(r.y).toBeCloseTo(ACTOR_CONFIG.BODY_RADIUS, 12);
    expect(r.visible).toBe(true);
  });

  it('hides the corpse 300 ticks after the fall starts (BR-AV-18)', () => {
    const motion = new BotMotion();
    const r = rec();
    motion.write(0, r, snap(0, 0), snap(0, 0), true, ctx(10, 0));
    motion.write(0, r, snap(0, 0, { alive: false }), snap(0, 0), true, ctx(20, 6));
    expect(motion.tracks[0]?.deathStart).toBe(20);
    motion.write(0, r, snap(0, 0, { alive: false }), snap(0, 0), true, ctx(320, 6));
    expect(r.visible).toBe(true);
    motion.write(0, r, snap(0, 0, { alive: false }), snap(0, 0), true, ctx(321, 1));
    expect(r.visible).toBe(false);
  });

  it('a bot first seen dead uses the end pose at once (D-AV-13)', () => {
    const motion = new BotMotion();
    const r = rec();
    motion.write(0, r, snap(0, 0, { alive: false }), snap(0, 0, { alive: false }), true, ctx(500, 0));
    expect(r.fallRad).toBeCloseTo(Math.PI / 2, 12);
    expect(r.visible).toBe(true);
  });

  it('a dead bot has no bob, no engage lift and reduced motion falls in one tick', () => {
    const motion = new BotMotion();
    const r = rec();
    motion.write(0, r, snap(0, 0, { engage: true }), snap(0, 0), true, ctx(10, 0));
    motion.write(0, r, snap(0, 0, { alive: false, engage: true }), snap(0, 0), true, ctx(11, 1, 1, true));
    motion.write(0, r, snap(0, 0, { alive: false, engage: true }), snap(0, 0), true, ctx(12, 1, 1, true));
    expect(r.bobM).toBe(0);
    expect(r.fallRad).toBeCloseTo(Math.PI / 2, 12);
  });

  it('a revival (alive again after a reset-free sequence) clears the fall', () => {
    const motion = new BotMotion();
    const r = rec();
    motion.write(0, r, snap(0, 0), snap(0, 0), true, ctx(10, 0));
    motion.write(0, r, snap(0, 0, { alive: false }), snap(0, 0), true, ctx(11, 1));
    motion.write(0, r, snap(0, 0), snap(0, 0), true, ctx(12, 1));
    expect(r.fallRad).toBe(0);
  });

  it('noteKill keeps the earliest tick and ignores a bad index', () => {
    const motion = new BotMotion();
    motion.noteKill(0, 9);
    motion.noteKill(0, 5);
    motion.noteKill(0, 7);
    expect(motion.tracks[0]?.killTick).toBe(5);
    motion.noteKill(99, 1);
    motion.noteKill(-1, 1);
  });
});

describe('placeMuzzle (BR-AV-40)', () => {
  it('turns the rig-local muzzle by the rig yaw', () => {
    const f: BotFlashFrame = { visible: false, x: 0, y: 0, z: 0, scale: 0, spinRad: 0 };
    const r = rec();
    r.x = 10;
    r.y = 0;
    r.z = 20;
    r.yawRad = 0;
    placeMuzzle(r, f);
    expect([f.x, f.y, f.z]).toEqual([10 + 0.22, 1.05, 20 - 0.58]);
    r.yawRad = Math.PI / 2;
    placeMuzzle(r, f);
    expect(f.x).toBeCloseTo(10 + (-0.58), 12);
    expect(f.z).toBeCloseTo(20 - 0.22, 12);
  });
});

describe('inline interpolation parity with the renderer helpers (T-AV-124, BR-AV-11)', () => {
  it('matches lerpVec3 for position and shortestArcDeg for yaw over a grid of alphas', () => {
    const alphas = [0, 0.05, 0.25, 1 / 3, 0.5, 0.75, 0.999, 1];
    const pairs: [number, number, number, number][] = [
      [0, 0, 0.8, 0.3],
      [-3.5, 2.25, -3.1, 2.0],
      [10, -4, 10.4, -4.4],
    ];
    let compared = 0;
    for (const [px, pz, cx, cz] of pairs) {
      for (const a of alphas) {
        const motion = new BotMotion();
        const r = rec();
        const prev = snap(px, pz, { fx: 1, fz: 0 });
        const curr = snap(cx, cz, { fx: 0, fz: 1 });
        motion.write(0, r, curr, prev, true, ctx(5, 0, a));
        const expected = lerpVec3({ x: px, y: 0, z: pz }, { x: cx, y: 0, z: cz }, a);
        expect(r.x).toBe(expected.x);
        expect(r.y).toBe(expected.y);
        expect(r.z).toBe(expected.z);
        const yaw = shortestArcDeg(yawFromFacing(1, 0), yawFromFacing(0, 1), a);
        expect(r.yawRad).toBeCloseTo((yaw * Math.PI) / 180, 12);
        compared += 1;
      }
    }
    expect(compared).toBe(24);
  });

  it('takes the short way across the 180 degree seam like the renderer', () => {
    const motion = new BotMotion();
    const r = rec();
    const prev = snap(0, 0, { fx: -0.05, fz: 1 });
    const curr = snap(0, 0, { fx: 0.05, fz: 1 });
    motion.write(0, r, curr, prev, true, ctx(5, 0, 0.5));
    const yaw = shortestArcDeg(yawFromFacing(-0.05, 1), yawFromFacing(0.05, 1), 0.5);
    expect(Math.abs(yaw)).toBeGreaterThan(170);
    expect(r.yawRad).toBeCloseTo((yaw * Math.PI) / 180, 12);
  });
});
