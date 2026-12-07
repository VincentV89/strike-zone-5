import { describe, expect, it } from 'vitest';
import { aabb } from '../../src/physics/aabb';
import { CollisionWorld } from '../../src/physics/collisionWorld';
import { emptyInputFrame } from '../../src/player/inputFrame';
import { PLAYER_CROUCH_EYE, PLAYER_STAND_EYE, Player } from '../../src/player/player';
import { MOVE_TUNING, applyLook, updatePlayerMovement } from '../../src/player/playerController';

const world = new CollisionWorld([aabb(-50, -1, -50, 50, 0, 50), aabb(-50, 0, -20, 50, 4, -19)]);

function spawn(): Player {
  const p = new Player();
  p.spawn({ x: 0, y: 0, z: 0 }, 0);
  return p;
}

function run(p: Player, frames: number, patch: Partial<ReturnType<typeof emptyInputFrame>>) {
  const events = [];
  for (let i = 0; i < frames; i++) events.push(updatePlayerMovement(p, { ...emptyInputFrame(), ...patch }, world, 1 / 60));
  return events;
}

describe('player controller', () => {
  it('W accelerates to walk speed then decelerates to zero on release', () => {
    const p = spawn();
    run(p, 3, { moveZ: 1 });
    const early = Math.hypot(p.body.velocity.x, p.body.velocity.z);
    expect(early).toBeLessThan(MOVE_TUNING.walkSpeed);
    run(p, 60, { moveZ: 1 });
    expect(Math.hypot(p.body.velocity.x, p.body.velocity.z)).toBeCloseTo(MOVE_TUNING.walkSpeed, 1);
    expect(p.position.z).toBeLessThan(-3); // yaw 0 = forward along -Z
    run(p, 60, {});
    expect(Math.hypot(p.body.velocity.x, p.body.velocity.z)).toBeCloseTo(0, 3);
  });

  it('sprint is faster than walk and crouch is slower and lowers the eye', () => {
    const walk = spawn();
    run(walk, 60, { moveZ: 1 });
    const sprint = spawn();
    run(sprint, 60, { moveZ: 1, sprint: true });
    const crouch = spawn();
    run(crouch, 60, { moveZ: 1, crouch: true });
    expect(Math.abs(sprint.position.z)).toBeGreaterThan(Math.abs(walk.position.z));
    expect(Math.abs(crouch.position.z)).toBeLessThan(Math.abs(walk.position.z));
    expect(crouch.eyeHeight).toBeCloseTo(PLAYER_CROUCH_EYE, 2);
    expect(walk.eyeHeight).toBeCloseTo(PLAYER_STAND_EYE, 2);
  });

  it('jumps only from the ground (no double jump) and lands under gravity', () => {
    const p = spawn();
    const first = run(p, 1, { jump: true });
    expect(first[0]!.jumped).toBe(true);
    const air = run(p, 10, { jump: true });
    expect(air.some((e) => e.jumped)).toBe(false);
    expect(p.position.y).toBeGreaterThan(0.5);
    run(p, 120, {});
    expect(p.position.y).toBeCloseTo(0, 2);
    expect(p.body.onGround).toBe(true);
  });

  it('stops at a wall and the camera stays outside it', () => {
    const p = spawn();
    run(p, 400, { moveZ: 1, sprint: true });
    expect(p.position.z).toBeGreaterThanOrEqual(-19 + 0.3 - 1e-3);
  });

  it('pitch is clamped to about +-89 degrees and yaw wraps', () => {
    const p = spawn();
    applyLook(p, { ...emptyInputFrame(), lookPitch: -10 });
    expect(p.pitch).toBeCloseTo(MOVE_TUNING.maxPitch);
    applyLook(p, { ...emptyInputFrame(), lookPitch: 20 });
    expect(p.pitch).toBeCloseTo(-MOVE_TUNING.maxPitch);
    applyLook(p, { ...emptyInputFrame(), lookYaw: 10 });
    expect(Math.abs(p.yaw)).toBeLessThanOrEqual(Math.PI);
  });

  it('look delta scales linearly (sensitivity doubling doubles rotation)', () => {
    const a = spawn();
    const b = spawn();
    applyLook(a, { ...emptyInputFrame(), lookYaw: 0.1 });
    applyLook(b, { ...emptyInputFrame(), lookYaw: 0.2 });
    expect(Math.abs(b.yaw)).toBeCloseTo(Math.abs(a.yaw) * 2, 6);
  });

  it('cannot stand up under a low ceiling', () => {
    const low = new CollisionWorld([aabb(-50, -1, -50, 50, 0, 50), aabb(-2, 1.4, -2, 2, 2, 2)]);
    const p = new Player();
    p.spawn({ x: 5, y: 0, z: 0 }, Math.PI / 2); // facing -X
    for (let i = 0; i < 120; i++) updatePlayerMovement(p, { ...emptyInputFrame(), moveZ: 1, crouch: true }, low, 1 / 60);
    expect(p.position.x).toBeLessThan(2);
    updatePlayerMovement(p, emptyInputFrame(), low, 1 / 60);
    expect(p.crouching).toBe(true);
  });

  it('emits footsteps while walking but crouch-walking is silent to bots', () => {
    const p = spawn();
    const walking = run(p, 120, { moveZ: 1 });
    expect(walking.filter((e) => e.footstep).length).toBeGreaterThan(1);
    expect(walking.find((e) => e.footstep)!.footstepLoudness).toBeGreaterThan(0);
    const c = spawn();
    const crouching = run(c, 240, { moveZ: 1, crouch: true });
    expect(crouching.filter((e) => e.footstep).every((e) => e.footstepLoudness === 0)).toBe(true);
  });
});
