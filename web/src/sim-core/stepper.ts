// Fixed-step accumulator (decisions D-5, D-6, D-7, SDD-SIM-7).
//
// The caller feeds rendered-frame durations in milliseconds and runs the returned number of
// simulation ticks, then renders with alpha between the previous and current tick state. The
// stepper has no pause concept: game-runtime does not call advance while paused and calls reset()
// (and FrameTimer.reset()) when play resumes or the tab returns.

import { DEFAULT_MAX_CATCH_UP_STEPS, STEP_EPSILON_TICKS, STEP_MS } from './constants';
import { InvariantError, typeLabel } from './errors';

export interface StepResult {
  readonly steps: number;
  readonly alpha: number;
}

export interface FixedStepperOptions {
  readonly maxCatchUpSteps?: number;
}

export class FixedStepper {
  // The accumulator is counted in ticks, not milliseconds, because 1000/60 is not exact.
  #acc = 0;
  #discarded = 0;
  readonly #cap: number;

  constructor(opts?: FixedStepperOptions) {
    // Only undefined means "use the default"; null or any other non-integer is a programmer error.
    const requested = opts?.maxCatchUpSteps;
    const cap = requested === undefined ? DEFAULT_MAX_CATCH_UP_STEPS : requested;
    if (typeof cap !== 'number' || !Number.isInteger(cap) || cap < 1) {
      throw new InvariantError(
        'FixedStepper: maxCatchUpSteps must be an integer >= 1; received ' + typeLabel(cap),
      );
    }
    this.#cap = cap;
  }

  /**
   * Adds one frame. A negative, NaN or infinite frameMs counts as 0 and never throws. At most
   * maxCatchUpSteps ticks run per call; the rest of the backlog is dropped and counted.
   *
   * The order of the statements below matters (SDD-SIM-7): the dropped counter saturates before
   * the whole ticks are subtracted, and the accumulator is clamped at 0 last.
   */
  advance(frameMs: number): StepResult {
    const delta =
      typeof frameMs === 'number' && Number.isFinite(frameMs) && frameMs > 0 ? frameMs : 0;
    this.#acc += delta / STEP_MS;
    const whole = Math.floor(this.#acc + STEP_EPSILON_TICKS);
    const steps = Math.min(whole, this.#cap);
    if (whole > steps) {
      this.#discarded = Math.min(this.#discarded + (whole - steps), Number.MAX_SAFE_INTEGER);
    }
    this.#acc -= whole;
    if (this.#acc < 0) this.#acc = 0;
    return { steps, alpha: this.#acc };
  }

  /** Drops the held fraction. discardedTicks is a lifetime counter and is kept. */
  reset(): void {
    this.#acc = 0;
  }

  get discardedTicks(): number {
    return this.#discarded;
  }
}
