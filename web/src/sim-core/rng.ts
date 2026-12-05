// Seeded random streams for the simulation (decisions D-1 to D-4).
//
// NOT FOR SECRETS. This generator is seeded, deterministic and predictable. Never use it for
// tokens, identifiers, keys or any security decision, and treat seeds as public data (SEC-SC-08).
//
// Provenance (SEC-SC-09): the generator is sfc32 (Small Fast Counting, a design by Chris
// Doty-Humphrey, recalled as public domain). The 32-bit mixing function is the murmur3 finalizer
// (Austin Appleby, recalled as public domain). The label hash is 32-bit FNV-1a. All three are
// implemented here from their public descriptions. No third-party source text is copied. The
// licence statements are recalled, not verified in this environment (review item RV-2).
//
// FROZEN: every constant and statement order below defines every seeded expectation downstream.
// Changing any of them is a breaking change for every seeded test in the project. The golden
// vectors in rng.test.ts pin the output.
//
// Only integer operations and Math.imul are used, so next() is bit-identical in every engine.

import { InvariantError, typeLabel } from './errors';

export interface Rng {
  next(): number;
  nextInt(maxExclusive: number): number;
  nextGaussian(): number;
  fork(label: string): Rng;
}

const TWO_POW_32 = 4294967296;
const GOLDEN = 0x9e3779b9;
const WARM_UP_OUTPUTS = 12;
const GAUSSIAN_TERMS = 12;

/** murmur3 32-bit finalizer. */
export function mix32(x: number): number {
  let h = x >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** 32-bit FNV-1a over UTF-16 code units. */
export function hashLabel(label: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < label.length; i += 1) {
    h ^= label.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Child stream key: a pure function of the parent key and the label, never of parent draws. */
export function childKey(parentKey: number, label: string): number {
  return mix32((mix32(parentKey) + hashLabel(label)) >>> 0);
}

export class Sfc32 {
  private a: number;
  private b: number;
  private c: number;
  private d: number;

  constructor(a: number, b: number, c: number, d: number) {
    this.a = a | 0;
    this.b = b | 0;
    this.c = c | 0;
    this.d = d | 0;
  }

  nextU32(): number {
    const t = (((this.a + this.b) | 0) + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    const rotated = (this.c << 21) | (this.c >>> 11);
    this.c = (rotated + t) | 0;
    return t >>> 0;
  }
}

/** Builds the generator state for a 32-bit stream key and discards 12 warm-up outputs. */
export function seedState(key: number): Sfc32 {
  let k = key >>> 0;
  k = (k + GOLDEN) >>> 0;
  const a = mix32(k);
  k = (k + GOLDEN) >>> 0;
  const b = mix32(k);
  k = (k + GOLDEN) >>> 0;
  const c = mix32(k);
  const gen = new Sfc32(a, b, c, 1);
  for (let i = 0; i < WARM_UP_OUTPUTS; i += 1) {
    gen.nextU32();
  }
  return gen;
}

// The stream state lives in this closure. The returned object has exactly four members and is
// not frozen, so a consumer test can replace a member with a spy.
function stream(key: number): Rng {
  const gen = seedState(key);
  const next = (): number => gen.nextU32() / TWO_POW_32;
  return {
    next,
    nextInt(maxExclusive: number): number {
      if (
        typeof maxExclusive !== 'number' ||
        !Number.isInteger(maxExclusive) ||
        maxExclusive < 1 ||
        maxExclusive > TWO_POW_32
      ) {
        throw new InvariantError(
          'Rng.nextInt: maxExclusive must be an integer from 1 to 2^32; received ' +
            typeLabel(maxExclusive),
        );
      }
      return Math.floor(next() * maxExclusive);
    },
    nextGaussian(): number {
      // Irwin-Hall: twelve uniform values minus 6. Mean 0, variance 1, support (-6, 6).
      let sum = 0;
      for (let i = 0; i < GAUSSIAN_TERMS; i += 1) {
        sum += next();
      }
      return sum - 6;
    },
    fork(label: string): Rng {
      if (typeof label !== 'string' || label.length === 0) {
        throw new InvariantError(
          'Rng.fork: label must be a non-empty string; received ' + typeLabel(label),
        );
      }
      return stream(childKey(key, label));
    },
  };
}

/** The seed must be a finite integer. Seeds that differ by a multiple of 2^32 give one stream. */
export function createRng(seed: number): Rng {
  if (typeof seed !== 'number' || !Number.isInteger(seed)) {
    throw new InvariantError(
      'createRng: seed must be a finite integer; received ' + typeLabel(seed),
    );
  }
  return stream(seed >>> 0);
}
