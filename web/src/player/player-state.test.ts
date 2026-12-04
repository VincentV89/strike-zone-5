// createPlayer, applyPlayerSettings and the PlayerState port methods (T-PL-48, T-PL-50 to T-PL-52,
// T-PL-57 to T-PL-59, T-PL-64, T-PL-101, T-PL-112, T-PL-118, T-PL-121, T-PL-123, T-PL-126, T-PL-127;
// rules BR-PL-50, BR-PL-70 to BR-PL-72, BR-PL-77 to BR-PL-79, BR-PL-85, BR-PL-89; gates GT-PL-1,
// GT-PL-12).

import { describe, expect, it } from 'vitest';
import { InvariantError } from '../sim-core/index';
import { DEFAULT_SETTINGS } from '../settings/index';
import type { Settings } from '../settings/index';
import { activeWeapon } from '../weapons/index';
import { PLAYER_CONFIG } from './player-config';
import { applyPlayerSettings, createPlayer } from './player-state';
import type { MutablePlayer, PlayerState, SpawnLike } from './player-state';

const SPAWN: SpawnLike = { pos: { x: 3, y: 0, z: -4 }, facing: { x: 0, y: 0, z: -1 } };
const MESSAGE = 'createPlayer: spawn.pos is not a bounded finite point';
const make = (spawn: unknown = SPAWN, settings: unknown = DEFAULT_SETTINGS): PlayerState =>
  createPlayer(spawn as SpawnLike, settings as Settings);
const writable = (p: PlayerState): MutablePlayer => p as MutablePlayer;
// No default parameters: a default would swallow an explicit undefined.
const withPos = (x: unknown, y: unknown, z: unknown): unknown => ({
  pos: { x, y, z },
  facing: { x: 0, y: 0, z: -1 },
});

describe('a fresh player (BR-PL-50, BR-PL-70; T-PL-50)', () => {
  it('has full vitals, a full loadout, stands, and has not landed yet', () => {
    const p = make();
    expect(p.id).toBe('player');
    expect(p.kind).toBe('player');
    expect([p.health, p.armor, p.alive]).toEqual([100, 100, true]);
    expect(p.pos).toEqual({ x: 3, y: 0, z: -4 });
    expect(p.vel).toEqual({ x: 0, y: 0, z: 0 });
    expect(p.grounded).toBe(false);
    expect([p.yawDeg, p.pitchDeg, p.recoilDeg, p.strideM]).toEqual([0, 0, 0, 0]);
    expect(p.capsuleHeight).toBe(PLAYER_CONFIG.STAND_HEIGHT);
    expect(p.baseFovDeg).toBe(DEFAULT_SETTINGS.fieldOfView);
    expect(p.loadout.activeSlot).toBe(1);
    const [rifle, pistol, sniper] = p.loadout.weapons;
    expect([rifle.spec.id, rifle.magazine, rifle.reserve]).toEqual(['assault-rifle', 30, 90]);
    expect([pistol.spec.id, pistol.magazine, pistol.reserve]).toEqual(['pistol', 15, 60]);
    expect([sniper.spec.id, sniper.magazine, sniper.reserve]).toEqual(['sniper', 5, 20]);
    expect(activeWeapon(p.loadout).phase).toBe('ready');
  });

  it('stores a fresh frozen copy of the spawn point, with -0 turned into +0', () => {
    const spawn = { pos: { x: -0, y: 0, z: 1 }, facing: { x: 0, y: 0, z: -1 } };
    const p = make(spawn);
    expect(Object.is(p.pos.x, 0)).toBe(true);
    expect(p.pos).not.toBe(spawn.pos);
    expect(Object.isFrozen(p.pos) && Object.isFrozen(p.vel)).toBe(true);
    spawn.pos.z = 99;
    expect(p.pos.z).toBe(1);
  });

  it('takes the field of view from the settings (T-PL-121)', () => {
    expect(make(SPAWN, { ...DEFAULT_SETTINGS, fieldOfView: 90 }).baseFovDeg).toBe(90);
    expect(make(SPAWN, { ...DEFAULT_SETTINGS, fieldOfView: 500 }).baseFovDeg).toBe(100);
    expect(make(SPAWN, { ...DEFAULT_SETTINGS, fieldOfView: NaN }).baseFovDeg).toBe(75);
    expect(make(SPAWN, null).baseFovDeg).toBe(75);
  });
});

describe('the root is a class instance with prototype methods (SD-PL-7; T-PL-112; T-PL-51)', () => {
  it('has the fixed own fields in a fixed order and the two port methods on the prototype', () => {
    const p = make();
    expect(Object.keys(p)).toEqual([
      'id',
      'kind',
      'health',
      'armor',
      'alive',
      'pos',
      'vel',
      'grounded',
      'yawDeg',
      'pitchDeg',
      'recoilDeg',
      'capsuleHeight',
      'baseFovDeg',
      'strideM',
      'loadout',
    ]);
    expect(Object.getOwnPropertyNames(Object.getPrototypeOf(p)).sort()).toEqual([
      'applyDamage',
      'constructor',
      'volumes',
    ]);
  });

  it('gives deeply equal fresh players for equal arguments and unequal ones for different spawns', () => {
    expect(make()).toEqual(make());
    expect(make()).toStrictEqual(make());
    expect(make(withPos(1, 0, 0))).not.toEqual(make(withPos(2, 0, 0)));
    const turned = make({ pos: SPAWN.pos, facing: { x: 1, y: 0, z: 0 } });
    expect(turned).not.toEqual(make());
  });

  it('shares no loadout between players', () => {
    const a = make();
    const b = make();
    expect(a.loadout).not.toBe(b.loadout);
    (activeWeapon(a.loadout) as { magazine: number }).magazine = 1;
    expect(activeWeapon(b.loadout).magazine).toBe(30);
    expect(a).not.toEqual(b);
  });

  it('equals a fresh player after the first one was damaged and moved (restart, BR-PL-71)', () => {
    const first = make();
    first.applyDamage(30, 30);
    writable(first).pos = { x: 9, y: 9, z: 9 };
    writable(first).yawDeg = 12;
    expect(make()).toEqual(make());
    expect(make()).not.toEqual(first);
  });
});

describe('the spawn gate (BR-PL-85; T-PL-48, T-PL-118; GT-PL-1)', () => {
  it('accepts a coordinate of exactly +-10,000 and rejects anything beyond', () => {
    expect(make(withPos(10000, -10000, 10000)).pos).toEqual({ x: 10000, y: -10000, z: 10000 });
    for (const bad of [10000.0000001, -10000.0000001, 100000, 1e6, 1e300]) {
      expect(() => make(withPos(bad, 0, 0)), String(bad)).toThrow(MESSAGE);
      expect(() => make(withPos(0, bad, 0)), String(bad)).toThrow(MESSAGE);
      expect(() => make(withPos(0, 0, bad)), String(bad)).toThrow(MESSAGE);
    }
  });

  it('throws one literal InvariantError for any value that is not a number, per coordinate', () => {
    const bad: unknown[] = [NaN, Infinity, -Infinity, '1', null, undefined, true, 5n, {}, [], Object(1)];
    for (const value of bad) {
      for (const spawn of [withPos(value, 0, 0), withPos(0, value, 0), withPos(0, 0, value)]) {
        expect(() => make(spawn), String(value)).toThrow(InvariantError);
        expect(() => make(spawn), String(value)).toThrow(MESSAGE);
      }
    }
    expect(MESSAGE).not.toMatch(/[0-9]/);
  });

  it('throws for a spawn or a pos that is missing, not an object, throwing or revoked', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const throwing = {
      get pos(): never {
        throw new Error('getter');
      },
    };
    const cases: unknown[] = [null, undefined, 5, 'spawn', [], {}, { pos: 5 }, { pos: null }, proxy, throwing];
    // Called directly: make() has a default spawn that would swallow an explicit undefined.
    for (const spawn of cases) {
      expect(() => createPlayer(spawn as SpawnLike, DEFAULT_SETTINGS)).toThrow(MESSAGE);
    }
    expect(() => make({ pos: proxy })).toThrow(MESSAGE);
  });

  it('gives yaw 0 and no throw for a missing or unusable facing', () => {
    const facings: unknown[] = [undefined, null, 5, {}, { x: 'a', z: 1 }, { x: 0, z: 0 }, { x: 1e-7, z: 0 }, { x: NaN, z: 1 }];
    for (const facing of facings) {
      expect(make({ pos: SPAWN.pos, facing }).yawDeg, JSON.stringify(facing)).toBe(0);
    }
    expect(make({ pos: SPAWN.pos }).yawDeg).toBe(0);
  });

  it('converts a usable facing to yaw: (1,0,0) -90, (2,0,0) -90, (0,0,1) -180, (0,0,-1) +0', () => {
    const yawOf = (x: number, z: number): number => make({ pos: SPAWN.pos, facing: { x, y: 7, z } }).yawDeg;
    expect(yawOf(1, 0)).toBeCloseTo(-90, 12);
    expect(yawOf(2, 0)).toBeCloseTo(-90, 12);
    expect(yawOf(-1, 0)).toBeCloseTo(90, 12);
    expect(yawOf(0, 1)).toBe(-180);
    expect(Object.is(yawOf(0, -1), 0)).toBe(true);
  });
});

describe('untrusted readers (T-PL-101, T-PL-126, T-PL-127)', () => {
  class Getters {
    get pos(): unknown {
      return { x: 1, y: 2, z: 3 };
    }
    get facing(): unknown {
      return { x: -1, y: 0, z: 0 };
    }
  }

  it('works for a class instance with getters and for an inherited value', () => {
    const p = make(new Getters());
    expect(p.pos).toEqual({ x: 1, y: 2, z: 3 });
    expect(p.yawDeg).toBeCloseTo(90, 12);
    const inherited = make(Object.create({ pos: { x: 4, y: 5, z: 6 }, facing: { x: 1, y: 0, z: 0 } }));
    expect(inherited.pos).toEqual({ x: 4, y: 5, z: 6 });
  });

  it('works for a frozen plain spawn', () => {
    const frozen = Object.freeze({
      pos: Object.freeze({ x: 1, y: 0, z: 1 }),
      facing: Object.freeze({ x: 0, y: 0, z: -1 }),
    });
    expect(make(frozen).pos).toEqual({ x: 1, y: 0, z: 1 });
  });

  it('reads every field once and ignores a getter that answers differently on the second read', () => {
    const reads: Record<string, number> = {};
    const count = (name: string, first: number, later: number): number => {
      reads[name] = (reads[name] ?? 0) + 1;
      return reads[name] === 1 ? first : later;
    };
    const spawn = {
      get pos() {
        reads.pos = (reads.pos ?? 0) + 1;
        return {
          get x(): number {
            return count('x', 1, 1e9);
          },
          get y(): number {
            return count('y', 2, 1e9);
          },
          get z(): number {
            return count('z', 3, 1e9);
          },
        };
      },
      get facing() {
        reads.facing = (reads.facing ?? 0) + 1;
        return {
          get x(): number {
            return count('fx', 0, 1);
          },
          get z(): number {
            return count('fz', -1, 1);
          },
        };
      },
    };
    const p = make(spawn);
    expect(p.pos).toEqual({ x: 1, y: 2, z: 3 });
    expect(Object.is(p.yawDeg, 0)).toBe(true);
    expect(reads).toEqual({ pos: 1, x: 1, y: 1, z: 1, facing: 1, fx: 1, fz: 1 });
  });

  it('ignores a prototype pollution that is restored in finally (RR-SDD-PL-4)', () => {
    const proto = Object.prototype as unknown as Record<string, unknown>;
    proto.pos = { x: 1, y: 1, z: 1 };
    try {
      expect(() => make({})).not.toThrow();
    } finally {
      delete proto.pos;
    }
    expect(() => make({})).toThrow(MESSAGE);
  });
});

describe('applyPlayerSettings (BR-PL-89; T-PL-64, T-PL-121; GT-PL-12)', () => {
  it('updates the base field of view with the clamping of the per-tick read and nothing else', () => {
    const p = make();
    const before = { ...p };
    applyPlayerSettings(p, { ...DEFAULT_SETTINGS, fieldOfView: 90 });
    expect(p.baseFovDeg).toBe(90);
    expect({ ...p, baseFovDeg: 0 }).toEqual({ ...before, baseFovDeg: 0 });
    applyPlayerSettings(p, { ...DEFAULT_SETTINGS, fieldOfView: 40 });
    expect(p.baseFovDeg).toBe(60);
    applyPlayerSettings(p, { ...DEFAULT_SETTINGS, fieldOfView: 120 });
    expect(p.baseFovDeg).toBe(100);
  });

  it('keeps the field of view finite and in range for garbage and never throws', () => {
    const p = make();
    const garbage: unknown[] = [null, undefined, 5, 'x', {}, { fieldOfView: NaN }, { fieldOfView: '90' }, { fieldOfView: Infinity }];
    for (const settings of garbage) {
      expect(() => applyPlayerSettings(p, settings as Settings)).not.toThrow();
      expect(Number.isFinite(p.baseFovDeg) && p.baseFovDeg >= 60 && p.baseFovDeg <= 100).toBe(true);
    }
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expect(() => applyPlayerSettings(p, proxy as Settings)).not.toThrow();
    expect(p.baseFovDeg).toBe(75);
  });
});

describe('the DamageTarget methods (BR-PL-72, BR-PL-77, BR-PL-78; T-PL-52, T-PL-57 to T-PL-59)', () => {
  it('volumes() returns the body at the feet for the current height and a null head', () => {
    const p = make();
    expect(p.volumes()).toEqual({
      body: { pos: { x: 3, y: 0, z: -4 }, radius: 0.35, height: 1.8 },
      head: null,
    });
    writable(p).capsuleHeight = 1.2;
    expect(p.volumes().body.height).toBe(1.2);
    expect(p.volumes()).not.toBe(p.volumes());
    expect(p.volumes()).toEqual(p.volumes());
  });

  it('applyDamage subtracts, floors at 0 and kills at 0 health', () => {
    const p = make();
    p.applyDamage(11, 11);
    expect([p.health, p.armor, p.alive]).toEqual([89, 89, true]);
    p.applyDamage(1000, 1000);
    expect([p.health, p.armor, p.alive]).toEqual([0, 0, false]);
  });

  it('counts a bad argument as 0 and ignores damage after death', () => {
    const p = make();
    p.applyDamage(NaN, -1);
    p.applyDamage(Infinity, 0);
    p.applyDamage('5' as unknown as number, 1);
    expect([p.health, p.armor]).toEqual([100, 99]);
    p.applyDamage(100, 0);
    expect(p.alive).toBe(false);
    p.applyDamage(1, 1);
    expect([p.health, p.armor, p.alive]).toEqual([0, 99, false]);
  });
});
