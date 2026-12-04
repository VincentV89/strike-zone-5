// Tests of announcements.ts (BR-HUD-50 to BR-HUD-56; T-HUD-50 to T-HUD-56, T-HUD-119).
// Fixtures live inside this file. Models come from selectHudModel over small views.

import { describe, expect, it } from 'vitest';
import type { GameView, PlayerView, WeaponView } from '../round-engine/index';
import { NO_ANNOUNCEMENTS, alertsOf, reduceAnnouncement } from './announcements';
import type { AlertSet, AnnouncementState } from './announcements';
import { selectHudModel } from './hud-model';
import type { HudModel } from './hud-model';

const ZERO = Object.freeze({ x: 0, y: 0, z: 0 });

function weapon(magazine: number, reserve: number): WeaponView {
  return Object.freeze({ id: 'assault-rifle', magazine, reserve, phase: 'ready', scoped: false });
}

interface Spec {
  readonly phase: GameView['phase'];
  readonly health: number;
  readonly enemies: number;
  readonly magazine: number;
  readonly reserve: number;
}

function modelOf(spec: Spec): HudModel {
  const player: PlayerView = Object.freeze({
    id: 'player',
    pos: ZERO,
    eye: ZERO,
    velocity: ZERO,
    yawDeg: 0,
    pitchDeg: 0,
    recoilDeg: 0,
    dir: ZERO,
    fovDeg: 75,
    scoped: false,
    crouched: false,
    grounded: true,
    capsuleHeight: 1.8,
    health: spec.health,
    armor: 100,
    alive: spec.health > 0,
    activeSlot: 1,
    weapons: Object.freeze([weapon(spec.magazine, spec.reserve), weapon(1, 1), weapon(1, 1)] as const),
  });
  const view: GameView = Object.freeze({
    tick: 1,
    phase: spec.phase,
    countdownSec: 0,
    timer: Object.freeze({ remainingTicks: 600, remainingSec: 10, totalTicks: 600, totalSec: 10 }),
    mapId: 'desert-compound',
    player,
    bots: Object.freeze([]),
    enemiesRemaining: spec.enemies,
    stats: Object.freeze({
      kills: 0,
      deaths: 0,
      headshots: 0,
      shotsFired: 0,
      shotsHit: 0,
      accuracy: 0,
      damageDealt: 0,
      damageReceived: 0,
    }),
    session: Object.freeze({ won: 0, lost: 0 }),
  });
  return selectHudModel(view);
}

const CALM: Spec = { phase: 'Combat', health: 100, enemies: 5, magazine: 30, reserve: 90 };

function alerts(spec: Spec): AlertSet {
  return alertsOf(modelOf(spec));
}

function run(first: AlertSet, tick: number): AnnouncementState {
  return reduceAnnouncement(NO_ANNOUNCEMENTS, first, tick);
}

describe('alertsOf (BR-HUD-50, D-HUD-16)', () => {
  it('has none for a calm model', () => {
    expect(alerts(CALM)).toEqual({ lowHealth: false, lastEnemy: false, magazineEmpty: false, noAmmunition: false });
  });

  it('maps the four conditions of the model', () => {
    expect(alerts({ ...CALM, health: 20 }).lowHealth).toBe(true);
    expect(alerts({ ...CALM, enemies: 1 }).lastEnemy).toBe(true);
    expect(alerts({ ...CALM, magazine: 0 }).magazineEmpty).toBe(true);
    expect(alerts({ ...CALM, magazine: 0, reserve: 0 }).noAmmunition).toBe(true);
    expect(alerts({ ...CALM, magazine: 0, reserve: 0 }).magazineEmpty).toBe(false);
  });

  it('has none at all for a model that is not visible', () => {
    const hidden = alerts({ phase: 'Ended', health: 5, enemies: 1, magazine: 0, reserve: 0 });
    expect(hidden).toEqual({ lowHealth: false, lastEnemy: false, magazineEmpty: false, noAmmunition: false });
  });

  it('returns a fresh frozen object', () => {
    const m = modelOf(CALM);
    expect(alertsOf(m)).not.toBe(alertsOf(m));
    expect(Object.isFrozen(alertsOf(m))).toBe(true);
  });
});

describe('reduceAnnouncement: baseline and edges (BR-HUD-51, BR-HUD-56; T-HUD-51, T-HUD-56)', () => {
  it('announces nothing on the first call, also for an alert that is already up', () => {
    const state = run(alerts({ ...CALM, health: 10, magazine: 0, reserve: 0 }), 1);
    expect(state.key).toBeNull();
    expect(state.seq).toBe(0);
    expect(state.prev).not.toBeNull();
  });

  it('announces a rising edge once and not again while the alert stays up', () => {
    let state = run(alerts(CALM), 1);
    state = reduceAnnouncement(state, alerts({ ...CALM, health: 29 }), 2);
    expect(state.key).toBe('low-health');
    expect(state.seq).toBe(1);
    state = reduceAnnouncement(state, alerts({ ...CALM, health: 20 }), 3);
    expect(state.seq).toBe(1);
    expect(state.key).toBe('low-health');
  });

  it('announces again after the alert fell and rose again', () => {
    let state = run(alerts(CALM), 1);
    state = reduceAnnouncement(state, alerts({ ...CALM, enemies: 1 }), 2);
    expect(state.key).toBe('last-enemy');
    state = reduceAnnouncement(state, alerts({ ...CALM, enemies: 2 }), 3);
    state = reduceAnnouncement(state, alerts({ ...CALM, enemies: 1 }), 4);
    expect(state.seq).toBe(2);
  });

  it('announces each of the four alerts with its own key', () => {
    const cases: readonly (readonly [Spec, string])[] = [
      [{ ...CALM, health: 10 }, 'low-health'],
      [{ ...CALM, enemies: 1 }, 'last-enemy'],
      [{ ...CALM, magazine: 0 }, 'magazine-empty'],
      [{ ...CALM, magazine: 0, reserve: 0 }, 'no-ammunition'],
    ];
    let evaluated = 0;
    for (const [spec, key] of cases) {
      const state = reduceAnnouncement(run(alerts(CALM), 1), alerts(spec), 2);
      expect(state.key).toBe(key);
      evaluated += 1;
    }
    expect(evaluated).toBe(4);
  });

  it('keeps the key and the sequence when a falling edge happens', () => {
    let state = run(alerts({ ...CALM, health: 10 }), 1);
    state = reduceAnnouncement(state, alerts(CALM), 2);
    expect(state.seq).toBe(0);
    expect(state.key).toBeNull();
  });
});

describe('reduceAnnouncement: priority (BR-HUD-52, T-HUD-52, T-HUD-119)', () => {
  it('announces the first of several rises in the order low health, last enemy, magazine empty, no ammunition', () => {
    const base = run(alerts(CALM), 1);
    const all = alerts({ phase: 'Combat', health: 5, enemies: 1, magazine: 0, reserve: 0 });
    expect(reduceAnnouncement(base, all, 2).key).toBe('low-health');
    const noHealth = alerts({ phase: 'Combat', health: 100, enemies: 1, magazine: 0, reserve: 0 });
    expect(reduceAnnouncement(base, noHealth, 2).key).toBe('last-enemy');
    const noLast = alerts({ phase: 'Combat', health: 100, enemies: 5, magazine: 0, reserve: 0 });
    expect(reduceAnnouncement(base, noLast, 2).key).toBe('no-ammunition');
  });

  it('loses the second rise of one call (approved limit, F-SDD-HN-9a)', () => {
    const base = run(alerts(CALM), 1);
    const both = alerts({ ...CALM, health: 5, enemies: 1 });
    const state = reduceAnnouncement(base, both, 2);
    expect(state.key).toBe('low-health');
    const next = reduceAnnouncement(state, both, 3);
    expect(next.seq).toBe(state.seq);
  });

  it('delivers only the later of two rises in separate calls (F-SDD-HN-9b)', () => {
    let state = run(alerts(CALM), 1);
    state = reduceAnnouncement(state, alerts({ ...CALM, health: 5 }), 2);
    state = reduceAnnouncement(state, alerts({ ...CALM, health: 5, enemies: 1 }), 3);
    expect(state.key).toBe('last-enemy');
    expect(state.seq).toBe(2);
  });

  it('keeps an old key after the alert has fallen (F-SDD-HN-9c)', () => {
    let state = run(alerts(CALM), 1);
    state = reduceAnnouncement(state, alerts({ ...CALM, health: 5 }), 2);
    state = reduceAnnouncement(state, alerts(CALM), 3);
    expect(state.key).toBe('low-health');
  });
});

describe('reduceAnnouncement: a tick that goes backwards (BR-HUD-53, BR-HUD-54; T-HUD-53, T-HUD-54)', () => {
  it('resets the baseline to the current alerts, clears the key and raises the sequence', () => {
    let state = run(alerts(CALM), 100);
    state = reduceAnnouncement(state, alerts({ ...CALM, health: 5 }), 101);
    expect(state.seq).toBe(1);
    const restart = reduceAnnouncement(state, alerts({ ...CALM, health: 5 }), 3);
    expect(restart.key).toBeNull();
    expect(restart.seq).toBe(2);
    expect(restart.lastTick).toBe(3);
    // The alert that is already up at the restart is baseline, not an edge.
    const after = reduceAnnouncement(restart, alerts({ ...CALM, health: 5 }), 4);
    expect(after.seq).toBe(2);
  });

  it('never decreases the sequence over a long mixed run', () => {
    let state = run(alerts(CALM), 1);
    let last = state.seq;
    let seed = 99;
    let evaluated = 0;
    for (let i = 0; i < 500; i += 1) {
      seed = (seed * 48271) % 2147483647;
      const tick = seed % 11 === 0 ? 1 : i + 2;
      const spec: Spec = { ...CALM, health: seed % 3 === 0 ? 10 : 100, enemies: seed % 5 === 0 ? 1 : 4 };
      state = reduceAnnouncement(state, alerts(spec), tick);
      expect(state.seq).toBeGreaterThanOrEqual(last);
      last = state.seq;
      evaluated += 1;
    }
    expect(evaluated).toBe(500);
  });

  it('changes the sequence exactly when a key is set or a reset happens (BR-HUD-54)', () => {
    let state = run(alerts(CALM), 1);
    const same = reduceAnnouncement(state, alerts(CALM), 2);
    expect(same.seq).toBe(state.seq);
    state = reduceAnnouncement(same, alerts({ ...CALM, health: 5 }), 3);
    expect(state.seq).toBe(same.seq + 1);
  });
});

describe('reduceAnnouncement: totality (SEC-HN-06)', () => {
  it('keeps the last tick for a tick that is not a finite number', () => {
    const base = run(alerts(CALM), 10);
    for (const bad of [Number.NaN, Infinity, -Infinity, '5', null, undefined, true, [], 10n]) {
      const state = reduceAnnouncement(base, alerts(CALM), bad as number);
      expect(state.lastTick).toBe(10);
      expect(state.seq).toBe(base.seq);
    }
  });

  it('still announces an edge on a bad tick without resetting', () => {
    const base = run(alerts(CALM), 10);
    const state = reduceAnnouncement(base, alerts({ ...CALM, health: 5 }), Number.NaN);
    expect(state.key).toBe('low-health');
    expect(state.lastTick).toBe(10);
  });

  it('returns frozen output and leaves the input alone', () => {
    const base = run(alerts(CALM), 1);
    const before = JSON.stringify(base);
    const next = reduceAnnouncement(base, alerts({ ...CALM, health: 5 }), 2);
    expect(Object.isFrozen(next)).toBe(true);
    expect(JSON.stringify(base)).toBe(before);
    expect(Object.isFrozen(NO_ANNOUNCEMENTS)).toBe(true);
  });
});
