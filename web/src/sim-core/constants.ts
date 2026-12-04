// Simulation time constants and the single seconds-to-ticks rule (decisions D-5, D-12).
//
// Time inside the simulation is counted in integer ticks of 1/60 s. Seconds exist only in
// configuration and are converted once with secondsToTicks.

import { InvariantError, typeLabel } from './errors';

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const STEP_MS = 1000 / TICK_RATE;
export const DEFAULT_MAX_CATCH_UP_STEPS = 5;
// Added to the accumulator before flooring, so 60 frames of 1000/60 ms give exactly 60 steps.
export const STEP_EPSILON_TICKS = 1e-9;

/**
 * Converts seconds to whole ticks. Ties round up. The argument must be a finite number that is
 * not negative, and the result must be a safe integer, otherwise InvariantError.
 */
export function secondsToTicks(seconds: number): number {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    throw new InvariantError(
      'secondsToTicks: seconds must be a finite number >= 0; received ' + typeLabel(seconds),
    );
  }
  const ticks = Math.round(seconds * TICK_RATE);
  if (!Number.isSafeInteger(ticks)) {
    throw new InvariantError('secondsToTicks: result is not a safe integer');
  }
  return ticks;
}
