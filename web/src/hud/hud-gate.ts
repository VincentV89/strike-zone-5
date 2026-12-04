// The 30 Hz update gate (WF-4; rules BR-HUD-40 to BR-HUD-44; decision D-HUD-5; amendment
// AM-SDD-HN-5; gate GT-HN-4; risk RR-HN-2).
//
// The gate is two pure functions over the last committed millisecond value; HudPresenter owns the
// value. A commit is due when nothing was committed yet, when the new time is not a finite number
// or went backwards (fail open: a frozen HUD is worse than an extra commit), or when at least one
// interval has passed. The tolerance makes 60 Hz frames commit on every second frame. The interval
// is computed inside isDue on every call, because a module-level value derived from a constant
// would not be a literal (ST-HN-3, F-SDD-HN-4). Numbers are accepted only in the accept form, so
// '5', null and true are not coerced.

import { HUD_CONFIG, isFiniteNumber } from './hud-config';

/** True when a frame may be committed at nowMs. lastMs is null before the first commit. */
export function isDue(lastMs: number | null, nowMs: unknown): boolean {
  if (lastMs === null) {
    return true;
  }
  if (!isFiniteNumber(nowMs)) {
    return true;
  }
  if (nowMs < lastMs) {
    return true;
  }
  return nowMs - lastMs >= 1000 / HUD_CONFIG.UPDATE_HZ - HUD_CONFIG.GATE_TOLERANCE_MS;
}

/** The value to store after a commit: the time itself, or null when it is not a finite number. */
export function stampOf(nowMs: unknown): number | null {
  return isFiniteNumber(nowMs) ? nowMs : null;
}
