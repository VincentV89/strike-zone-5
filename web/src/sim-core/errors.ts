// Error types and helpers for the simulation core (decisions D-15, SDD-SIM-5, SDD-SIM-6).
//
// sim-core throws only InvariantError, and only for programmer errors. A message is assembled
// from constants, the argument name and a type label. It never contains a received value, so a
// hostile or huge value cannot leak into a screen or a log (SEC-SC-07). This file has no imports.

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export class InvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvariantError';
  }
}

const MAX_MESSAGE_UNITS = 200;
const DEFAULT_MESSAGE = 'invariant violated';

/**
 * One of twelve fixed labels that describe the kind of a received value. This is the only
 * function that describes a received value. It is exported from this file for the other files of
 * the unit and is not part of the public barrel.
 */
export function typeLabel(value: unknown): string {
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return 'NaN';
    return Number.isFinite(value) ? 'number' : 'Infinity';
  }
  if (typeof value === 'object') {
    if (value === null) return 'null';
    return isArrayLabel(value) ? 'array' : 'object';
  }
  // The remaining typeof results are string, boolean, undefined, function, bigint and symbol.
  return typeof value;
}

// Array.isArray throws a TypeError for a revoked Proxy, so the read sits inside a try.
function isArrayLabel(value: object): boolean {
  try {
    return Array.isArray(value);
  } catch {
    return false;
  }
}

// Cuts a caller message at 200 UTF-16 units and drops a trailing high surrogate, so the result is
// at most 200 units and well formed. A non-string or empty message gives a constant.
function boundedMessage(message: unknown): string {
  if (typeof message !== 'string' || message.length === 0) return DEFAULT_MESSAGE;
  if (message.length <= MAX_MESSAGE_UNITS) return message;
  const cut = message.slice(0, MAX_MESSAGE_UNITS);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, cut.length - 1) : cut;
}

export function invariant(condition: unknown, message?: string): asserts condition {
  if (!condition) {
    throw new InvariantError(boundedMessage(message));
  }
}

export function assertNever(value: never): never {
  throw new InvariantError('assertNever: unexpected value of type ' + typeLabel(value));
}

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export function err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}
