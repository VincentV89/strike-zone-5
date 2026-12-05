// moveCapsule and limitDisplacement (T-WN-5 to T-WN-11, T-WN-16, T-WN-17, T-WN-19, T-WN-41,
// T-WN-45, T-WN-46, T-WN-51, T-WN-65; rules BR-WN-M1 to M12, U6).

import { describe, expect, it } from 'vitest';
import type { Aabb, Capsule, Vec3 } from '../sim-core/index';
import { createRng } from '../sim-core/index';
import { COLLISION_CONFIG } from './collision-config';
import { limitDisplacement, moveCapsule } from './move';
import { isCapsuleClear } from './sweep';
import type { CollisionWorld, MoveResult } from './world';
import { createCollisionWorld } from './world';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const SHAPE: Capsule = { radius: 0.35, height: 1.8 };
const OPTS = { stepHeight: COLLISION_CONFIG.STEP_HEIGHT };
const DT = 1 / 60;
const FLOOR = box(-50, -1, -50, 50, 0, 50);
const BOUNDS = box(-50, -1, -50, 50, 20, 50);
const world = (...solids: Aabb[]): CollisionWorld => createCollisionWorld([FLOOR, ...solids], BOUNDS);
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

function run(w: CollisionWorld, start: Vec3, vel: Vec3, frames: number, dt = DT): MoveResult {
  let pos = start;
  let velocity = vel;
  let last: MoveResult = { pos, vel: velocity, grounded: false, hitWall: false };
  for (let i = 0; i < frames; i += 1) {
    last = moveCapsule(w, pos, velocity, SHAPE, dt, OPTS);
    pos = last.pos;
    velocity = last.vel;
  }
  return last;
}

describe('free movement (BR-WN-M11)', () => {
  it('adds no drag on a flat floor', () => {
    const r = moveCapsule(world(), v(0, 0, 0), v(4, 0, 3), SHAPE, DT, OPTS);
    expect(r.pos.x).toBeCloseTo(4 * DT, 9);
    expect(r.pos.z).toBeCloseTo(3 * DT, 9);
    expect(r.pos.y).toBeCloseTo(0, 12);
    expect(r.vel).toEqual(v(4, 0, 3));
    expect(r.grounded).toBe(true);
    expect(r.hitWall).toBe(false);
  });

  it('is deterministic and returns frozen objects', () => {
    const a = moveCapsule(world(), v(1, 0, 2), v(3, 0, -1), SHAPE, DT, OPTS);
    const b = moveCapsule(world(), v(1, 0, 2), v(3, 0, -1), SHAPE, DT, OPTS);
    expect(a).toEqual(b);
    expect(Object.isFrozen(a) && Object.isFrozen(a.pos) && Object.isFrozen(a.vel)).toBe(true);
  });

  it('dt 0 returns the pushed-out clamped pose with the velocity unchanged (BR-WN-M10)', () => {
    const r = moveCapsule(world(), v(2, 0, 2), v(9, 0, 9), SHAPE, 0, OPTS);
    expect(r.pos).toEqual(v(2, 0, 2));
    expect(r.vel).toEqual(v(9, 0, 9));
    expect(r.grounded).toBe(true);
    const inside = moveCapsule(world(box(1, 0, -1, 3, 0.9, 1)), v(2, 0.5, 0), v(0, 0, 0), SHAPE, 0, OPTS);
    expect(inside.pos.y).toBeCloseTo(0.9, 9);
  });
});

describe('floors, falls and ceilings (BR-WN-M6, M9, T-WN-7, T-WN-19)', () => {
  it('lands on the floor and zeroes vertical velocity', () => {
    const r = run(world(), v(0, 3, 0), v(0, -10, 0), 90);
    expect(r.pos.y).toBeCloseTo(0, 9);
    expect(r.vel.y).toBeCloseTo(0, 12);
    expect(r.grounded).toBe(true);
  });

  it('never passes a floor of any thickness, however fast the fall', () => {
    const thin = createCollisionWorld([box(-50, -0.1, -50, 50, 0, 50)], BOUNDS);
    const r = moveCapsule(thin, v(0, 15, 0), v(0, -5000, 0), SHAPE, DT, OPTS);
    expect(r.pos.y).toBeCloseTo(0, 9);
    expect(r.grounded).toBe(true);
  });

  it('a rising capsule is never grounded and stops at a ceiling', () => {
    const w = world(box(-50, 3, -50, 50, 4, 50));
    const up = moveCapsule(w, v(0, 0, 0), v(0, 6, 0), SHAPE, DT, OPTS);
    expect(up.grounded).toBe(false);
    const hit = moveCapsule(w, v(0, 1.15, 0), v(0, 30, 0), SHAPE, DT, OPTS);
    expect(hit.pos.y).toBeCloseTo(3 - SHAPE.height, 9);
    expect(hit.vel.y).toBeLessThanOrEqual(0);
    expect(hit.grounded).toBe(false);
  });

  it('reports not grounded in mid air', () => {
    const r = moveCapsule(world(), v(0, 5, 0), v(0, 0, 0), SHAPE, DT, OPTS);
    expect(r.grounded).toBe(false);
  });
});

describe('walls (BR-WN-M8, T-WN-10)', () => {
  const wall = box(3, 0, -50, 3.5, 3, 50);

  it('stops at the wall face and keeps the tangential velocity (slide)', () => {
    const r = run(world(wall), v(2, 0, 0), v(5, 0, 5), 120);
    expect(r.pos.x).toBeCloseTo(3 - SHAPE.radius, 5);
    expect(r.pos.z).toBeGreaterThan(8);
    expect(r.vel.x).toBeCloseTo(0, 9);
    expect(r.vel.z).toBeCloseTo(5, 9);
  });

  it('sets hitWall on the contact call only', () => {
    const w = world(wall);
    const touching = moveCapsule(w, v(2.64, 0, 0), v(5, 0, 0), SHAPE, DT, OPTS);
    expect(touching.hitWall).toBe(true);
    const free = moveCapsule(w, v(0, 0, 0), v(5, 0, 0), SHAPE, DT, OPTS);
    expect(free.hitWall).toBe(false);
  });

  it('slides around a box corner without sticking', () => {
    const w = world(box(3, 0, 0, 5, 3, 5));
    const r = run(w, v(2.2, 0, -1), v(2, 0, 6), 240);
    expect(r.pos.z).toBeGreaterThan(5);
  });
});

describe('no tunnelling (BR-WN-M3, T-WN-9)', () => {
  it('never crosses a 0.1 m wall at game speeds, nor at 30 m/s, from many offsets and headings', () => {
    const w = world(box(5, 0, -50, 5.1, 3, 50));
    const rng = createRng(2024);
    let crossings = 0;
    let cases = 0;
    for (let i = 0; i < 600; i += 1) {
      const speed = i % 3 === 0 ? 30 : i % 3 === 1 ? 7.5 : 12;
      const heading = (rng.next() - 0.5) * 1.2;
      const startX = 4 + rng.next() * 0.64;
      let pos: Vec3 = v(startX - 0.1, 0, (rng.next() - 0.5) * 20);
      let vel: Vec3 = v(Math.cos(heading) * speed, 0, Math.sin(heading) * speed);
      for (let f = 0; f < 6; f += 1) {
        const r = moveCapsule(w, pos, vel, SHAPE, DT, OPTS);
        pos = r.pos;
        vel = r.vel;
        if (pos.x > 5.1) crossings += 1;
      }
      cases += 1;
    }
    expect(cases).toBe(600);
    expect(crossings).toBe(0);
  });
});

describe('step-up (BR-WN-M5, T-WN-16)', () => {
  it('climbs a 0.4 m riser and keeps its speed', () => {
    const w = world(box(2, 0, -10, 6, 0.4, 10));
    const r = run(w, v(0, 0, 0), v(4, 0, 0), 90);
    expect(r.pos.y).toBeCloseTo(0.4, 9);
    expect(r.pos.x).toBeGreaterThan(5);
    expect(r.grounded).toBe(true);
  });

  it('is blocked by a 0.45 m riser', () => {
    const w = world(box(2, 0, -10, 6, 0.45, 10));
    const r = run(w, v(0, 0, 0), v(4, 0, 0), 90);
    expect(r.pos.x).toBeLessThan(2);
    expect(r.pos.y).toBeCloseTo(0, 9);
  });

  it('does not step up while rising or when the step height is 0', () => {
    const w = world(box(2, 0, -10, 6, 0.4, 10));
    const none = moveCapsule(w, v(1.64, 0, 0), v(4, 0, 0), SHAPE, DT, { stepHeight: 0 });
    expect(none.pos.y).toBeCloseTo(0, 9);
    const rising = moveCapsule(w, v(1.64, 0, 0), v(4, 5, 0), SHAPE, DT, OPTS);
    expect(rising.pos.x).toBeLessThan(2);
  });

  it('climbs a staircase whose tops are built from cumulative sums (T-WN-46, D-WN-22)', () => {
    const solids: Aabb[] = [];
    let top = 0;
    for (let i = 0; i < 5; i += 1) {
      top += 0.4;
      solids.push(box(2 + i * 1.5, 0, -10, 3.5 + i * 1.5, top, 10));
    }
    expect(solids[2]?.max.y).not.toBe(1.2);
    const w = world(...solids);
    let pos: Vec3 = v(0, 0, 0);
    let vel: Vec3 = v(3, 0, 0);
    for (let i = 0; i < 400; i += 1) {
      const r = moveCapsule(w, pos, vel, SHAPE, DT, OPTS);
      pos = r.pos;
      vel = r.vel;
    }
    expect(pos.y).toBeCloseTo(top, 9);
    expect(pos.x).toBeGreaterThan(9);
  });

  it('steps down a ledge of 0.3 m in one call and stays grounded (BR-WN-M6)', () => {
    const w = world(box(-10, 0, -10, 2, 0.3, 10));
    let r = run(w, v(1, 0.3, 0), v(4, 0, 0), 40);
    expect(r.pos.y).toBeCloseTo(0, 9);
    expect(r.grounded).toBe(true);
    r = moveCapsule(w, v(1.9, 0.3, 0), v(8, 0, 0), SHAPE, DT, OPTS);
    expect(r.pos.x).toBeGreaterThan(2);
  });
});

describe('kinematic callers (BR-WN-M12, T-WN-45)', () => {
  it('follow descending stairs with vel.y 0 and fall with the kinematic speed after losing the ground', () => {
    const w = world(box(-10, 0, -10, 2, 2, 10), box(-10, 0, -10, 1, 2.2, 10));
    // Walk off the 2.2 m block: the snap range is 0.42 m, so the capsule stays in the air.
    let r = moveCapsule(w, v(0.5, 2.2, 0), v(6, 0, 0), SHAPE, DT, OPTS);
    expect(r.pos.x).toBeGreaterThan(0.5);
    for (let i = 0; i < 40 && r.grounded; i += 1) {
      r = moveCapsule(w, r.pos, v(6, 0, 0), SHAPE, DT, OPTS);
    }
    expect(r.grounded).toBe(false);
    let frames = 0;
    while (!r.grounded && frames < 200) {
      r = moveCapsule(w, r.pos, v(0, -COLLISION_CONFIG.KINEMATIC_FALL_SPEED, 0), SHAPE, DT, OPTS);
      frames += 1;
    }
    expect(r.grounded).toBe(true);
    expect(frames).toBeLessThan(200);
  });

  it('walks down a staircase of 0.2 m risers with vel.y 0 and ends on the floor', () => {
    const solids: Aabb[] = [];
    for (let i = 0; i < 5; i += 1) solids.push(box(i * 1.0, 0, -10, i * 1.0 + 1.0, 1 - i * 0.2, 10));
    const w = world(...solids);
    let pos: Vec3 = v(0.3, 1, 0);
    let grounded = true;
    for (let i = 0; i < 200; i += 1) {
      const r = moveCapsule(w, pos, v(2, 0, 0), SHAPE, DT, OPTS);
      pos = r.pos;
      grounded = r.grounded;
      expect(grounded).toBe(true);
    }
    expect(pos.x).toBeGreaterThan(5);
    expect(pos.y).toBeLessThan(0.3);
  });
});

describe('bounds clamp (BR-WN-M7, T-WN-5)', () => {
  it('keeps the footprint inside the bounds, zeroes the velocity and sets hitWall', () => {
    const w = createCollisionWorld([box(-5, -1, -5, 5, 0, 5)], box(-5, -1, -5, 5, 10, 5));
    let pos: Vec3 = v(4, 0, 0);
    let vel: Vec3 = v(10, 0, 0);
    let everHit = false;
    let r: MoveResult = { pos, vel, grounded: true, hitWall: false };
    for (let i = 0; i < 30; i += 1) {
      r = moveCapsule(w, pos, vel, SHAPE, DT, OPTS);
      pos = r.pos;
      vel = r.vel;
      everHit = everHit || r.hitWall;
    }
    expect(r.pos.x).toBeCloseTo(5 - SHAPE.radius, 9);
    expect(r.vel.x).toBeCloseTo(0, 12);
    expect(everHit).toBe(true);
  });

  it('uses the bounds centre on an axis narrower than the capsule', () => {
    const w = createCollisionWorld([box(-0.3, -1, -5, 0.3, 0, 5)], box(-0.3, -1, -5, 0.3, 10, 5));
    const r = moveCapsule(w, v(0.1, 0, 0), v(1, 0, 0), SHAPE, DT, OPTS);
    expect(r.pos.x).toBeCloseTo(0, 12);
  });

  it('pushes a pose that starts beyond the bounds back inside', () => {
    const r = moveCapsule(world(), v(60, 0, 0), v(0, 0, 0), SHAPE, DT, OPTS);
    expect(r.pos.x).toBeCloseTo(50 - SHAPE.radius, 9);
  });

  it('stops a capsule on the bounds plane when no authored floor exists (D-WN-20)', () => {
    const none = createCollisionWorld([], BOUNDS);
    const r = run(none, v(0, 3, 0), v(0, -20, 0), 60);
    expect(r.pos.y).toBeCloseTo(BOUNDS.min.y, 9);
    expect(r.grounded).toBe(true);
  });
});

describe('push-out of an overlapping start pose (BR-WN-M2, T-WN-8)', () => {
  it('leaves through the shortest axis: up when the top is closest', () => {
    const w = world(box(-2, 0, -2, 2, 0.2, 2));
    const r = moveCapsule(w, v(0, 0, 0), v(0, 0, 0), SHAPE, DT, OPTS);
    expect(r.pos.y).toBeCloseTo(0.2, 9);
  });

  it('leaves sideways when a wall is closer than the top', () => {
    const w = world(box(1, 0, -5, 1.5, 3, 5));
    const r = moveCapsule(w, v(0.8, 0, 0), v(0, 0, 0), SHAPE, DT, OPTS);
    expect(r.pos.x).toBeCloseTo(1 - SHAPE.radius, 9);
    expect(r.pos.y).toBeCloseTo(0, 12);
  });

  it('is never stuck: a pose inside a thick block ends clear', () => {
    const w = world(box(-3, 0, -3, 3, 4, 3));
    const r = moveCapsule(w, v(0.2, 0.5, 0.1), v(1, 0, 0), SHAPE, DT, OPTS);
    expect(r.pos.y > 3.99 || Math.abs(r.pos.x) > 3.3 || Math.abs(r.pos.z) > 3.3).toBe(true);
  });
});

describe('numeric extremes (T-WN-41, T-WN-51, T-WN-65)', () => {
  it('returns finite results for huge velocities and time steps (AM-NFR-WN-2)', () => {
    const w = world(box(5, 0, -50, 5.5, 3, 50));
    const cases: [number, number][] = [
      [1e9, DT],
      [1e200, DT],
      [1e308, 10],
      [Number.MAX_VALUE, Number.MAX_VALUE],
      [-1e308, 10],
    ];
    for (const [speed, dt] of cases) {
      for (const dir of [v(speed, 0, 0), v(speed, speed, speed), v(0, -speed, 0), v(-speed, 0, speed)]) {
        const r = moveCapsule(w, v(0, 0, 0), dir, SHAPE, dt, OPTS);
        for (const c of [r.pos.x, r.pos.y, r.pos.z, r.vel.x, r.vel.y, r.vel.z]) {
          expect(Number.isFinite(c), JSON.stringify([speed, dt])).toBe(true);
        }
        expect(Math.abs(r.pos.x)).toBeLessThanOrEqual(50);
      }
    }
  });

  it('truncates the horizontal displacement to 2.8 m and keeps the direction', () => {
    const lim = limitDisplacement(10, 10, 2.8);
    expect(Math.hypot(lim[0], lim[1])).toBeCloseTo(2.8, 12);
    expect(lim[0]).toBeCloseTo(lim[1], 12);
    expect(limitDisplacement(1, 2, 2.8)).toEqual([1, 2]);
    expect(limitDisplacement(0, 0, 2.8)).toEqual([0, 0]);
  });

  it('limitDisplacement: 17 by 17 magnitudes and four sign pairs stay finite, capped and aligned', () => {
    const mags = [1e-320, 1e-300, 1e-200, 1e-100, 1e-20, 1e-6, 1e-3, 0.5, 1, 3, 100, 1e6, 1e20, 1e100, 1e200, 1e300, Number.MAX_VALUE];
    const signs: [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    const cap = 2.8;
    let cases = 0;
    let truncated = 0;
    for (const a of mags) {
      for (const b of mags) {
        for (const [sa, sb] of signs) {
          const ra = sa * a;
          const rb = sb * b;
          const [x, z] = limitDisplacement(ra, rb, cap);
          cases += 1;
          expect(Number.isFinite(x) && Number.isFinite(z)).toBe(true);
          expect(Math.hypot(x, z)).toBeLessThanOrEqual(cap * (1 + 1e-12));
          if (Math.hypot(ra, rb) > cap) {
            truncated += 1;
            const m = Math.max(Math.abs(ra), Math.abs(rb));
            const unit = Math.hypot(ra / m, rb / m);
            expect((x * (ra / m) + z * (rb / m)) / (Math.hypot(x, z) * unit)).toBeGreaterThan(1 - 1e-12);
          } else {
            expect([x, z]).toEqual([ra, rb]);
          }
        }
      }
    }
    expect(cases).toBe(1156);
    expect(truncated).toBeGreaterThan(800);
  });

  it('saturates an infinite product instead of freezing or returning NaN', () => {
    expect(limitDisplacement(Infinity, 0, 2.8)).toEqual([2.8, 0]);
    expect(limitDisplacement(-Infinity, Infinity, 2.8)[0]).toBeLessThan(0);
  });
});

describe('moveCapsule on a hand-built world (consumer fixtures)', () => {
  it('works on a plain literal world', () => {
    const literal: CollisionWorld = { solids: [FLOOR], bounds: BOUNDS };
    const r = moveCapsule(literal, v(0, 0, 0), v(1, 0, 0), SHAPE, DT, OPTS);
    expect(r.pos.x).toBeCloseTo(DT, 12);
  });
});

// Stance and clearance (RW-WN-4, rule X1, T-WN-77): the caller never passes a shape that is not
// clear at its pose, because the push-out may choose a long horizontal exit.
describe('stance under a low ceiling (T-WN-77, rule X1)', () => {
  const low = world(box(-10, 1.5, -10, 10, 2.5, 10));
  const crouched: Capsule = { radius: 0.35, height: 1.2 };

  it('tells standing not clear and crouched clear under a 1.5 m ceiling slab', () => {
    expect(isCapsuleClear(low, v(0, 0, 0), SHAPE)).toBe(false);
    expect(isCapsuleClear(low, v(0, 0, 0), crouched)).toBe(true);
  });

  it('a crouched capsule stays in place, and a standing shape that is not clear is pushed out sideways', () => {
    const stay = moveCapsule(low, v(0, 0, 0), v(0, 0, 0), crouched, DT, OPTS);
    expect(stay.pos).toEqual(v(0, 0, 0));
    // A crouched capsule moves normally under the slab: one tick at 2.5 m/s covers 2.5 / 60 m.
    const walk = moveCapsule(low, v(0, 0, 0), v(2.5, 0, 0), crouched, DT, OPTS);
    expect(walk.pos.x).toBeCloseTo(2.5 / 60, 9);
    expect(walk.grounded).toBe(true);
    const forced = moveCapsule(low, v(0, 0, 0), v(0, 0, 0), SHAPE, DT, OPTS);
    // Documented hazard: the exit is the slab edge, about ten metres away. A caller checks first.
    expect(Math.abs(forced.pos.x) + Math.abs(forced.pos.z)).toBeGreaterThan(5);
    expect(Number.isFinite(forced.pos.x)).toBe(true);
  });
});

// A hand-made world with a NaN bound (RR-WND-1, T-WNN-4). CollisionWorld is not stamped, so
// moveCapsule does not validate it: the pose comes back with a NaN component and nothing throws.
// This pins today's behaviour; a change to a finite pose or a throw makes this test red on purpose,
// so the change is seen. Consumers build worlds with createCollisionWorld and keep finite-state gates.
describe('hand-made world with a NaN bound (RR-WND-1, T-WNN-4)', () => {
  it('returns a non-finite pose without throwing', () => {
    const real = world();
    const broken: CollisionWorld = {
      solids: real.solids,
      bounds: { min: { x: NaN, y: -1, z: -50 }, max: { x: 50, y: 20, z: 50 } },
    };
    let out: MoveResult | undefined;
    expect(() => {
      out = moveCapsule(broken, v(0, 0, 0), v(1, 0, 0), SHAPE, DT, OPTS);
    }).not.toThrow();
    expect(Number.isNaN(out?.pos.x)).toBe(true);
    // The same call on the real world is finite, so the NaN comes from the bound only.
    expect(Number.isFinite(moveCapsule(real, v(0, 0, 0), v(1, 0, 0), SHAPE, DT, OPTS).pos.x)).toBe(true);
  });
});
