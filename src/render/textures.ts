import { MATERIAL_COUNT, Material } from '../maps/mapTypes';

/**
 * Procedural texture generation. Every surface texture is synthesised at load time from
 * value noise and simple patterns — no external or copyrighted image assets are used.
 * Output is tightly packed RGBA8 so it can be uploaded straight into a WebGL texture array.
 */

export const TEXTURE_SIZE = 128;

function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/** Tileable value noise in [0,1] with the given lattice period. */
export function valueNoise(x: number, y: number, period: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const wrap = (v: number): number => ((v % period) + period) % period;
  const a = hash2(wrap(x0), wrap(y0), seed);
  const b = hash2(wrap(x0 + 1), wrap(y0), seed);
  const c = hash2(wrap(x0), wrap(y0 + 1), seed);
  const d = hash2(wrap(x0 + 1), wrap(y0 + 1), seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Fractal (multi-octave) tileable noise in [0,1]. */
export function fbm(u: number, v: number, baseFreq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(u * freq, v * freq, freq, seed + o * 17) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

type Pixel = (u: number, v: number) => [number, number, number];

const clamp255 = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

function mixRgb(a: readonly number[], b: readonly number[], t: number): [number, number, number] {
  return [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t, a[2]! + (b[2]! - a[2]!) * t];
}

const GENERATORS: Record<number, Pixel> = {
  [Material.sand]: (u, v) => {
    const n = fbm(u, v, 4, 5, 11);
    const ripple = Math.sin((v * 9 + fbm(u, v, 2, 2, 5) * 3) * Math.PI * 2) * 0.04;
    const grain = hash2(Math.floor(u * 128), Math.floor(v * 128), 3) * 0.08;
    return mixRgb([196, 168, 120], [226, 200, 150], n + ripple + grain - 0.04);
  },
  [Material.dirt]: (u, v) => {
    const n = fbm(u, v, 4, 5, 21);
    const pebble = hash2(Math.floor(u * 64), Math.floor(v * 64), 9) > 0.93 ? -0.25 : 0;
    return mixRgb([140, 112, 82], [178, 146, 108], n + pebble);
  },
  [Material.plaster]: (u, v) => {
    const n = fbm(u, v, 3, 5, 31);
    const crack = Math.abs(fbm(u, v, 6, 3, 41) - 0.5) < 0.012 ? -0.25 : 0;
    const base = 220 + (n - 0.5) * 50;
    return [base + crack * 200, base * 0.93 + crack * 200, base * 0.84 + crack * 200];
  },
  [Material.brick]: (u, v) => {
    const rows = 8;
    const row = Math.floor(v * rows);
    const offset = row % 2 === 0 ? 0 : 0.5;
    const bu = (u * 4 + offset) % 1;
    const bv = (v * rows) % 1;
    const mortar = bu < 0.05 || bv < 0.08;
    if (mortar) return [170, 160, 145];
    const tone = hash2(Math.floor(u * 4 + offset), row, 51) * 0.3 + fbm(u, v, 8, 3, 52) * 0.3;
    return mixRgb([150, 82, 60], [196, 120, 88], tone);
  },
  [Material.crate]: (u, v) => {
    const plank = Math.floor(v * 5);
    const grain = fbm(u * 0.3, v * 3, 8, 3, 61 + plank);
    const edge = u < 0.08 || u > 0.92 || v < 0.08 || v > 0.92;
    const diagonal = Math.abs(u - v) < 0.06 || Math.abs(u + v - 1) < 0.06;
    const seam = (v * 5) % 1 < 0.04;
    let c = mixRgb([140, 98, 56], [182, 136, 82], grain);
    if (edge || diagonal) c = mixRgb([112, 78, 44], [150, 108, 64], grain);
    if (seam) c = [90, 62, 36];
    return c;
  },
  [Material.concrete]: (u, v) => {
    const n = fbm(u, v, 4, 5, 71);
    const speck = hash2(Math.floor(u * 128), Math.floor(v * 128), 72) * 0.1;
    const joint = u % 0.5 < 0.008 || v % 0.5 < 0.008 ? -0.15 : 0;
    return mixRgb([128, 128, 124], [170, 170, 165], n + speck + joint);
  },
  [Material.metalPanel]: (u, v) => {
    const n = fbm(u, v, 4, 4, 81);
    const panel = (u * 2) % 1 < 0.02 || (v * 2) % 1 < 0.02;
    const rivet = ((u * 2) % 1 < 0.06 || (u * 2) % 1 > 0.94) && Math.floor(v * 16) % 2 === 0 && (v * 16) % 1 < 0.4;
    const streak = fbm(u * 0.2, v * 4, 8, 2, 82) * 0.15;
    let c = mixRgb([150, 155, 160], [190, 194, 198], n * 0.6 + streak);
    if (panel) c = [90, 92, 96];
    if (rivet) c = [210, 212, 215];
    return c;
  },
  [Material.corrugated]: (u, v) => {
    const ridge = Math.sin(u * Math.PI * 2 * 12) * 0.5 + 0.5;
    const rust = fbm(u, v, 5, 4, 91);
    const dirt = v < 0.15 ? (0.15 - v) * 2 : 0;
    const base = 170 + ridge * 60;
    const c: [number, number, number] = [base, base, base];
    const rusted = rust > 0.62 ? (rust - 0.62) * 2.5 : 0;
    return mixRgb(mixRgb(c, [120, 70, 40], rusted), [80, 70, 60], dirt);
  },
  [Material.grate]: (u, v) => {
    const gx = (u * 8) % 1;
    const gy = (v * 8) % 1;
    const bar = gx < 0.18 || gy < 0.18;
    const n = fbm(u, v, 4, 3, 101);
    return bar ? mixRgb([120, 120, 118], [160, 160, 155], n) : mixRgb([40, 40, 42], [60, 60, 62], n);
  },
  [Material.plain]: (u, v) => {
    const n = fbm(u, v, 4, 3, 111);
    const c = 225 + (n - 0.5) * 30;
    return [c, c, c];
  },
  [Material.roofing]: (u, v) => {
    const n = fbm(u, v, 3, 4, 121);
    const beam = (u * 4) % 1 < 0.06;
    return beam ? [60, 60, 64] : mixRgb([84, 86, 92], [110, 112, 118], n);
  },
  [Material.hazard]: (u, v) => {
    const stripe = Math.floor((u + v) * 6) % 2 === 0;
    const n = fbm(u, v, 4, 3, 131) * 0.2;
    return stripe ? mixRgb([226, 184, 30], [250, 210, 60], n) : mixRgb([30, 30, 30], [55, 55, 55], n);
  },
};

/** Generates one texture layer as RGBA8. */
export function generateTexture(material: number, size = TEXTURE_SIZE): Uint8Array {
  const gen = GENERATORS[material];
  if (!gen) throw new Error(`No texture generator for material ${material}`);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b] = gen(x / size, y / size);
      const i = (y * size + x) * 4;
      data[i] = clamp255(r);
      data[i + 1] = clamp255(g);
      data[i + 2] = clamp255(b);
      data[i + 3] = 255;
    }
  }
  return data;
}

/** All material layers packed consecutively (layer-major) for texImage3D. */
export function generateTextureArray(size = TEXTURE_SIZE): Uint8Array {
  const layerBytes = size * size * 4;
  const out = new Uint8Array(layerBytes * MATERIAL_COUNT);
  for (let m = 0; m < MATERIAL_COUNT; m++) out.set(generateTexture(m, size), m * layerBytes);
  return out;
}
