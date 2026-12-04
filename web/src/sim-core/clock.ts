// Clock port, test clock and frame timer (decision D-11).
//
// sim-core never reads real time. The browser adapter (performance.now) lives in a .dom.ts file
// of game-runtime. Headless tests and the scenario harness drive a manual clock instead.

import { InvariantError, typeLabel } from './errors';

export interface Clock {
  nowMs(): number;
}

export interface ManualClock extends Clock {
  advance(ms: number): void;
}

export interface FrameTimer {
  next(): number;
  reset(): void;
}

/** A test double. Time only moves forward. startMs must be finite. */
export function createManualClock(startMs: number = 0): ManualClock {
  if (typeof startMs !== 'number' || !Number.isFinite(startMs)) {
    throw new InvariantError(
      'createManualClock: startMs must be a finite number; received ' + typeLabel(startMs),
    );
  }
  let now = startMs;
  return {
    nowMs(): number {
      return now;
    },
    advance(ms: number): void {
      // Validate first, change state after, so a rejected call leaves the clock unchanged.
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
        throw new InvariantError(
          'ManualClock.advance: ms must be a finite number >= 0; received ' + typeLabel(ms),
        );
      }
      now += ms;
    },
  };
}

/**
 * Turns clock readings into non-negative frame durations. The first call after creation or after
 * reset() returns 0. A reading that is not finite returns 0 and is ignored. A clock that goes
 * backwards returns 0 and re-baselines.
 */
export function createFrameTimer(clock: Clock): FrameTimer {
  let last: number | null = null;
  return {
    next(): number {
      const now = clock.nowMs();
      if (typeof now !== 'number' || !Number.isFinite(now)) return 0;
      if (last === null) {
        last = now;
        return 0;
      }
      const delta = now - last;
      last = now;
      return delta > 0 ? delta : 0;
    },
    reset(): void {
      last = null;
    },
  };
}
