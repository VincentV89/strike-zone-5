// Movement: speed classes, the linear ramp, sprint rules, the exact jump and the footstep stride
// (T-PL-9 to T-PL-19, T-PL-27 to T-PL-31, T-PL-62, T-PL-105; rules BR-PL-20 to BR-PL-25, BR-PL-30
// to BR-PL-37, BR-PL-81; decisions D-PL-8 to D-PL-11, D-PL-24; SD-PL-6). The real moveCapsule is
// used, never a stub: the jump and wall numbers depend on its contact rules.

import { describe, expect, it } from 'vitest';
import type { Aabb, Vec3 } from '../sim-core/index';
import { isCapsuleClear } from '../world-collision/index';
import { capsule } from '../sim-core/index';
import type { CollisionWorld } from '../world-collision/index';
import { createCollisionWorld } from '../world-collision/index';
import { classSpeed, stepMotion, strideStep } from './motion';
import type { MotionContext, MotionInput, MotionResult, MotionState } from './motion';
import { PLAYER_CONFIG } from './player-config';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const FLOOR = box(-50, -1, -50, 50, 0, 50);
const BOUNDS = box(-50, -1, -50, 50, 20, 50);
const world = (...solids: Aabb[]): CollisionWorld => createCollisionWorld([FLOOR, ...solids], BOUNDS);
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

const STAND = PLAYER_CONFIG.STAND_HEIGHT;
const CROUCH = PLAYER_CONFIG.CROUCH_HEIGHT;
const IDLE: MotionInput = { moveForward: 0, moveRight: 0, sprintHeld: false, jumpPressed: false };
const FORWARD: MotionInput = { ...IDLE, moveForward: 1 };
const ctx = (over: Partial<MotionContext> = {}): MotionContext => ({
  capsuleHeight: STAND,
  yawDeg: 0,
  wantsScope: false,
  ...over,
});
const REST: MotionState = { pos: v(0, 0, 0), vel: v(0, 0, 0), grounded: true };
const speedOf = (r: { readonly vel: Vec3 }): number => Math.hypot(r.vel.x, r.vel.z);

function run(
  start: MotionState,
  ticks: number,
  input: MotionInput | ((t: number) => MotionInput),
  context: MotionContext = ctx(),
  w: CollisionWorld = world(),
): MotionResult[] {
  const out: MotionResult[] = [];
  let state = start;
  for (let t = 0; t < ticks; t += 1) {
    const r = stepMotion(state, typeof input === 'function' ? input(t) : input, context, w);
    out.push(r);
    state = r;
  }
  return out;
}

describe('classSpeed (BR-PL-20; T-PL-19)', () => {
  it('is 2.5 below the standing height, 7.5 when sprinting and 5.0 otherwise', () => {
    expect(classSpeed(CROUCH, false)).toBe(2.5);
    expect(classSpeed(CROUCH, true)).toBe(2.5);
    expect(classSpeed(1.79, true)).toBe(2.5);
    expect(classSpeed(STAND, false)).toBe(5.0);
    expect(classSpeed(STAND, true)).toBe(7.5);
  });
});

describe('the linear ramp (BR-PL-23, BR-PL-24; T-PL-9 to T-PL-11, T-PL-13)', () => {
  it('reaches the class speed on tick 9 and not before: walk, sprint and crouch', () => {
    const cases: Array<readonly [MotionInput, MotionContext, number]> = [
      [FORWARD, ctx(), 5.0],
      [{ ...FORWARD, sprintHeld: true }, ctx(), 7.5],
      [{ ...FORWARD, sprintHeld: true }, ctx({ capsuleHeight: CROUCH }), 2.5],
    ];
    for (const [input, context, target] of cases) {
      const trace = run(REST, 12, input, context);
      expect(speedOf(trace[7] as MotionResult)).toBeLessThan(target - 1e-6);
      expect(speedOf(trace[8] as MotionResult)).toBeCloseTo(target, 12);
      expect(speedOf(trace[11] as MotionResult)).toBeCloseTo(target, 12);
    }
  });

  it('adds exactly class / 9 per tick', () => {
    const trace = run(REST, 3, FORWARD);
    expect(speedOf(trace[0] as MotionResult)).toBeCloseTo(5 / 9, 12);
    expect(speedOf(trace[1] as MotionResult)).toBeCloseTo(10 / 9, 12);
    expect(speedOf(trace[2] as MotionResult)).toBeCloseTo(15 / 9, 12);
  });

  it('stops from 5.0 in nine ticks and from 7.5 after a sprint release in fourteen', () => {
    const fromWalk = run({ ...REST, vel: v(0, 0, -5) }, 12, IDLE);
    expect(speedOf(fromWalk[7] as MotionResult)).toBeGreaterThan(0);
    expect(speedOf(fromWalk[8] as MotionResult)).toBe(0);
    const fromSprint = run({ ...REST, vel: v(0, 0, -7.5) }, 16, IDLE);
    expect(speedOf(fromSprint[12] as MotionResult)).toBeGreaterThan(0);
    expect(speedOf(fromSprint[13] as MotionResult)).toBe(0);
  });

  it('takes eighteen ticks to reverse from +5 to -5', () => {
    const trace = run({ ...REST, vel: v(0, 0, -5) }, 20, { ...IDLE, moveForward: -1 });
    expect((trace[16] as MotionResult).vel.z).toBeLessThan(5 - 1e-6);
    expect((trace[17] as MotionResult).vel.z).toBeCloseTo(5, 12);
  });

  it('uses the same ramp in the air', () => {
    const start: MotionState = { pos: v(0, 10, 0), vel: v(0, 0, 0), grounded: false };
    const trace = run(start, 9, FORWARD);
    expect(speedOf(trace[8] as MotionResult)).toBeCloseTo(5, 12);
    expect((trace[8] as MotionResult).grounded).toBe(false);
  });

  it('holds the class speed over 120 ticks within 2 percent', () => {
    for (const [input, context, target] of [
      [FORWARD, ctx(), 5],
      [{ ...FORWARD, sprintHeld: true }, ctx(), 7.5],
      [FORWARD, ctx({ capsuleHeight: CROUCH }), 2.5],
    ] as const) {
      const last = run(REST, 120, input, context, createCollisionWorld([FLOOR], box(-500, -1, -500, 500, 20, 500))).at(-1);
      expect(Math.abs(speedOf(last as MotionResult) - target) / target).toBeLessThan(0.02);
    }
  });
});

describe('the wish vector (BR-PL-21; T-PL-12)', () => {
  it('does not make a diagonal faster, for any pair of axis values', () => {
    const diagonal = run(REST, 10, { ...IDLE, moveForward: 1, moveRight: 1 });
    expect(speedOf(diagonal[9] as MotionResult)).toBeCloseTo(5, 9);
    for (let a = -1; a <= 1; a += 0.01) {
      for (let b = -1; b <= 1; b += 0.05) {
        const r = run(REST, 9, { ...IDLE, moveForward: a, moveRight: b })[8] as MotionResult;
        expect(speedOf(r)).toBeLessThanOrEqual(5 + 1e-9);
      }
    }
  });

  it('walks along the facing: yaw 90 faces -X and strafe goes to its right', () => {
    const facing = run(REST, 9, FORWARD, ctx({ yawDeg: 90 }))[8] as MotionResult;
    expect(facing.vel.x).toBeCloseTo(-5, 9);
    expect(facing.vel.z).toBeCloseTo(0, 9);
    const strafe = run(REST, 9, { ...IDLE, moveRight: 1 }, ctx({ yawDeg: 0 }))[8] as MotionResult;
    expect(strafe.vel.x).toBeCloseTo(5, 9);
    expect(strafe.vel.z).toBeCloseTo(0, 9);
  });
});

describe('sprint rules (BR-PL-22; T-PL-14 to T-PL-18)', () => {
  const sprint = (input: Partial<MotionInput>, context: MotionContext = ctx()): number =>
    speedOf(run(REST, 12, { ...IDLE, sprintHeld: true, ...input }, context)[11] as MotionResult);

  it('needs a forward component', () => {
    expect(sprint({ moveForward: 0 })).toBeCloseTo(0, 12);
    expect(sprint({ moveForward: 0, moveRight: 1 })).toBeCloseTo(5, 12);
    expect(sprint({ moveForward: -1 })).toBeCloseTo(5, 12);
  });

  it('is off while crouched, while rising and while scoped', () => {
    expect(sprint({ moveForward: 1 }, ctx({ capsuleHeight: CROUCH }))).toBeCloseTo(2.5, 12);
    expect(sprint({ moveForward: 1 }, ctx({ capsuleHeight: 1.5 }))).toBeCloseTo(2.5, 12);
    expect(sprint({ moveForward: 1 }, ctx({ wantsScope: true }))).toBeCloseTo(5, 12);
  });

  it('counts a forward and strafe diagonal as a sprint (documents OI-PL-2)', () => {
    expect(sprint({ moveForward: 1, moveRight: 1 })).toBeCloseTo(7.5, 9);
    expect(sprint({ moveForward: 1 })).toBeCloseTo(7.5, 12);
  });
});

describe('jump and gravity (BR-PL-30 to BR-PL-34; T-PL-27 to T-PL-31)', () => {
  function jumpTrace(start: MotionState, w: CollisionWorld, ticks: number): MotionResult[] {
    return run(start, ticks, (t) => ({ ...IDLE, jumpPressed: t === 0 }), ctx(), w);
  }

  it('peaks at 1.0 m within 1e-4 and lands after 38 ticks', () => {
    const trace = jumpTrace(REST, world(), 60);
    const peak = Math.max(...trace.map((r) => r.pos.y));
    expect(Math.abs(peak - PLAYER_CONFIG.JUMP_PEAK_M)).toBeLessThan(1e-4);
    const landing = trace.findIndex((r) => r.grounded);
    expect(landing).toBe(37);
    expect(trace[37]?.pos.y).toBe(0);
    expect(trace.slice(0, 37).every((r) => !r.grounded)).toBe(true);
    expect(trace.at(-1)?.vel.y).toBe(0);
  });

  it('uses the average vertical velocity: the first tick rises by v0 dt minus g dt^2 / 2', () => {
    const first = jumpTrace(REST, world(), 1)[0] as MotionResult;
    const dt = 1 / 60;
    expect(first.pos.y).toBeCloseTo(PLAYER_CONFIG.JUMP_SPEED * dt - 0.5 * 20 * dt * dt, 9);
    expect(first.vel.y).toBeCloseTo(PLAYER_CONFIG.JUMP_SPEED - 20 * dt, 12);
  });

  it('drops a press in the air and a press one tick before landing (no buffer, no second jump)', () => {
    const airborne: MotionState = { pos: v(0, 5, 0), vel: v(0, 0, 0), grounded: false };
    const fall = run(airborne, 3, { ...IDLE, jumpPressed: true });
    expect(fall[0]?.vel.y).toBeCloseTo(-20 / 60, 12);
    expect(fall[1]?.vel.y).toBeCloseTo(-40 / 60, 12);
    // A press at tick 36 (the last tick in the air) is not buffered: tick 37 lands and stays down.
    const early = run(REST, 45, (t) => ({ ...IDLE, jumpPressed: t === 0 || t === 36 }));
    expect(early[37]?.grounded).toBe(true);
    expect(early[38]?.pos.y).toBe(0);
    expect(early[44]?.pos.y).toBe(0);
  });

  it('stays grounded at rest and keeps vertical velocity at 0', () => {
    for (const r of run(REST, 30, IDLE)) {
      expect(r.grounded).toBe(true);
      expect(r.vel.y).toBe(0);
      expect(r.pos.y).toBe(0);
    }
  });

  it('stops the rise at a ceiling and falls, never overlapping it (T-PL-31)', () => {
    const w = world(box(-50, 1.9, -50, 50, 2.9, 50));
    const trace = jumpTrace(REST, w, 60);
    for (const r of trace) {
      expect(isCapsuleClear(w, r.pos, capsule(0.35, STAND))).toBe(true);
    }
    expect(Math.max(...trace.map((r) => r.pos.y))).toBeLessThanOrEqual(0.1 + 1e-6);
    expect(trace.at(-1)?.grounded).toBe(true);
  });

  it('has no terminal velocity and no fall damage input: a 10 m fall lands grounded', () => {
    const start: MotionState = { pos: v(0, 10, 0), vel: v(0, 0, 0), grounded: false };
    const trace = run(start, 120, IDLE);
    expect(trace.at(-1)?.grounded).toBe(true);
    expect(trace.at(-1)?.pos.y).toBe(0);
    expect(Math.min(...trace.map((r) => r.vel.y))).toBeLessThan(-10);
  });
});

describe('collision through moveCapsule (BR-PL-25, BR-PL-35, BR-PL-40; T-PL-32)', () => {
  it('removes the blocked velocity component and keeps the tangential one', () => {
    const wall = world(box(2, 0, -50, 3, 3, 50));
    const diagonal = run(REST, 150, { ...IDLE, moveForward: 1, moveRight: 1 }, ctx({ yawDeg: -45 }), wall);
    const last = diagonal.at(-1) as MotionResult;
    expect(last.pos.x).toBeLessThanOrEqual(2 - 0.35 + 1e-6);
    expect(Math.abs(last.vel.x)).toBeLessThan(1e-6);
  });

  it('never overlaps a long wall when sprinting into it at twelve angles', () => {
    const wall = world(box(4, 0, -50, 5, 3, 50), box(-5, 0, -50, -4, 3, 50), box(-50, 0, 4, 50, 3, 5), box(-50, 0, -5, 50, 3, -4));
    for (let angle = 0; angle < 360; angle += 30) {
      const trace = run(REST, 300, { ...IDLE, moveForward: 1, sprintHeld: true }, ctx({ yawDeg: angle }), wall);
      for (const r of trace) {
        expect(isCapsuleClear(wall, r.pos, capsule(0.35, STAND))).toBe(true);
      }
    }
  });

  it('climbs a 0.3 m step and stays inside the bounds clamp', () => {
    const step = world(box(2, 0, -50, 50, 0.3, 50));
    const trace = run(REST, 120, FORWARD, ctx({ yawDeg: -90 }), step);
    expect(trace.at(-1)?.pos.y).toBeCloseTo(0.3, 6);
    const inside = run(REST, 600, { ...IDLE, moveForward: 1, sprintHeld: true }, ctx({ yawDeg: -90 }));
    expect(inside.at(-1)?.pos.x).toBeLessThanOrEqual(50 - 0.35 + 1e-6);
    expect(inside.at(-1)?.pos.x).toBeGreaterThan(49);
  });
});

describe('strideStep (BR-PL-81; T-PL-62, T-PL-105; SD-PL-6)', () => {
  const stride = PLAYER_CONFIG.STRIDE_M;
  const cap = PLAYER_CONFIG.STRIDE_STEP_CAP_M;

  it('adds the horizontal displacement and emits one footstep per stride with the remainder kept', () => {
    let value = 0;
    let steps = 0;
    for (let i = 0; i < 120; i += 1) {
      const r = strideStep(v(i * 0.1, 0, 0), v((i + 1) * 0.1, 0, 0), true, STAND, value);
      value = r.value;
      if (r.footstep) steps += 1;
      expect(value >= 0 && value < stride).toBe(true);
    }
    expect(steps).toBe(6);
    expect(value).toBeCloseTo(12 - 6 * stride, 9);
  });

  it('counts a sprint of 1,000 ticks at 7.5 m/s as 62 footsteps', () => {
    let value = 0;
    let steps = 0;
    for (let i = 0; i < 1000; i += 1) {
      const r = strideStep(v(0, 0, -i * cap), v(0, 0, -(i + 1) * cap), true, STAND, value);
      value = r.value;
      if (r.footstep) steps += 1;
    }
    expect(steps).toBe(62);
  });

  it('ignores vertical movement and carries the value when crouched, partly risen or airborne', () => {
    expect(strideStep(v(0, 0, 0), v(0, 5, 0), true, STAND, 0.5)).toEqual({ value: 0.5, footstep: false });
    expect(strideStep(v(0, 0, 0), v(1, 0, 0), false, STAND, 0.5)).toEqual({ value: 0.5, footstep: false });
    expect(strideStep(v(0, 0, 0), v(1, 0, 0), true, CROUCH, 0.5)).toEqual({ value: 0.5, footstep: false });
    expect(strideStep(v(0, 0, 0), v(1, 0, 0), true, 1.79, 0.5)).toEqual({ value: 0.5, footstep: false });
  });

  it('caps a one-tick displacement of tens of metres at 0.125 m (depenetration)', () => {
    const r = strideStep(v(0, 0, 0), v(30, 0, 40), true, STAND, 0.5);
    expect(r.footstep).toBe(false);
    expect(r.value).toBeCloseTo(0.5 + cap, 12);
    const edge = strideStep(v(0, 0, 0), v(30, 0, 40), true, STAND, stride - 0.01);
    expect(edge.footstep).toBe(true);
    expect(edge.value).toBeGreaterThanOrEqual(0);
    expect(edge.value).toBeLessThan(stride);
  });

  it('passes a non-finite displacement on as a non-finite value for the gate', () => {
    expect(Number.isFinite(strideStep(v(0, 0, 0), v(NaN, 0, 0), true, STAND, 0).value)).toBe(false);
  });
});
