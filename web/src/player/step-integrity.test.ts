// Integrity of stepPlayer: totality, the finite-state gates, atomicity, events, determinism and
// hang guards (T-PL-42 to T-PL-44, T-PL-46, T-PL-60, T-PL-100 to T-PL-103, T-PL-110, T-PL-113,
// T-PL-114, T-PL-117, T-PL-123 to T-PL-125, T-PL-128 to T-PL-132; rules BR-PL-26, BR-PL-77,
// BR-PL-80, BR-PL-82 to BR-PL-87; decisions SD-PL-1 to SD-PL-3, SDD-PL-2, SDD-PL-8, SDD-PL-9,
// SDD-PL-12 to SDD-PL-14). The real moveCapsule, weapons and sim-core run; helpers stay in this file.

import { describe, expect, it, vi } from 'vitest';
import type { Aabb, Rng, SimEvent, SimInput, Vec3 } from '../sim-core/index';
import {
  EventLog,
  InvariantError,
  NEUTRAL_INPUT,
  clamp,
  createRng,
  isSimEvent,
} from '../sim-core/index';
import { DEFAULT_SETTINGS } from '../settings/index';
import type { Settings } from '../settings/index';
import { activeWeapon, createWeapon, stepWeapon } from '../weapons/index';
import type { WeaponState } from '../weapons/index';
import type { CollisionWorld } from '../world-collision/index';
import { createCollisionWorld } from '../world-collision/index';
import { stepMotion } from './motion';
import { PLAYER_CONFIG } from './player-config';
import { createPlayer } from './player-state';
import type { MutablePlayer, PlayerState } from './player-state';
import { playerView } from './player-view';
import { footstepEvent, nextRecoil, stepPlayer, toWeaponEvent, weaponEvent } from './step-player';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const FLOOR = box(-50, -1, -50, 50, 0, 50);
const BOUNDS = box(-50, -1, -50, 50, 20, 50);
const world = (...solids: Aabb[]): CollisionWorld => createCollisionWorld([FLOOR, ...solids], BOUNDS);
const writable = (p: PlayerState): MutablePlayer => p as MutablePlayer;
const live = (w: WeaponState): { -readonly [K in keyof WeaponState]: WeaponState[K] } =>
  w as { -readonly [K in keyof WeaponState]: WeaponState[K] };
const GATE = 'stepPlayer: computed state is not finite';
const FIRE: Partial<SimInput> = { fireHeld: true, firePressed: true };

interface Rig {
  readonly p: PlayerState;
  w: CollisionWorld;
  readonly rng: Rng;
  readonly log: EventLog;
  ids: number;
  idCalls: number;
  tick: number;
}

function rig(w: CollisionWorld = world(), seed = 3): Rig {
  const p = createPlayer({ pos: v(0, 0, 0), facing: v(0, 0, -1) }, DEFAULT_SETTINGS);
  return { p, w, rng: createRng(seed), log: new EventLog({ retainAll: true }), ids: 0, idCalls: 0, tick: 0 };
}

const frame = (over: Partial<SimInput>): SimInput => ({ ...NEUTRAL_INPUT, pointerLocked: true, ...over });

function step(r: Rig, over: Partial<SimInput> = {}, settings: Settings = DEFAULT_SETTINGS) {
  const result = stepPlayer(
    r.p,
    frame(over),
    r.w,
    settings,
    r.rng,
    () => {
      r.idCalls += 1;
      return r.ids++;
    },
    r.log,
    r.tick,
  );
  r.tick += 1;
  return result;
}

const snap = (p: PlayerState): unknown => structuredClone(p);

describe('hostile input is neutral and never throws (BR-PL-26, BR-PL-82; T-PL-43, T-PL-100, T-PL-101)', () => {
  const hostile: unknown[] = [
    null,
    undefined,
    5,
    'frame',
    true,
    [],
    {},
    { moveForward: 'a', moveRight: NaN, lookDeltaX: Infinity, fireHeld: 1, selectSlot: '2' },
    Object.create({ moveForward: 1 }),
    {
      get moveForward(): number {
        return 1;
      },
    },
    new (class {
      get moveForward(): number {
        return 1;
      }
    })(),
  ];

  it('keeps gravity and the weapon timers running and moves nothing', () => {
    for (const bad of hostile) {
      const r = rig();
      for (let t = 0; t < 5; t += 1) {
        expect(() => stepPlayer(r.p, bad, r.w, DEFAULT_SETTINGS, r.rng, () => r.ids++, r.log, t)).not.toThrow();
      }
      expect(r.p.grounded).toBe(true);
      expect(r.p.pos).toEqual(v(0, 0, 0));
      expect(speedOf(r.p)).toBe(0);
      expect(r.p.loadout.activeSlot).toBe(1);
      expect(r.ids).toBe(0);
    }
  });

  it('survives a revoked proxy and a throwing trap as input', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const trap = new Proxy({}, { get: () => { throw new Error('trap'); }, getOwnPropertyDescriptor: () => { throw new Error('trap'); } });
    for (const bad of [proxy, trap]) {
      const r = rig();
      expect(() => stepPlayer(r.p, bad, r.w, DEFAULT_SETTINGS, r.rng, () => 0, r.log, 0)).not.toThrow();
      expect(r.p.pos).toEqual(v(0, 0, 0));
    }
  });

  it('clamps axes to [-1, 1], turns non-finite numbers into 0 and needs exactly true for a flag', () => {
    const fast = rig(world());
    for (let t = 0; t < 30; t += 1) step(fast, { moveForward: 5, moveRight: -9 });
    expect(speedOf(fast.p)).toBeLessThanOrEqual(5 + 1e-9);
    const nan = rig();
    for (let t = 0; t < 30; t += 1) step(nan, { moveForward: NaN, moveRight: Infinity, lookDeltaX: NaN });
    expect(nan.p.pos).toEqual(v(0, 0, 0));
    expect(nan.p.yawDeg).toBe(0);
    const flags = rig();
    const odd = { fireHeld: 1, firePressed: 'true', jumpPressed: {}, crouchHeld: 1, scopeHeld: 1, reloadPressed: 1 };
    for (let t = 0; t < 30; t += 1) step(flags, odd as unknown as Partial<SimInput>);
    expect(flags.p.capsuleHeight).toBe(1.8);
    expect(activeWeapon(flags.p.loadout).magazine).toBe(30);
    expect(flags.p.pos.y).toBe(0);
  });

  it('turns an unusable slot into no switch', () => {
    const r = rig();
    for (const slot of ['1', 2.5, NaN, 'constructor', '__proto__', 4, -1, null, undefined]) {
      step(r, { selectSlot: slot as unknown as 1 });
    }
    expect(r.p.loadout.activeSlot).toBe(1);
    expect(r.log.all).toHaveLength(0);
  });

  it('uses the settings defaults for garbage settings on every tick (T-PL-121)', () => {
    const r = rig();
    const garbage: unknown[] = [null, undefined, 5, 'x', { mouseSensitivity: NaN, fieldOfView: 'a' }, { mouseSensitivity: Infinity }];
    for (const settings of garbage) {
      const before = r.p.yawDeg;
      step(r, { lookDeltaX: 100 }, settings as Settings);
      expect(r.p.yawDeg - before).toBeCloseTo(-100 * PLAYER_CONFIG.LOOK_DEG_PER_COUNT, 9);
      expect(r.p.baseFovDeg).toBe(75);
    }
  });

  it('lets the exception of a world that is not a CollisionWorld propagate and commits nothing', () => {
    const r = rig();
    step(r, {});
    const before = snap(r.p);
    for (const bad of [null, undefined, {}, 5]) {
      expect(() => stepPlayer(r.p, frame({ moveForward: 1 }), bad as CollisionWorld, DEFAULT_SETTINGS, r.rng, () => 0, r.log, 1)).toThrow();
    }
    expect(snap(r.p)).toEqual(before);
  });
});

function speedOf(p: PlayerState): number {
  return Math.hypot(p.vel.x, p.vel.z);
}

describe('inert calls (BR-PL-77, BR-PL-84; T-PL-44, T-PL-123)', () => {
  it('changes nothing and emits nothing for a bad tick, and returns the shared frozen empty step', () => {
    const r = rig();
    step(r, {});
    const before = snap(r.p);
    const results = new Set<unknown>();
    for (const tick of [-1, 1.5, NaN, Infinity, -Infinity, 2 ** 53, '5', null, undefined, {}]) {
      const result = stepPlayer(r.p, frame({ ...FIRE, moveForward: 1, lookDeltaX: 99, selectSlot: 2 }), r.w, DEFAULT_SETTINGS, r.rng, () => r.ids++, r.log, tick as number);
      expect(result.shots).toEqual([]);
      results.add(result);
    }
    expect(results.size).toBe(1);
    expect(Object.isFrozen([...results][0]) && Object.isFrozen(([...results][0] as { shots: unknown[] }).shots)).toBe(true);
    expect(snap(r.p)).toEqual(before);
    expect(r.log.all).toHaveLength(0);
    expect(r.ids).toBe(0);
  });

  it('accepts tick 0 and the largest safe integer', () => {
    const r = rig();
    expect(() => stepPlayer(r.p, frame({}), r.w, DEFAULT_SETTINGS, r.rng, () => 0, r.log, 0)).not.toThrow();
    expect(() => stepPlayer(r.p, frame({}), r.w, DEFAULT_SETTINGS, r.rng, () => 0, r.log, Number.MAX_SAFE_INTEGER)).not.toThrow();
    expect(r.p.grounded).toBe(true);
  });

  it('ignores a dead player in both orders of damage and step, and alive never returns', () => {
    const killedFirst = rig();
    step(killedFirst, {});
    killedFirst.p.applyDamage(1000, 1000);
    const before = snap(killedFirst.p);
    for (let t = 0; t < 10; t += 1) {
      const result = step(killedFirst, { ...FIRE, moveForward: 1, jumpPressed: true, selectSlot: 3 });
      expect(result.shots).toEqual([]);
    }
    expect(snap(killedFirst.p)).toEqual(before);
    expect(killedFirst.p.alive).toBe(false);
    expect(killedFirst.log.all).toHaveLength(0);

    const steppedFirst = rig();
    step(steppedFirst, { moveForward: 1 });
    const moved = steppedFirst.p.pos.z;
    steppedFirst.p.applyDamage(1000, 0);
    step(steppedFirst, { moveForward: 1 });
    expect(steppedFirst.p.pos.z).toBe(moved);
    steppedFirst.p.applyDamage(1, 1);
    expect([steppedFirst.p.health, steppedFirst.p.alive]).toEqual([0, false]);
  });

  // T-PLD-3 (finding F-PLD-4): the rule 'a dead player changes nothing' (BR-PL-84) also freezes the
  // scope presentation. The view of a dead sniper keeps scoped true and fovDeg 20, so hud and
  // renderer must read alive. This pins the behaviour; it does not defend consumers.
  it('keeps the scope state in the view after death while alive is false (T-PLD-3, F-PLD-4)', () => {
    const r = rig();
    step(r, { selectSlot: 3, scopeHeld: true });
    for (let t = 0; t < 50; t += 1) step(r, { scopeHeld: true });
    const alive = playerView(r.p);
    // Premise: the scope is open before death, otherwise the pin proves nothing.
    expect(alive.scoped).toBe(true);
    expect(alive.fovDeg).toBe(20);
    const before = snap(r.p);
    r.p.applyDamage(1000, 1000);
    for (let t = 0; t < 5; t += 1) step(r, { scopeHeld: false, moveForward: 1, selectSlot: 1 });
    const dead = playerView(r.p);
    expect(dead.alive).toBe(false);
    expect(dead.scoped).toBe(alive.scoped);
    expect(dead.fovDeg).toBe(alive.fovDeg);
    expect(dead.pos).toEqual(alive.pos);
    expect(dead.capsuleHeight).toBe(alive.capsuleHeight);
    expect(dead.weapons).toEqual(alive.weapons);
    expect(dead.activeSlot).toBe(alive.activeSlot);
    // Everything but the vitals equals the snapshot taken before the damage.
    const after = snap(r.p) as Record<string, unknown>;
    const was = before as Record<string, unknown>;
    for (const key of ['pos', 'vel', 'yawDeg', 'pitchDeg', 'capsuleHeight', 'loadout', 'recoilDeg', 'strideM']) {
      expect(after[key], key).toEqual(was[key]);
    }
  });
});

describe('the finite-state gates (SD-PL-2, SDD-PL-2; T-PL-102, T-PL-124, T-PL-125)', () => {
  type Tamper = readonly [string, (p: MutablePlayer, value: number) => void];
  const tampers: Tamper[] = [
    ['yawDeg', (p, n) => { p.yawDeg = n; }],
    ['capsuleHeight', (p, n) => { p.capsuleHeight = n; }],
    ['pos.x', (p, n) => { p.pos = v(n, 0, 0); }],
    ['pos.y', (p, n) => { p.pos = v(0, n, 0); }],
    ['pos.z', (p, n) => { p.pos = v(0, 0, n); }],
    ['vel.x', (p, n) => { p.vel = v(n, 0, 0); }],
    ['vel.y', (p, n) => { p.vel = v(0, n, 0); }],
    ['vel.z', (p, n) => { p.vel = v(0, 0, n); }],
    ['recoilDeg', (p, n) => { p.recoilDeg = n; }],
    ['strideM', (p, n) => { p.strideM = n; }],
  ];

  it('throws the literal message for each of the numbers set to NaN or Infinity, and commits nothing', () => {
    for (const [name, tamper] of tampers) {
      for (const bad of [NaN, Infinity, -Infinity]) {
        const r = rig();
        step(r, {});
        tamper(writable(r.p), bad);
        const before = snap(r.p);
        const magazine = activeWeapon(r.p.loadout).magazine;
        let thrown: unknown;
        try {
          step(r, { ...FIRE, moveForward: 1, lookDeltaX: 50 });
        } catch (e) {
          thrown = e;
        }
        expect(thrown, name + ' ' + bad).toBeInstanceOf(InvariantError);
        expect((thrown as Error).message).toBe(GATE);
        expect(snap(r.p), name).toEqual(before);
        expect(activeWeapon(r.p.loadout).magazine).toBe(magazine);
        expect(r.idCalls).toBe(0);
        expect(r.log.all).toHaveLength(0);
      }
    }
  });

  it('sees a NaN pitch (and not an infinite one, which the clamp turns into the limit)', () => {
    const nan = rig();
    step(nan, {});
    writable(nan.p).pitchDeg = NaN;
    expect(() => step(nan, {})).toThrow(GATE);
    expect(clamp(NaN, -89, 89)).toBe(-89);
    const inf = rig();
    step(inf, {});
    writable(inf.p).pitchDeg = Infinity;
    expect(() => step(inf, {})).not.toThrow();
    expect(inf.p.pitchDeg).toBe(89);
    writable(inf.p).pitchDeg = -Infinity;
    step(inf, {});
    expect(inf.p.pitchDeg).toBe(-89);
  });

  it('overwrites a tampered base field of view from the settings on the next tick', () => {
    const r = rig();
    writable(r.p).baseFovDeg = NaN;
    step(r, {});
    expect(r.p.baseFovDeg).toBe(75);
  });

  it('keeps the switch of the same tick when the gate throws, and nothing else', () => {
    const r = rig();
    step(r, {});
    writable(r.p).strideM = NaN;
    expect(() => step(r, { selectSlot: 2 })).toThrow(GATE);
    expect(r.p.loadout.activeSlot).toBe(2);
    expect(r.log.all).toHaveLength(0);
  });

  it('catches a NaN that moveCapsule returns for a hand-made world with a NaN bound (T-PL-124)', () => {
    const bad = { solids: [FLOOR], bounds: { min: v(NaN, -1, -50), max: v(50, 20, 50) } } as unknown as CollisionWorld;
    // Negative control: without the second gate the lower unit's result is committed as it is.
    const loose = stepMotion(
      { pos: v(0, 0, 0), vel: v(0, 0, 0), grounded: true },
      { moveForward: 0, moveRight: 0, sprintHeld: false, jumpPressed: false },
      { capsuleHeight: 1.8, yawDeg: 0, wantsScope: false },
      bad,
    );
    expect(Number.isNaN(loose.pos.x)).toBe(true);
    const r = rig(bad);
    const before = snap(r.p);
    const magazine = activeWeapon(r.p.loadout).magazine;
    expect(() => step(r, { ...FIRE, selectSlot: 2 })).toThrow(GATE);
    // The switch is the one write before the gates; with selectSlot 2 the active weapon changed.
    expect(r.p.loadout.activeSlot).toBe(2);
    const after = snap(r.p) as { pos: Vec3; vel: Vec3; capsuleHeight: number; recoilDeg: number; strideM: number };
    const prior = before as typeof after;
    expect(after.pos).toEqual(prior.pos);
    expect(after.vel).toEqual(prior.vel);
    expect([after.capsuleHeight, after.recoilDeg, after.strideM]).toEqual([1.8, 0, 0]);
    expect(r.log.all).toHaveLength(0);
    expect(r.idCalls).toBe(0);
    expect(magazine).toBe(30);
    const plain = rig(bad);
    expect(() => step(plain, FIRE)).toThrow(GATE);
    expect(activeWeapon(plain.p.loadout).magazine).toBe(30);
    expect(plain.p.pos).toEqual(v(0, 0, 0));
  });
});

describe('atomicity (BR-PL-83, SD-PL-3; T-PL-42, T-PL-103)', () => {
  type Setup = (r: Rig) => Partial<SimInput>;
  const states: Array<readonly [string, Setup]> = [
    ['a fire tick', () => FIRE],
    [
      'a reload-end tick',
      (r) => {
        const w = live(activeWeapon(r.p.loadout));
        w.magazine = 10;
        w.phase = 'reloading';
        w.phaseTicks = 0;
        return FIRE;
      },
    ],
    ['a switch tick that then fires nothing', () => ({ selectSlot: 2 })],
    ['a moving and jumping tick', () => ({ ...FIRE, moveForward: 1, jumpPressed: true, lookDeltaX: 33 })],
  ];
  const sources: Array<readonly [string, (r: Rig) => (() => number)]> = [
    ['nextShotId throws', () => () => { throw new Error('ids'); }],
    ['nextShotId returns -1', () => () => -1],
    ['nextShotId returns 1.5', () => () => 1.5],
    ['nextShotId returns NaN', () => () => NaN],
  ];

  function attempt(r: Rig, input: Partial<SimInput>, nextShotId: () => number, rng: Rng = r.rng): unknown {
    try {
      stepPlayer(r.p, frame(input), r.w, DEFAULT_SETTINGS, rng, nextShotId, r.log, r.tick);
    } catch (e) {
      return e;
    }
    return undefined;
  }

  it('leaves pose, velocity, height, recoil, stride, vitals and the weapon unchanged when a port throws', () => {
    for (const [stateName, setup] of states) {
      for (const [sourceName, makeSource] of sources) {
        const r = rig();
        step(r, {});
        const input = setup(r);
        const switching = input.selectSlot !== undefined;
        const before = snap(r.p) as Record<string, unknown>;
        const thrown = attempt(r, input, makeSource(r));
        const fires = input.fireHeld === true || input.firePressed === true;
        if (!fires && !switching) continue;
        const label = stateName + ' / ' + sourceName;
        const after = snap(r.p) as Record<string, unknown>;
        if (fires) {
          expect(thrown, label).toBeDefined();
        } else {
          expect(thrown, label).toBeUndefined();
        }
        if (thrown !== undefined) {
          expect(r.log.all, label).toHaveLength(0);
          for (const key of ['pos', 'vel', 'grounded', 'yawDeg', 'pitchDeg', 'recoilDeg', 'capsuleHeight', 'baseFovDeg', 'strideM', 'health', 'armor', 'alive']) {
            expect(after[key], label + ' ' + key).toEqual(before[key]);
          }
          if (!switching) expect(after.loadout, label).toEqual(before.loadout);
          else expect(r.p.loadout.activeSlot, label).toBe(2);
        }
      }
    }
  });

  it('leaves everything unchanged when the Rng throws, and the next tick works', () => {
    const r = rig();
    step(r, {});
    const before = snap(r.p);
    const broken: Rng = { ...createRng(1), next: () => { throw new Error('rng'); } };
    expect(attempt(r, { ...FIRE, moveForward: 1 }, () => 0, broken)).toBeInstanceOf(Error);
    expect(snap(r.p)).toEqual(before);
    expect(r.log.all).toHaveLength(0);
    expect(step(r, FIRE).shots).toHaveLength(1);
  });

  // T-PLD-4 (matrix rows 4 and 15 of the fault containment matrix, NC-PLD-3): the two rows the
  // table above does not reach. Row 4 is skipped by the table (a switch tick wants no shot); row
  // 15 has no case. Each case first proves that the injected fault was in the path.
  it('does not call nextShotId on a switch plus fire tick, so a throwing source is harmless (row 4)', () => {
    const r = rig();
    step(r, {});
    let calls = 0;
    const throwing = (): number => {
      calls += 1;
      throw new Error('ids');
    };
    // Premise: the same source does throw on an ordinary fire tick of the same rig.
    const probe = rig();
    step(probe, {});
    expect(attempt(probe, FIRE, throwing)).toBeInstanceOf(Error);
    expect(calls).toBe(1);
    calls = 0;
    const thrown = attempt(r, { ...FIRE, selectSlot: 2 }, throwing);
    expect(thrown).toBeUndefined();
    expect(calls).toBe(0);
    expect(r.p.loadout.activeSlot).toBe(2);
    expect(r.log.all.filter((e) => e.type === 'WeaponEvent' && e.kind === 'switch')).toHaveLength(1);
  });

  it('throws a raw TypeError for a frozen active weapon and changes nothing (row 15)', () => {
    const r = rig();
    step(r, {});
    const before = snap(r.p);
    Object.freeze(activeWeapon(r.p.loadout));
    const thrown = attempt(r, { ...FIRE, moveForward: 1, lookDeltaX: 20 }, () => 0);
    expect(thrown).toBeInstanceOf(TypeError);
    expect(snap(r.p)).toEqual(before);
    expect(r.log.all).toHaveLength(0);
  });

  it('shows that a pipeline that writes early would fail the same check (negative control)', () => {
    const r = rig();
    step(r, {});
    const before = snap(r.p) as { pos: Vec3 };
    // An in-test variant that commits the move first and then lets the weapon step throw.
    const inPlace = (): void => {
      writable(r.p).pos = v(r.p.pos.x + 1, r.p.pos.y, r.p.pos.z);
      stepWeapon(
        activeWeapon(r.p.loadout),
        { triggerHeld: true, triggerPressed: true, reload: false, scope: false, aimOrigin: v(0, 1.65, 0), aimDir: v(0, 0, -1) },
        r.rng,
        () => { throw new Error('ids'); },
      );
    };
    expect(inPlace).toThrow();
    expect((snap(r.p) as { pos: Vec3 }).pos).not.toEqual(before.pos);
  });
});

describe('events (SD-PL-9, SDD-PL-8, SDD-PL-14; T-PL-61, T-PL-110, T-PL-129, T-PL-130, T-PL-132)', () => {
  it('builds the four weapon kinds and drops anything else', () => {
    for (const kind of ['reload-start', 'reload-end', 'switch', 'empty']) {
      const e = toWeaponEvent(7, kind);
      expect(e).toEqual({ type: 'WeaponEvent', tick: 7, entityId: 'player', kind });
      expect(isSimEvent(e)).toBe(true);
      expect(Object.isFrozen(e)).toBe(true);
    }
    for (const kind of ['fire', '__proto__', 'constructor', '', 5, null, undefined, {}, [], true]) {
      expect(toWeaponEvent(7, kind)).toBeUndefined();
    }
    expect(weaponEvent(0, 'switch')).toEqual({ type: 'WeaponEvent', tick: 0, entityId: 'player', kind: 'switch' });
  });

  it('builds a footstep with a frozen copy of the position', () => {
    const pos = v(1, 0, -2);
    const e = footstepEvent(9, pos);
    expect(e).toEqual({ type: 'Footstep', tick: 9, entityId: 'player', pos: v(1, 0, -2) });
    expect(isSimEvent(e)).toBe(true);
    if (e.type === 'Footstep') {
      expect(e.pos).not.toBe(pos);
      expect(Object.isFrozen(e) && Object.isFrozen(e.pos)).toBe(true);
    }
  });

  it('keeps every event valid, frozen at depth two, in order and within the bounds over 5,000 ticks (T-PL-110)', () => {
    const r = rig(world(box(-50, 1.9, -50, 50, 3, 50), box(6, 0, -50, 7, 3, 50)));
    // Short of ammunition, so that the empty event occurs as well.
    for (const w of r.p.loadout.weapons) live(w).reserve = 5;
    const gen = createRng(17);
    const kinds = new Set<string>();
    for (let t = 0; t < 5000; t += 1) {
      const before = r.log.all.length;
      step(r, {
        moveForward: Math.round(gen.next() * 2 - 1),
        moveRight: Math.round(gen.next() * 2 - 1),
        lookDeltaX: Math.round((gen.next() - 0.5) * 200),
        fireHeld: gen.next() < 0.4,
        firePressed: gen.next() < 0.2,
        reloadPressed: gen.next() < 0.03,
        scopeHeld: gen.next() < 0.3,
        jumpPressed: gen.next() < 0.05,
        crouchHeld: gen.next() < 0.2,
        sprintHeld: gen.next() < 0.5,
        selectSlot: (gen.next() < 0.03 ? 1 + Math.floor(gen.next() * 3) : 0) as 0 | 1 | 2 | 3,
      });
      const fresh = r.log.all.slice(before);
      expect(fresh.length).toBeLessThanOrEqual(PLAYER_CONFIG.MAX_EVENTS_PER_TICK);
      const weapon = fresh.filter((e) => e.type === 'WeaponEvent' && e.kind !== 'switch');
      expect(weapon.length).toBeLessThanOrEqual(PLAYER_CONFIG.MAX_WEAPON_EVENTS_PER_STEP);
      fresh.forEach((e, i) => {
        expect(isSimEvent(e)).toBe(true);
        expect(Object.isFrozen(e)).toBe(true);
        if (e.type === 'Footstep') {
          expect(Object.isFrozen(e.pos)).toBe(true);
          expect(i).toBe(fresh.length - 1);
          expect(e.pos).not.toBe(r.p.pos);
        }
        if (e.type === 'WeaponEvent' && e.kind === 'switch') expect(i).toBe(0);
        expect(e.type === 'WeaponEvent' || e.type === 'Footstep').toBe(true);
        expect((e as { entityId: string }).entityId).toBe('player');
        expect((e as { tick: number }).tick).toBe(t);
        kinds.add(e.type === 'WeaponEvent' ? e.kind : e.type);
      });
    }
    expect([...kinds].sort()).toEqual(['Footstep', 'empty', 'reload-end', 'reload-start', 'switch']);
  });

  it('never gives the weapon step more than two events over a grid of synthetic weapon states (T-PL-132)', () => {
    const rng = createRng(1);
    let largest = 0;
    let calls = 0;
    for (const id of ['assault-rifle', 'pistol', 'sniper'] as const) {
      for (const phase of ['ready', 'drawing', 'reloading'] as const) {
        for (const phaseTicks of [0, 1, 5]) {
          for (const magazine of [0, 1, 5]) {
            for (const reserve of [0, 1, 10]) {
              for (const cooldownTicks of [0, 3]) {
                for (let bits = 0; bits < 16; bits += 1) {
                  const w = live(createWeapon(id));
                  w.phase = phase;
                  w.phaseTicks = phaseTicks;
                  w.magazine = Math.min(magazine, w.spec.magazineSize);
                  w.reserve = reserve;
                  w.cooldownTicks = cooldownTicks;
                  const step = stepWeapon(
                    w,
                    { triggerHeld: (bits & 1) !== 0, triggerPressed: (bits & 2) !== 0, reload: (bits & 4) !== 0, scope: (bits & 8) !== 0, aimOrigin: v(0, 1.65, 0), aimDir: v(0, 0, -1) },
                    rng,
                    () => 0,
                  );
                  largest = Math.max(largest, step.events.length);
                  calls += 1;
                }
              }
            }
          }
        }
      }
    }
    expect(calls).toBe(3 * 3 * 3 * 3 * 3 * 2 * 16);
    expect(largest).toBeLessThanOrEqual(PLAYER_CONFIG.MAX_WEAPON_EVENTS_PER_STEP);
    expect(largest).toBe(2);
  });

  function footstepAndSwitch(): Rig {
    const r = rig();
    step(r, {});
    // The first tick from rest walks only 0.009 m, so the stride starts within 0.001 m of the end.
    writable(r.p).strideM = 1.999;
    return r;
  }

  it('emits the switch event and then the footstep in one tick, in that order (T-PL-61)', () => {
    const r = footstepAndSwitch();
    step(r, { selectSlot: 2, moveForward: 1 });
    expect(r.log.all.map((e) => (e.type === 'WeaponEvent' ? e.kind : e.type))).toEqual(['switch', 'Footstep']);
  });

  it('puts both weapon events before the footstep when a built state gives two (T-PL-129, T-PL-130)', () => {
    const r = footstepAndSwitch();
    const w = live(activeWeapon(r.p.loadout));
    w.magazine = 0;
    w.reserve = 0;
    w.phase = 'reloading';
    w.phaseTicks = 0;
    step(r, { ...FIRE, moveForward: 1 });
    expect(r.log.all.map((e) => (e.type === 'WeaponEvent' ? e.kind : e.type))).toEqual(['reload-end', 'empty', 'Footstep']);
  });

  it('propagates a throwing sink, keeps the state committed and delivers exactly N - 1 events (T-PL-129)', () => {
    const setup = (): Rig => {
      const r = footstepAndSwitch();
      const w = live(activeWeapon(r.p.loadout));
      w.magazine = 0;
      w.reserve = 0;
      w.phase = 'reloading';
      w.phaseTicks = 0;
      return r;
    };
    const recorded = setup();
    step(recorded, { ...FIRE, moveForward: 1 });
    const total = recorded.log.all.length;
    expect(total).toBe(3);
    for (let n = 1; n <= total; n += 1) {
      const r = setup();
      const delivered: SimEvent[] = [];
      let calls = 0;
      const sink = {
        emit(e: SimEvent): void {
          calls += 1;
          if (calls === n) throw new Error('sink');
          delivered.push(e);
        },
      };
      expect(() => stepPlayer(r.p, frame({ ...FIRE, moveForward: 1 }), r.w, DEFAULT_SETTINGS, r.rng, () => 0, sink, r.tick)).toThrow('sink');
      expect(delivered).toHaveLength(n - 1);
      expect(r.p.pos.z).toBeLessThan(0);
      expect(r.p.strideM).toBeLessThan(0.5);
    }
  });
});

describe('nextRecoil (SDD-PL-3; T-PL-128)', () => {
  const max = PLAYER_CONFIG.MAX_RECOIL_DEG;
  it('adds a valid kick, caps at the maximum and recovers without going below 0', () => {
    expect(nextRecoil(0, 0.8, 6)).toBeCloseTo(0.7, 12);
    expect(nextRecoil(1, 0, 6)).toBeCloseTo(0.9, 12);
    expect(nextRecoil(0.05, 0, 6)).toBe(0);
    expect(nextRecoil(max, 3.5, 4)).toBeCloseTo(max - 4 / 60, 12);
    expect(nextRecoil(max - 0.1, max, 0)).toBe(max);
  });

  it('counts NaN, a negative, Infinity, a string, null and a kick above the cap as 0', () => {
    for (const kick of [NaN, -1, Infinity, -Infinity, '3', null, undefined, {}, max + 0.001, 1e300]) {
      expect(nextRecoil(2, kick, 6), String(kick)).toBeCloseTo(2 - 0.1, 12);
    }
  });

  it('stays in [0, MAX_RECOIL_DEG] over a grid', () => {
    for (let recoil = 0; recoil <= max; recoil += 0.75) {
      for (const kick of [0, 0.5, 0.8, 3.5, max]) {
        for (const recover of [0, 4, 6, 8]) {
          const next = nextRecoil(recoil, kick, recover);
          expect(next >= 0 && next <= max).toBe(true);
        }
      }
    }
  });
});

describe('determinism and isolation (BR-PL-56, BR-PL-86, BR-PL-87; T-PL-46, T-PL-113)', () => {
  function play(seed: number, ticks: number): { state: unknown; log: readonly SimEvent[]; shots: unknown[] } {
    const r = rig(world(box(8, 0, -50, 9, 3, 50)), seed);
    const gen = createRng(seed + 1000);
    const shots: unknown[] = [];
    for (let t = 0; t < ticks; t += 1) {
      const result = step(r, {
        moveForward: Math.round(gen.next() * 2 - 1),
        moveRight: Math.round(gen.next() * 2 - 1),
        lookDeltaX: Math.round((gen.next() - 0.5) * 100),
        lookDeltaY: Math.round((gen.next() - 0.5) * 50),
        fireHeld: gen.next() < 0.5,
        firePressed: gen.next() < 0.3,
        jumpPressed: gen.next() < 0.04,
        crouchHeld: gen.next() < 0.2,
        sprintHeld: gen.next() < 0.5,
        reloadPressed: gen.next() < 0.02,
        selectSlot: (gen.next() < 0.02 ? 1 + Math.floor(gen.next() * 3) : 0) as 0 | 1 | 2 | 3,
      });
      shots.push(...result.shots);
    }
    return { state: snap(r.p), log: r.log.all, shots };
  }

  it('gives equal states, logs and shots for equal seeds and different ones for different seeds', () => {
    const a = play(5, 3000);
    const b = play(5, 3000);
    expect(a.state).toEqual(b.state);
    expect(a.log).toEqual(b.log);
    expect(a.shots).toEqual(b.shots);
    expect(a.shots.length).toBeGreaterThan(20);
    const c = play(6, 3000);
    expect(c.shots).not.toEqual(a.shots);
  });

  it('never reads the clock or Math.random', () => {
    const date = vi.spyOn(Date, 'now');
    const perf = vi.spyOn(performance, 'now');
    const random = vi.spyOn(Math, 'random');
    try {
      play(7, 1500);
      expect(date).not.toHaveBeenCalled();
      expect(perf).not.toHaveBeenCalled();
      expect(random).not.toHaveBeenCalled();
    } finally {
      date.mockRestore();
      perf.mockRestore();
      random.mockRestore();
    }
  });

  it('keeps no state between players: two players stepped alternately equal two stepped alone', () => {
    const alone = play(11, 600);
    const a = rig(world(box(8, 0, -50, 9, 3, 50)), 11);
    const other = rig(world(), 99);
    const gen = createRng(11 + 1000);
    for (let t = 0; t < 600; t += 1) {
      step(other, { moveForward: 1, lookDeltaX: 7, ...FIRE });
      step(a, {
        moveForward: Math.round(gen.next() * 2 - 1),
        moveRight: Math.round(gen.next() * 2 - 1),
        lookDeltaX: Math.round((gen.next() - 0.5) * 100),
        lookDeltaY: Math.round((gen.next() - 0.5) * 50),
        fireHeld: gen.next() < 0.5,
        firePressed: gen.next() < 0.3,
        jumpPressed: gen.next() < 0.04,
        crouchHeld: gen.next() < 0.2,
        sprintHeld: gen.next() < 0.5,
        reloadPressed: gen.next() < 0.02,
        selectSlot: (gen.next() < 0.02 ? 1 + Math.floor(gen.next() * 3) : 0) as 0 | 1 | 2 | 3,
      });
    }
    expect(snap(a.p)).toEqual(alone.state);
  });

  it('takes shot ids from the caller and never forks the Rng', () => {
    const r = rig();
    const forks: string[] = [];
    const watching: Rng = { ...r.rng, fork: (label) => { forks.push(label); return r.rng.fork(label); } };
    stepPlayer(r.p, frame({}), r.w, DEFAULT_SETTINGS, watching, () => 41, r.log, 0);
    const shot = stepPlayer(r.p, frame(FIRE), r.w, DEFAULT_SETTINGS, watching, () => 41, r.log, 1).shots[0];
    expect(shot?.shotId).toBe(41);
    expect(forks).toEqual([]);
  });
});

describe('range and hang guards (SEC-PL-04, SEC-PL-12; T-PL-114, T-PL-117)', () => {
  it('keeps yaw, pitch and every state number in range over 100,000 ticks at maximum look', () => {
    const r = rig(world(box(10, 0, -10, 12, 1.5, 10)));
    const gen = createRng(31);
    const settings = { ...DEFAULT_SETTINGS, mouseSensitivity: 5 };
    for (let t = 0; t < 100000; t += 1) {
      step(
        r,
        {
          lookDeltaX: gen.next() < 0.5 ? 10000 : -10000,
          lookDeltaY: gen.next() < 0.5 ? 10000 : -10000,
          moveForward: gen.next() < 0.5 ? 1 : -1,
          fireHeld: gen.next() < 0.5,
          jumpPressed: gen.next() < 0.02,
        },
        settings,
      );
      const p = r.p;
      if (!(p.yawDeg >= -180 && p.yawDeg < 180 && p.pitchDeg >= -89 && p.pitchDeg <= 89)) {
        throw new Error('angles left their range at tick ' + t);
      }
    }
    const p = r.p;
    for (const n of [p.pos.x, p.pos.y, p.pos.z, p.vel.x, p.vel.y, p.vel.z, p.recoilDeg, p.strideM, p.capsuleHeight, p.baseFovDeg]) {
      expect(Number.isFinite(n)).toBe(true);
    }
  }, 20000);

  it('finishes 2,000 valid ticks in a world of at most 120 solids inside the guard', () => {
    const solids: Aabb[] = [];
    for (let i = 0; i < 100; i += 1) solids.push(box(-45 + (i % 10) * 9, 0, -45 + Math.floor(i / 10) * 9, -44 + (i % 10) * 9, 2, -44 + Math.floor(i / 10) * 9));
    const r = rig(world(...solids));
    const gen = createRng(2);
    for (let t = 0; t < 2000; t += 1) {
      step(r, { moveForward: 1, lookDeltaX: Math.round((gen.next() - 0.5) * 60), fireHeld: true, sprintHeld: true, jumpPressed: gen.next() < 0.02 });
    }
    expect(Number.isFinite(r.p.pos.x)).toBe(true);
  }, 2000);

  it('finishes 2,000 hostile-input ticks inside the guard', () => {
    const r = rig();
    const bad: unknown[] = [null, undefined, 5, 'x', [], {}, { moveForward: NaN, lookDeltaX: 1e300, selectSlot: 'a' }];
    for (let t = 0; t < 2000; t += 1) {
      stepPlayer(r.p, bad[t % bad.length], r.w, { mouseSensitivity: NaN } as unknown as Settings, r.rng, () => 0, r.log, t);
    }
    expect(r.p.grounded).toBe(true);
  }, 2000);
});
