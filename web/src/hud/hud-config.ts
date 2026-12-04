// Constants and the two total predicates of the hud unit (domain-entities-hud section 4;
// amendment AM-SDD-HN-4; decision SDD-HN-3).
//
// HUD_CONFIG keeps the five published constants of contract-hud-model. The three display and read
// limits and the two predicates below are internal: the barrel does not export them, and the
// unit's own files and tests import them from this file. Module bodies hold only frozen literals
// and function declarations, so nothing runs at import (ST-HN-3).
//
// Judgement values, open for the approver (OI-HUD-1, OI-SDD-HN-1): HIT_MARKER_TICKS 15,
// MAX_SHOWN 9999, MAX_TIMER_SEC 5999, MAX_EVENTS_READ 4096. LOW_HEALTH_BELOW and UPDATE_HZ come
// from the approved mockups and the unit text. VITAL_SCALE copies the player vitals number (100)
// and is used by the bars of the React half only (risk RR-HUD-1).

export const HUD_CONFIG = Object.freeze({
  /** Simulation ticks a hit marker stays (0.25 s at 60 Hz). */
  HIT_MARKER_TICKS: 15,
  /** The low-health alert starts below this displayed health. */
  LOW_HEALTH_BELOW: 30,
  /** At most this many DOM commits per second. */
  UPDATE_HZ: 30,
  /** Slack in milliseconds so 60 Hz frames commit on every second frame. */
  GATE_TOLERANCE_MS: 1e-6,
  /** Display scale of the vitals bars (copy of the player maximum). */
  VITAL_SCALE: 100,
} as const);

/** Largest integer the plates show (four digits). */
export const MAX_SHOWN = 9999;
/** Largest number of seconds the timer shows (99:59). */
export const MAX_TIMER_SEC = 5999;
/** Only the newest entries of an event batch are read. Real batches hold at most 755 entries. */
export const MAX_EVENTS_READ = 4096;

/** Accept form for numbers: no coercion, so '5', null, true and [] are rejected like NaN. */
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** True for every object, arrays included; callers read named members and judge each one. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
