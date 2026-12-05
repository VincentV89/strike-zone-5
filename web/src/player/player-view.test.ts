// playerView (T-PL-37, T-PL-41, T-PL-65, T-PL-109; rules BR-PL-57, BR-PL-63, BR-PL-88; gate
// GT-PL-11; amendment AM-PL-5).

import { describe, expect, it } from 'vitest';
import { length } from '../sim-core/index';
import { DEFAULT_SETTINGS } from '../settings/index';
import { activeWeapon, switchWeapon } from '../weapons/index';
import type { WeaponState } from '../weapons/index';
import { PLAYER_CONFIG } from './player-config';
import { createPlayer } from './player-state';
import type { MutablePlayer, PlayerState } from './player-state';
import { playerView } from './player-view';

const make = (): PlayerState =>
  createPlayer(
    { pos: { x: 1, y: 2, z: 3 }, facing: { x: 0, y: 0, z: -1 } },
    DEFAULT_SETTINGS,
  );
const writable = (p: PlayerState): MutablePlayer => p as MutablePlayer;
const live = (w: WeaponState): { magazine: number; scoped: boolean; phase: string } =>
  w as unknown as { magazine: number; scoped: boolean; phase: string };

function frozenAtEveryLevel(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return true;
  if (!Object.isFrozen(value)) return false;
  return Object.values(value).every(frozenAtEveryLevel);
}

describe('the snapshot of a fresh player (AM-PL-5; T-PL-65)', () => {
  it('carries pose, view direction, field of view, vitals and three weapon copies', () => {
    const view = playerView(make());
    expect(view.id).toBe('player');
    expect(view.pos).toEqual({ x: 1, y: 2, z: 3 });
    expect(view.eye.x).toBe(1);
    expect(view.eye.z).toBe(3);
    expect(view.eye.y).toBeCloseTo(2 + 1.65, 12);
    expect(view.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect([view.yawDeg, view.pitchDeg, view.recoilDeg]).toEqual([0, 0, 0]);
    expect(view.dir.x + 0).toBe(0);
    expect(view.dir.y).toBe(0);
    expect(view.dir.z).toBe(-1);
    expect(view.fovDeg).toBe(75);
    expect([view.scoped, view.crouched, view.grounded]).toEqual([false, false, false]);
    expect(view.capsuleHeight).toBe(1.8);
    expect([view.health, view.armor, view.alive]).toEqual([100, 100, true]);
    expect(view.activeSlot).toBe(1);
    expect(view.weapons).toEqual([
      { id: 'assault-rifle', magazine: 30, reserve: 90, phase: 'ready', scoped: false },
      { id: 'pistol', magazine: 15, reserve: 60, phase: 'ready', scoped: false },
      { id: 'sniper', magazine: 5, reserve: 20, phase: 'ready', scoped: false },
    ]);
  });

  it('has a unit direction for every yaw and pitch, and eye height H - 0.15 for every height', () => {
    const p = make();
    for (const yaw of [-180, -90, 0, 45, 179]) {
      for (const pitch of [-89, 0, 60, 89]) {
        writable(p).yawDeg = yaw;
        writable(p).pitchDeg = pitch;
        expect(Math.abs(length(playerView(p).dir) - 1)).toBeLessThan(1e-9);
      }
    }
    for (const h of [1.8, 1.5, 1.2]) {
      writable(p).capsuleHeight = h;
      const view = playerView(p);
      expect(view.eye.y - view.pos.y).toBeCloseTo(h - PLAYER_CONFIG.EYE_BELOW_TOP, 12);
      expect(view.crouched).toBe(h < PLAYER_CONFIG.STAND_HEIGHT);
    }
  });
});

describe('isolation from the live player (BR-PL-88; T-PL-65, T-PL-109)', () => {
  it('is frozen at every level and a fresh object on every call', () => {
    const p = make();
    const a = playerView(p);
    const b = playerView(p);
    expect(frozenAtEveryLevel(a)).toBe(true);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(a.pos).not.toBe(b.pos);
    expect(a.weapons).not.toBe(b.weapons);
    expect(a.weapons[0]).not.toBe(b.weapons[0]);
  });

  it('shares no object with the player and does not follow it later', () => {
    const p = make();
    const before = playerView(p);
    expect(before.pos).not.toBe(p.pos);
    expect(before.velocity).not.toBe(p.vel);
    expect(before.weapons[0]).not.toBe(p.loadout.weapons[0]);
    writable(p).pos = { x: 50, y: 0, z: 50 };
    writable(p).health = 10;
    live(activeWeapon(p.loadout)).magazine = 3;
    expect(before.pos).toEqual({ x: 1, y: 2, z: 3 });
    expect(before.health).toBe(100);
    expect(before.weapons[0].magazine).toBe(30);
    expect(playerView(p).weapons[0].magazine).toBe(3);
  });

  it('cannot be used to change the player: writes throw and a copy is detached', () => {
    const p = make();
    const view = playerView(p);
    expect(() => {
      (view as { health: number }).health = 1;
    }).toThrow();
    expect(() => {
      (view.weapons[0] as { magazine: number }).magazine = 1;
    }).toThrow();
    expect(() => {
      (view.pos as { x: number }).x = 9;
    }).toThrow();
    const copy = { ...view, pos: { ...view.pos } };
    copy.pos.x = 99;
    expect(p.pos.x).toBe(1);
    expect(playerView(p).pos.x).toBe(1);
  });
});

describe('view pitch, recoil and field of view (BR-PL-57, BR-PL-63; T-PL-37, T-PL-41)', () => {
  it('adds the recoil offset to the view pitch, clamps it, and leaves the mouse pitch alone', () => {
    const p = make();
    writable(p).pitchDeg = 10;
    writable(p).recoilDeg = 5;
    const view = playerView(p);
    expect(view.pitchDeg).toBe(15);
    expect(view.recoilDeg).toBe(5);
    expect(view.dir.y).toBeCloseTo(Math.sin((15 * Math.PI) / 180), 12);
    writable(p).pitchDeg = 88;
    expect(playerView(p).pitchDeg).toBe(89);
    expect(p.pitchDeg).toBe(88);
  });

  it('uses the scope field of view while the sniper is scoped and the settings value otherwise', () => {
    const p = make();
    writable(p).baseFovDeg = 90;
    expect(playerView(p).fovDeg).toBe(90);
    expect(switchWeapon(p.loadout, 3)).toBe(true);
    expect(playerView(p).fovDeg).toBe(90);
    live(activeWeapon(p.loadout)).scoped = true;
    const scoped = playerView(p);
    expect(scoped.scoped).toBe(true);
    expect(scoped.fovDeg).toBe(20);
    expect(scoped.activeSlot).toBe(3);
    expect(scoped.weapons[2].scoped).toBe(true);
    live(activeWeapon(p.loadout)).scoped = false;
    expect(playerView(p).fovDeg).toBe(90);
  });

  it('never reports a weapon without a scope as scoped, even for a tampered flag', () => {
    const p = make();
    live(activeWeapon(p.loadout)).scoped = true;
    const view = playerView(p);
    expect(view.scoped).toBe(false);
    expect(view.fovDeg).toBe(75);
  });

  it('shows the phase of a weapon that is drawing or reloading', () => {
    const p = make();
    expect(switchWeapon(p.loadout, 2)).toBe(true);
    expect(playerView(p).weapons[1].phase).toBe('drawing');
    live(p.loadout.weapons[0]).phase = 'reloading';
    expect(playerView(p).weapons[0].phase).toBe('reloading');
    expect(playerView(p).activeSlot).toBe(2);
  });
});
