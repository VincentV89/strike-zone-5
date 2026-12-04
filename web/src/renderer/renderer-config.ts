// Constants and the two guard helpers of the renderer unit (business-logic-model-renderer section
// 6.3; security-design-renderer GT-RN-1, AM-SDD-RN-3, AM-SDD-RN-4, AM-SDD-RN-6).
//
// Every number that a test compares lives here. The values are judgement values that no GPU run
// has checked (OI-RN-1). `readProp` and `attempt` are the first two of the three try sites of the
// unit (the third is `initStep` in renderer.three.ts). They live here, not in a helper file,
// because a non-test helper file in a core directory counts as product code and the inventory is
// pinned at 12 files.

export const RENDERER_CONFIG = Object.freeze({
  /** The near plane the camera uses whenever it clears the wall test. */
  NEAR_PREFERRED_M: 0.05,
  NEAR_MIN_M: 0.01,
  NEAR_SAFETY: 0.98,
  /** Copies of the player capsule radius (RD-10) and the eye offset below the capsule top. */
  NEAR_CLEARANCE: Object.freeze({ RADIUS: 0.35, EYE_BELOW_TOP: 0.15 }),
  /** Window shapes for which the near plane is guaranteed (AM-NFR-RN-4). */
  ASPECT_MIN: 0.5,
  ASPECT_MAX: 8,
  FOV_MIN_DEG: 10,
  FOV_MAX_DEG: 120,
  PITCH_LIMIT_DEG: 89,
  TELEPORT_SNAP_M: 1,
  /** Sprint distance per tick (7.5 m/s at 60 Hz). Used by the consistency test only. */
  SPRINT_STEP_M: 0.125,
  MAX_PIXEL_RATIO: 1,
  RENDER_SCALE_MIN: 0.25,
  RENDER_SCALE_MAX: 1,
  MAX_BACKING_DIM: 4096,
  MAX_BACKING_PIXELS: 8294400,
  DEFAULT_CSS_SIZE: Object.freeze({ WIDTH: 1280, HEIGHT: 720 }),
  SHADOW_SIZE_MIN: 128,
  SHADOW_SIZE_MAX: 4096,
  SHADOW_MARGIN_M: 1,
  SHADOW_BIAS: -0.0005,
  SHADOW_NORMAL_BIAS: 0.03,
  /** Punctual lights are physical since three r155 (recalled), so intensities are times pi. */
  LIGHT_UNIT_SCALE: 3.141592653589793,
  INTENSITY_MAX: 1000000,
  ANISOTROPY_MAX: 4,
  FAR_MARGIN_M: 1,
  FAR_MIN_M: 10,
  FAR_MAX_M: 2000,
  /** Fixed at context creation. It cannot change per preset. */
  ANTIALIAS: true,
  /** Not unit length on purpose: planScene normalises it through the same path as a map value. */
  DEFAULT_SUN_DIRECTION: Object.freeze({ x: -0.5, y: -0.8, z: -0.3 }),
  DEFAULT_BOUNDS: Object.freeze({
    min: Object.freeze({ x: -32, y: -1, z: -32 }),
    max: Object.freeze({ x: 32, y: 12, z: 32 }),
  }),
  DEFAULT_COLOUR: 0x808080,
  COUNTER_SATURATION: 9007199254740991,
});

/**
 * The value of a property of an object, or undefined. Only objects are read (a function, a string
 * or a number gives undefined). A getter that throws, a revoked proxy and a throwing trap give
 * undefined. A getter is invoked once and an inherited value is returned, which is the point:
 * views are class instances and the real DOM and GameView fields are prototype members.
 * `key` is a string literal at every call site except inside `readAt`.
 */
export function readProp(source: unknown, key: string): unknown {
  if (typeof source !== 'object' || source === null) return undefined;
  try {
    return Reflect.get(source, key);
  } catch {
    return undefined;
  }
}

/** Runs a function and reports whether it returned. Never throws. Used for cleanup and callbacks. */
export function attempt(fn: () => void): boolean {
  try {
    fn();
    return true;
  } catch {
    return false;
  }
}

/** The element of a list-like at a counted index, through readProp. */
export function readAt(list: unknown, index: number): unknown {
  return readProp(list, String(index));
}

/** The length of a list-like when it is a non-negative integer, else -1. */
export function lengthOf(list: unknown): number {
  const n = readProp(list, 'length');
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : -1;
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Saturating counter step. */
export function bump(count: number): number {
  return count >= RENDERER_CONFIG.COUNTER_SATURATION ? RENDERER_CONFIG.COUNTER_SATURATION : count + 1;
}
