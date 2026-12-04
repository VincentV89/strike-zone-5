// Browser shim of the assets unit (SD-PA-12, SEC-PA-13). The only file that touches `document` and
// ImageData. It makes a canvas, writes the pixels with putImageData and returns the canvas. No
// read-back, no data or blob URL, no worker, no log. It cannot be unit-tested in Node (core test
// files may not import a browser-bound file), so it has a static scan and manual script MS-PA-1.
// Import this file by its own path, from a browser-bound file only.

import type { MaterialId } from '../maps/index';
import type { QualityProfile } from '../quality-profile/index';
import type { AssetRng } from './asset-config';
import { AssetLoader } from './asset-loader';
import type { SurfacePort } from './asset-loader';
import { generateTexturePixels } from './texture-pixels';

export function createCanvasSurfaces(): SurfacePort<HTMLCanvasElement> {
  return {
    create(edge: number, rgba: Uint8ClampedArray): HTMLCanvasElement {
      const canvas = document.createElement('canvas');
      canvas.width = edge;
      canvas.height = edge;
      const context = canvas.getContext('2d');
      if (context === null) throw new Error('browser-loader: a 2D canvas is not available');
      context.putImageData(new ImageData(rgba, edge, edge), 0, 0);
      return canvas;
    },
  };
}

export function generateTexture(id: MaterialId, edge: number, rng: AssetRng): HTMLCanvasElement {
  return createCanvasSurfaces().create(edge, generateTexturePixels(id, edge, rng));
}

export function createBrowserAssetLoader(opts: {
  readonly quality: QualityProfile;
  readonly rng: AssetRng;
  readonly yieldToHost?: () => Promise<void>;
}): AssetLoader<HTMLCanvasElement> {
  return new AssetLoader<HTMLCanvasElement>({
    quality: opts.quality,
    rng: opts.rng,
    surfaces: createCanvasSurfaces(),
    yieldToHost: opts.yieldToHost,
  });
}
