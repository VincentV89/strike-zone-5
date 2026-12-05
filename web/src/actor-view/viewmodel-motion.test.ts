// First-person weapon pose (BR-AV-30 to BR-AV-37; T-AV-25 to T-AV-34).

import { describe, expect, it } from 'vitest';
import { ACTOR_CONFIG } from './actor-config';
import type { ViewModelFrame } from './actor-config';
import { MotionContext } from './bot-motion';
import { ViewModelMotion } from './viewmodel-motion';
import { PlayerSnap } from './view-gate';

function player(opts: { slot?: number; phase?: number; alive?: boolean; scoped?: boolean; usable?: boolean; vx?: number; grounded?: boolean } = {}): PlayerSnap {
  const p = new PlayerSnap();
  p.usable = opts.usable ?? true;
  p.alive = opts.alive ?? true;
  p.scoped = opts.scoped ?? false;
  p.grounded = opts.grounded ?? true;
  p.slot = opts.slot ?? 1;
  p.weaponCode[0] = 0;
  p.weaponCode[1] = 1;
  p.weaponCode[2] = 2;
  const phase = opts.phase ?? 0;
  p.weaponPhase[0] = phase;
  p.weaponPhase[1] = phase;
  p.weaponPhase[2] = phase;
  p.velocity.x = opts.vx ?? 0;
  return p;
}

function rec(): ViewModelFrame {
  return { visible: false, slot: 0, x: 0, y: 0, z: 0, pitchRad: 0, rollRad: 0, flash: { visible: false, scale: 0, spinRad: 0 } };
}

function ctx(display: number, dt = 1, rm = false): MotionContext {
  const c = new MotionContext();
  c.display = display;
  c.dt = dt;
  c.alpha = 1;
  c.reducedMotion = rm;
  return c;
}

describe('visibility (BR-AV-30)', () => {
  it('is visible only for a live, unscoped, usable player and shows the active slot', () => {
    const m = new ViewModelMotion();
    const r = rec();
    m.write(r, player({ slot: 3 }), ctx(0));
    expect(r.visible).toBe(true);
    expect(r.slot).toBe(2);
    m.write(r, player({ alive: false }), ctx(1));
    expect(r.visible).toBe(false);
    m.write(r, player({ scoped: true }), ctx(2));
    expect(r.visible).toBe(false);
    m.write(r, player({ usable: false }), ctx(3));
    expect(r.visible).toBe(false);
  });

  it('rests at the model rest pose for each slot', () => {
    const m = new ViewModelMotion();
    const r = rec();
    for (let slot = 1; slot <= 3; slot += 1) {
      m.clear();
      m.write(r, player({ slot }), ctx(0));
      const model = ACTOR_CONFIG.WEAPONS[slot - 1];
      expect([r.x, r.y, r.z]).toEqual([model?.rest.x, model?.rest.y, model?.rest.z]);
    }
  });
});

describe('draw and reload (BR-AV-31, BR-AV-32)', () => {
  it('a draw drops 0.30 m and rises over the nominal ticks of the weapon', () => {
    const m = new ViewModelMotion();
    const r = rec();
    const rest = ACTOR_CONFIG.WEAPONS[0]?.rest.y ?? 0;
    m.write(r, player({ phase: 1 }), ctx(100));
    expect(r.y).toBeCloseTo(rest - 0.3, 12);
    m.write(r, player({ phase: 1 }), ctx(115));
    expect(r.y).toBeCloseTo(rest - 0.15, 12);
    m.write(r, player({ phase: 1 }), ctx(130));
    expect(r.y).toBeCloseTo(rest, 12);
    m.write(r, player({ phase: 1 }), ctx(500));
    expect(r.y).toBeCloseTo(rest, 12);
  });

  it('a reload dips, pitches and rolls inside the middle of the phase and returns to rest', () => {
    const m = new ViewModelMotion();
    const r = rec();
    const model = ACTOR_CONFIG.WEAPONS[0];
    const rest = model?.rest.y ?? 0;
    const total = model?.reloadTicks ?? 1;
    m.write(r, player({ phase: 2 }), ctx(0));
    expect(r.y).toBeCloseTo(rest, 12);
    m.write(r, player({ phase: 2 }), ctx(total * 0.5));
    expect(r.y).toBeCloseTo(rest - ACTOR_CONFIG.RELOAD_DIP_M, 12);
    expect(r.pitchRad).toBeCloseTo((-ACTOR_CONFIG.RELOAD_PITCH_DEG * Math.PI) / 180, 12);
    expect(r.rollRad).toBeCloseTo((ACTOR_CONFIG.RELOAD_ROLL_DEG * Math.PI) / 180, 12);
    m.write(r, player({ phase: 2 }), ctx(total));
    expect(r.y).toBeCloseTo(rest, 12);
  });

  it('a phase change restarts the clock of the layer', () => {
    const m = new ViewModelMotion();
    const r = rec();
    m.write(r, player({ phase: 2 }), ctx(10));
    m.write(r, player({ phase: 0 }), ctx(60));
    const rest = ACTOR_CONFIG.WEAPONS[0]?.rest.y ?? 0;
    expect(r.y).toBeCloseTo(rest, 12);
  });
});

describe('kick, twitch and bob (BR-AV-33 to BR-AV-35)', () => {
  it('a player shot kicks back and pitches up by (1 - age / R)^2 and ends after R ticks', () => {
    const m = new ViewModelMotion();
    const r = rec();
    m.noteKick(10, 0);
    const model = ACTOR_CONFIG.WEAPONS[0];
    m.write(r, player(), ctx(10));
    expect(r.z).toBeCloseTo((model?.rest.z ?? 0) + (model?.kickBackM ?? 0), 12);
    expect(r.pitchRad).toBeCloseTo(((model?.kickPitchDeg ?? 0) * Math.PI) / 180, 12);
    m.write(r, player(), ctx(13));
    expect(r.z).toBeCloseTo((model?.rest.z ?? 0) + (model?.kickBackM ?? 0) * 0.25, 12);
    m.write(r, player(), ctx(16));
    expect(r.z).toBeCloseTo(model?.rest.z ?? 0, 12);
  });

  it('only the newest shot counts and reduced motion quarters the kick', () => {
    const m = new ViewModelMotion();
    const r = rec();
    m.noteKick(10, 0);
    m.noteKick(12, 0);
    m.noteKick(5, 0);
    m.write(r, player(), ctx(12));
    const model = ACTOR_CONFIG.WEAPONS[0];
    expect(r.z).toBeCloseTo((model?.rest.z ?? 0) + (model?.kickBackM ?? 0), 12);
    m.write(r, player(), ctx(12, 1, true));
    expect(r.z).toBeCloseTo((model?.rest.z ?? 0) + (model?.kickBackM ?? 0) * 0.25, 12);
  });

  it('a dry fire twitches 0.01 m back over 4 ticks', () => {
    const m = new ViewModelMotion();
    const r = rec();
    const rest = ACTOR_CONFIG.WEAPONS[0]?.rest.z ?? 0;
    m.noteEmpty(20);
    m.write(r, player(), ctx(20));
    expect(r.z).toBeCloseTo(rest + 0.01, 12);
    m.write(r, player(), ctx(22));
    expect(r.z).toBeCloseTo(rest + 0.005, 12);
    m.write(r, player(), ctx(24));
    expect(r.z).toBeCloseTo(rest, 12);
  });

  it('walking bobs, standing decays over 6 ticks, reduced motion has no bob, airborne does not bob', () => {
    const m = new ViewModelMotion();
    const r = rec();
    const restX = ACTOR_CONFIG.WEAPONS[0]?.rest.x ?? 0;
    m.write(r, player({ vx: 300 }), ctx(0, 0));
    m.write(r, player({ vx: 300 }), ctx(1, 1));
    expect(Math.abs(r.x - restX)).toBeGreaterThan(0);
    expect(Math.abs(r.x - restX)).toBeLessThanOrEqual(ACTOR_CONFIG.BOB_X_M + 1e-12);
    m.write(r, player({ vx: 0 }), ctx(2, 1));
    m.write(r, player({ vx: 0 }), ctx(20, 6));
    // Six ticks after stopping the amplitude is zero, so the pose is the rest pose again.
    expect(r.x).toBe(restX);
    const rm = new ViewModelMotion();
    rm.write(r, player({ vx: 300 }), ctx(0, 0, true));
    rm.write(r, player({ vx: 300 }), ctx(1, 1, true));
    expect(r.x).toBe(restX);
    const air = new ViewModelMotion();
    air.write(r, player({ vx: 300, grounded: false }), ctx(0, 0));
    air.write(r, player({ vx: 300, grounded: false }), ctx(1, 1));
    expect(r.x).toBe(restX);
  });

  it('a zero-step frame adds no bob phase', () => {
    const m = new ViewModelMotion();
    const r = rec();
    m.write(r, player({ vx: 300 }), ctx(0, 0));
    m.write(r, player({ vx: 300 }), ctx(1, 1));
    const x1 = r.x;
    m.write(r, player({ vx: 300 }), ctx(1, 0));
    expect(r.x).toBe(x1);
  });
});
