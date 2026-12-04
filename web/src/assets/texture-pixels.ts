// Procedural texture generation (BR-PA-31 to BR-PA-39, SDD-PA-7, business-logic-model 5.2).
//
// generateTexturePixels is a pure function of (id, edge, the stream key of rng.fork('texture:' + id)).
// It makes no draw on the parent Rng, draws only from the child, and draws exactly 1 + sum over
// octaves of (8 << o)^2 numbers (65, 321 or 1,345, independent of the edge). Pixel code uses only
// + - * / %, floor, imul, min, max, abs and bit operations, so the result is the same in every
// engine (checked once on V8 and JavaScriptCore at design time). Value noise is periodic and every
// pattern repeats at the tile edge, so the texture tiles under repeat wrapping.
//
// The module keeps no state. The random port is trusted first-party code: its exceptions propagate
// unchanged (the loader wraps them), and its results are accepted only through nextDraw.

import { MATERIAL_IDS } from '../maps/index';
import type { MaterialId } from '../maps/index';
import { ASSET_CONFIG, at } from './asset-config';
import type { AssetRng } from './asset-config';
import { fail } from './asset-errors';
import { recipeFor } from './texture-recipes';
import type { TextureRecipe } from './texture-recipes';

interface NoiseTable {
  readonly n: number;
  readonly values: Float64Array;
}

interface PixelFrame {
  readonly cell: number;
  readonly line: number;
  readonly salt: number;
  readonly pattern: TextureRecipe['pattern'];
  readonly first: NoiseTable;
}

/** The only reader of rng results: accepts a number in [0, 1) and nothing else (SD-PA-4). */
export function nextDraw(stream: AssetRng): number {
  const draw: unknown = stream.next();
  if (typeof draw === 'number' && draw >= 0 && draw < 1) return draw;
  return fail('nextDraw: the random stream returned a value outside [0, 1)');
}

function isRngShape(candidate: Partial<AssetRng> | null | undefined): candidate is AssetRng {
  return candidate !== null && candidate !== undefined && typeof candidate.next === 'function' && typeof candidate.fork === 'function';
}

function isCanonicalId(id: unknown): id is MaterialId {
  for (let i = 0; i < MATERIAL_IDS.length; i += 1) {
    if (MATERIAL_IDS[i] === id) return true;
  }
  return false;
}

function isEdge(edge: unknown): edge is number {
  return (
    typeof edge === 'number' &&
    Number.isInteger(edge) &&
    edge >= ASSET_CONFIG.MIN_TEXTURE_EDGE &&
    edge <= ASSET_CONFIG.MAX_TEXTURE_EDGE &&
    edge % ASSET_CONFIG.TEXTURE_EDGE_STEP === 0
  );
}

/** Murmur3 finaliser, a local copy because the unit has no sim-core edge. */
function mix32(value: number): number {
  let h = value >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function makeNoise(stream: AssetRng, n: number): NoiseTable {
  const values = new Float64Array(n * n);
  for (let i = 0; i < values.length; i += 1) {
    values[i] = nextDraw(stream);
  }
  return { n, values };
}

/** Bilinear lookup with smoothstep weights on a periodic lattice. u and v are in [0, 1). */
function sampleNoise(noise: NoiseTable, u: number, v: number): number {
  const n = noise.n;
  const x = u * n;
  const y = v * n;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);
  const xa = x0 % n;
  const xb = (x0 + 1) % n;
  const ya = y0 % n;
  const yb = (y0 + 1) % n;
  const a = at(noise.values, ya * n + xa);
  const b = at(noise.values, ya * n + xb);
  const c = at(noise.values, yb * n + xa);
  const d = at(noise.values, yb * n + xb);
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}

/** Per-cell tone in [0, 1): a hash of the cell and the texture salt. */
function cellTone(salt: number, cx: number, cy: number): number {
  return mix32(Math.imul(cx + 1, 73856093) ^ Math.imul(cy + 1, 19349663) ^ salt) / 4294967296;
}

/** Joint lines and per-cell tone for blocks, slab, tiles and panels. */
function gridPattern(frame: PixelFrame, x: number, y: number, mix: Float64Array): void {
  const { cell, line, salt, pattern } = frame;
  const cx = Math.floor(x / cell);
  const cy = Math.floor(y / cell);
  const fx = (x - cx * cell) / cell;
  const fy = (y - cy * cell) / cell;
  const tone = cellTone(salt, cx, cy);
  const shifted = (pattern === 'blocks' || pattern === 'tiles') && (cy & 1) === 1 ? 0.5 : 0;
  const px = (((x + shifted * cell) % cell) + cell) % cell;
  const py = y - cy * cell;
  const nearest = Math.min(px, cell - px, py, cell - py);
  let dark = 0;
  if (nearest < line) dark = 1;
  else if (nearest < 2 * line) dark = 0.35;
  if (pattern === 'panels' && Math.min(fx, 1 - fx) < 0.08 && Math.min(fy, 1 - fy) < 0.08) dark = 0.6;
  mix[0] = pattern === 'tiles' ? fy * 0.8 + tone * 0.2 : tone;
  mix[1] = dark;
}

/** Writes the accent mix k into mix[0] and the dark mix into mix[1] for one pixel. */
function patternMix(frame: PixelFrame, edge: number, x: number, y: number, nz: number, mix: Float64Array): void {
  mix[0] = 0;
  mix[1] = 0;
  switch (frame.pattern) {
    case 'blocks':
    case 'slab':
    case 'tiles':
    case 'panels':
      gridPattern(frame, x, y, mix);
      return;
    case 'planks': {
      const tone = cellTone(frame.salt, Math.floor(x / frame.cell), Math.floor(y / frame.cell));
      mix[0] = tone * 0.6 + sampleNoise(frame.first, ((x / edge) * 0.25) % 1, y / edge) * 0.4;
      mix[1] = x % frame.cell < frame.line ? 1 : 0;
      return;
    }
    case 'ridges': {
      const t = (x / frame.cell) % 1;
      const k = t < 0.5 ? t * 2 : 2 - t * 2;
      mix[0] = k;
      mix[1] = k < 0.1 ? 0.5 : 0;
      return;
    }
    case 'grate': {
      const d = ((x + y) / frame.cell) % 1;
      const e = ((x - y + edge) / frame.cell) % 1;
      if (d < 0.18 || e < 0.18) mix[0] = 1;
      else mix[1] = 0.7;
      return;
    }
    case 'rust':
      mix[0] = nz > 0.05 ? 1 : 0;
      mix[1] = nz < -0.12 ? 0.6 : 0;
      return;
    case 'grain': {
      const ripple = ((((((2 * x + y) * 8) / edge + nz * 6) % 1) + 1) % 1);
      mix[0] = ripple < 0.5 ? 0 : 0.4;
      return;
    }
  }
}

function shade(base: number, accent: number, dark: number, k: number, dk: number, gain: number): number {
  const lit = base + (accent - base) * k * 0.6;
  return (lit + (dark - lit) * dk) * gain;
}

function channel(color: number, shift: number): number {
  return (color >> shift) & 255;
}

function fillPixels(out: Uint8ClampedArray, edge: number, recipe: TextureRecipe, frame: PixelFrame, noises: readonly NoiseTable[]): void {
  const mix = new Float64Array(2);
  const br = channel(recipe.base, 16);
  const bg = channel(recipe.base, 8);
  const bb = channel(recipe.base, 0);
  const ar = channel(recipe.accent, 16);
  const ag = channel(recipe.accent, 8);
  const ab = channel(recipe.accent, 0);
  const dr = channel(recipe.dark, 16);
  const dg = channel(recipe.dark, 8);
  const db = channel(recipe.dark, 0);
  for (let y = 0; y < edge; y += 1) {
    for (let x = 0; x < edge; x += 1) {
      let noise = 0;
      let amplitude = 0.5;
      let total = 0;
      for (let o = 0; o < noises.length; o += 1) {
        noise += sampleNoise(at(noises, o), x / edge, y / edge) * amplitude;
        total += amplitude;
        amplitude /= 2;
      }
      const nz = noise / total - 0.5;
      patternMix(frame, edge, x, y, nz, mix);
      const k = at(mix, 0);
      const dk = at(mix, 1);
      const gain = 1 + nz * 2 * recipe.variation;
      const o4 = (y * edge + x) * 4;
      out[o4] = shade(br, ar, dr, k, dk, gain);
      out[o4 + 1] = shade(bg, ag, dg, k, dk, gain);
      out[o4 + 2] = shade(bb, ab, db, k, dk, gain);
      out[o4 + 3] = 255;
    }
  }
}

/**
 * RGBA pixels of one material texture, `4 * edge * edge` bytes, alpha 255, a fresh array per call.
 * Throws AssetConfigError for an id outside MATERIAL_IDS, an edge that is not an integer from 16 to
 * 512 in steps of 16, an rng without next and fork, a child stream without them, or a draw outside
 * [0, 1). An exception of the rng itself propagates unchanged.
 */
export function generateTexturePixels(id: MaterialId, edge: number, rng: AssetRng): Uint8ClampedArray {
  if (!isCanonicalId(id)) fail('generateTexturePixels: id is not a material id');
  if (!isEdge(edge)) fail('generateTexturePixels: edge must be an integer from 16 to 512 in steps of 16');
  if (!isRngShape(rng)) fail('generateTexturePixels: rng must have next and fork functions');
  const recipe = recipeFor(id);
  const child = rng.fork('texture:' + id);
  if (!isRngShape(child)) fail('generateTexturePixels: fork must return a stream with next and fork functions');
  const salt = Math.floor(nextDraw(child) * 4294967296) >>> 0;
  const noises: NoiseTable[] = [];
  for (let o = 0; o < recipe.octaves; o += 1) {
    noises.push(makeNoise(child, 8 << o));
  }
  const frame: PixelFrame = {
    cell: edge / recipe.cells,
    line: Math.max(1, edge >> 7),
    salt,
    pattern: recipe.pattern,
    first: at(noises, 0),
  };
  const out = new Uint8ClampedArray(4 * edge * edge);
  fillPixels(out, edge, recipe, frame, noises);
  return out;
}
