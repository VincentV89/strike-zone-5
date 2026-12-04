// Pure RGBA generators for the two small textures of the unit (business-logic-model-actor-view
// section 5.9; BR-AV-42; D-AV-4). A soft disc for impact marks (dark) and one for muzzle flashes
// and particles (warm, used with additive blending). The three-bound side wraps the bytes in a
// DataTexture, so no canvas, blob or data URL exists and the content security policy is untouched
// (SEC-AV-07). Nothing here reads a clock or randomness; the same edge gives the same bytes.

import { smoothstep } from './actor-config';

const MIN_EDGE = 4;
const MAX_EDGE = 256;

function edgeOf(edge: number): number {
  return Math.min(Math.max(Math.floor(edge), MIN_EDGE), MAX_EDGE);
}

/** Falloff of a soft disc: 1 at the centre, 0 at and beyond the edge circle. */
export function discAlpha(x: number, y: number, edge: number): number {
  const half = edge / 2;
  const dx = (x + 0.5 - half) / half;
  const dy = (y + 0.5 - half) / half;
  const r = Math.sqrt(dx * dx + dy * dy);
  return smoothstep(0, 1, 1 - r);
}

function createDisc(edge: number, red: number, green: number, blue: number, peak: number): Uint8Array {
  const n = edgeOf(edge);
  const pixels = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const o = (y * n + x) * 4;
      pixels[o] = red;
      pixels[o + 1] = green;
      pixels[o + 2] = blue;
      pixels[o + 3] = Math.round(peak * discAlpha(x, y, n));
    }
  }
  return pixels;
}

/** A dark soft disc, 32 by 32 by default (the impact mark). */
export function createMarkPixels(edge: number): Uint8Array {
  return createDisc(edge, 18, 18, 18, 210);
}

/** A warm soft disc (muzzle flash, particles). */
export function createFlashPixels(edge: number): Uint8Array {
  return createDisc(edge, 255, 224, 140, 255);
}
