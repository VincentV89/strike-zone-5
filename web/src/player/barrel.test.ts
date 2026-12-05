// The barrel at run time (T-PL-120, T-PL-116; requirement SEC-PL-14; contract-player-api). This
// file needs no compiler API, so it runs wherever the behavioural tests run. The scan of the barrel
// source and of the files outside the unit is public-surface.test.ts.

import { describe, expect, it } from 'vitest';
import { EventLog, NEUTRAL_INPUT, createRng } from '../sim-core/index';
import { DEFAULT_SETTINGS } from '../settings/index';
import { createCollisionWorld } from '../world-collision/index';
import * as barrel from './index';

const VALUE_NAMES: readonly string[] = [
  'PLAYER_CONFIG',
  'applyPlayerSettings',
  'createPlayer',
  'nearPlaneClears',
  'playerView',
  'stepPlayer',
];
const INTERNAL_NAMES: readonly string[] = [
  'fail',
  'readProp',
  'isBoundedNumber',
  'readSettings',
  'wrapDeg',
  'clampPitch',
  'viewPitch',
  'yawFromFacing',
  'horizontalBasis',
  'directionFromAngles',
  'stepStance',
  'stepMotion',
  'strideStep',
  'classSpeed',
  'buildVolumes',
  'applyDamageTo',
  'nextRecoil',
  'weaponEvent',
  'toWeaponEvent',
  'footstepEvent',
  'requireFiniteState',
  'emitIf',
  'PlayerImpl',
  'MutablePlayer',
];

describe('player barrel (T-PL-120)', () => {
  it('exports exactly the six pinned values', () => {
    expect(Object.getOwnPropertyNames(barrel).sort()).toEqual([...VALUE_NAMES].sort());
  });

  it('keeps the helper block, the internal functions and the mutable alias out of the barrel', () => {
    const names = Object.getOwnPropertyNames(barrel);
    for (const name of INTERNAL_NAMES) expect(names, name).not.toContain(name);
  });

  it('exports a frozen configuration table and functions', () => {
    expect(Object.isFrozen(barrel.PLAYER_CONFIG)).toBe(true);
    for (const name of VALUE_NAMES) {
      if (name !== 'PLAYER_CONFIG') expect(typeof Reflect.get(barrel, name), name).toBe('function');
    }
  });

  it('plays a short round through the barrel alone', () => {
    const world = createCollisionWorld(
      [{ min: { x: -50, y: -1, z: -50 }, max: { x: 50, y: 0, z: 50 } }],
      { min: { x: -50, y: -1, z: -50 }, max: { x: 50, y: 20, z: 50 } },
    );
    const player = barrel.createPlayer(
      { pos: { x: 0, y: 0, z: 0 }, facing: { x: 0, y: 0, z: -1 } },
      DEFAULT_SETTINGS,
    );
    const log = new EventLog({ retainAll: true });
    const rng = createRng(1);
    let id = 0;
    let shots = 0;
    for (let tick = 0; tick < 60; tick += 1) {
      const input = { ...NEUTRAL_INPUT, pointerLocked: true, moveForward: 1, fireHeld: true };
      shots += barrel.stepPlayer(player, input, world, DEFAULT_SETTINGS, rng, () => id++, log, tick).shots.length;
    }
    expect(shots).toBe(10);
    const view = barrel.playerView(player);
    expect(view.id).toBe('player');
    expect(view.pos.z).toBeLessThan(-3);
    expect(view.weapons[0].magazine).toBe(20);
    barrel.applyPlayerSettings(player, { ...DEFAULT_SETTINGS, fieldOfView: 90 });
    expect(barrel.playerView(player).fovDeg).toBe(90);
    expect(barrel.nearPlaneClears(barrel.PLAYER_CONFIG.CAMERA_NEAR_MAX_M, 100, 2.4)).toBe(true);
    expect(log.all.every((e) => e.type === 'Footstep' || e.type === 'WeaponEvent')).toBe(true);
  });
});
