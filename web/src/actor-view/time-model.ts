// The time model of the unit (business-logic-model-actor-view section 5.1, D-AV-2, D-AV-16;
// BR-AV-01, BR-AV-08, BR-AV-09, BR-AV-49; AM-NFR-AV-1).
//
// Time is measured in simulation ticks. `display` is the tick the picture shows, a monotonic value
// inside one epoch; every animated value is a closed-form function of `display` and a start tick
// (BR-AV-69). The accept form comes before any arithmetic: Math.max and clamp propagate NaN, so one
// bad operand would freeze every effect for the rest of the epoch (F-AVN-1, NC-AVD-1). The only
// state that integrates a delta is the `ended` counter.

import { sanitiseAlpha } from '../renderer/index';
import { ACTOR_CONFIG, clamp } from './actor-config';

export const WINDOW_OK = 0;
export const WINDOW_FUTURE = 1;
export const WINDOW_STALE = 2;

/** Admission window of an event at consume time (BR-AV-49): curr - 8 <= tick <= curr - 1. */
export function admitEvent(currTick: number, eventTick: number): number {
  if (!(eventTick < currTick)) return WINDOW_FUTURE;
  if (currTick - eventTick > ACTOR_CONFIG.EVENT_WINDOW_TICKS) return WINDOW_STALE;
  return WINDOW_OK;
}

function isTickValue(value: number): boolean {
  return value >= 0 && value <= ACTOR_CONFIG.MAX_TICK;
}

export class TimeModel {
  /** The tick the picture shows; meaningful once `started`. */
  display = 0;
  /** The advance since the last call, in [0, DT_MAX_TICKS]. */
  dt = 0;
  /** Presented ticks after the round ended, in [0, ENDED_CAP_TICKS]. */
  ended = 0;
  started = false;

  clear(): void {
    this.display = 0;
    this.dt = 0;
    this.ended = 0;
    this.started = false;
  }

  /**
   * One call per applied frame. `prevTick` and `currTick` are gate-accepted ticks. `alpha` is any
   * value (sanitiseAlpha repairs it). `presentationDtMs` is any value: a finite number at or above
   * 0 adds clamp(ms x 0.06, 0, 6) presented ticks in Ended, anything else adds 1.
   */
  step(
    prevTick: number,
    currTick: number,
    isEnded: boolean,
    alpha: unknown,
    presentationDtMs: unknown,
  ): void {
    const a = sanitiseAlpha(alpha);
    const prev = isTickValue(prevTick) && prevTick <= currTick ? prevTick : currTick;
    let raw = prev + a * (currTick - prev);
    if (isEnded) {
      const add =
        typeof presentationDtMs === 'number' &&
        Number.isFinite(presentationDtMs) &&
        presentationDtMs >= 0
          ? Math.min(ACTOR_CONFIG.DT_MAX_TICKS, presentationDtMs * ACTOR_CONFIG.PRESENTATION_TICKS_PER_MS)
          : ACTOR_CONFIG.ENDED_DEFAULT_ADD;
      this.ended = Math.min(ACTOR_CONFIG.ENDED_CAP_TICKS, this.ended + add);
      raw = currTick + this.ended;
    } else {
      this.ended = 0;
    }
    const shown = this.started ? Math.max(this.display, raw) : raw;
    this.dt = this.started ? clamp(shown - this.display, 0, ACTOR_CONFIG.DT_MAX_TICKS) : 0;
    this.display = shown;
    this.started = true;
  }
}
