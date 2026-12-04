// Hit marker latch (WF-2; rules BR-HUD-20 to BR-HUD-26; decisions D-HUD-2, D-HUD-3; amendments
// AM-SDD-HN-2, AM-SDD-HN-3, AM-NFR-HN-5; gate GT-HN-3).
//
// GameView carries no hit information, so the marker comes from the events drained in a frame.
// ShotHit has no shooter field and bots shoot only the player (RD-21), so a hit on any target other
// than 'player' is the player's shot. A marker lasts HIT_MARKER_TICKS simulation ticks counted
// against view.tick, so a pause (the tick stops) keeps a showing marker. A head marker is sticky:
// a body hit never replaces an unexpired head marker. A tick that goes backwards (round reset)
// clears the latch.
//
// The reducer is pure and total for every value of its arguments except a missing events array,
// which throws a TypeError before anything is returned (SDD-HN-5). Each event field is read once
// into a local and judged by an accept form. Only the newest MAX_EVENTS_READ entries are read, in a
// counted loop with a numeric key. The reach of one event is clamped to nowTick + 15, so one
// defective event with a huge tick cannot pin a marker for the rest of the round (F-SDD-HN-1).

import type { SimEvent } from '../round-engine/index';
import { HUD_CONFIG, MAX_EVENTS_READ, isFiniteNumber, isRecord } from './hud-config';

export type HitKind = 'none' | 'body' | 'head';

export interface HitMarkerState {
  readonly kind: HitKind;
  /** Exclusive end tick. Irrelevant (0) when kind is 'none'. */
  readonly untilTick: number;
  /** The highest tick seen. Never decreases except on a clear. */
  readonly lastTick: number;
}

export const NO_HIT_MARKER: HitMarkerState = Object.freeze({
  kind: 'none',
  untilTick: 0,
  lastTick: 0,
});

export function reduceHitMarker(
  state: HitMarkerState,
  events: readonly SimEvent[],
  nowTick: number,
): HitMarkerState {
  if (!isFiniteNumber(nowTick) || nowTick < 0) {
    return state;
  }
  const base = nowTick < state.lastTick ? NO_HIT_MARKER : state;
  const ceiling = nowTick + HUD_CONFIG.HIT_MARKER_TICKS;
  let headUntil = base.kind === 'head' ? Math.min(base.untilTick, ceiling) : 0;
  let bodyUntil = base.kind === 'body' ? Math.min(base.untilTick, ceiling) : 0;

  const n = events.length;
  const from = n > MAX_EVENTS_READ ? n - MAX_EVENTS_READ : 0;
  for (let i = from; i < n; i += 1) {
    const e: unknown = events[i];
    if (!isRecord(e)) {
      continue;
    }
    if (e.type !== 'ShotHit') {
      continue;
    }
    const tick = e.tick;
    const target = e.targetId;
    const zone = e.zone;
    if (!isFiniteNumber(tick)) {
      continue;
    }
    if (typeof target !== 'string' || target === 'player') {
      continue;
    }
    const reach = Math.min(tick + HUD_CONFIG.HIT_MARKER_TICKS, ceiling);
    if (reach <= nowTick) {
      continue;
    }
    if (zone === 'head') {
      headUntil = Math.max(headUntil, reach);
    } else if (zone === 'body') {
      bodyUntil = Math.max(bodyUntil, reach);
    }
  }

  if (headUntil > nowTick) {
    return Object.freeze({ kind: 'head', untilTick: headUntil, lastTick: nowTick });
  }
  if (bodyUntil > nowTick) {
    return Object.freeze({ kind: 'body', untilTick: bodyUntil, lastTick: nowTick });
  }
  return Object.freeze({ kind: 'none', untilTick: 0, lastTick: nowTick });
}
