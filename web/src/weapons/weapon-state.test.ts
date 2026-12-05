// The weapon state machine (T-WC-10 to T-WC-28, T-WC-55, T-WC-56, T-WC-105, T-WC-111, T-WC-116 to
// T-WC-118; rules BR-WC-10 to BR-WC-27, BR-WC-53, BR-WC-54, BR-WC-84, SDD-WC-3 to SDD-WC-7).

import { describe, expect, it } from 'vitest';
import type { Rng, Vec3 } from '../sim-core/index';
import { InvariantError, createRng, length } from '../sim-core/index';
import {
  SPREAD_RESET_TICKS,
  WEAPON_CONFIG,
  WEAPON_IDS,
  WEAPON_SPECS,
  WEAPON_TICKS,
} from './weapon-specs';
import type { WeaponId } from './weapon-specs';
import { createWeapon, stepWeapon } from './weapon-state';
import type { MutableWeaponState, WeaponCommand, WeaponState, WeaponStep } from './weapon-state';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const ORIGIN = v(0, 1.6, 0);
const FORWARD = v(0, 0, -1);

function cmd(over: Record<string, unknown> = {}): WeaponCommand {
  return {
    triggerHeld: false,
    triggerPressed: false,
    reload: false,
    scope: false,
    aimOrigin: ORIGIN,
    aimDir: FORWARD,
    ...over,
  } as WeaponCommand;
}
const IDLE = cmd();
const HELD = cmd({ triggerHeld: true });
const PRESS = cmd({ triggerHeld: true, triggerPressed: true });
const RELOAD = cmd({ reload: true });

const mut = (w: WeaponState): MutableWeaponState => w as MutableWeaponState;
const snapshot = (w: WeaponState): Record<string, unknown> => ({ ...w });

interface Trace {
  readonly shots: number[];
  readonly events: Array<readonly [number, string]>;
  readonly steps: WeaponStep[];
  readonly ids: number[];
}

function run(
  w: WeaponState,
  ticks: number,
  input: (t: number) => WeaponCommand,
  rng: Rng = createRng(1),
  start = 0,
): Trace {
  const trace: Trace = { shots: [], events: [], steps: [], ids: [] };
  let next = 0;
  for (let t = 0; t < ticks; t += 1) {
    const step = stepWeapon(w, input(t), rng, () => next++);
    trace.steps.push(step);
    if (step.shots.length > 0) {
      trace.shots.push(start + t);
      for (const shot of step.shots) trace.ids.push(shot.shotId);
    }
    for (const kind of step.events) trace.events.push([start + t, kind]);
  }
  return trace;
}

function message(run1: () => unknown): string {
  try {
    run1();
  } catch (e) {
    expect(e).toBeInstanceOf(InvariantError);
    return (e as Error).message;
  }
  return 'no throw';
}

describe('createWeapon (T-WC-10)', () => {
  it('builds each weapon full, ready, with the spec reserve and the reset idle value', () => {
    for (const id of WEAPON_IDS) {
      const spec = WEAPON_SPECS[id];
      expect({ ...createWeapon(id) }).toEqual({
        spec,
        magazine: spec.magazineSize,
        reserve: spec.reserveAmmo,
        phase: 'ready',
        phaseTicks: 0,
        cooldownTicks: 0,
        scoped: false,
        burstShots: 0,
        idleTicks: SPREAD_RESET_TICKS,
      });
    }
  });

  it('uses opts.reserve only for a non-negative safe integer', () => {
    expect(createWeapon('pistol', { reserve: 0 }).reserve).toBe(0);
    expect(createWeapon('pistol', { reserve: 7 }).reserve).toBe(7);
    for (const bad of [-1, 1.5, NaN, Infinity, '5', null, undefined, 2 ** 53, {}]) {
      expect(createWeapon('pistol', { reserve: bad as number }).reserve, String(bad)).toBe(60);
    }
    for (const opts of [null, 5, 'x', undefined, {}]) {
      expect(createWeapon('sniper', opts as never).reserve).toBe(20);
    }
  });

  it('throws one literal message for an unknown id and never echoes it', () => {
    for (const bad of ['', 'rifle', '__proto__', 'constructor', undefined, null, 3, {}]) {
      expect(message(() => createWeapon(bad as unknown as WeaponId))).toBe('createWeapon: unknown weapon id');
    }
  });

  it('gives each call a fresh object', () => {
    expect(createWeapon('pistol')).not.toBe(createWeapon('pistol'));
  });
});

describe('firing (T-WC-11, T-WC-20 to T-WC-25, T-WC-55, T-WC-56)', () => {
  it('lowers the magazine by exactly 1 and refuses a second shot inside the interval', () => {
    const w = createWeapon('assault-rifle');
    const trace = run(w, 6, () => HELD);
    expect(trace.shots).toEqual([0]);
    expect(w.magazine).toBe(29);
  });

  it('rifle held for 60 ticks: shots at 0, 6, ..., 54 (T-WC-20)', () => {
    const trace = run(createWeapon('assault-rifle'), 60, () => HELD);
    expect(trace.shots).toEqual([0, 6, 12, 18, 24, 30, 36, 42, 48, 54]);
  });

  it('rifle fires on a press without the held flag only for semi weapons (an automatic weapon needs held or pressed)', () => {
    const trace = run(createWeapon('assault-rifle'), 12, () => cmd({ triggerPressed: true }));
    expect(trace.shots).toEqual([0, 6]);
  });

  it('pistol held for 120 ticks gives one shot; release and press give the second after 15 ticks (T-WC-22)', () => {
    expect(run(createWeapon('pistol'), 120, () => HELD).shots).toEqual([]);
    expect(run(createWeapon('pistol'), 120, (t) => (t === 0 ? PRESS : HELD)).shots).toEqual([0]);
    const again = run(createWeapon('pistol'), 40, (t) => (t === 0 || t === 14 || t === 15 ? PRESS : IDLE));
    expect(again.shots).toEqual([0, 15]);
  });

  it('pistol pressed every tick fires at 0, 15, 30; sniper at 0, 90, 180 (T-WC-23)', () => {
    expect(run(createWeapon('pistol'), 31, () => PRESS).shots).toEqual([0, 15, 30]);
    expect(run(createWeapon('sniper'), 181, () => PRESS).shots).toEqual([0, 90, 180]);
  });

  it('drops a press during cooldown and does not fire it later (T-WC-24)', () => {
    const trace = run(createWeapon('pistol'), 30, (t) => (t === 0 || t === 3 ? PRESS : IDLE));
    expect(trace.shots).toEqual([0]);
  });

  it('calls nextShotId once per shot, never otherwise, and the ids are the provider values in order (T-WC-25)', () => {
    const w = createWeapon('assault-rifle');
    const rng = createRng(2);
    let calls = 0;
    const ids = [41, 42, 43, 50, 51];
    const provider = (): number => ids[calls++] ?? 99;
    const shots: number[] = [];
    for (let t = 0; t < 25; t += 1) {
      const step = stepWeapon(w, t < 20 ? HELD : IDLE, rng, provider);
      for (const shot of step.shots) shots.push(shot.shotId);
    }
    expect(shots).toEqual([41, 42, 43, 50]);
    expect(calls).toBe(4);
    stepWeapon(createWeapon('pistol'), IDLE, rng, provider);
    expect(calls).toBe(4);
  });

  it('turns a provider -0 into +0', () => {
    const w = createWeapon('pistol');
    const step = stepWeapon(w, PRESS, createRng(1), () => -0);
    expect(Object.is(step.shots[0]?.shotId, 0)).toBe(true);
  });

  it('draws 32 numbers per shot and none on a tick without a shot (T-WC-111)', () => {
    let draws = 0;
    const base = createRng(9);
    const rng: Rng = { ...base, next: () => { draws += 1; return base.next(); } };
    const w = createWeapon('assault-rifle');
    stepWeapon(w, HELD, rng, () => 0);
    expect(draws).toBe(32);
    stepWeapon(w, HELD, rng, () => 1);
    expect(draws).toBe(32);
    stepWeapon(w, IDLE, rng, () => 2);
    expect(draws).toBe(32);
  });

  it('carries spec numbers on the request: damage, noise radius 35, kick on shot ticks only, a copied origin, a unit dir (T-WC-55, T-WC-56)', () => {
    for (const id of WEAPON_IDS) {
      const spec = WEAPON_SPECS[id];
      const w = createWeapon(id);
      const origin = v(1, 1.7, 2);
      const input = cmd({ triggerHeld: true, triggerPressed: true, aimOrigin: origin, aimDir: v(0, 0, -3) });
      const first = stepWeapon(w, input, createRng(4), () => 7);
      const shot = first.shots[0];
      expect(shot).toBeDefined();
      if (shot === undefined) return;
      expect(shot.shotId).toBe(7);
      expect(shot.weaponId).toBe(id);
      expect(shot.bodyDamage).toBe(spec.bodyDamage);
      expect(shot.noiseRadius).toBe(35);
      expect(shot.spreadDeg).toBe(spec.baseSpreadDeg);
      expect(shot.origin).toEqual(origin);
      expect(shot.origin).not.toBe(origin);
      expect(Math.abs(length(shot.dir) - 1)).toBeLessThan(1e-12);
      expect(first.recoilKickDeg).toBe(spec.recoilKickDeg);
      const second = stepWeapon(w, IDLE, createRng(4), () => 8);
      expect(second.recoilKickDeg).toBe(0);
    }
  });

  it('returns fresh frozen steps and arrays (T-WC-28)', () => {
    const w = createWeapon('assault-rifle');
    const a = stepWeapon(w, HELD, createRng(1), () => 0);
    const b = stepWeapon(createWeapon('assault-rifle'), HELD, createRng(1), () => 0);
    expect(a).not.toBe(b);
    expect(Object.isFrozen(a) && Object.isFrozen(a.shots) && Object.isFrozen(a.events)).toBe(true);
    const shot = a.shots[0];
    expect(Object.isFrozen(shot) && Object.isFrozen(shot?.origin) && Object.isFrozen(shot?.dir)).toBe(true);
    expect(() => {
      (a.shots as unknown as unknown[]).push(1);
    }).toThrow();
  });
});

describe('ammunition and reload (T-WC-12 to T-WC-19, T-WC-21)', () => {
  it('reload grid: the magazine becomes min(capacity, k + r) and the reserve falls by the rounds added (T-WC-12)', () => {
    for (const id of WEAPON_IDS) {
      const spec = WEAPON_SPECS[id];
      const reloadTicks = WEAPON_TICKS[id].reloadTicks;
      for (let k = 0; k <= spec.magazineSize; k += 1) {
        for (const r of [0, 1, 2, spec.magazineSize - k, spec.reserveAmmo]) {
          const w = createWeapon(id, { reserve: r });
          mut(w).magazine = k;
          const trace = run(w, reloadTicks + 2, (t) => (t === 0 ? RELOAD : IDLE));
          const reloads = k < spec.magazineSize && r > 0;
          if (!reloads) {
            expect(trace.events).toEqual([]);
            expect([w.magazine, w.reserve]).toEqual([k, r]);
            continue;
          }
          const moved = Math.min(spec.magazineSize - k, r);
          expect(trace.events).toEqual([[0, 'reload-start'], [reloadTicks, 'reload-end']]);
          expect([w.magazine, w.reserve]).toEqual([k + moved, r - moved]);
        }
      }
    }
  });

  it('empty with no reserve: no shot, ammunition stays 0, one empty event per press and none while held (T-WC-13)', () => {
    const w = createWeapon('assault-rifle', { reserve: 0 });
    mut(w).magazine = 0;
    const trace = run(w, 10, (t) => (t === 0 || t === 5 ? PRESS : HELD));
    expect(trace.shots).toEqual([]);
    expect(trace.events).toEqual([[0, 'empty'], [5, 'empty']]);
    expect([w.magazine, w.reserve]).toEqual([0, 0]);
  });

  it('reloads last the spec ticks and the pistol is shorter than the rifle (T-WC-17)', () => {
    const ends: number[] = [];
    for (const id of WEAPON_IDS) {
      const w = createWeapon(id);
      mut(w).magazine = 0;
      const trace = run(w, 400, (t) => (t === 0 ? PRESS : IDLE));
      const start = trace.events.find(([, k]) => k === 'reload-start');
      const end = trace.events.find(([, k]) => k === 'reload-end');
      expect(start?.[0]).toBe(0);
      expect(end?.[0]).toBe(WEAPON_TICKS[id].reloadTicks);
      ends.push(end?.[0] ?? 0);
    }
    expect(ends[1]).toBeLessThan(ends[0] ?? 0);
  });

  it('ignores a manual reload when full, with no reserve, during draw and during reload (T-WC-16)', () => {
    const full = createWeapon('pistol');
    expect(run(full, 3, () => RELOAD).events).toEqual([]);
    const noReserve = createWeapon('pistol', { reserve: 0 });
    mut(noReserve).magazine = 3;
    expect(run(noReserve, 3, () => RELOAD).events).toEqual([]);
    const drawing = createWeapon('pistol');
    mut(drawing).magazine = 3;
    mut(drawing).phase = 'drawing';
    mut(drawing).phaseTicks = 5;
    expect(run(drawing, 3, () => RELOAD).events).toEqual([]);
    const reloading = createWeapon('pistol');
    mut(reloading).magazine = 3;
    const trace = run(reloading, 10, () => RELOAD);
    expect(trace.events).toEqual([[0, 'reload-start']]);
  });

  it('fire, scope and reload inputs during a reload do not cancel it (T-WC-18)', () => {
    const w = createWeapon('sniper');
    mut(w).magazine = 1;
    const trace = run(w, WEAPON_TICKS.sniper.reloadTicks + 1, (t) =>
      t === 0 ? RELOAD : cmd({ triggerHeld: true, triggerPressed: true, reload: true, scope: true }),
    );
    expect(trace.events).toEqual([[0, 'reload-start'], [WEAPON_TICKS.sniper.reloadTicks, 'reload-end']]);
    expect(trace.shots.every((t) => t >= WEAPON_TICKS.sniper.reloadTicks)).toBe(true);
  });

  it('an empty magazine with reserve starts a reload on a fire input; a semi weapon needs a press and the rifle a held trigger (T-WC-19)', () => {
    const rifle = createWeapon('assault-rifle');
    mut(rifle).magazine = 0;
    expect(run(rifle, 2, () => IDLE).events).toEqual([]);
    expect(run(rifle, 2, () => HELD).events).toEqual([[0, 'reload-start']]);
    const pistol = createWeapon('pistol');
    mut(pistol).magazine = 0;
    expect(run(pistol, 3, () => HELD).events).toEqual([]);
    expect(run(pistol, 3, () => PRESS).events).toEqual([[0, 'reload-start']]);
  });

  it('starts a reload on a fire input whatever the cooldown', () => {
    const w = createWeapon('sniper');
    mut(w).magazine = 0;
    mut(w).cooldownTicks = 50;
    expect(run(w, 1, () => PRESS).events).toEqual([[0, 'reload-start']]);
  });

  it('fires the last round, then reloads on the next held tick and shoots in the tick the reload ends (T-WC-21)', () => {
    const w = createWeapon('assault-rifle');
    mut(w).magazine = 1;
    const trace = run(w, 150, () => HELD);
    const ticks = WEAPON_TICKS['assault-rifle'].reloadTicks;
    expect(trace.shots).toEqual([0, 1 + ticks, 1 + ticks + 6, 1 + ticks + 12]);
    expect(trace.events.slice(0, 2)).toEqual([[1, 'reload-start'], [1 + ticks, 'reload-end']]);
    expect(w.magazine).toBe(30 - 3);
    expect(w.reserve).toBe(60);
  });

  it('does not start a reload by itself when the last round is fired (no input afterwards)', () => {
    const w = createWeapon('assault-rifle');
    mut(w).magazine = 1;
    const trace = run(w, 20, (t) => (t === 0 ? HELD : IDLE));
    expect(trace.events).toEqual([]);
    expect(w.magazine).toBe(0);
  });
});

describe('aim gate (T-WC-26, T-WC-116)', () => {
  const bad: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ['NaN direction', { aimDir: v(NaN, 0, -1) }],
    ['infinite direction', { aimDir: v(Infinity, 0, -1) }],
    ['zero direction', { aimDir: v(0, 0, 0) }],
    ['direction at the length floor', { aimDir: v(1e-9, 0, 0) }],
    ['direction beyond the coordinate limit', { aimDir: v(WEAPON_CONFIG.MAX_COORDINATE + 2 ** -36, 0, 0) }],
    ['NaN origin', { aimOrigin: v(0, NaN, 0) }],
    ['infinite origin', { aimOrigin: v(0, 0, -Infinity) }],
    ['origin beyond the limit', { aimOrigin: v(WEAPON_CONFIG.MAX_COORDINATE + 2 ** -36, 0, 0) }],
    ['string component', { aimOrigin: { x: '1', y: 1, z: 1 } }],
    ['missing origin', { aimOrigin: undefined }],
    ['null direction', { aimDir: null }],
    ['number as origin', { aimOrigin: 5 }],
  ];

  it('gives no shot, leaves ammunition and cooldown alone and never asks for a shot id', () => {
    for (const [label, over] of bad) {
      const w = createWeapon('assault-rifle');
      let asked = 0;
      const step = stepWeapon(w, cmd({ triggerHeld: true, triggerPressed: true, ...over }), createRng(1), () => asked++);
      expect(step.shots, label).toEqual([]);
      expect(asked, label).toBe(0);
      expect(w.magazine, label).toBe(30);
      expect(w.cooldownTicks, label).toBe(0);
      expect(step.recoilKickDeg, label).toBe(0);
    }
  });

  it('accepts components exactly at the coordinate limit and a direction just above the length floor, and -0', () => {
    const max = WEAPON_CONFIG.MAX_COORDINATE;
    const accepted: Array<Record<string, unknown>> = [
      { aimOrigin: v(max, -max, max) },
      { aimOrigin: v(-0, -0, -0) },
      { aimDir: v(1.0000001e-9, 0, 0) },
      { aimDir: v(max, -max, max) },
      { aimDir: v(-0, 0, -1e-3) },
    ];
    for (const over of accepted) {
      const step = stepWeapon(createWeapon('pistol'), cmd({ triggerPressed: true, ...over }), createRng(1), () => 1);
      expect(step.shots.length, JSON.stringify(over)).toBe(1);
      expect(Math.abs(length(step.shots[0]?.dir ?? v(0, 0, 0)) - 1)).toBeLessThan(1e-12);
    }
  });

  it('reads each vector and each component once, and nothing on a tick without a shot', () => {
    function counting(): { input: WeaponCommand; reads: Record<string, number> } {
      const reads: Record<string, number> = {};
      const vector = (name: string): Vec3 => {
        const out = {} as Record<string, unknown>;
        for (const axis of ['x', 'y', 'z']) {
          Object.defineProperty(out, axis, {
            get: () => {
              reads[name + axis] = (reads[name + axis] ?? 0) + 1;
              return axis === 'z' && name === 'dir' ? -1 : axis === 'y' && name === 'origin' ? 1.6 : 0;
            },
          });
        }
        return out as unknown as Vec3;
      };
      const input = {} as Record<string, unknown>;
      const define = (key: string, value: () => unknown): void => {
        Object.defineProperty(input, key, {
          get: () => {
            reads[key] = (reads[key] ?? 0) + 1;
            return value();
          },
        });
      };
      define('triggerHeld', () => true);
      define('triggerPressed', () => true);
      define('reload', () => false);
      define('scope', () => false);
      define('aimOrigin', () => vector('origin'));
      define('aimDir', () => vector('dir'));
      return { input: input as unknown as WeaponCommand, reads };
    }
    const fired = counting();
    expect(stepWeapon(createWeapon('pistol'), fired.input, createRng(1), () => 1).shots.length).toBe(1);
    for (const key of ['triggerHeld', 'triggerPressed', 'reload', 'scope', 'aimOrigin', 'aimDir', 'originx', 'originy', 'originz', 'dirx', 'diry', 'dirz']) {
      expect(fired.reads[key], key).toBe(1);
    }
    const cooling = counting();
    const w = createWeapon('pistol');
    mut(w).cooldownTicks = 4;
    expect(stepWeapon(w, cooling.input, createRng(1), () => 1).shots).toEqual([]);
    expect(cooling.reads.aimOrigin ?? 0).toBe(0);
    expect(cooling.reads.aimDir ?? 0).toBe(0);
    expect(cooling.reads.triggerHeld).toBe(1);
  });

  it('sees a flag once: a getter that returns true and then false counts as true for the whole call', () => {
    let reads = 0;
    const flaky = {
      get triggerPressed(): boolean {
        reads += 1;
        return reads === 1;
      },
      triggerHeld: false,
      reload: false,
      scope: false,
      aimOrigin: ORIGIN,
      aimDir: FORWARD,
    };
    const step = stepWeapon(createWeapon('pistol'), flaky, createRng(1), () => 3);
    expect(reads).toBe(1);
    expect(step.shots.length).toBe(1);
  });
});

describe('hostile commands (T-WC-28)', () => {
  it('never throws and treats anything but exactly true as false', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const hostile: unknown[] = [
      null,
      undefined,
      5,
      'x',
      true,
      [],
      {},
      revoked.proxy,
      { triggerHeld: 1, triggerPressed: 'true', reload: 1, scope: 'yes', aimOrigin: ORIGIN, aimDir: FORWARD },
      { get triggerHeld(): boolean { throw new Error('boom'); } },
    ];
    for (const input of hostile) {
      const w = createWeapon('assault-rifle');
      let asked = 0;
      let step: WeaponStep | undefined;
      expect(() => {
        step = stepWeapon(w, input as WeaponCommand, createRng(1), () => asked++);
      }).not.toThrow();
      expect(step?.shots).toEqual([]);
      expect(step?.events).toEqual([]);
      expect(asked).toBe(0);
      expect(w.magazine).toBe(30);
    }
  });

  it('keeps the timers running for a hostile command', () => {
    const w = createWeapon('pistol');
    run(w, 1, () => PRESS);
    expect(w.cooldownTicks).toBe(14);
    stepWeapon(w, null as unknown as WeaponCommand, createRng(1), () => 1);
    expect(w.cooldownTicks).toBe(13);
  });
});

describe('scope in stepWeapon (T-WC-40, T-WC-41)', () => {
  it('scopes only the sniper while the input is held', () => {
    for (const id of WEAPON_IDS) {
      const w = createWeapon(id);
      const held = stepWeapon(w, cmd({ scope: true }), createRng(1), () => 0);
      expect(held.scoped).toBe(id === 'sniper');
      expect(w.scoped).toBe(id === 'sniper');
      const released = stepWeapon(w, IDLE, createRng(1), () => 0);
      expect(released.scoped).toBe(false);
    }
  });

  it('uses spread 0.1 scoped and 4.0 unscoped for the sniper', () => {
    const scoped = stepWeapon(createWeapon('sniper'), cmd({ scope: true, triggerPressed: true }), createRng(1), () => 0);
    expect(scoped.shots[0]?.spreadDeg).toBe(0.1);
    const plain = stepWeapon(createWeapon('sniper'), cmd({ triggerPressed: true }), createRng(1), () => 0);
    expect(plain.shots[0]?.spreadDeg).toBe(4);
  });
});

describe('spread growth and reset (T-WC-51)', () => {
  it('rifle spread follows the burst and a gap of 18 ticks resets it, 17 does not', () => {
    for (const [gap, resets] of [[17, false], [18, true]] as const) {
      const w = createWeapon('assault-rifle');
      const spreads: number[] = [];
      for (const t of [0, 6, 12]) {
        run(w, t === 0 ? 1 : 6, () => HELD).steps.forEach((s) => s.shots.forEach((sh) => spreads.push(sh.spreadDeg)));
      }
      expect(spreads).toEqual([1, 1.25, 1.5]);
      // Let the interval pass and wait so that the gap since the last shot is exactly `gap` ticks.
      run(w, gap - 1, () => IDLE);
      const next = stepWeapon(w, HELD, createRng(1), () => 9);
      expect(next.shots[0]?.spreadDeg).toBe(resets ? 1 : 1.75);
    }
  });
});

describe('atomicity and ports (T-WC-105, T-WC-117, T-WC-118)', () => {
  type Maker = () => WeaponState;
  const makers: ReadonlyArray<readonly [string, Maker]> = [
    ['ready and full', () => createWeapon('assault-rifle')],
    [
      'reload ends in this tick and a shot follows',
      () => {
        const w = createWeapon('assault-rifle');
        Object.assign(mut(w), { magazine: 0, reserve: 90, phase: 'reloading', phaseTicks: 0, burstShots: 3, idleTicks: 2 });
        return w;
      },
    ],
    [
      'draw ends in this tick',
      () => {
        const w = createWeapon('pistol');
        Object.assign(mut(w), { phase: 'drawing', phaseTicks: 0 });
        return w;
      },
    ],
    ['scoped sniper', () => createWeapon('sniper')],
  ];
  const badIds: ReadonlyArray<readonly [string, () => unknown]> = [
    ['NaN', () => NaN],
    ['negative', () => -1],
    ['fraction', () => 1.5],
    ['string', () => '3'],
    ['undefined', () => undefined],
    ['2^53', () => 2 ** 53],
    ['null', () => null],
    ['Infinity', () => Infinity],
  ];

  function countingRng(throwAt: number): { rng: Rng; draws: () => number } {
    const base = createRng(5);
    let draws = 0;
    const rng: Rng = {
      ...base,
      next: () => {
        draws += 1;
        if (draws === throwAt) throw new Error('rng failed');
        return base.next();
      },
    };
    return { rng, draws: () => draws };
  }

  it('leaves the weapon exactly as it was when the shot id is unusable, after 32 draws (T-WC-117)', () => {
    for (const [stateLabel, make] of makers) {
      for (const [idLabel, bad] of badIds) {
        const w = make();
        const before = snapshot(w);
        const { rng, draws } = countingRng(0);
        const input = cmd({ triggerHeld: true, triggerPressed: true, scope: true });
        expect(message(() => stepWeapon(w, input, rng, bad as () => number)), `${stateLabel} ${idLabel}`).toBe(
          'stepWeapon: nextShotId returned an unusable value',
        );
        expect(snapshot(w), `${stateLabel} ${idLabel}`).toEqual(before);
        expect(draws()).toBe(32);
      }
    }
  });

  it('leaves the weapon unchanged when the provider or the Rng throws (T-WC-117)', () => {
    for (const [label, make] of makers) {
      const w = make();
      const before = snapshot(w);
      const input = cmd({ triggerHeld: true, triggerPressed: true, scope: true });
      expect(() =>
        stepWeapon(w, input, createRng(1), () => {
          throw new Error('provider failed');
        }),
      ).toThrow('provider failed');
      expect(snapshot(w), label).toEqual(before);
      for (const at of [1, 17, 32]) {
        const { rng } = countingRng(at);
        expect(() => stepWeapon(w, input, rng, () => 1), `${label} ${at}`).toThrow('rng failed');
        expect(snapshot(w), `${label} ${at}`).toEqual(before);
      }
    }
  });

  it('control: an in-place model of the same tick changes the state, so the comparison can fail', () => {
    function inPlace(w: MutableWeaponState, nextShotId: () => unknown): void {
      if (w.phase === 'reloading' && w.phaseTicks === 0) {
        const moved = Math.min(w.spec.magazineSize - w.magazine, w.reserve);
        w.magazine += moved;
        w.reserve -= moved;
        w.phase = 'ready';
      }
      nextShotId();
    }
    const reloading = makers[1]?.[1]();
    expect(reloading).toBeDefined();
    if (reloading === undefined) return;
    const before = snapshot(reloading);
    expect(() => inPlace(mut(reloading), () => { throw new Error('x'); })).toThrow();
    expect(snapshot(reloading)).not.toEqual(before);
  });

  it('does not call the provider on a tick with no shot, so a bad provider cannot hurt it', () => {
    const w = createWeapon('assault-rifle');
    expect(() => stepWeapon(w, IDLE, createRng(1), () => { throw new Error('must not run'); })).not.toThrow();
  });

  it('survives a hostile Rng: any draw value gives a valid shot with a unit direction (T-WC-118)', () => {
    const values: unknown[] = [5n, Symbol('d'), null, true, '0.5', NaN, Infinity, -Infinity, 7, undefined];
    for (const value of values) {
      const rng: Rng = { next: () => value as number, nextInt: () => 0, nextGaussian: () => 0, fork: () => rng };
      const w = createWeapon('assault-rifle');
      const step = stepWeapon(w, PRESS, rng, () => 4);
      expect(step.shots.length, String(typeof value)).toBe(1);
      expect(Math.abs(length(step.shots[0]?.dir ?? v(0, 0, 0)) - 1)).toBeLessThan(1e-12);
      expect(w.magazine).toBe(29);
    }
  });
});

describe('determinism (T-WC-95 part)', () => {
  it('gives the same shots for the same seed and script, and different streams do not interfere', () => {
    const a = run(createWeapon('assault-rifle'), 60, () => HELD, createRng(11));
    const b = run(createWeapon('assault-rifle'), 60, () => HELD, createRng(11));
    expect(a.steps.map((s) => s.shots)).toEqual(b.steps.map((s) => s.shots));
    const c = run(createWeapon('assault-rifle'), 60, () => HELD, createRng(12));
    expect(c.shots).toEqual(a.shots);
    expect(c.steps.map((s) => s.shots)).not.toEqual(a.steps.map((s) => s.shots));
  });
});

describe('ammunition invariants over random play (T-WC-15)', () => {
  it('keeps 0 <= magazine <= capacity, reserve >= 0, integers, total falling only by shots, for 20,000 ticks per weapon', () => {
    for (const id of WEAPON_IDS) {
      const spec = WEAPON_SPECS[id];
      const ticks = WEAPON_TICKS[id];
      const rng = createRng(100 + id.length);
      const dice = createRng(7);
      const w = createWeapon(id);
      let next = 0;
      for (let t = 0; t < 20000; t += 1) {
        const input = cmd({
          triggerHeld: dice.next() < 0.6,
          triggerPressed: dice.next() < 0.3,
          reload: dice.next() < 0.03,
          scope: dice.next() < 0.5,
          aimDir: dice.next() < 0.05 ? v(0, 0, 0) : FORWARD,
        });
        const before = w.magazine + w.reserve;
        const step = stepWeapon(w, input, rng, () => next++);
        expect(Number.isInteger(w.magazine) && Number.isInteger(w.reserve)).toBe(true);
        expect(w.magazine).toBeGreaterThanOrEqual(0);
        expect(w.magazine).toBeLessThanOrEqual(spec.magazineSize);
        expect(w.reserve).toBeGreaterThanOrEqual(0);
        expect(w.magazine + w.reserve).toBe(before - step.shots.length);
        expect(w.cooldownTicks).toBeGreaterThanOrEqual(0);
        expect(w.cooldownTicks).toBeLessThanOrEqual(ticks.fireIntervalTicks);
        expect(w.idleTicks).toBeLessThanOrEqual(SPREAD_RESET_TICKS);
        if (w.phase === 'ready') expect(w.phaseTicks).toBe(0);
        if (w.scoped) expect(spec.scopeFovDeg).not.toBeNull();
        if (w.phase === 'reloading') expect(w.phaseTicks).toBeLessThanOrEqual(ticks.reloadTicks);
      }
    }
  });
});

// T-WCN-5, T-WCN-8 (a), T-WCD-2 (findings F-WCN-5, F-WCD-2; contract SEC-WC-18, amendment AM-DSN-WC-2).
describe('field contract and misuse pinned for consumers (T-WCN-5, T-WCN-8, T-WCD-2)', () => {
  const countingRng = (): { rng: Rng; draws: () => number } => {
    const base = createRng(1);
    let n = 0;
    const rng: Rng = {
      next: () => {
        n += 1;
        return base.next();
      },
      nextInt: (bound: number) => base.nextInt(bound),
      nextGaussian: () => base.nextGaussian(),
      fork: (label: string) => base.fork(label),
    };
    return { rng, draws: () => n };
  };

  it('T-WCN-8 (a): createWeapon has exactly the nine contract keys and a step result exactly four', () => {
    const nine = [
      'burstShots',
      'cooldownTicks',
      'idleTicks',
      'magazine',
      'phase',
      'phaseTicks',
      'reserve',
      'scoped',
      'spec',
    ];
    for (const id of WEAPON_IDS) expect(Object.keys(createWeapon(id)).sort()).toEqual(nine);
    const step = stepWeapon(createWeapon('assault-rifle'), IDLE, createRng(1), () => 0);
    expect(Object.keys(step).sort()).toEqual(['events', 'recoilKickDeg', 'scoped', 'shots']);
  });

  it('T-WCN-5: a forged state without spec throws a raw TypeError, not an InvariantError (F-WCN-5)', () => {
    const forged = {} as unknown as WeaponState;
    let caught: unknown = null;
    try {
      stepWeapon(forged, PRESS, createRng(1), () => 0);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TypeError);
    expect(caught).not.toBeInstanceOf(InvariantError);
  });

  it('T-WCD-2: a frozen weapon throws TypeError after the 32 spread draws and nothing else changes; never freeze', () => {
    const frozen = Object.freeze(createWeapon('assault-rifle'));
    const before = snapshot(frozen);
    const counted = countingRng();
    let caught: unknown = null;
    try {
      stepWeapon(frozen, PRESS, counted.rng, () => 0);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TypeError);
    expect(counted.draws()).toBe(32);
    expect(snapshot(frozen)).toEqual(before);

    // Control: the same command on an unfrozen weapon fires, so the throw above is caused by the freeze.
    const control = createWeapon('assault-rifle');
    expect(stepWeapon(control, PRESS, createRng(1), () => 0).shots.length).toBe(1);
    expect(control.magazine).toBe(control.spec.magazineSize - 1);
  });
});
