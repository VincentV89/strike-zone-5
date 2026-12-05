// Weapons integration of stepPlayer: switching, scope, shots, recoil and weapon events
// (T-PL-34 to T-PL-41, T-PL-104; rules BR-PL-50 to BR-PL-57, BR-PL-60 to BR-PL-63, BR-PL-80;
// decisions D-PL-13 to D-PL-17; SD-PL-5; AM-NFR-PL-1). The real weapons code runs; the weapon Rng
// is a stub that always returns 0.5, which samples the centre of the spread cone, so a shot
// leaves exactly along the view direction and the tests can assert it.

import { describe, expect, it } from 'vitest';
import type { Aabb, Rng, SimEvent, SimInput } from '../sim-core/index';
import { DT, EventLog, NEUTRAL_INPUT, isSimEvent } from '../sim-core/index';
import { DEFAULT_SETTINGS } from '../settings/index';
import { WEAPON_SPECS, activeWeapon } from '../weapons/index';
import type { ShotRequest, WeaponState } from '../weapons/index';
import { createCollisionWorld } from '../world-collision/index';
import { PLAYER_CONFIG } from './player-config';
import { createPlayer } from './player-state';
import type { MutablePlayer, PlayerState } from './player-state';
import { playerView } from './player-view';
import { stepPlayer } from './step-player';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const WORLD = createCollisionWorld([box(-50, -1, -50, 50, 0, 50)], box(-50, -1, -50, 50, 40, 50));
const writable = (p: PlayerState): MutablePlayer => p as MutablePlayer;
const liveWeapon = (w: WeaponState): { -readonly [K in keyof WeaponState]: WeaponState[K] } =>
  w as { -readonly [K in keyof WeaponState]: WeaponState[K] };
const rad = (deg: number): number => (deg * Math.PI) / 180;

interface CountingRng extends Rng {
  draws: number;
}
function centreRng(): CountingRng {
  const rng: CountingRng = {
    draws: 0,
    next(): number {
      rng.draws += 1;
      return 0.5;
    },
    nextInt: () => 0,
    nextGaussian: () => 0,
    fork: () => centreRng(),
  };
  return rng;
}

interface Rig {
  readonly p: PlayerState;
  readonly rng: CountingRng;
  readonly log: EventLog;
  ids: number;
  tick: number;
  shots: ShotRequest[];
}

function rig(y = 0): Rig {
  const p = createPlayer({ pos: { x: 0, y, z: 0 }, facing: { x: 0, y: 0, z: -1 } }, DEFAULT_SETTINGS);
  return { p, rng: centreRng(), log: new EventLog({ retainAll: true }), ids: 0, tick: 0, shots: [] };
}

function step(r: Rig, frame: Partial<SimInput>): readonly ShotRequest[] {
  const input = { ...NEUTRAL_INPUT, pointerLocked: true, ...frame };
  const result = stepPlayer(r.p, input, WORLD, DEFAULT_SETTINGS, r.rng, () => r.ids++, r.log, r.tick);
  r.tick += 1;
  r.shots.push(...result.shots);
  return result.shots;
}

const FIRE: Partial<SimInput> = { fireHeld: true, firePressed: true };
const events = (r: Rig): SimEvent[] => [...r.log.all];
const weaponKinds = (r: Rig): string[] =>
  events(r).flatMap((e) => (e.type === 'WeaponEvent' ? [e.kind] : []));

function run(r: Rig, ticks: number, frame: (t: number) => Partial<SimInput>): void {
  for (let t = 0; t < ticks; t += 1) step(r, frame(t));
}

describe('the shot request (BR-PL-54, BR-PL-55, BR-PL-56)', () => {
  it('leaves the post-move eye along the view direction and is the request of stepWeapon', () => {
    const r = rig();
    const shots = step(r, FIRE);
    expect(shots).toHaveLength(1);
    const shot = shots[0] as ShotRequest;
    expect(shot.weaponId).toBe('assault-rifle');
    expect(shot.bodyDamage).toBe(WEAPON_SPECS['assault-rifle'].bodyDamage);
    expect(shot.shotId).toBe(0);
    expect(shot.origin.x).toBe(r.p.pos.x);
    expect(shot.origin.z).toBe(r.p.pos.z);
    expect(shot.origin.y).toBeCloseTo(r.p.pos.y + 1.65, 12);
    expect(shot.dir.x + 0).toBeCloseTo(0, 12);
    expect(shot.dir.y).toBeCloseTo(0, 12);
    expect(shot.dir.z).toBeCloseTo(-1, 12);
  });

  it('shoots from where the player stands after moving, and along the new yaw and pitch', () => {
    const r = rig();
    run(r, 5, () => ({ moveForward: 1 }));
    const shots = step(r, { ...FIRE, moveForward: 1, lookDeltaX: 450, lookDeltaY: -200 });
    const shot = shots[0] as ShotRequest;
    expect(shot.origin.z).toBe(r.p.pos.z);
    expect(shot.origin.y).toBeCloseTo(r.p.pos.y + 1.65, 12);
    // The offset before the first shot is 0, so the view pitch of this tick is the mouse pitch.
    expect(r.p.yawDeg).toBeCloseTo(-45, 9);
    expect(r.p.pitchDeg).toBeCloseTo(20, 9);
    const yaw = rad(r.p.yawDeg);
    const pitch = rad(r.p.pitchDeg);
    expect(shot.dir.x).toBeCloseTo(-Math.sin(yaw) * Math.cos(pitch), 9);
    expect(shot.dir.y).toBeCloseTo(Math.sin(pitch), 9);
    expect(shot.dir.z).toBeCloseTo(-Math.cos(yaw) * Math.cos(pitch), 9);
  });

  it('never emits ShotFired or NoiseEmitted: round-engine owns them (BR-PL-55)', () => {
    const r = rig();
    run(r, 120, () => FIRE);
    expect(r.shots.length).toBeGreaterThan(5);
    expect(events(r).every((e) => e.type === 'WeaponEvent' || e.type === 'Footstep')).toBe(true);
  });

  it('draws exactly 32 numbers per shot, none otherwise, and takes shot ids from the caller', () => {
    const r = rig();
    run(r, 5, () => ({}));
    expect(r.rng.draws).toBe(0);
    expect(r.ids).toBe(0);
    step(r, FIRE);
    expect(r.rng.draws).toBe(32);
    expect(r.ids).toBe(1);
    run(r, 5, () => FIRE);
    expect(r.rng.draws).toBe(32);
    step(r, FIRE);
    expect(r.rng.draws).toBe(64);
    expect(r.shots.map((s) => s.shotId)).toEqual([0, 1]);
  });

  it('fires the rifle on every sixth tick while held and the pistol once per press', () => {
    const r = rig();
    run(r, 60, () => ({ fireHeld: true }));
    expect(r.shots.length).toBe(10);
    const pistol = rig();
    step(pistol, { selectSlot: 2 });
    run(pistol, 30, () => ({}));
    run(pistol, 30, () => ({ fireHeld: true }));
    expect(pistol.shots.length).toBe(0);
    run(pistol, 30, (t) => ({ fireHeld: true, firePressed: t === 0 }));
    expect(pistol.shots.length).toBe(1);
  });
});

describe('recoil (BR-PL-60 to BR-PL-63; T-PL-34 to T-PL-37)', () => {
  it('uses the offset as it was before the kick and adds the kick afterwards', () => {
    const r = rig();
    let checked = 0;
    for (let t = 0; t < 60; t += 1) {
      const before = r.p.recoilDeg;
      const shots = step(r, { fireHeld: true });
      if (shots.length === 0) continue;
      const shot = shots[0] as ShotRequest;
      expect(shot.dir.y).toBeCloseTo(Math.sin(rad(before)), 9);
      const kick = WEAPON_SPECS['assault-rifle'].recoilKickDeg;
      const recover = WEAPON_SPECS['assault-rifle'].recoilRecoverDegPerSec * DT;
      expect(r.p.recoilDeg).toBeCloseTo(Math.max(0, Math.min(15, before + kick) - recover), 9);
      checked += 1;
    }
    expect(checked).toBe(10);
    expect(r.p.recoilDeg).toBeGreaterThan(0.5);
  });

  it('recovers per tick at the rate of the active weapon and never goes below 0', () => {
    for (const [slot, id] of [[1, 'assault-rifle'], [2, 'pistol'], [3, 'sniper']] as const) {
      const r = rig();
      step(r, { selectSlot: slot });
      writable(r.p).recoilDeg = 1;
      const rate = WEAPON_SPECS[id].recoilRecoverDegPerSec * DT;
      for (let t = 0; t < 4; t += 1) {
        const before = r.p.recoilDeg;
        step(r, {});
        expect(r.p.recoilDeg).toBeCloseTo(before - rate, 12);
      }
      run(r, 200, () => ({}));
      expect(r.p.recoilDeg).toBe(0);
    }
  });

  it('climbs about 2 degrees per second of held rifle fire and never passes 15', () => {
    const r = rig();
    let top = 0;
    let shots = 0;
    for (let t = 0; t < 1500; t += 1) {
      shots += step(r, { fireHeld: true }).length;
      top = Math.max(top, r.p.recoilDeg);
      expect(r.p.recoilDeg >= 0 && r.p.recoilDeg <= PLAYER_CONFIG.MAX_RECOIL_DEG).toBe(true);
    }
    expect(shots).toBe(120);
    expect(top).toBeGreaterThan(3);
  });

  it('caps the offset at 15 from a high start and clamps the view pitch at 89 without moving the mouse pitch', () => {
    const r = rig();
    writable(r.p).recoilDeg = 14.95;
    writable(r.p).pitchDeg = 88.5;
    step(r, FIRE);
    expect(r.p.recoilDeg).toBeLessThanOrEqual(15);
    expect(r.p.recoilDeg).toBeGreaterThan(14.5);
    expect(r.p.pitchDeg).toBe(88.5);
    expect(playerView(r.p).pitchDeg).toBe(89);
  });

  it('adds the sniper kick of 3.5 once per shot and lets it recover before the next shot', () => {
    const r = rig();
    step(r, { selectSlot: 3 });
    run(r, 42, () => ({}));
    step(r, FIRE);
    expect(r.p.recoilDeg).toBeCloseTo(3.5 - 4 * DT, 9);
    run(r, 89, () => ({}));
    expect(r.p.recoilDeg).toBe(0);
  });
});

describe('switching (BR-PL-51, BR-PL-53; T-PL-39)', () => {
  it('switches once before the weapon step and emits one switch event; slot 0 and the active slot do nothing', () => {
    const r = rig();
    step(r, { selectSlot: 2 });
    expect(r.p.loadout.activeSlot).toBe(2);
    expect(weaponKinds(r)).toEqual(['switch']);
    step(r, { selectSlot: 2 });
    step(r, { selectSlot: 0 });
    expect(weaponKinds(r)).toEqual(['switch']);
    expect(activeWeapon(r.p.loadout).phase).toBe('drawing');
  });

  it('ignores a slot that is not 1, 2 or 3 (sim-core turns it into 0)', () => {
    const r = rig();
    for (const bad of ['1', 2.5, NaN, 4, -1, 'constructor', null]) {
      step(r, { selectSlot: bad as unknown as 1 });
    }
    expect(r.p.loadout.activeSlot).toBe(1);
    expect(weaponKinds(r)).toEqual([]);
  });

  it('cannot fire while the new weapon draws, and the first shot waits for the draw ticks', () => {
    const r = rig();
    step(r, { selectSlot: 3 });
    let first = -1;
    for (let t = 1; t < 80 && first < 0; t += 1) {
      if (step(r, FIRE).length > 0) first = t;
    }
    expect(first).toBe(42);
  });

  it('closes the scope in the same tick when the sniper is switched away and the default FOV returns (T-PL-39)', () => {
    const r = rig();
    step(r, { selectSlot: 3 });
    run(r, 41, () => ({}));
    step(r, { scopeHeld: true });
    expect(playerView(r.p).scoped).toBe(true);
    expect(playerView(r.p).fovDeg).toBe(20);
    step(r, { scopeHeld: true, selectSlot: 1 });
    const view = playerView(r.p);
    expect(view.scoped).toBe(false);
    expect(view.fovDeg).toBe(75);
    expect(view.weapons[2].scoped).toBe(false);
    expect(weaponKinds(r).at(-1)).toBe('switch');
  });
});

describe('the scope predicate (BR-PL-52; T-PL-38, T-PL-40, T-PL-41, T-PL-104; SD-PL-5)', () => {
  type Phase = 'ready' | 'reloading' | 'drawing';
  const cases: Array<readonly [number, Phase, number, boolean]> = [
    [1, 'ready', 0, false],
    [2, 'ready', 0, false],
    [3, 'ready', 0, true],
    [3, 'reloading', 50, true],
    [3, 'drawing', 5, false],
    [3, 'drawing', 1, false],
    [3, 'drawing', 0, true],
    [1, 'drawing', 0, false],
    [2, 'reloading', 5, false],
  ];

  it('is true only for a scoped weapon that is not in a draw with ticks left', () => {
    for (const [slot, phase, ticks, expected] of cases) {
      const r = rig();
      step(r, { selectSlot: slot === 1 ? 2 : slot });
      if (slot === 1) step(r, { selectSlot: 1 });
      const w = liveWeapon(activeWeapon(r.p.loadout));
      w.phase = phase;
      w.phaseTicks = ticks;
      step(r, { scopeHeld: true });
      expect(playerView(r.p).scoped, slot + ' ' + phase + ' ' + ticks).toBe(expected);
      step(r, { scopeHeld: false });
      expect(playerView(r.p).scoped).toBe(false);
    }
  });

  it('opens on the first tick on which the sniper can fire, counted from the switch (T-PL-40, T-PL-104)', () => {
    const scopedAt: number[] = [];
    const probe = rig();
    for (let t = 0; t < 60; t += 1) {
      step(probe, t === 0 ? { selectSlot: 3, scopeHeld: true } : { scopeHeld: true });
      if (playerView(probe.p).scoped) scopedAt.push(t);
    }
    const shooter = rig();
    let firstShot = -1;
    for (let t = 0; t < 60 && firstShot < 0; t += 1) {
      if (step(shooter, t === 0 ? { selectSlot: 3, ...FIRE } : FIRE).length > 0) firstShot = t;
    }
    expect(firstShot).toBe(42);
    expect(scopedAt[0]).toBe(firstShot);
    expect(scopedAt).toHaveLength(60 - 42);
  });

  it('never scopes the rifle or the pistol, also after a reload and in the air', () => {
    for (const slot of [1, 2]) {
      const r = rig(5);
      step(r, { selectSlot: slot === 1 ? 2 : 1 });
      step(r, { selectSlot: slot });
      run(r, 60, (t) => ({ scopeHeld: true, reloadPressed: t === 3 }));
      expect(playerView(r.p).scoped).toBe(false);
      expect(playerView(r.p).fovDeg).toBe(75);
    }
  });

  it('scopes the sniper in the air and while it reloads, and uses 20 degrees then the settings value (T-PL-41)', () => {
    const r = rig(10);
    step(r, { selectSlot: 3 });
    run(r, 41, () => ({}));
    expect(r.p.grounded).toBe(false);
    step(r, { scopeHeld: true });
    expect(playerView(r.p)).toMatchObject({ scoped: true, fovDeg: 20 });
    step(r, { scopeHeld: false });
    expect(playerView(r.p)).toMatchObject({ scoped: false, fovDeg: 75 });
    const reloading = rig();
    step(reloading, { selectSlot: 3 });
    run(reloading, 41, () => ({}));
    step(reloading, FIRE);
    run(reloading, 3, () => ({}));
    step(reloading, { reloadPressed: true, scopeHeld: true });
    expect(activeWeapon(reloading.p.loadout).phase).toBe('reloading');
    expect(playerView(reloading.p).scoped).toBe(true);
  });
});

describe('weapon events (BR-PL-80; T-PL-61)', () => {
  it('emits reload-start and reload-end after the reload time, with the id player and the tick', () => {
    const r = rig();
    run(r, 7, (t) => (t === 0 ? FIRE : {}));
    step(r, { reloadPressed: true });
    expect(weaponKinds(r)).toEqual(['reload-start']);
    run(r, 140, () => ({}));
    expect(weaponKinds(r)).toEqual(['reload-start', 'reload-end']);
    const end = events(r).find((e) => e.type === 'WeaponEvent' && e.kind === 'reload-end');
    expect(end).toMatchObject({ entityId: 'player', tick: 7 + 132 });
    expect(activeWeapon(r.p.loadout).magazine).toBe(30);
    for (const e of events(r)) expect(isSimEvent(e)).toBe(true);
  });

  it('emits empty on a press edge with no ammunition and none while held', () => {
    const r = rig();
    const w = liveWeapon(activeWeapon(r.p.loadout));
    w.magazine = 0;
    w.reserve = 0;
    step(r, FIRE);
    step(r, { fireHeld: true });
    step(r, FIRE);
    expect(weaponKinds(r)).toEqual(['empty', 'empty']);
  });

  it('starts a reload by itself when the magazine is empty and there is a reserve', () => {
    const r = rig();
    liveWeapon(activeWeapon(r.p.loadout)).magazine = 0;
    step(r, FIRE);
    expect(weaponKinds(r)).toEqual(['reload-start']);
    expect(r.shots).toHaveLength(0);
  });

  it('puts the switch event first in a tick and still emits footsteps while walking', () => {
    const r = rig();
    // A footstep tick that also switches: walk 1.9 m first, then switch while moving.
    run(r, 30, () => ({ moveForward: 1 }));
    const before = events(r).length;
    for (let t = 0; t < 40; t += 1) {
      step(r, t === 0 ? { moveForward: 1, selectSlot: 2 } : { moveForward: 1 });
    }
    const types = events(r)
      .slice(before)
      .map((e) => (e.type === 'WeaponEvent' ? e.kind : e.type));
    expect(types[0]).toBe('switch');
    expect(types.filter((t) => t === 'Footstep').length).toBeGreaterThan(0);
  });
});

// T-PLD-2 (finding F-PLD-2, residual): PlayerState keeps no last tick, so a caller that steps the
// player twice for one tick doubles the fire cadence with no error and no event. The unit does not
// defend itself (AM-DSN-PL-2 is not applied); the detectors belong to round-engine and
// scenario-harness. This test pins the behaviour so that applying AM-DSN-PL-2 shows up as a
// deliberate change: the second count would become equal to the first.
describe('a repeated tick is not detected (T-PLD-2, F-PLD-2)', () => {
  function heldRifleShots(callsPerTick: number): number {
    const r = rig();
    const ticks = 60;
    for (let t = 0; t < ticks; t += 1) {
      for (let c = 0; c < callsPerTick; c += 1) {
        const input = { ...NEUTRAL_INPUT, pointerLocked: true, fireHeld: true };
        const result = stepPlayer(r.p, input, WORLD, DEFAULT_SETTINGS, r.rng, () => r.ids++, r.log, t);
        r.shots.push(...result.shots);
      }
    }
    return r.shots.length;
  }

  it('gives 10 shots in 60 ticks with one call per tick and twice the cadence with two', () => {
    const once = heldRifleShots(1);
    const twice = heldRifleShots(2);
    expect(once).toBe(10);
    // The cadence is the rifle interval of 6 ticks; a second call per tick halves it to 3.
    expect(twice).toBe(20);
    expect(twice / once).toBe(2);
  });
});
