// Threshold announcements for the screen-reader live region (WF-3; rules BR-HUD-50 to BR-HUD-56;
// decisions D-HUD-11, D-HUD-16).
//
// An announcement fires only on the rising edge of one of four alerts, in the priority order low
// health, last enemy, magazine empty, no ammunition. The first call is a baseline and announces
// nothing. A tick that goes backwards (a new round) resets the baseline to the current alerts,
// clears the key and raises the sequence number, so the live region is cleared and a React key is
// never reused (IV-HUD-7). Known limits, pinned by tests and open for the approver (F-SDD-HN-9):
// two rises in one call announce only the first in priority order; two rises in different calls
// that fall inside one 30 Hz wait deliver only the later one; a fall before delivery still
// delivers the old key. The on-screen text is not affected.
//
// Both functions are pure. Neither loops. The tick is accepted only as a finite number; any other
// value keeps the last tick of the state, so a bad value can neither reset nor poison the state.

import type { HudModel } from './hud-model';
import { isFiniteNumber } from './hud-config';

export type AnnouncementKey = 'low-health' | 'last-enemy' | 'magazine-empty' | 'no-ammunition';

export interface AlertSet {
  readonly lowHealth: boolean;
  readonly lastEnemy: boolean;
  readonly magazineEmpty: boolean;
  readonly noAmmunition: boolean;
}

export interface AnnouncementState {
  /** null before the first call. */
  readonly prev: AlertSet | null;
  /** Never decreases within a presenter lifetime. */
  readonly seq: number;
  readonly key: AnnouncementKey | null;
  readonly lastTick: number;
}

export const NO_ANNOUNCEMENTS: AnnouncementState = Object.freeze({
  prev: null,
  seq: 0,
  key: null,
  lastTick: 0,
});

/** The four alerts of a model. A model that is not visible has none. */
export function alertsOf(model: HudModel): AlertSet {
  const visible = model.visible;
  const ammo = model.ammoPrompt;
  return Object.freeze({
    lowHealth: visible && model.lowHealth,
    lastEnemy: visible && model.lastEnemy,
    magazineEmpty: visible && ammo === 'reload',
    noAmmunition: visible && ammo === 'no-ammo',
  });
}

export function reduceAnnouncement(
  state: AnnouncementState,
  alerts: AlertSet,
  nowTick: number,
): AnnouncementState {
  const tick = isFiniteNumber(nowTick) ? nowTick : state.lastTick;
  const prev = state.prev;
  if (prev === null) {
    return Object.freeze({ prev: alerts, seq: state.seq, key: null, lastTick: tick });
  }
  if (tick < state.lastTick) {
    return Object.freeze({ prev: alerts, seq: state.seq + 1, key: null, lastTick: tick });
  }
  let key: AnnouncementKey | null = null;
  if (alerts.lowHealth && !prev.lowHealth) {
    key = 'low-health';
  } else if (alerts.lastEnemy && !prev.lastEnemy) {
    key = 'last-enemy';
  } else if (alerts.magazineEmpty && !prev.magazineEmpty) {
    key = 'magazine-empty';
  } else if (alerts.noAmmunition && !prev.noAmmunition) {
    key = 'no-ammunition';
  }
  return Object.freeze({
    prev: alerts,
    seq: key === null ? state.seq : state.seq + 1,
    key: key === null ? state.key : key,
    lastTick: tick,
  });
}
