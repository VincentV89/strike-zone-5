// Movement, stance and collision through stepPlayer on the real moveCapsule (T-PL-20 to T-PL-26,
// T-PL-27 to T-PL-33, T-PL-60, T-PL-62, T-PL-105, T-PL-122; rules BR-PL-10 to BR-PL-15, BR-PL-20 to
// BR-PL-25, BR-PL-30 to BR-PL-43, BR-PL-81; stories story-player-movement, story-player-collision).

import { describe, expect, it } from 'vitest';
import type { Aabb, SimInput } from '../sim-core/index';
import { EventLog, NEUTRAL_INPUT, capsule, createRng } from '../sim-core/index';
import { DEFAULT_SETTINGS } from '../settings/index';
import type { CollisionWorld } from '../world-collision/index';
import { createCollisionWorld, isCapsuleClear } from '../world-collision/index';
import { nearPlaneClears } from './orientation';
import { PLAYER_CONFIG } from './player-config';
import { createPlayer } from './player-state';
import type { PlayerState } from './player-state';
import { playerView } from './player-view';
import { stepPlayer } from './step-player';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const FLOOR = box(-50, -1, -50, 50, 0, 50);
const BOUNDS = box(-50, -1, -50, 50, 20, 50);
const world = (...solids: Aabb[]): CollisionWorld => createCollisionWorld([FLOOR, ...solids], BOUNDS);
const wide = (): CollisionWorld =>
  createCollisionWorld([box(-500, -1, -500, 500, 0, 500)], box(-500, -1, -500, 500, 20, 500));
const STAND = PLAYER_CONFIG.STAND_HEIGHT;
const CROUCH = PLAYER_CONFIG.CROUCH_HEIGHT;

interface Rig {
  readonly p: PlayerState;
  w: CollisionWorld;
  readonly log: EventLog;
  readonly rng: ReturnType<typeof createRng>;
  tick: number;
}

function rig(w: CollisionWorld = world(), at = { x: 0, y: 0, z: 0 }): Rig {
  const p = createPlayer({ pos: at, facing: { x: 0, y: 0, z: -1 } }, DEFAULT_SETTINGS);
  return { p, w, log: new EventLog({ retainAll: true }), rng: createRng(9), tick: 0 };
}

function step(r: Rig, frame: Partial<SimInput>): void {
  const input = { ...NEUTRAL_INPUT, pointerLocked: true, ...frame };
  stepPlayer(r.p, input, r.w, DEFAULT_SETTINGS, r.rng, () => 0, r.log, r.tick);
  r.tick += 1;
}

function run(r: Rig, ticks: number, frame: (t: number) => Partial<SimInput>): void {
  for (let t = 0; t < ticks; t += 1) step(r, frame(t));
}

const footsteps = (r: Rig): number => r.log.all.filter((e) => e.type === 'Footstep').length;
const speed = (p: PlayerState): number => Math.hypot(p.vel.x, p.vel.z);
const clear = (r: Rig): boolean =>
  isCapsuleClear(r.w, r.p.pos, capsule(PLAYER_CONFIG.RADIUS, r.p.capsuleHeight));
// The eye as the view reports it (computed in player-view, not by the formula under test).
const eyeY = (p: PlayerState): number => playerView(p).eye.y;

describe('landing and speeds (BR-PL-20, BR-PL-37; T-PL-9, T-PL-13)', () => {
  it('lands on the first stepped tick and stays grounded at rest', () => {
    const r = rig();
    expect(r.p.grounded).toBe(false);
    step(r, {});
    expect(r.p.grounded).toBe(true);
    run(r, 100, () => ({}));
    expect(r.p.grounded).toBe(true);
    expect(r.p.pos).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('walks at 5, sprints at 7.5 and crouch-walks at 2.5 m/s, the class speed on tick 9', () => {
    const cases: Array<readonly [Partial<SimInput>, number]> = [
      [{ moveForward: 1 }, 5],
      [{ moveForward: 1, sprintHeld: true }, 7.5],
      [{ moveForward: 1, crouchHeld: true }, 2.5],
    ];
    for (const [frame, target] of cases) {
      const r = rig(wide());
      step(r, {});
      // Settle the stance first (crouch needs nine ticks), then measure the ramp from rest.
      run(r, 12, () => ({ crouchHeld: frame.crouchHeld === true }));
      run(r, 8, () => frame);
      expect(speed(r.p)).toBeLessThan(target - 1e-6);
      step(r, frame);
      expect(speed(r.p)).toBeCloseTo(target, 9);
      run(r, 60, () => frame);
      expect(Math.abs(speed(r.p) - target) / target).toBeLessThan(0.02);
    }
  });

  it('moves along the facing: yaw -90 walks toward +X', () => {
    const r = rig(wide());
    run(r, 120, (t) => (t === 0 ? { lookDeltaX: 900, moveForward: 1 } : { moveForward: 1 }));
    expect(r.p.yawDeg).toBeCloseTo(-90, 9);
    expect(r.p.pos.x).toBeGreaterThan(8);
    expect(Math.abs(r.p.pos.z)).toBeLessThan(0.5);
  });
});

describe('jump (BR-PL-30 to BR-PL-34; T-PL-27 to T-PL-31, T-PL-122)', () => {
  it('peaks at 1.0 m within 1e-4, lands after 38 ticks and is grounded again', () => {
    const r = rig();
    step(r, {});
    let peak = 0;
    let landedAt = -1;
    for (let t = 0; t < 70; t += 1) {
      step(r, t === 0 ? { jumpPressed: true } : {});
      peak = Math.max(peak, r.p.pos.y);
      if (t > 0 && r.p.grounded && landedAt < 0) landedAt = t + 1;
    }
    expect(Math.abs(peak - PLAYER_CONFIG.JUMP_PEAK_M)).toBeLessThan(1e-4);
    expect(landedAt).toBe(38);
    expect(r.p.grounded).toBe(true);
    expect(r.p.pos.y).toBe(0);
    expect(r.p.vel.y).toBe(0);
  });

  it('refuses a jump press on the very first tick, before the player has landed (BR-PL-37)', () => {
    const r = rig();
    step(r, { jumpPressed: true });
    expect(r.p.pos.y).toBe(0);
    expect(r.p.grounded).toBe(true);
  });

  it('drops a press in the air and one just before landing: no double jump, no buffer (T-PL-29, T-PL-30)', () => {
    const r = rig();
    step(r, {});
    let peak = 0;
    run(r, 80, (t) => {
      peak = Math.max(peak, r.p.pos.y);
      return { jumpPressed: t === 0 || t === 10 || t === 20 || t === 36 };
    });
    expect(peak).toBeLessThan(1 + 1e-4);
    expect(r.p.grounded).toBe(true);
    expect(r.p.pos.y).toBe(0);
  });

  it('stops at a ceiling, never overlaps it and falls back (T-PL-31)', () => {
    const r = rig(world(box(-50, 1.9, -50, 50, 3, 50)));
    step(r, {});
    let top = 0;
    for (let t = 0; t < 60; t += 1) {
      step(r, { jumpPressed: t === 0 });
      expect(clear(r)).toBe(true);
      top = Math.max(top, r.p.pos.y);
    }
    expect(top).toBeGreaterThan(0.05);
    expect(top).toBeLessThanOrEqual(0.1 + 1e-6);
    expect(r.p.grounded).toBe(true);
  });

  it('falls 10 m without damage and ends grounded on the floor (T-PL-60)', () => {
    const r = rig(world(), { x: 0, y: 10, z: 0 });
    run(r, 200, () => ({}));
    expect(r.p.grounded).toBe(true);
    expect(r.p.pos.y).toBe(0);
    expect([r.p.health, r.p.armor, r.p.alive]).toEqual([100, 100, true]);
  });
});

describe('stance (BR-PL-10 to BR-PL-15; T-PL-20 to T-PL-26)', () => {
  it('lowers the eye from 1.65 to 1.05 in nine ticks and raises it again in nine', () => {
    const r = rig();
    step(r, {});
    expect(eyeY(r.p)).toBeCloseTo(1.65, 12);
    run(r, 8, () => ({ crouchHeld: true }));
    expect(eyeY(r.p)).toBeGreaterThan(1.05 + 1e-6);
    step(r, { crouchHeld: true });
    expect(r.p.capsuleHeight).toBe(CROUCH);
    expect(eyeY(r.p)).toBeCloseTo(1.05, 12);
    run(r, 9, () => ({}));
    expect(r.p.capsuleHeight).toBe(STAND);
    expect(eyeY(r.p)).toBeCloseTo(1.65, 12);
  });

  it('stays crouched under a 1.5 m ceiling for 200 ticks and rises once it is gone (T-PL-22, T-PL-23)', () => {
    const r = rig(world(box(-50, 1.5, -50, 50, 2.5, 50)));
    step(r, {});
    run(r, 9, () => ({ crouchHeld: true }));
    run(r, 200, () => ({}));
    expect(r.p.capsuleHeight).toBe(CROUCH);
    expect(clear(r)).toBe(true);
    r.w = world();
    run(r, 9, () => ({}));
    expect(r.p.capsuleHeight).toBe(STAND);
  });

  it('is never blocked from crouching, even under a 1.3 m ceiling (T-PL-25)', () => {
    const r = rig(world(box(-50, 1.3, -50, 50, 2.3, 50)));
    step(r, {});
    run(r, 9, () => ({ crouchHeld: true }));
    expect(r.p.capsuleHeight).toBe(CROUCH);
    expect(clear(r)).toBe(true);
  });

  it('lets a crouch in the air leave the fall untouched (T-PL-24)', () => {
    const a = rig(world(), { x: 0, y: 10, z: 0 });
    const b = rig(world(), { x: 0, y: 10, z: 0 });
    for (let t = 0; t < 20; t += 1) {
      step(a, {});
      step(b, { crouchHeld: true });
      expect(b.p.pos.y).toBe(a.p.pos.y);
    }
    expect(b.p.capsuleHeight).toBe(CROUCH);
  });

  it('keeps eye minus feet equal to H - 0.15 at every tick and H in range (T-PL-26)', () => {
    const r = rig();
    const rng = createRng(21);
    let held = false;
    for (let t = 0; t < 400; t += 1) {
      if (rng.next() < 0.08) held = !held;
      step(r, { crouchHeld: held });
      expect(eyeY(r.p) - r.p.pos.y).toBeCloseTo(r.p.capsuleHeight - 0.15, 12);
      expect(r.p.capsuleHeight >= CROUCH && r.p.capsuleHeight <= STAND).toBe(true);
    }
  });

  it('does not sprint while crouched or rising: the class speed stays 2.5 until the height is 1.8 (T-PL-15)', () => {
    const r = rig(wide());
    step(r, {});
    run(r, 9, () => ({ crouchHeld: true }));
    run(r, 8, () => ({ moveForward: 1, sprintHeld: true }));
    expect(r.p.capsuleHeight).toBeLessThan(STAND);
    expect(speed(r.p)).toBeLessThanOrEqual(2.5 + 1e-9);
  });
});

describe('collision (BR-PL-40 to BR-PL-43; T-PL-32, T-PL-33)', () => {
  const walls = (): CollisionWorld =>
    world(
      box(4, 0, -50, 5, 3, 50),
      box(-5, 0, -50, -4, 3, 50),
      box(-50, 0, 4, 50, 3, 5),
      box(-50, 0, -5, 50, 3, -4),
    );

  it('never overlaps a wall when sprinting into it at twelve angles for 300 ticks', () => {
    for (let angle = 0; angle < 360; angle += 30) {
      const r = rig(walls());
      step(r, { lookDeltaX: -angle * 10 });
      for (let t = 0; t < 300; t += 1) {
        step(r, { moveForward: 1, sprintHeld: true });
        expect(clear(r), 'angle ' + angle + ' tick ' + t).toBe(true);
      }
      expect(Math.max(Math.abs(r.p.pos.x), Math.abs(r.p.pos.z))).toBeLessThanOrEqual(
        4 - 0.35 + 1e-6,
      );
    }
  });

  it('keeps the axis at least 0.35 m from a wall for every yaw, which a near plane of 0.08 clears (BR-PL-42)', () => {
    expect(
      nearPlaneClears(PLAYER_CONFIG.CAMERA_NEAR_MAX_M, 100, PLAYER_CONFIG.CAMERA_MAX_ASPECT),
    ).toBe(true);
    for (let angle = 0; angle < 360; angle += 15) {
      const r = rig(walls());
      step(r, { lookDeltaX: -angle * 10 });
      run(r, 200, () => ({ moveForward: 1 }));
      const nearest = Math.min(4 - Math.abs(r.p.pos.x), 4 - Math.abs(r.p.pos.z));
      expect(nearest).toBeGreaterThanOrEqual(0.35 - 1e-6);
    }
  });

  it('stays inside the bounds clamp after 10 s of walking into the boundary (BR-PL-43)', () => {
    for (const yaw of [0, 90, 180, 270]) {
      const r = rig();
      step(r, { lookDeltaX: -yaw * 10 });
      run(r, 600, () => ({ moveForward: 1, sprintHeld: true }));
      expect(Math.abs(r.p.pos.x)).toBeLessThanOrEqual(50 - 0.35 + 1e-6);
      expect(Math.abs(r.p.pos.z)).toBeLessThanOrEqual(50 - 0.35 + 1e-6);
      expect(Math.max(Math.abs(r.p.pos.x), Math.abs(r.p.pos.z))).toBeGreaterThan(49);
    }
  });

  it('climbs a 0.3 m step and slides along a wall instead of stopping', () => {
    const r = rig(world(box(2, 0, -50, 50, 0.3, 50)));
    step(r, { lookDeltaX: 900 });
    run(r, 120, () => ({ moveForward: 1 }));
    expect(r.p.pos.y).toBeCloseTo(0.3, 6);
    const slide = rig(world(box(-50, 0, -6, 50, 3, -5)));
    run(slide, 150, () => ({ moveForward: 1, moveRight: 1 }));
    expect(slide.p.pos.x).toBeGreaterThan(5);
    expect(slide.p.pos.z).toBeCloseTo(-5 + 0.35, 3);
  });
});

describe('footsteps (BR-PL-81; T-PL-61, T-PL-62, T-PL-105; SD-PL-6)', () => {
  it('emits 5 footsteps over the first 10 m of walking and keeps the remainder', () => {
    const r = rig(wide());
    step(r, {});
    let walked = 0;
    while (walked < 10) {
      step(r, { moveForward: 1 });
      walked = -r.p.pos.z;
    }
    expect(footsteps(r)).toBe(5);
    expect(r.p.strideM).toBeCloseTo(walked - 10, 6);
    expect(r.p.strideM).toBeGreaterThanOrEqual(0);
    expect(r.p.strideM).toBeLessThan(2);
  });

  it('emits none while crouched or in the air', () => {
    const crouched = rig(wide());
    run(crouched, 400, () => ({ moveForward: 1, crouchHeld: true }));
    expect(crouched.p.pos.z).toBeLessThan(-10);
    expect(footsteps(crouched)).toBe(0);
    expect(crouched.p.strideM).toBe(0);
    const air = rig(wide(), { x: 0, y: 30, z: 0 });
    run(air, 30, () => ({ moveForward: 1 }));
    expect(air.p.grounded).toBe(false);
    expect(footsteps(air)).toBe(0);
  });

  it('counts 62 footsteps for 1,000 ticks of sprinting (about 124 m)', () => {
    const r = rig(wide());
    step(r, {});
    run(r, 1000, () => ({ moveForward: 1, sprintHeld: true }));
    expect(footsteps(r)).toBe(62);
    expect(r.p.strideM).toBeGreaterThanOrEqual(0);
    expect(r.p.strideM).toBeLessThan(2);
  });

  it('gives at most one footstep and a stride in [0, 2) when depenetration moves a spawn tens of metres', () => {
    const big = createCollisionWorld(
      [box(-100, -1, -100, 100, 0, 100), box(-10, 0, -10, 10, 60, 10)],
      box(-100, -1, -100, 100, 100, 100),
    );
    const r = rig(big, { x: 0, y: 0, z: 0 });
    step(r, {});
    expect(Math.hypot(r.p.pos.x, r.p.pos.z)).toBeGreaterThan(9);
    expect(footsteps(r)).toBeLessThanOrEqual(1);
    expect(r.p.strideM).toBeGreaterThanOrEqual(0);
    expect(r.p.strideM).toBeLessThan(2);
    step(r, {});
    expect(footsteps(r)).toBeLessThanOrEqual(1);
  });

  it('puts a frozen copy of the feet position in the event', () => {
    const r = rig(wide());
    run(r, 60, () => ({ moveForward: 1 }));
    const first = r.log.all.find((e) => e.type === 'Footstep');
    expect(first).toBeDefined();
    if (first?.type === 'Footstep') {
      expect(first.entityId).toBe('player');
      expect(first.pos.y).toBe(0);
      expect(first.pos).not.toBe(r.p.pos);
      expect(Object.isFrozen(first.pos)).toBe(true);
    }
  });
});

describe('a long mixed run (BR-PL-40, BR-PL-76; T-PL-60)', () => {
  it('keeps the capsule clear, the state in range and the vitals untouched over 6,000 ticks', () => {
    const r = rig(
      world(
        box(10, 0, -10, 12, 1.5, 10),
        box(-12, 0, -3, -10, 3, 3),
        box(-50, 3.0, -50, 50, 4, 50),
      ),
    );
    const rng = createRng(77);
    for (let t = 0; t < 6000; t += 1) {
      step(r, {
        moveForward: Math.round(rng.next() * 2 - 1),
        moveRight: Math.round(rng.next() * 2 - 1),
        lookDeltaX: Math.round((rng.next() - 0.5) * 80),
        sprintHeld: rng.next() < 0.5,
        crouchHeld: rng.next() < 0.3,
        jumpPressed: rng.next() < 0.03,
      });
      expect(clear(r)).toBe(true);
    }
    expect([r.p.health, r.p.armor, r.p.alive]).toEqual([100, 100, true]);
    expect(Math.abs(r.p.pos.x)).toBeLessThanOrEqual(50);
    expect(r.p.yawDeg >= -180 && r.p.yawDeg < 180).toBe(true);
  });
});

// T-PLD-5 (finding F-PLD-6, security-design-player section 5): the spawn domain of 10,000 m plus
// the longest round (a 180-tick countdown and 600 s at 60 Hz, 36,180 ticks) at the sprint cap of
// 0.125 m per tick is 14,522.5 m, far below the 100,000 m limit of the lower units. This runs the
// horizontal half of that arithmetic through the real moveCapsule on a 10 km corridor: no tick
// moves more than a tick of sprint, and the total stays under 36,180 ticks of sprint.
describe('the reach bound (F-PLD-6; T-PLD-5)', () => {
  it('moves at most 0.125 m per tick and 4,522.5 m in 36,180 sprinting ticks', () => {
    const TICKS = 36180;
    const PER_TICK = 0.125;
    const corridor = createCollisionWorld(
      [box(-5, -1, -5000, 5, 0, 5000)],
      box(-5, -1, -5000, 5, 20, 5000),
    );
    const r = rig(corridor);
    let total = 0;
    let worst = 0;
    for (let t = 0; t < TICKS; t += 1) {
      const x = r.p.pos.x;
      const z = r.p.pos.z;
      step(r, { moveForward: 1, sprintHeld: true });
      const moved = Math.hypot(r.p.pos.x - x, r.p.pos.z - z);
      if (moved > worst) worst = moved;
      total += moved;
    }
    expect(worst).toBeLessThanOrEqual(PER_TICK + 1e-6);
    expect(total).toBeLessThanOrEqual(TICKS * PER_TICK + 1e-3);
    // Positive control: the player really sprinted (the 9-tick ramp costs under 0.5 m), so the
    // two bounds above were evaluated near their limits and not on a stalled player.
    expect(total).toBeGreaterThan(TICKS * PER_TICK - 5);
    expect(worst).toBeGreaterThan(PER_TICK - 1e-6);
    expect(Math.abs(r.p.pos.z)).toBeLessThan(5000);
  }, 5000);
});
