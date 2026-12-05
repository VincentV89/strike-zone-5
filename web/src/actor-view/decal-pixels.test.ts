// The two generated textures (BR-AV-42; D-AV-4).

import { describe, expect, it } from 'vitest';
import { createFlashPixels, createMarkPixels, discAlpha } from './decal-pixels';

describe('decal pixels', () => {
  it('a 32 by 32 mark has 4,096 bytes, an opaque-ish centre and a transparent corner', () => {
    const p = createMarkPixels(32);
    expect(p.length).toBe(32 * 32 * 4);
    const centre = p[(16 * 32 + 16) * 4 + 3] ?? 0;
    const corner = p[3] ?? 255;
    expect(centre).toBeGreaterThan(150);
    expect(corner).toBe(0);
  });

  it('is deterministic and the flash is warm', () => {
    expect(Array.from(createFlashPixels(32))).toEqual(Array.from(createFlashPixels(32)));
    const p = createFlashPixels(8);
    expect([p[(4 * 8 + 4) * 4], p[(4 * 8 + 4) * 4 + 1], p[(4 * 8 + 4) * 4 + 2]]).toEqual([255, 224, 140]);
  });

  it('the edge is clamped to 4..256 and floored', () => {
    expect(createMarkPixels(1).length).toBe(4 * 4 * 4);
    expect(createMarkPixels(10_000).length).toBe(256 * 256 * 4);
    expect(createMarkPixels(8.9).length).toBe(8 * 8 * 4);
  });

  it('the disc falls off to zero at the edge circle and is symmetric', () => {
    expect(discAlpha(0, 0, 32)).toBe(0);
    expect(discAlpha(15, 15, 32)).toBeCloseTo(discAlpha(16, 16, 32), 12);
    expect(discAlpha(15, 15, 32)).toBeGreaterThan(0.9);
  });
});
