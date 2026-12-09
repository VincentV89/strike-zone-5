import { describe, expect, it } from 'vitest';
import { aabb } from '../../src/physics/aabb';
import { CollisionWorld } from '../../src/physics/collisionWorld';
import {
  CROUCH_EYE,
  PlayerController,
  STAND_EYE,
  WALK_SPEED,
  type MoveIntent,
} from '../../src/player/playerController';
import { InputState, KEY_BINDINGS } from '../../src/player/inputState';

const DT = 1 / 60;
const flat = () =>
  new CollisionWorld(
    [{ id: 0, ...aabb(-1, 0, 20, 1, 3, 21), material: 'stone' }],
    aabb(-50, 0, -50, 50, 10, 50),
  );
const none: MoveIntent = { forward: 0, right: 0, jump: false, sprint: false, crouch: false };

function sim(p: PlayerController, w: CollisionWorld, seconds: number, intent: Partial<MoveIntent>) {
  const events = [];
  for (let i = 0; i < Math.round(seconds / DT); i++)
    events.push(...p.update(DT, { ...none, ...intent }, w));
  return events;
}

describe('player movement', () => {
  it('walks 4–5.5 m in 1 s holding W', () => {
    const p = new PlayerController({ x: 0, y: 0, z: 0 }, 0);
    sim(p, flat(), 1, { forward: 1 });
    expect(-p.position.z).toBeGreaterThan(4);
    expect(-p.position.z).toBeLessThan(5.5);
  });

  it('sprints at ≥ 1.4× walking speed', () => {
    const p = new PlayerController({ x: 0, y: 0, z: 0 }, 0);
    sim(p, flat(), 0.5, { forward: 1, sprint: true });
    expect(p.horizontalSpeed).toBeGreaterThanOrEqual(1.4 * WALK_SPEED);
  });

  it('jumps to a 1.0–1.3 m apex and lands within 1.2 s', () => {
    const p = new PlayerController({ x: 0, y: 0, z: 0 }, 0);
    const w = flat();
    p.update(DT, { ...none, jump: true }, w);
    let apex = 0;
    let landedAt = -1;
    for (let i = 1; i < 90; i++) {
      p.update(DT, none, w);
      apex = Math.max(apex, p.position.y);
      if (landedAt < 0 && p.body.grounded) landedAt = (i + 1) * DT;
    }
    expect(apex).toBeGreaterThanOrEqual(1.0);
    expect(apex).toBeLessThanOrEqual(1.3);
    expect(landedAt).toBeGreaterThan(0);
    expect(landedAt).toBeLessThanOrEqual(1.2);
  });

  it('crouch lowers the eye from 1.7 to 1.1 m and caps speed at 2.5 m/s', () => {
    const p = new PlayerController({ x: 0, y: 0, z: 0 }, 0);
    expect(p.eyeHeight).toBe(STAND_EYE);
    sim(p, flat(), 1, { forward: 1, crouch: true, sprint: true });
    expect(p.eyeHeight).toBeCloseTo(CROUCH_EYE);
    expect(p.horizontalSpeed).toBeLessThanOrEqual(2.5 + 1e-9);
    sim(p, flat(), 0.5, {});
    expect(p.eyeHeight).toBeCloseTo(STAND_EYE);
  });

  it('mouse sensitivity scales yaw linearly and pitch is clamped', () => {
    const a = new PlayerController({ x: 0, y: 0, z: 0 }, 0);
    const b = new PlayerController({ x: 0, y: 0, z: 0 }, 0);
    a.applyLook(100, 0, 1);
    b.applyLook(100, 0, 2);
    expect(b.yaw / a.yaw).toBeCloseTo(2);
    a.applyLook(0, -100000, 1);
    expect(a.pitch).toBeLessThan(Math.PI / 2);
  });

  it('never lets the camera enter a wall it is pushed against', () => {
    const p = new PlayerController({ x: 0, y: 0, z: 18 }, Math.PI); // facing +Z into the wall at z = 20
    const w = flat();
    for (let i = 0; i < 180; i++) {
      p.update(DT, { ...none, forward: 1 }, w);
      // Camera near plane is 0.05 m; the body keeps the eye ≥ 0.35 m from the wall.
      expect(20 - p.eyePosition.z).toBeGreaterThanOrEqual(0.3);
    }
  });

  it('emits footsteps while walking, none while still or airborne', () => {
    const p = new PlayerController({ x: 0, y: 0, z: 0 }, 0);
    const w = flat();
    const walking = sim(p, w, 2, { forward: 1 }).filter((e) => e.type === 'footstep');
    expect(walking.length).toBeGreaterThanOrEqual(3);
    expect(sim(p, w, 1, {}).filter((e) => e.type === 'footstep').length).toBeLessThanOrEqual(1);
    p.update(DT, { ...none, jump: true }, w);
    expect(sim(p, w, 0.4, { forward: 1 }).filter((e) => e.type === 'footstep')).toHaveLength(0);
  });

  it('cannot move when movement is disabled (countdown)', () => {
    const p = new PlayerController({ x: 0, y: 0, z: 0 }, 0);
    const w = flat();
    for (let i = 0; i < 60; i++) p.update(DT, { ...none, forward: 1, jump: true }, w, false);
    expect(p.position).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('InputState', () => {
  it('tracks held keys, edge presses, mouse and wheel', () => {
    const i = new InputState();
    i.keyDown('KeyW');
    i.keyDown('KeyW');
    expect(i.isDown(KEY_BINDINGS.forward)).toBe(true);
    i.keyDown('KeyR');
    expect(i.consumePress(KEY_BINDINGS.reload)).toBe(true);
    expect(i.consumePress(KEY_BINDINGS.reload)).toBe(false);
    i.keyDown('Digit3');
    expect(i.consumeWeaponSelect()).toBe('sniper');
    i.mouseMove(5, -3);
    i.mouseMove(5, -3);
    i.mouseMove(5000, 0); // ignored spike
    expect(i.consumeMouse()).toEqual({ dx: 10, dy: -6 });
    i.wheelScroll(120);
    expect(i.consumeWheel()).toBe(1);
    i.mouseButton(0, true);
    i.mouseButton(2, true);
    expect(i.fireHeld && i.aimHeld).toBe(true);
    i.releaseAll();
    expect(i.isDown(KEY_BINDINGS.forward) || i.fireHeld).toBe(false);
  });
});
