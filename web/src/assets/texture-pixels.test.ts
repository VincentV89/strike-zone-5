// Texture generation (T-PA-31, T-PA-35 to T-PA-37, T-PA-103, T-PA-110, T-PA-113, T-PA-128; BR-PA-31
// to BR-PA-39, SDD-PA-7, SEC-PA-04).
//
// The stub Rng below is a small counter-based generator with a pure fork. The unit has no sim-core
// edge, so no test imports sim-core. Helpers stay in this file (a non-test helper file in a core
// directory counts as product code at 0 percent).

import { describe, expect, it } from 'vitest';
import { MATERIAL_IDS } from '../maps/index';
import type { AssetRng } from './asset-config';
import { AssetConfigError } from './asset-errors';
import { generateTexturePixels, nextDraw } from './texture-pixels';
import { TEXTURE_RECIPES } from './texture-recipes';

// >>> stub rng
interface Stats {
  parentDraws: number;
  childDraws: number;
  forks: string[];
}

function mix32(x: number): number {
  let h = x >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function makeRng(key: number, stats: Stats | null, isChild: boolean): AssetRng {
  let a = mix32(key);
  let b = mix32(key ^ 0x9e3779b9);
  let c = mix32(key + 0x7f4a7c15);
  let d = 1;
  const next32 = (): number => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };
  for (let i = 0; i < 12; i += 1) next32();
  return {
    next(): number {
      if (stats !== null) {
        if (isChild) stats.childDraws += 1;
        else stats.parentDraws += 1;
      }
      return next32() / 4294967296;
    },
    fork(label: string): AssetRng {
      if (stats !== null) stats.forks.push(label);
      let h = key >>> 0;
      for (let i = 0; i < label.length; i += 1) h = mix32(h ^ (label.charCodeAt(i) + Math.imul(i, 0x9e3779b1)));
      return makeRng(h, stats, true);
    },
  };
}
// <<< stub rng

const KEY = 99;
const newStats = (): Stats => ({ parentDraws: 0, childDraws: 0, forks: [] });

function fnv32(bytes: Uint8ClampedArray): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    h ^= bytes[i] as number;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function meanLuma(px: Uint8ClampedArray): number {
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += 0.2126 * (px[i] as number) + 0.7152 * (px[i + 1] as number) + 0.0722 * (px[i + 2] as number);
  return sum / (px.length / 4) / 255;
}

function lumaRange(px: Uint8ClampedArray): { min: number; max: number } {
  let min = 1;
  let max = 0;
  for (let i = 0; i < px.length; i += 4) {
    const l = (0.2126 * (px[i] as number) + 0.7152 * (px[i + 1] as number) + 0.0722 * (px[i + 2] as number)) / 255;
    min = Math.min(min, l);
    max = Math.max(max, l);
  }
  return { min, max };
}

function columnStep(px: Uint8ClampedArray, edge: number, a: number, b: number): number {
  let sum = 0;
  for (let y = 0; y < edge; y += 1) {
    for (let c = 0; c < 3; c += 1) sum += Math.abs((px[(y * edge + a) * 4 + c] as number) - (px[(y * edge + b) * 4 + c] as number));
  }
  return sum / (edge * 3);
}

function rowStep(px: Uint8ClampedArray, edge: number, a: number, b: number): number {
  let sum = 0;
  for (let x = 0; x < edge; x += 1) {
    for (let c = 0; c < 3; c += 1) sum += Math.abs((px[(a * edge + x) * 4 + c] as number) - (px[(b * edge + x) * 4 + c] as number));
  }
  return sum / (edge * 3);
}

/** Ratio of the wrap step to the largest interior step, for columns and rows. */
function seamRatios(px: Uint8ClampedArray, edge: number): { columns: number; rows: number } {
  let maxColumn = 0;
  let maxRow = 0;
  for (let i = 0; i < edge - 1; i += 1) {
    maxColumn = Math.max(maxColumn, columnStep(px, edge, i, i + 1));
    maxRow = Math.max(maxRow, rowStep(px, edge, i, i + 1));
  }
  return {
    columns: columnStep(px, edge, edge - 1, 0) / maxColumn,
    rows: rowStep(px, edge, edge - 1, 0) / maxRow,
  };
}

const make = (id: string, edge: number, key: number, stats: Stats | null): Uint8ClampedArray =>
  generateTexturePixels(id as never, edge, makeRng(key, stats, false));

describe('T-PA-31: the pixel array', () => {
  it('has 4 * edge * edge bytes, alpha 255 everywhere, and is a fresh array per call', () => {
    for (const id of MATERIAL_IDS) {
      const px = make(id, 64, KEY, null);
      expect(px).toBeInstanceOf(Uint8ClampedArray);
      expect(px.length).toBe(4 * 64 * 64);
      for (let i = 3; i < px.length; i += 4) {
        if (px[i] !== 255) throw new Error('alpha is not 255 in ' + id);
      }
      expect(make(id, 64, KEY, null)).not.toBe(px);
    }
  });

  it('accepts the edges 16, 64, 128, 256 and 512', () => {
    for (const edge of [16, 64, 128, 256, 512]) {
      const px = make('metal-sheet', edge, KEY, null);
      expect(px.length).toBe(4 * edge * edge);
    }
  });
});

describe('T-PA-35: determinism', () => {
  it('equal inputs give equal bytes, a different stream key differs, other textures first change nothing', () => {
    for (const id of MATERIAL_IDS) {
      const first = make(id, 64, KEY, null);
      expect(fnv32(make(id, 64, KEY, null))).toBe(fnv32(first));
      expect(fnv32(make(id, 64, KEY + 1, null))).not.toBe(fnv32(first));
    }
    const shared = makeRng(KEY, null, false);
    generateTexturePixels('adobe-wall', 64, shared);
    generateTexturePixels('crate-wood', 64, shared);
    const after = generateTexturePixels('grating', 64, shared);
    expect(fnv32(after)).toBe(fnv32(make('grating', 64, KEY, null)));
  });

  it('forks exactly once with the label texture: plus the id and makes no draw on the parent', () => {
    for (const id of MATERIAL_IDS) {
      const stats = newStats();
      make(id, 64, KEY, stats);
      expect(stats.forks).toEqual(['texture:' + id]);
      expect(stats.parentDraws).toBe(0);
      expect(stats.childDraws).toBeGreaterThan(0);
    }
  });
});

describe('T-PA-37: the draw ledger', () => {
  it('draws 65, 321 or 1,345 numbers for 1, 2 or 3 octaves, at every edge', () => {
    const expectedByOctaves = [0, 65, 321, 1345];
    let evaluated = 0;
    for (const row of TEXTURE_RECIPES) {
      for (const edge of [64, 256]) {
        const stats = newStats();
        make(row.id, edge, KEY, stats);
        expect(stats.childDraws, row.id + ' at ' + edge).toBe(expectedByOctaves[row.octaves]);
        evaluated += 1;
      }
    }
    expect(evaluated).toBe(30);
  });
});

describe('T-PA-36: properties of every recipe at edges 64, 128 and 256', () => {
  it('tiles without a seam, stays visible and gives 15 distinct textures per edge', () => {
    let seamCases = 0;
    for (const edge of [64, 128, 256]) {
      const hashes = new Set<number>();
      for (const id of MATERIAL_IDS) {
        const px = make(id, edge, KEY, null);
        const ratios = seamRatios(px, edge);
        expect(ratios.columns, id + ' columns at ' + edge).toBeLessThanOrEqual(1.25 + 1e-9);
        expect(ratios.rows, id + ' rows at ' + edge).toBeLessThanOrEqual(1.25 + 1e-9);
        const luma = meanLuma(px);
        expect(luma, id + ' mean luma at ' + edge).toBeGreaterThanOrEqual(0.2);
        expect(luma, id + ' mean luma at ' + edge).toBeLessThanOrEqual(0.8);
        const range = lumaRange(px);
        expect(range.min, id + ' darkest pixel at ' + edge).toBeGreaterThanOrEqual(0.08);
        expect(range.max, id + ' brightest pixel at ' + edge).toBeLessThanOrEqual(0.95);
        hashes.add(fnv32(px));
        seamCases += 1;
      }
      expect(hashes.size).toBe(15);
    }
    expect(seamCases).toBe(45);
  });

  it('T-PA-113: a corrupted texture would fail the luma window (negative control)', () => {
    const corrupt = new Uint8ClampedArray(4 * 64 * 64);
    for (let i = 0; i < corrupt.length; i += 1) corrupt[i] = Number.NaN;
    expect(meanLuma(corrupt)).toBe(0);
    expect(meanLuma(corrupt) >= 0.2).toBe(false);
    const white = new Uint8ClampedArray(4 * 64 * 64).fill(255);
    expect(lumaRange(white).max <= 0.95).toBe(false);
  });
});

describe('T-PA-35: golden hashes', () => {
  // FNV-1a 32-bit of the pixels at edge 128 for the stub Rng with key 99, one per material id.
  // Recorded from a run of texture-pixels.ts (Bun 1.4.0 stand-in, 2026-12-04); never typed from
  // memory. Changing a value changes the look of the game and is a contract change.
  const GOLDEN: readonly (readonly [string, number])[] = [
    ['sand-ground', 1652458139],
    ['adobe-wall', 2216354401],
    ['adobe-roof', 4199173988],
    ['compound-wall', 217111539],
    ['crate-wood', 789861362],
    ['metal-sheet', 290961991],
    ['stone-trim', 2428379427],
    ['dune-sand', 521769007],
    ['concrete-floor', 3773867348],
    ['concrete-wall', 2929169709],
    ['steel-beam', 137973949],
    ['container-green', 4036504975],
    ['container-orange', 912924167],
    ['rust-plate', 750375151],
    ['grating', 1804930317],
  ];

  it('matches the recorded value for every material', () => {
    expect(GOLDEN.length).toBe(MATERIAL_IDS.length);
    for (const [id, hash] of GOLDEN) expect(fnv32(make(id, 128, KEY, null)), id).toBe(hash);
    expect(GOLDEN.map((row) => row[0])).toEqual([...MATERIAL_IDS]);
  });

  // Larger edges pin the joint line width, which is max(1, edge >> 7): 1 px at 128 and 2 px at 256.
  // Recorded from a Bun 1.4.0 run and equal on Node 24.19.0 (V8) as well.
  const GOLDEN_LARGE: readonly (readonly [string, number, number])[] = [
    ['adobe-wall', 256, 2335225115],
    ['metal-sheet', 256, 2986490305],
    ['adobe-wall', 512, 476752759],
    ['container-green', 256, 50360474],
  ];

  it('matches the recorded value at edges 256 and 512', () => {
    expect(GOLDEN_LARGE.length).toBe(4);
    for (const [id, edge, hash] of GOLDEN_LARGE) expect(fnv32(make(id, edge, KEY, null)), id + ' at ' + edge).toBe(hash);
  });
});

describe('T-PA-110: the domain of the pixel function', () => {
  it('rejects a bad edge with a literal AssetConfigError', () => {
    const bad: unknown[] = [NaN, Infinity, -Infinity, '128', 15, 17, 528, 0, -16, 1e9, 128.5, null, undefined, true, 8, 520];
    for (const edge of bad) {
      expect(() => generateTexturePixels('grating', edge as number, makeRng(KEY, null, false)), String(edge)).toThrow(AssetConfigError);
    }
    expect(() => generateTexturePixels('grating', 15, makeRng(KEY, null, false))).toThrow(
      'generateTexturePixels: edge must be an integer from 16 to 512 in steps of 16',
    );
    expect(bad.length).toBe(16);
  });

  it('rejects an id that is not a canonical material id', () => {
    const bad: unknown[] = ['constructor', '__proto__', 'toString', 'hasOwnProperty', '', 'Grating', 5, null, undefined, {}, new String('grating')];
    for (const id of bad) expect(() => generateTexturePixels(id as never, 64, makeRng(KEY, null, false))).toThrow(AssetConfigError);
    expect(() => generateTexturePixels('constructor' as never, 64, makeRng(KEY, null, false))).toThrow(
      'generateTexturePixels: id is not a material id',
    );
  });

  it('rejects an rng without next and fork functions', () => {
    const bad: unknown[] = [null, undefined, 5, 'rng', {}, { next: () => 0.5 }, { fork: () => ({}) }, { next: 1, fork: 2 }];
    for (const rng of bad) expect(() => generateTexturePixels('grating', 64, rng as AssetRng)).toThrow(AssetConfigError);
    expect(() => generateTexturePixels('grating', 64, {} as AssetRng)).toThrow(
      'generateTexturePixels: rng must have next and fork functions',
    );
  });
});

describe('T-PA-103 and T-PA-128: draws and child streams', () => {
  const streamOf = (value: unknown): AssetRng => {
    const child: AssetRng = { next: () => value as number, fork: () => child };
    return { next: () => 0.5, fork: () => child };
  };

  it('rejects every draw outside [0, 1) with a literal AssetConfigError and never a raw TypeError', () => {
    const throwingValueOf = {
      valueOf: (): number => {
        throw new Error('valueOf must not be called');
      },
    };
    const bad: unknown[] = [10n, Symbol('d'), new Number(0.5), '0.5', throwingValueOf, NaN, Infinity, -Infinity, -0.1, 1, 1.0000001, undefined, null, {}];
    for (const draw of bad) {
      let caught: unknown;
      try {
        generateTexturePixels('grating', 64, streamOf(draw));
      } catch (error) {
        caught = error;
      }
      expect(caught, String(typeof draw)).toBeInstanceOf(AssetConfigError);
      expect((caught as Error).message).toBe('nextDraw: the random stream returned a value outside [0, 1)');
    }
    expect(bad.length).toBe(14);
  });

  it('accepts 0, -0 and the largest double below 1', () => {
    for (const draw of [0, -0, 0.9999999999999999]) {
      expect(generateTexturePixels('grating', 64, streamOf(draw)).length).toBe(4 * 64 * 64);
    }
    expect(Math.floor(0.9999999999999999 * 4294967296) >>> 0).toBe(4294967295);
    expect(Math.floor(0 * 4294967296) >>> 0).toBe(0);
    expect(nextDraw({ next: () => 0, fork: () => ({}) as AssetRng })).toBe(0);
  });

  it('rejects a child stream that is not an object with next and fork', () => {
    const noFork = { next: () => 0.5 };
    const noNext = { fork: () => ({}) };
    const children: unknown[] = [undefined, null, 5, 'child', noFork, noNext, { next: 1, fork: () => ({}) }];
    for (const child of children) {
      const parent: AssetRng = { next: () => 0.5, fork: () => child as AssetRng };
      expect(() => generateTexturePixels('grating', 64, parent)).toThrow(AssetConfigError);
      expect(() => generateTexturePixels('grating', 64, parent)).toThrow('generateTexturePixels: fork must return a stream with next and fork functions');
    }
    expect(children.length).toBe(7);
  });

  it('an exception of the port itself propagates unchanged from a direct call', () => {
    const boom = new Error('port failure');
    const forkThrows: AssetRng = {
      next: () => 0.5,
      fork: () => {
        throw boom;
      },
    };
    expect(() => generateTexturePixels('grating', 64, forkThrows)).toThrow(boom);
    const nextThrows: AssetRng = {
      next: () => 0.5,
      fork: () => ({
        next: () => {
          throw boom;
        },
        fork: () => ({}) as AssetRng,
      }),
    };
    expect(() => generateTexturePixels('grating', 64, nextThrows)).toThrow(boom);
  });
});
