// Movement, overlap and surface properties of world-collision at the designed size
// (T-WN-1, T-WN-4 to T-WN-11, T-WN-16, T-WN-17, T-WN-19, T-WN-42, T-WN-46, T-WN-49, T-WN-51, T-WN-54;
// invariant IV-WN-8: a move never ends overlapping a solid unless it reports hitWall).
// Gravity is integrated by the tests, as in the player: moveCapsule applies none.

import { describe, expect, it } from 'vitest';
import type { Aabb, Capsule, Vec3 } from '../sim-core/index';
import { InvariantError, createRng } from '../sim-core/index';
import { COLLISION_CONFIG } from './collision-config';
import { groundHeight } from './ground';
import { moveCapsule } from './move';
import { hasLineOfSight, raycast } from './raycast';
import { isCapsuleClear, sweepCapsule } from './sweep';
import type { CollisionWorld, MoveResult } from './world';
import { createCollisionWorld } from './world';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const STAND: Capsule = { radius: 0.35, height: 1.8 };
const CROUCH: Capsule = { radius: 0.35, height: 1.2 };
const OPTS = { stepHeight: COLLISION_CONFIG.STEP_HEIGHT };
const DT = 1 / 60;
const EPS = COLLISION_CONFIG.CONTACT_EPS;
const BOUNDS = box(-50, -1, -50, 50, 20, 50);
const FLOOR = box(-50, -1, -50, 50, 0, 50);
const world = (...solids: Aabb[]): CollisionWorld => createCollisionWorld([FLOOR, ...solids], BOUNDS);

function step(w: CollisionWorld, pos: Vec3, vel: Vec3, shape: Capsule = STAND): MoveResult {
  return moveCapsule(w, pos, vel, shape, DT, OPTS);
}

describe('T-WN-1: resting on an authored floor with its top at y = 1', () => {
  it('lands at pos.y = 1, is clear and grounded', () => {
    const w = createCollisionWorld([box(-50, 0, -50, 50, 1, 50)], BOUNDS);
    let r = step(w, v(0, 4, 0), v(0, 0, 0));
    for (let i = 0; i < 120; i += 1) r = step(w, r.pos, v(0, r.grounded ? 0 : r.vel.y - 20 * DT, 0));
    expect(r.pos.y).toBeCloseTo(1, 9);
    expect(r.grounded).toBe(true);
    expect(isCapsuleClear(w, r.pos, STAND)).toBe(true);
  });
});

describe('T-WN-4: the overlap predicate', () => {
  const w = world(box(5, 0, 5, 9, 3, 9));
  const r = STAND.radius;

  it('face contact is clear and 2e-6 m of penetration overlaps', () => {
    expect(isCapsuleClear(w, v(5 - r, 0, 7), STAND)).toBe(true);
    expect(isCapsuleClear(w, v(5 - r + 2e-6, 0, 7), STAND)).toBe(false);
    expect(isCapsuleClear(w, v(5 - r + 5e-7, 0, 7), STAND)).toBe(true);
  });

  it('a capsule diagonal to a box corner is clear at distance r and overlaps inside it', () => {
    const a = r / Math.SQRT2;
    expect(isCapsuleClear(w, v(5 - a, 0, 5 - a), STAND)).toBe(true);
    const inside = (r - 0.001) / Math.SQRT2;
    expect(isCapsuleClear(w, v(5 - inside, 0, 5 - inside), STAND)).toBe(false);
  });

  it('a box above the head or below the feet by the slack does not overlap', () => {
    const roof = world(box(-5, 1.8, -5, 5, 2.5, 5));
    expect(isCapsuleClear(roof, v(0, 0, 0), STAND)).toBe(true);
    expect(isCapsuleClear(roof, v(0, 2 * EPS, 0), STAND)).toBe(false);
  });
});

describe('T-WN-5: ten seconds into each playable edge', () => {
  const room = (walls: boolean): CollisionWorld => {
    const solids: Aabb[] = [box(-10, -1, -10, 10, 0, 10)];
    if (walls) {
      solids.push(box(-10, 0, -10, -9.8, 3, 10), box(9.8, 0, -10, 10, 3, 10));
      solids.push(box(-10, 0, -10, 10, 3, -9.8), box(-10, 0, 9.8, 10, 3, 10));
    }
    return createCollisionWorld(solids, box(-10, -1, -10, 10, 10, 10));
  };
  const headings: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  it('stays inside the bounds on every tick, with and without boundary walls', () => {
    let ticks = 0;
    for (const walls of [true, false]) {
      const w = room(walls);
      for (const [hx, hz] of headings) {
        let r = step(w, v(0, 0, 0), v(0, 0, 0));
        for (let i = 0; i < 600; i += 1) {
          r = step(w, r.pos, v(hx * 7.5, 0, hz * 7.5));
          ticks += 1;
          expect(Math.abs(r.pos.x) + STAND.radius).toBeLessThanOrEqual(10 + EPS);
          expect(Math.abs(r.pos.z) + STAND.radius).toBeLessThanOrEqual(10 + EPS);
        }
        expect(Math.abs(r.pos.x) + Math.abs(r.pos.z)).toBeGreaterThan(8);
      }
    }
    expect(ticks).toBe(4800);
  });
});

describe('T-WN-6: no drag on a flat floor', () => {
  it('speeds 5.0, 7.5 and 2.5 m/s over 60 ticks move 5.0, 7.5 and 2.5 m to 1e-9', () => {
    const w = world();
    for (const speed of [5, 7.5, 2.5]) {
      let r: MoveResult = { pos: v(-20, 0, 3), vel: v(speed, 0, 0), grounded: true, hitWall: false };
      for (let i = 0; i < 60; i += 1) r = step(w, r.pos, v(speed, 0, 0));
      expect(Math.abs(r.pos.x + 20 - speed), String(speed)).toBeLessThan(1e-9);
      expect(r.pos.z).toBe(3);
      expect(r.hitWall).toBe(false);
    }
  });
});

describe('T-WN-7: jump with gravity integrated by the test', () => {
  const GRAVITY = 20;

  it('leaves the floor, is not grounded while rising, lands and is grounded', () => {
    const w = world();
    let r = step(w, v(0, 0, 0), v(0, 6.3246, 0));
    let rising = 0;
    let apex = 0;
    let airborne = 0;
    for (let i = 0; i < 200 && !(i > 0 && r.grounded); i += 1) {
      if (r.vel.y > 0) {
        expect(r.grounded).toBe(false);
        rising += 1;
      }
      apex = Math.max(apex, r.pos.y);
      airborne += 1;
      r = step(w, r.pos, v(0, r.vel.y - GRAVITY * DT, 0));
    }
    // Rising for 6.3246 / 20 = 0.316 s is 19 ticks.
    expect(rising).toBeGreaterThan(15);
    expect(apex).toBeGreaterThan(0.9);
    expect(apex).toBeLessThan(1.1);
    expect(airborne).toBeGreaterThan(30);
    expect(r.grounded).toBe(true);
    expect(r.pos.y).toBeCloseTo(0, 9);
  });

  it('a takeoff attempt in mid air is not grounded', () => {
    const r = step(world(), v(0, 5, 0), v(0, 6.3246, 0));
    expect(r.grounded).toBe(false);
  });
});

describe('T-WN-8: start inside a box', () => {
  it('a tie between the four side exits follows the fixed order -x, +x, -z, +z', () => {
    const w = world(box(-1, 0, -1, 1, 3, 1));
    const r = step(w, v(0, 0.5, 0), v(0, 0, 0));
    expect(r.pos.x).toBeCloseTo(-1 - STAND.radius, 9);
    expect(r.pos.z).toBeCloseTo(0, 12);
  });

  it('repeated calls give equal results', () => {
    const w = world(box(-1, 0, -1, 1, 3, 1));
    expect(step(w, v(0.2, 0.5, -0.3), v(1, 0, 1))).toEqual(step(w, v(0.2, 0.5, -0.3), v(1, 0, 1)));
  });
});

describe('T-WN-9: no tunnelling at the designed size', () => {
  const wall = box(5, 0, -50, 5.1, 3, 50);
  const w = world(wall);

  function crossings(speed: number): { cases: number; crossed: number; touched: number } {
    let cases = 0;
    let crossed = 0;
    let touched = 0;
    for (let offset = 0; offset < 19; offset += 1) {
      for (let degrees = -89; degrees <= 90; degrees += 1) {
        const heading = (degrees * Math.PI) / 180;
        let pos = v(4.65 - offset * 0.025, 0, 0);
        let vel = v(Math.cos(heading) * speed, 0, Math.sin(heading) * speed);
        let hit = false;
        for (let tick = 0; tick < 40; tick += 1) {
          const r = step(w, pos, vel);
          pos = r.pos;
          vel = r.vel;
          hit = hit || r.hitWall;
          if (pos.x > 5.1) crossed += 1;
        }
        if (hit) touched += 1;
        cases += 1;
      }
    }
    return { cases, crossed, touched };
  }

  it('3,420 offset and heading combinations at 7.5 m/s cross zero times', () => {
    const out = crossings(7.5);
    expect(out.cases).toBe(3420);
    expect(out.crossed).toBe(0);
    expect(out.touched).toBeGreaterThan(1500);
  });

  it('3,420 combinations at 30 m/s (sub-stepped) cross zero times', () => {
    const out = crossings(30);
    expect(out.cases).toBe(3420);
    expect(out.crossed).toBe(0);
    expect(out.touched).toBeGreaterThan(1500);
  });

  it('a fall at 14 m/s onto a floor 0.1 m thick lands on it', () => {
    const thin = createCollisionWorld([box(-50, -0.1, -50, 50, 0, 50)], BOUNDS);
    let r = step(thin, v(0, 6, 0), v(0, -14, 0));
    for (let i = 0; i < 60 && !r.grounded; i += 1) r = step(thin, r.pos, v(0, -14, 0));
    expect(r.grounded).toBe(true);
    expect(r.pos.y).toBeCloseTo(0, 9);
  });
});

describe('T-WN-10 and IV-WN-8: no overlap deeper than CONTACT_EPS after any move', () => {
  const room = createCollisionWorld(
    [
      box(-30, -1, -30, 30, 0, 30),
      box(-8.5, 0, -8.5, -8, 3, 8.5),
      box(8, 0, -8.5, 8.5, 3, 8.5),
      box(-8.5, 0, -8.5, 8.5, 3, -8),
      box(-8.5, 0, 8, 8.5, 3, 8.5),
      box(2, 0, 2, 3, 3, 3),
    ],
    box(-30, -1, -30, 30, 10, 30),
  );

  it('sprints for 5 s at every whole-degree heading, into walls, a corner and a pillar', () => {
    let ticks = 0;
    let contacts = 0;
    for (let degrees = 0; degrees < 360; degrees += 1) {
      const heading = (degrees * Math.PI) / 180;
      let pos = v(0.5, 0, 0.5);
      let vel = v(Math.cos(heading) * 7.5, 0, Math.sin(heading) * 7.5);
      for (let tick = 0; tick < 300; tick += 1) {
        const r = moveCapsule(room, pos, vel, STAND, DT, OPTS);
        pos = r.pos;
        vel = v(Math.cos(heading) * 7.5, 0, Math.sin(heading) * 7.5);
        ticks += 1;
        if (r.hitWall) contacts += 1;
        expect(isCapsuleClear(room, pos, STAND), 'heading ' + degrees + ' tick ' + tick).toBe(true);
      }
    }
    expect(ticks).toBe(108000);
    expect(contacts).toBeGreaterThan(10000);
  });

  it('random worlds with jumps and gravity: every tick is clear or reports hitWall (fuzz)', () => {
    const rng = createRng(4242);
    let ticks = 0;
    let clearTicks = 0;
    let violations = 0;
    for (let worldIndex = 0; worldIndex < 12; worldIndex += 1) {
      const solids: Aabb[] = [FLOOR];
      for (let i = 0; i < 40; i += 1) {
        // Solids stay at least 2 m inside the bounds, so push-out and the bounds clamp never conflict.
        const x = rng.next() * 80 - 40;
        const z = rng.next() * 80 - 40;
        solids.push(box(x, 0, z, x + 0.3 + rng.next() * 4, 0.3 + rng.next() * 3.5, z + 0.3 + rng.next() * 4));
      }
      const w = createCollisionWorld(solids, BOUNDS);
      for (const shape of [STAND, CROUCH]) {
        let pos = v(rng.next() * 60 - 30, 0, rng.next() * 60 - 30);
        let vy = 0;
        let heading = rng.next() * Math.PI * 2;
        for (let tick = 0; tick < 1500; tick += 1) {
          if (tick % 120 === 0) heading = rng.next() * Math.PI * 2;
          const grounded = tick > 0 && vy === 0;
          if (grounded && tick % 90 === 0) vy = 6.3246;
          const speed = shape === STAND ? 7.5 : 3;
          const r = moveCapsule(w, pos, v(Math.cos(heading) * speed, vy - (grounded ? 0 : 20 * DT), Math.sin(heading) * speed), shape, DT, OPTS);
          pos = r.pos;
          vy = r.grounded ? 0 : r.vel.y;
          ticks += 1;
          const clear = isCapsuleClear(w, pos, shape);
          if (clear) clearTicks += 1;
          else if (!r.hitWall) violations += 1;
        }
      }
    }
    expect(ticks).toBe(36000);
    expect(violations).toBe(0);
    expect(clearTicks).toBeGreaterThan(ticks * 0.9);
  });
});

describe('T-WN-11: stand-up under a 1.5 m ceiling', () => {
  const w = world(box(-5, 1.5, -5, 5, 2.0, 5));

  it('the standing shape is not clear, the crouched shape is, and open floor is clear for both', () => {
    expect(isCapsuleClear(w, v(0, 0, 0), STAND)).toBe(false);
    expect(isCapsuleClear(w, v(0, 0, 0), CROUCH)).toBe(true);
    expect(isCapsuleClear(w, v(20, 0, 0), STAND)).toBe(true);
  });
});

describe('T-WN-16 and T-WN-17: stairs up and down', () => {
  function staircase(riser: number, treads: number): { w: CollisionWorld; top: number } {
    const solids: Aabb[] = [];
    let top = 0;
    for (let i = 0; i < treads; i += 1) {
      top += riser;
      solids.push(box(2 + i * 1.2, 0, -10, 3.2 + i * 1.2, top, 10));
    }
    solids.push(box(2 + treads * 1.2, 0, -10, 45, top, 10));
    return { w: world(...solids), top };
  }

  it('risers of 0.2 m and 0.4 m are climbed at 5.0 and 7.5 m/s', () => {
    for (const riser of [0.2, 0.4]) {
      for (const speed of [5, 7.5]) {
        const { w, top } = staircase(riser, 6);
        let pos = v(0, 0, 0);
        for (let i = 0; i < 300; i += 1) pos = step(w, pos, v(speed, 0, 0)).pos;
        expect(pos.y, riser + ' at ' + speed).toBeCloseTo(top, 9);
        expect(pos.x).toBeGreaterThan(12);
      }
    }
  });

  it('a 0.45 m box blocks and sets hitWall; no step-up while rising or with stepHeight 0', () => {
    const w = world(box(2, 0, -10, 6, 0.45, 10));
    let blocked = false;
    let pos = v(0, 0, 0);
    for (let i = 0; i < 90; i += 1) {
      const r = step(w, pos, v(5, 0, 0));
      pos = r.pos;
      blocked = blocked || r.hitWall;
    }
    expect(blocked).toBe(true);
    expect(pos.x).toBeLessThan(2);
    const flat = world(box(2, 0, -10, 6, 0.4, 10));
    expect(moveCapsule(flat, v(1.64, 0, 0), v(5, 0, 0), STAND, DT, { stepHeight: 0 }).pos.y).toBeCloseTo(0, 9);
    expect(step(flat, v(1.64, 0, 0), v(5, 3, 0)).pos.y).toBeGreaterThan(0);
  });

  it('no step-up under a low ceiling', () => {
    const w = world(box(2, 0, -10, 6, 0.4, 10), box(1, 2.0, -10, 8, 3, 10));
    let pos = v(0, 0, 0);
    for (let i = 0; i < 90; i += 1) pos = step(w, pos, v(5, 0, 0)).pos;
    expect(pos.x).toBeLessThan(2);
    expect(pos.y).toBeCloseTo(0, 9);
  });

  it('descending 0.3 m risers keeps grounded true on every tick (T-WN-17)', () => {
    const solids: Aabb[] = [];
    for (let i = 0; i < 4; i += 1) solids.push(box(i * 1.2, 0, -10, i * 1.2 + 1.2, 1.2 - i * 0.3, 10));
    const w = world(...solids);
    let pos = v(0.4, 1.2, 0);
    let ticks = 0;
    for (let i = 0; i < 160; i += 1) {
      const r = step(w, pos, v(3, 0, 0));
      pos = r.pos;
      ticks += 1;
      expect(r.grounded, 'tick ' + i).toBe(true);
    }
    expect(ticks).toBe(160);
    expect(pos.y).toBeCloseTo(0, 9);
    expect(pos.x).toBeGreaterThan(5);
  });

  it('a 0.6 m drop starts a fall, which lands under test gravity (T-WN-17)', () => {
    const w = world(box(-10, 0, -10, 2, 0.6, 10));
    let r = step(w, v(1, 0.6, 0), v(4, 0, 0));
    let sawFall = false;
    for (let i = 0; i < 200; i += 1) {
      r = step(w, r.pos, v(4, r.grounded ? 0 : r.vel.y - 20 * DT, 0));
      if (!r.grounded) sawFall = true;
      if (sawFall && r.grounded) break;
    }
    expect(sawFall).toBe(true);
    expect(r.grounded).toBe(true);
    // grounded means an authored support lies within GROUND_PROBE below, so the next tick snaps down.
    expect(r.pos.y).toBeLessThanOrEqual(COLLISION_CONFIG.GROUND_PROBE);
    for (let i = 0; i < 3; i += 1) r = step(w, r.pos, v(0, 0, 0));
    expect(r.pos.y).toBeCloseTo(0, 9);
  });
});

describe('T-WN-19: jump under a 1.9 m ceiling', () => {
  it('zeroes vel.y at the ceiling and never ends inside it', () => {
    const w = world(box(-10, 1.9, -10, 10, 2.5, 10));
    let r = step(w, v(0, 0, 0), v(0, 6.3246, 0));
    let hitCeiling = false;
    for (let i = 0; i < 200; i += 1) {
      expect(isCapsuleClear(w, r.pos, STAND)).toBe(true);
      if (Math.abs(r.pos.y + STAND.height - 1.9) < 1e-9 && r.vel.y === 0) hitCeiling = true;
      if (i > 0 && r.grounded) break;
      r = step(w, r.pos, v(0, r.vel.y - 20 * DT, 0));
    }
    expect(hitCeiling).toBe(true);
    expect(r.grounded).toBe(true);
  });
});

describe('T-WN-42: surface agreement', () => {
  const room = createCollisionWorld(
    [box(-10, -1, -10, 10, 0, 10), box(-10, 0, -10, -9.8, 4, 10), box(9.8, 0, -10, 10, 4, 10), box(-10, 0, -10, 10, 4, -9.8), box(-10, 0, 9.8, 10, 4, 10), box(-10, 3.5, -10, 10, 4, 10)],
    box(-10, -1, -10, 10, 4, 10),
  );

  it('a capsule rests on the floor, a downward ray from the eye hits the floor top, a horizontal ray hits a wall', () => {
    const r = step(room, v(0, 0, 0), v(0, 0, 0));
    expect(r.grounded).toBe(true);
    const down = raycast(room, v(0, 1.65, 0), v(0, -1, 0), 50);
    // The slab is expanded by SLAB_EPS (1e-9 m), so the distance is exact only to about 1e-8.
    expect(down?.distance).toBeCloseTo(1.65, 7);
    expect(down?.normal).toEqual(v(0, 1, 0));
    const side = raycast(room, v(0, 1.65, 0), v(1, 0, 0), 50);
    expect(side?.distance).toBeCloseTo(9.8, 6);
    expect(raycast(room, v(0, 1.65, 0), v(0, 1, 0), 50)?.distance).toBeCloseTo(3.5 - 1.65, 6);
  });

  it('a feet-level origin on the floor top is a distance-0 hit for every direction and has no sight', () => {
    for (const dir of [v(1, 0, 0), v(0, 1, 0), v(0, -1, 0), v(1, 1, 1), v(-1, 0, 2)]) {
      expect(raycast(room, v(0, 0, 0), dir, 50)?.distance).toBe(0);
    }
    expect(hasLineOfSight(room, v(0, 0, 0), v(3, 1.65, 0))).toBe(false);
  });

  it('with no authored floor the capsule stops on the bounds plane, grounded, and groundHeight is null', () => {
    const none = createCollisionWorld([box(-10, 0, -10, -9.8, 4, 10)], box(-10, -1, -10, 10, 4, 10));
    let r = step(none, v(0, 2, 0), v(0, 0, 0));
    for (let i = 0; i < 200 && !r.grounded; i += 1) r = step(none, r.pos, v(0, r.vel.y - 20 * DT, 0));
    expect(r.grounded).toBe(true);
    expect(r.pos.y).toBeCloseTo(-1, 9);
    expect(groundHeight(none, v(0, -1, 0), STAND, 0.4, 0.4)).toBeNull();
    expect(raycast(none, v(0, 2, 0), v(0, -1, 0), 50)).toBeNull();
  });
});

describe('T-WN-46: stacked stairs built from cumulative tops', () => {
  const tops: number[] = [];
  let sum = 0;
  for (let i = 0; i < 6; i += 1) {
    sum += 0.4;
    tops.push(sum);
  }
  const treads: Aabb[] = tops.map((top, i) => box(2 + i * 1.2, 0, -10, 3.2 + i * 1.2, top, 10));
  const landing = box(2 + 6 * 1.2, 0, -10, 45, sum, 10);

  it('the tops are not exact multiples, as the design assumes', () => {
    expect(tops[2]).not.toBe(1.2);
    expect(tops[2]).toBeCloseTo(1.2, 12);
  });

  it('is climbed at 5.0 m/s and groundHeight returns each top', () => {
    const w = world(...treads, landing);
    let pos = v(0, 0, 0);
    for (let i = 0; i < 300; i += 1) pos = step(w, pos, v(5, 0, 0)).pos;
    expect(pos.y).toBeCloseTo(sum, 9);
    tops.forEach((top, i) => {
      expect(groundHeight(w, v(2.6 + i * 1.2, top, 0), STAND, 0.4, 0.4)).toBe(top);
    });
  });

  it('a tread 0.4 m plus 2e-6 m higher blocks the walker', () => {
    const w = world(box(2, 0, -10, 6, 0.4 + 2e-6, 10));
    let pos = v(0, 0, 0);
    for (let i = 0; i < 90; i += 1) pos = step(w, pos, v(5, 0, 0)).pos;
    expect(pos.x).toBeLessThan(2);
    const ok = world(box(2, 0, -10, 6, 0.4 + 5e-7, 10));
    pos = v(0, 0, 0);
    for (let i = 0; i < 90; i += 1) pos = step(ok, pos, v(5, 0, 0)).pos;
    expect(pos.x).toBeGreaterThan(6);
  });
});

describe('T-WN-49: sampling tolerance on a 1 mm grid', () => {
  const r = STAND.radius;
  const spacingMm = Math.round(COLLISION_CONFIG.SWEEP_SAMPLE_RADIUS_FRACTION * r * 1000);
  const tolerance = r * (1 - Math.sqrt(1 - 1 / 16));

  it('a sweep across a face hits for every 1 mm offset of the start', () => {
    const w = world(box(5, 0, -10, 5.5, 3, 10));
    let found = 0;
    for (let mm = 0; mm < spacingMm; mm += 1) {
      if (sweepCapsule(w, v(1 + mm / 1000, 0, 0), v(5 - r + 0.001, 0, 0), STAND) !== null) found += 1;
    }
    expect(found).toBe(spacingMm);
    expect(spacingMm).toBe(175);
  });

  it('a sweep along a face with 1 mm of penetration hits at every offset, and with none never hits', () => {
    const w = world(box(5, 0, -10, 5.5, 3, 10));
    let deep = 0;
    let touching = 0;
    for (let mm = 0; mm < spacingMm; mm += 1) {
      const z = -4 + mm / 1000;
      if (sweepCapsule(w, v(5 - r + 0.001, 0, z), v(5 - r + 0.001, 0, z + 3), STAND) !== null) deep += 1;
      if (sweepCapsule(w, v(5 - r, 0, z), v(5 - r, 0, z + 3), STAND) !== null) touching += 1;
    }
    expect(deep).toBe(spacingMm);
    expect(touching).toBe(0);
  });

  // A graze of a vertical edge: the centre passes the corner through the diagonal region.
  function cornerHits(penetration: number): number {
    const corner = world(box(0, 0, 0, 10, 3, 10));
    const a = (r - penetration) / Math.SQRT2;
    let found = 0;
    for (let mm = 0; mm < spacingMm; mm += 1) {
      const s0 = -1 + mm / 1000 / Math.SQRT2;
      if (sweepCapsule(corner, v(-a + s0, 0, -a - s0), v(-a + 1, 0, -a - 1), STAND) !== null) found += 1;
    }
    return found;
  }

  it('a corner graze deeper than 0.0112 m hits for every phase of the grid', () => {
    expect(tolerance).toBeLessThan(0.0112);
    expect(cornerHits(0.0112 + 0.0005)).toBe(spacingMm);
    expect(cornerHits(0.03)).toBe(spacingMm);
  });

  it('a graze below 0.0100 m may miss, and a graze of zero depth never reports a hit', () => {
    const shallow = cornerHits(0.005);
    expect(shallow).toBeLessThanOrEqual(spacingMm);
    expect(cornerHits(0)).toBe(0);
  });
});

describe('T-WN-51 and T-WN-54: extreme valid input and the minimum radius', () => {
  it('vel 1e308 with dt 10 displaces exactly 2.8 m in the direction of vel', () => {
    const w = world();
    const along = moveCapsule(w, v(0, 0, 0), v(1e308, 0, 0), STAND, 10, OPTS);
    expect(along.pos.x).toBeCloseTo(2.8, 9);
    const diagonal = moveCapsule(w, v(0, 0, 0), v(1e308, 0, 1e308), STAND, 10, OPTS);
    expect(Math.hypot(diagonal.pos.x, diagonal.pos.z)).toBeCloseTo(2.8, 9);
    expect(diagonal.pos.x).toBeCloseTo(diagonal.pos.z, 9);
    const back = moveCapsule(w, v(0, 0, 0), v(-Number.MAX_VALUE, 0, 0), STAND, Number.MAX_VALUE, OPTS);
    expect(back.pos.x).toBeCloseTo(-2.8, 9);
  });

  it('a radius of 0.049 throws and 0.05 passes in the four shape parameters of this directory', () => {
    const w = world();
    const low: Capsule = { radius: 0.049, height: 1.8 };
    const min: Capsule = { radius: 0.05, height: 1.8 };
    expect(() => moveCapsule(w, v(0, 0, 0), v(1, 0, 0), low, DT, OPTS)).toThrow(InvariantError);
    expect(() => isCapsuleClear(w, v(0, 0, 0), low)).toThrow(InvariantError);
    expect(() => sweepCapsule(w, v(0, 0, 0), v(1, 0, 0), low)).toThrow(InvariantError);
    expect(() => groundHeight(w, v(0, 0, 0), low, 0.4, 0.4)).toThrow(InvariantError);
    expect(() => moveCapsule(w, v(0, 0, 0), v(1, 0, 0), min, DT, OPTS)).not.toThrow();
    expect(() => isCapsuleClear(w, v(0, 0, 0), min)).not.toThrow();
    expect(() => sweepCapsule(w, v(0, 0, 0), v(1, 0, 0), min)).not.toThrow();
    expect(() => groundHeight(w, v(0, 0, 0), min, 0.4, 0.4)).not.toThrow();
  });
});
