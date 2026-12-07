import type { GraphicsQuality } from '../config/gameConfig';

export interface QualityPreset {
  /** Shadow map resolution; 0 disables shadows. */
  shadowMapSize: number;
  /** 0 = off, 1 = single hardware-filtered tap, 2 = 3x3 PCF. */
  shadowFilter: 0 | 1 | 2;
  /** Multiplier applied to devicePixelRatio (then capped). */
  pixelRatioScale: number;
  maxPixelRatio: number;
  /** Shadow pass refresh interval in frames (1 = every frame). */
  shadowUpdateInterval: number;
  maxParticles: number;
  anisotropy: number;
  /** Bots beyond this distance use the simplified model. */
  botDetailDistance: number;
}

export const QUALITY_PRESETS: Readonly<Record<GraphicsQuality, QualityPreset>> = Object.freeze({
  low: {
    shadowMapSize: 0,
    shadowFilter: 0,
    pixelRatioScale: 0.75,
    maxPixelRatio: 1,
    shadowUpdateInterval: 1,
    maxParticles: 120,
    anisotropy: 1,
    botDetailDistance: 25,
  },
  medium: {
    shadowMapSize: 1024,
    shadowFilter: 1,
    pixelRatioScale: 1,
    maxPixelRatio: 1.25,
    shadowUpdateInterval: 2,
    maxParticles: 260,
    anisotropy: 4,
    botDetailDistance: 45,
  },
  high: {
    shadowMapSize: 2048,
    shadowFilter: 2,
    pixelRatioScale: 1,
    maxPixelRatio: 2,
    shadowUpdateInterval: 1,
    maxParticles: 500,
    anisotropy: 8,
    botDetailDistance: 80,
  },
});

export function effectivePixelRatio(preset: QualityPreset, devicePixelRatio: number): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.max(0.5, Math.min(preset.maxPixelRatio, dpr * preset.pixelRatioScale));
}
