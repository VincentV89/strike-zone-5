// The stateless perception and replan schedule (rules BR-BD-26, BR-BD-27, BR-BD-30 to BR-BD-39,
// BR-BD-49; decisions DD-BD-5, DD-BD-6, SDD-BD-2; amendments AM-SDD-BD-1, AM-SDD-BD-8,
// AM-NFR-BD-3).
//
// The bot at roster index i perceives on tick t when (t + i) mod Pp is 0 and replans when
// (t + i) mod Pr is 0. The mode is a pure function of (i, t, Pp, Pr): it keeps no state, so pause,
// resume and a profile switch cannot drift. A period is round(60 / hz) with ties up, limited to
// 1 .. 15 (perceive) and 20 .. 60 (replan; AM-DSN-BD-5, AM-DSN-BD-6). No Math.round: the shared
// scan kit allows only abs, max, min and sqrt, so periodOf counts the thresholds instead (same
// result, 2,026,786 cases in the design check).

import { TICK_RATE } from '../sim-core/index';
import { QUALITY_PROFILES } from '../quality-profile/index';
import type { QualityProfile } from '../quality-profile/index';
import type { BotMode } from '../bot-ai/index';
import { DIRECTOR_CONFIG, readProp } from './director-config';

export interface Schedule {
  readonly perceivePeriodTicks: number;
  readonly replanPeriodTicks: number;
}

export interface PeriodResolution {
  readonly schedule: Schedule;
  /** How many of the two fields were unusable (each counts once per fallback step). */
  readonly fallbacks: number;
}

/** The four shared mode objects. modeFor never allocates (BR-BD-38). */
export const MODE_NONE: BotMode = Object.freeze({ perceive: false, replan: false });
export const MODE_PERCEIVE: BotMode = Object.freeze({ perceive: true, replan: false });
export const MODE_REPLAN: BotMode = Object.freeze({ perceive: false, replan: true });
export const MODE_BOTH: BotMode = Object.freeze({ perceive: true, replan: true });

/**
 * The period in ticks of a rate in Hz, 1 .. max, or null when the rate is not a finite number
 * above 0. Ties round up like Math.round. Runs at most max - 1 times and only when a profile is
 * installed, never per tick.
 */
export function periodOf(hz: unknown, max: number): number | null {
  if (typeof hz !== 'number' || !Number.isFinite(hz) || !(hz > 0)) return null;
  // May be Infinity for a denormal rate; the comparisons below stay correct.
  const ticksPerUpdate = TICK_RATE / hz;
  let period = 1;
  for (let k = 1; k < max; k++) {
    if (ticksPerUpdate >= k + 0.5) period += 1;
  }
  return period;
}

/**
 * Both periods of a profile. An unusable rate uses the same field of `medium` and counts one
 * fallback; if the Medium rate is unusable too, the field takes its cap and counts one more.
 * `medium` is a parameter so a test can make it hostile without a module mock (AM-SDD-BD-8).
 */
export function resolvePeriods(profile: unknown, medium: unknown): PeriodResolution {
  let fallbacks = 0;
  const maxPerceive = DIRECTOR_CONFIG.maxPerceivePeriodTicks;
  const maxReplan = DIRECTOR_CONFIG.maxReplanPeriodTicks;
  let perceive = periodOf(readProp(profile, 'aiPerceptionHz'), maxPerceive);
  if (perceive === null) {
    fallbacks += 1;
    perceive = periodOf(readProp(medium, 'aiPerceptionHz'), maxPerceive);
    if (perceive === null) {
      fallbacks += 1;
      perceive = maxPerceive;
    }
  }
  let replan = periodOf(readProp(profile, 'aiReplanHz'), maxReplan);
  if (replan === null) {
    fallbacks += 1;
    replan = periodOf(readProp(medium, 'aiReplanHz'), maxReplan);
    if (replan === null) {
      fallbacks += 1;
      replan = maxReplan;
    }
  }
  // AM-DSN-BD-6: the floor. periodOf already limited the period to the cap from above.
  replan = Math.max(replan, DIRECTOR_CONFIG.minReplanPeriodTicks);
  return {
    schedule: Object.freeze({ perceivePeriodTicks: perceive, replanPeriodTicks: replan }),
    fallbacks,
  };
}

/** resolvePeriods with the real Medium profile as the fallback table. */
export function resolveSchedule(profile: unknown): PeriodResolution {
  return resolvePeriods(profile, QUALITY_PROFILES.medium);
}

/** Pure and total. An unusable rate uses the Medium value for that field. */
export function scheduleFor(profile: QualityProfile): Schedule {
  return resolveSchedule(profile).schedule;
}

/**
 * The mode of the bot at roster index `index` on tick `tick`. Pure, total, one of the four shared
 * constants. A period that is 0, NaN or not a number makes the remainder NaN, which equals 0 never,
 * so the result is MODE_NONE and nothing throws (SD-BD-10).
 */
export function modeFor(index: number, tick: number, schedule: Schedule): BotMode {
  const phase = tick + index;
  const perceives = phase % schedule.perceivePeriodTicks === 0;
  const replans = phase % schedule.replanPeriodTicks === 0;
  if (perceives) return replans ? MODE_BOTH : MODE_PERCEIVE;
  return replans ? MODE_REPLAN : MODE_NONE;
}
