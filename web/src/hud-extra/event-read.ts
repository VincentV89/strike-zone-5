// The read gate of the unit (security-design-hud-extra 5.2; amendments AM-SDD-HX-6, AM-SDD-HX-7;
// requirements SEC-HX-03, SEC-HX-04). This file holds the ONLY try, catch, Reflect and
// Array.isArray of the unit. Every value that comes from a caller (the view, a bot, an event, a
// state held by game-runtime, a copy table) is read through readField, readAt or readLength, so a
// throwing getter, a revoked proxy, a bigint or a prototype getter gives `undefined` (or -1) and
// never an exception. Reflect.get follows the prototype chain on purpose: class instances with
// getters must still be read (SD-HX-1). A getter runs at most once per call of a primitive.
//
// The accept helpers are written in accept form: a comparison that holds for the good values, so
// NaN fails closed (SD-HX-7). They contain no try.

/** The closed set of field names the unit reads. A name is added only with the field it reads. */
export type FieldName =
  | 'tick'
  | 'phase'
  | 'player'
  | 'pos'
  | 'dir'
  | 'bots'
  | 'id'
  | 'alive'
  | 'x'
  | 'z'
  | 'type'
  | 'shotId'
  | 'shooterId'
  | 'targetId'
  | 'killerId'
  | 'headshot'
  | 'origin'
  | 'entries'
  | 'seen'
  | 'lastTick'
  | 'key'
  | 'killer'
  | 'target'
  | 'kind'
  | 'ordinal'
  | 'active'
  | 'sourceX'
  | 'sourceZ'
  | 'bearingDeg'
  | 'unattributed'
  | 'droppedEvents'
  | 'you'
  | 'bot'
  | 'enemy'
  | 'eliminated';

/** Copy of HUD_EXTRA_CONFIG.MAX_ID_LENGTH (this file imports nothing; config.test.ts compares). */
const MAX_ID_UNITS = 64;
/** The largest safe integer, written as a literal so no Number member is needed. */
const SAFE_MAX = 9007199254740991;

function isObjectLike(value: unknown): value is object {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

/** One field of a caller value, or undefined when the value is not an object or the read throws. */
export function readField(target: unknown, name: FieldName): unknown {
  if (!isObjectLike(target)) return undefined;
  try {
    return Reflect.get(target, name);
  } catch {
    return undefined;
  }
}

/** One element of a caller list, or undefined for a bad index, a non-object or a throwing read. */
export function readAt(list: unknown, index: number): unknown {
  if (!isObjectLike(list) || !Number.isSafeInteger(index) || index < 0) return undefined;
  try {
    return Reflect.get(list, index);
  } catch {
    return undefined;
  }
}

/**
 * The length of a caller array: a safe integer at or above 0, else -1 (not an array, a revoked
 * proxy, a throwing or lying getter that is not a safe integer). The length is read once.
 */
export function readLength(list: unknown): number {
  try {
    if (!Array.isArray(list)) return -1;
    const length: unknown = Reflect.get(list, 'length');
    return typeof length === 'number' && Number.isSafeInteger(length) && length >= 0 ? length : -1;
  } catch {
    return -1;
  }
}

/** A tick or a counter: a safe integer at or above 0. */
export function isTickValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** A number that is neither NaN nor infinite. No coercion (global isFinite coerces). */
export function isFiniteValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** An id: a string of 1 to 64 UTF-16 units. */
export function isIdValue(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= MAX_ID_UNITS;
}

/** a + b for two safe integers at or above 0, held at the largest safe integer. */
export function saturatingAdd(a: number, b: number): number {
  const sum = a + b;
  return sum <= SAFE_MAX ? sum : SAFE_MAX;
}
