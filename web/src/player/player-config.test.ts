// PLAYER_CONFIG, the helper block and readSettings (T-PL-5, T-PL-100, T-PL-101, T-PL-116,
// T-PL-121, T-PL-126, T-PL-127; rules BR-PL-04, BR-PL-10; decisions SD-PL-13, SD-PL-15, SDD-PL-5,
// SDD-PL-6).

import { describe, expect, it } from 'vitest';
import { DT, InvariantError } from '../sim-core/index';
import { SETTINGS_SCHEMA } from '../settings/index';
import { COLLISION_CONFIG } from '../world-collision/index';
import { PLAYER_CONFIG, fail, isBoundedNumber, readProp, readSettings } from './player-config';

const DEFAULT_SENS = SETTINGS_SCHEMA.mouseSensitivity.default;
const DEFAULT_FOV = SETTINGS_SCHEMA.fieldOfView.default;

describe('PLAYER_CONFIG', () => {
  it('is frozen and holds the design numbers (RD-10, RD-18)', () => {
    expect(Object.isFrozen(PLAYER_CONFIG)).toBe(true);
    expect(PLAYER_CONFIG.ENTITY_ID).toBe('player');
    expect([PLAYER_CONFIG.WALK_SPEED, PLAYER_CONFIG.SPRINT_SPEED, PLAYER_CONFIG.CROUCH_SPEED]).toEqual(
      [5.0, 7.5, 2.5],
    );
    expect(PLAYER_CONFIG.RAMP_SEC).toBe(0.15);
    expect(PLAYER_CONFIG.RAMP_TICKS).toBe(9);
    expect(PLAYER_CONFIG.STANCE_TICKS).toBe(9);
    expect(PLAYER_CONFIG.GRAVITY).toBe(20);
    expect(PLAYER_CONFIG.JUMP_PEAK_M).toBe(1);
    expect(PLAYER_CONFIG.RADIUS).toBe(0.35);
    expect([PLAYER_CONFIG.STAND_HEIGHT, PLAYER_CONFIG.CROUCH_HEIGHT]).toEqual([1.8, 1.2]);
    expect(PLAYER_CONFIG.EYE_BELOW_TOP).toBe(0.15);
    expect(PLAYER_CONFIG.PITCH_LIMIT_DEG).toBe(89);
    expect([PLAYER_CONFIG.START_HEALTH, PLAYER_CONFIG.START_ARMOR]).toEqual([100, 100]);
    expect(PLAYER_CONFIG.CAMERA_NEAR_MAX_M).toBe(0.08);
    expect(PLAYER_CONFIG.SPAWN_MAX_COORDINATE).toBe(10000);
    expect(PLAYER_CONFIG.MAX_WEAPON_EVENTS_PER_STEP).toBe(2);
    expect(PLAYER_CONFIG.MAX_EVENTS_PER_TICK).toBe(4);
  });

  it('derives its numbers instead of repeating them (SD-PL-13, TSD-PL-06)', () => {
    expect(PLAYER_CONFIG.JUMP_SPEED).toBe(
      Math.sqrt(2 * PLAYER_CONFIG.GRAVITY * PLAYER_CONFIG.JUMP_PEAK_M),
    );
    expect(PLAYER_CONFIG.STRIDE_STEP_CAP_M).toBe(PLAYER_CONFIG.SPRINT_SPEED * DT);
    expect(PLAYER_CONFIG.STEP_HEIGHT).toBe(COLLISION_CONFIG.STEP_HEIGHT);
    expect(PLAYER_CONFIG.MAX_COORDINATE).toBe(COLLISION_CONFIG.MAX_COORDINATE);
    expect(PLAYER_CONFIG.SPAWN_MAX_COORDINATE).toBeLessThan(COLLISION_CONFIG.MAX_COORDINATE);
    expect(PLAYER_CONFIG.RAMP_TICKS * (1 / 60)).toBeCloseTo(PLAYER_CONFIG.RAMP_SEC, 12);
  });

  it('keeps every judgement constant finite and positive', () => {
    for (const [name, value] of Object.entries(PLAYER_CONFIG)) {
      if (typeof value !== 'number') continue;
      expect(Number.isFinite(value) && value > 0, name).toBe(true);
    }
  });
});

describe('fail (SD-PL-15)', () => {
  it('throws an InvariantError that carries exactly the message', () => {
    expect(() => fail('player: a literal')).toThrow(InvariantError);
    try {
      fail('player: a literal');
    } catch (e) {
      expect((e as Error).message).toBe('player: a literal');
    }
  });
});

describe('readProp (SDD-PL-5; T-PL-126)', () => {
  class WithGetter {
    get seven(): number {
      return 7;
    }
  }
  class Throwing {
    get boom(): number {
      throw new Error('getter');
    }
  }

  it('reads own data, class getters and inherited values by plain access', () => {
    expect(readProp({ a: 1 }, 'a')).toBe(1);
    expect(readProp(new WithGetter(), 'seven')).toBe(7);
    expect(readProp(Object.create({ inherited: 3 }), 'inherited')).toBe(3);
    expect(readProp([10, 20], '1')).toBe(20);
    expect(readProp({ a: 1 }, 'missing')).toBeUndefined();
  });

  it('gives undefined for a primitive, null, a function, a throwing getter and a revoked proxy', () => {
    for (const source of [undefined, null, 5, 'text', true, Symbol.iterator, 10n, () => 1]) {
      expect(readProp(source, 'a'), String(typeof source)).toBeUndefined();
    }
    expect(readProp(new Throwing(), 'boom')).toBeUndefined();
    const { proxy, revoke } = Proxy.revocable({ a: 1 }, {});
    revoke();
    expect(readProp(proxy, 'a')).toBeUndefined();
    const trap = new Proxy(
      {},
      {
        get() {
          throw new Error('trap');
        },
      },
    );
    expect(readProp(trap, 'a')).toBeUndefined();
  });
});

describe('isBoundedNumber (accept form)', () => {
  it('accepts numbers inside the limit, ends included, and rejects everything else', () => {
    expect(isBoundedNumber(0, 10)).toBe(true);
    expect(isBoundedNumber(-0, 10)).toBe(true);
    expect(isBoundedNumber(10, 10)).toBe(true);
    expect(isBoundedNumber(-10, 10)).toBe(true);
    expect(isBoundedNumber(10.0000001, 10)).toBe(false);
    expect(isBoundedNumber(-10.0000001, 10)).toBe(false);
    for (const bad of [NaN, Infinity, -Infinity, '5', null, undefined, true, {}, [], 5n]) {
      expect(isBoundedNumber(bad, 10), String(bad)).toBe(false);
    }
    expect(isBoundedNumber(Object(5), 10)).toBe(false);
  });
});

describe('readSettings (T-PL-5, T-PL-100, T-PL-121)', () => {
  const read = (sens: unknown, fov: unknown) =>
    readSettings({ mouseSensitivity: sens, fieldOfView: fov });

  it('passes in-range values through without snapping', () => {
    expect(read(0.1, 60)).toEqual({ sensitivity: 0.1, fovDeg: 60 });
    expect(read(1, 75)).toEqual({ sensitivity: 1, fovDeg: 75 });
    expect(read(5, 100)).toEqual({ sensitivity: 5, fovDeg: 100 });
    expect(read(1.234, 77.7)).toEqual({ sensitivity: 1.234, fovDeg: 77.7 });
  });

  it('clamps a finite value to the schema range', () => {
    expect(read(99, 120)).toEqual({ sensitivity: 5, fovDeg: 100 });
    expect(read(0.001, 40)).toEqual({ sensitivity: 0.1, fovDeg: 60 });
    expect(read(-3, -1)).toEqual({ sensitivity: 0.1, fovDeg: 60 });
  });

  it('gives the default for anything that is not a finite number, infinities included', () => {
    const bad = [NaN, Infinity, -Infinity, '3', null, undefined, true, {}, [], 7n, Object(2)];
    for (const value of bad) {
      expect(read(value, value), String(value)).toEqual({
        sensitivity: DEFAULT_SENS,
        fovDeg: DEFAULT_FOV,
      });
    }
  });

  it('gives both defaults for a settings value that is not an object or that throws', () => {
    const expected = { sensitivity: DEFAULT_SENS, fovDeg: DEFAULT_FOV };
    for (const settings of [undefined, null, 5, 'x', () => 1]) {
      expect(readSettings(settings)).toEqual(expected);
    }
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expect(readSettings(proxy)).toEqual(expected);
    const throwing = {
      get mouseSensitivity(): number {
        throw new Error('getter');
      },
      fieldOfView: 90,
    };
    expect(readSettings(throwing)).toEqual({ sensitivity: DEFAULT_SENS, fovDeg: 90 });
  });

  it('reads each key once and ignores a getter that answers differently later (T-PL-127)', () => {
    const reads = { mouseSensitivity: 0, fieldOfView: 0 };
    const settings = {
      get mouseSensitivity(): number {
        reads.mouseSensitivity += 1;
        return reads.mouseSensitivity === 1 ? 2 : 4;
      },
      get fieldOfView(): number {
        reads.fieldOfView += 1;
        return reads.fieldOfView === 1 ? 80 : 90;
      },
    };
    expect(readSettings(settings)).toEqual({ sensitivity: 2, fovDeg: 80 });
    expect(reads).toEqual({ mouseSensitivity: 1, fieldOfView: 1 });
  });

  it('works for a class instance with getters and ignores the other four settings', () => {
    class Holder {
      get mouseSensitivity(): number {
        return 3;
      }
      get fieldOfView(): number {
        return 90;
      }
    }
    expect(readSettings(new Holder())).toEqual({ sensitivity: 3, fovDeg: 90 });
  });

  it('uses the schema bounds at call time (OB-SDD-PL-5)', () => {
    expect(read(-1e9, -1e9)).toEqual({
      sensitivity: SETTINGS_SCHEMA.mouseSensitivity.min,
      fovDeg: SETTINGS_SCHEMA.fieldOfView.min,
    });
    expect(read(1e9, 1e9)).toEqual({
      sensitivity: SETTINGS_SCHEMA.mouseSensitivity.max,
      fovDeg: SETTINGS_SCHEMA.fieldOfView.max,
    });
  });
});
