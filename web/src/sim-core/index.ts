// The public surface of sim-core (decision D-16, rule BR-A1, requirement SEC-SC-12).
//
// Other features import sim-core only through this file, by relative path and without a deep
// path (../sim-core or ../sim-core/index). Names exported by the unit's files for its own tests
// (Sfc32, seedState, mix32, hashLabel, childKey, typeLabel) are not re-exported here. A new
// export is a contract change: update the name list in barrel.test.ts in the same review.

export {
  DEFAULT_MAX_CATCH_UP_STEPS,
  DT,
  STEP_EPSILON_TICKS,
  STEP_MS,
  TICK_RATE,
  secondsToTicks,
} from './constants';

export { InvariantError, assertNever, err, invariant, ok } from './errors';
export type { Result } from './errors';

export { clamp, degToRad, lerp, radToDeg, wrapAngle } from './scalar';

export {
  UP,
  ZERO,
  add,
  cross,
  distance,
  distanceSq,
  dot,
  length,
  lengthSq,
  lerpVec3,
  normalize,
  scale,
  sub,
  vec3,
  vec3Equals,
} from './vec3';
export type { Vec3 } from './vec3';

export {
  aabb,
  aabbCenter,
  aabbContainsPoint,
  aabbFromCenter,
  aabbOverlaps,
  aabbSize,
  capsule,
  ray,
  rayAt,
} from './geometry';
export type { Aabb, Capsule, Ray } from './geometry';

export { createRng } from './rng';
export type { Rng } from './rng';

export { FixedStepper } from './stepper';
export type { FixedStepperOptions, StepResult } from './stepper';

export { createFrameTimer, createManualClock } from './clock';
export type { Clock, FrameTimer, ManualClock } from './clock';

export { NEUTRAL_INPUT, continuationInput, normalizeSimInput } from './sim-input';
export type { SimInput, SlotSelection } from './sim-input';

export { SIM_EVENT_TYPES, isSimEvent } from './sim-event';
export type { SimEvent, SimEventType } from './sim-event';

export { EventLog } from './event-log';
export type { EventLogOptions } from './event-log';
