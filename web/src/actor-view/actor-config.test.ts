// Config constants, guard helpers and parity copies (BR-AV-71, SD-AV-1, AM-SDD-AV-5; T-AV-85,
// T-AV-105 part, T-AV-112, T-AV-135 part).

import { describe, expect, it } from 'vitest';
import { BOT_COUNTS } from '../match-setup/index';
import { WEAPON_TICKS } from '../weapons/index';
import {
  ACTOR_CONFIG,
  attempt,
  bump,
  capFor,
  clamp,
  easeOutCubic,
  lengthOf,
  readAt,
  readProp,
  smoothstep,
} from './actor-config';

describe('ACTOR_CONFIG parity copies (BR-AV-71)', () => {
  it('MAX_BOTS equals the largest BOT_COUNTS value', () => {
    expect(ACTOR_CONFIG.MAX_BOTS).toBe(Math.max(...BOT_COUNTS));
  });

  it('nominal reload and draw ticks equal WEAPON_TICKS', () => {
    const models = ACTOR_CONFIG.WEAPONS;
    expect(models.length).toBe(3);
    expect(models[0]?.reloadTicks).toBe(WEAPON_TICKS['assault-rifle'].reloadTicks);
    expect(models[1]?.reloadTicks).toBe(WEAPON_TICKS.pistol.reloadTicks);
    expect(models[2]?.reloadTicks).toBe(WEAPON_TICKS.sniper.reloadTicks);
    expect(models[0]?.drawTicks).toBe(WEAPON_TICKS['assault-rifle'].drawTicks);
    expect(models[1]?.drawTicks).toBe(WEAPON_TICKS.pistol.drawTicks);
    expect(models[2]?.drawTicks).toBe(WEAPON_TICKS.sniper.drawTicks);
  });

  it('the pinned amendments hold: 1,000 m domain, 1e9 ticks, ring of 16, saturation literal', () => {
    expect(ACTOR_CONFIG.MAX_COORD_M).toBe(1000);
    expect(ACTOR_CONFIG.MAX_TICK).toBe(1000000000);
    expect(ACTOR_CONFIG.HIT_RING).toBe(16);
    expect(ACTOR_CONFIG.COUNTER_SATURATION).toBe(9007199254740991);
    expect(ACTOR_CONFIG.FACING_EPS_SQ).toBe(1e-12);
  });

  it('the weapon models keep the nearest point at least 0.10 m from the camera at full kick (BR-AV-37)', () => {
    let cells = 0;
    for (const model of ACTOR_CONFIG.WEAPONS) {
      for (const part of model.parts) {
        const cx = model.rest.x + part.x;
        const cy = model.rest.y + part.y;
        const cz = model.rest.z + model.kickBackM + part.z;
        // The point of the box nearest to the camera at the origin.
        const nx = Math.max(Math.abs(cx) - part.w / 2, 0);
        const ny = Math.max(Math.abs(cy) - part.h / 2, 0);
        const nz = Math.max(Math.abs(cz) - part.d / 2, 0);
        const distance = Math.sqrt(nx * nx + ny * ny + nz * nz);
        expect(distance).toBeGreaterThanOrEqual(ACTOR_CONFIG.MIN_NEAR_CLEARANCE_M);
        cells += 1;
      }
    }
    expect(cells).toBe(7);
  });

  it('weapon parts are listed back to front: the farthest part (most negative z) first', () => {
    let cells = 0;
    for (const model of ACTOR_CONFIG.WEAPONS) {
      expect(model.parts.length).toBeLessThanOrEqual(3);
      for (let i = 1; i < model.parts.length; i += 1) {
        const before = model.parts[i - 1];
        const after = model.parts[i];
        expect(before === undefined || after === undefined ? 0 : before.z).toBeLessThanOrEqual(
          after === undefined ? 0 : after.z,
        );
        cells += 1;
      }
    }
    expect(cells).toBe(4);
  });
});

describe('guards', () => {
  it('readProp reads objects and returns undefined for everything else or a throwing read', () => {
    expect(readProp({ a: 1 }, 'a')).toBe(1);
    expect(readProp(null, 'a')).toBeUndefined();
    expect(readProp('text', 'length')).toBeUndefined();
    expect(readProp(() => 1, 'name')).toBeUndefined();
    const thrower = {
      get a(): number {
        throw new Error('no');
      },
    };
    expect(readProp(thrower, 'a')).toBeUndefined();
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(readProp(revoked.proxy, 'a')).toBeUndefined();
  });

  it('readProp follows the prototype chain (class getters are read once)', () => {
    let reads = 0;
    class View {
      get tick(): number {
        reads += 1;
        return 7;
      }
    }
    expect(readProp(new View(), 'tick')).toBe(7);
    expect(reads).toBe(1);
  });

  it('readAt and lengthOf read a list through index and length only', () => {
    expect(readAt(['a', 'b'], 1)).toBe('b');
    expect(readAt(['a'], 5)).toBeUndefined();
    expect(lengthOf([1, 2, 3])).toBe(3);
    expect(lengthOf({ length: -1 })).toBe(-1);
    expect(lengthOf({ length: 1.5 })).toBe(-1);
    expect(lengthOf({ length: '3' })).toBe(-1);
    expect(lengthOf(null)).toBe(-1);
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    expect(lengthOf(revoked.proxy)).toBe(-1);
  });

  it('attempt reports whether the function returned', () => {
    expect(attempt(() => undefined)).toBe(true);
    expect(
      attempt(() => {
        throw new Error('x');
      }),
    ).toBe(false);
  });

  it('bump saturates at the literal and ignores a bad amount (T-AV-135)', () => {
    expect(bump(0)).toBe(1);
    expect(bump(5, 3)).toBe(8);
    expect(bump(9007199254740991)).toBe(9007199254740991);
    expect(bump(9007199254740990, 5)).toBe(9007199254740991);
    expect(bump(9007199254740991, 5)).toBe(9007199254740991);
    expect(bump(3, 0)).toBe(3);
    expect(bump(3, -1)).toBe(3);
    expect(bump(3, Number.NaN)).toBe(3);
    expect(bump(3, Number.POSITIVE_INFINITY)).toBe(3);
  });

  it('capFor gives the pool sizes of PF-AV-07 (T-AV-112)', () => {
    const cases: readonly (readonly [number, number, number, number])[] = [
      [64, 0.35, 8, 22],
      [64, 0.7, 8, 45],
      [64, 1, 8, 64],
      [6, 0.35, 2, 2],
      [6, 0.7, 2, 4],
      [6, 1, 2, 6],
      [96, 0.35, 0, 34],
      [96, 0.7, 0, 67],
      [96, 1, 0, 96],
      [64, 0, 8, 8],
      [6, 0, 2, 2],
      [96, 0, 0, 0],
    ];
    for (const [base, density, min, expected] of cases) {
      expect(capFor(base, density, min)).toBe(expected);
    }
    let last = 0;
    let steps = 0;
    for (let i = 0; i <= 20; i += 1) {
      const cap = capFor(64, i / 20, 8);
      expect(cap).toBeGreaterThanOrEqual(last);
      last = cap;
      steps += 1;
    }
    expect(steps).toBe(21);
  });

  it('clamp, smoothstep and easeOutCubic have the expected endpoints', () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(smoothstep(0, 1, 0)).toBe(0);
    expect(smoothstep(0, 1, 1)).toBe(1);
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5, 12);
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(2)).toBe(1);
  });
});
