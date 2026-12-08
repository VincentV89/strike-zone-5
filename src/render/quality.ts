import type { QualityPreset } from '../settings/settings';

export interface QualitySettings {
  preset: QualityPreset;
  shadows: boolean;
  shadowMapSize: number;
  pixelRatio: number;
  textureSize: number;
  maxDecals: number;
  maxParticles: number;
  antialias: boolean;
  /**
   * Cheap shading for low-end / software-rendered GPUs: Lambert instead of PBR materials and no
   * indoor fill point lights (their contribution is folded into the ambient light).
   */
  simpleLighting: boolean;
}

/** Graphics presets: shadows, resolution scale and effect budgets (SPEC §10). */
export function qualitySettings(preset: QualityPreset, devicePixelRatio = 1): QualitySettings {
  switch (preset) {
    case 'low':
      return {
        preset,
        shadows: false,
        shadowMapSize: 0,
        pixelRatio: 0.5,
        textureSize: 128,
        maxDecals: 24,
        maxParticles: 120,
        antialias: false,
        simpleLighting: true,
      };
    case 'high':
      return {
        preset,
        shadows: true,
        shadowMapSize: 2048,
        pixelRatio: Math.min(2, Math.max(1, devicePixelRatio)),
        textureSize: 512,
        maxDecals: 160,
        maxParticles: 600,
        antialias: true,
        simpleLighting: false,
      };
    case 'medium':
    default:
      return {
        preset: 'medium',
        shadows: true,
        shadowMapSize: 1024,
        pixelRatio: 1,
        textureSize: 256,
        maxDecals: 64,
        maxParticles: 300,
        antialias: false,
        simpleLighting: false,
      };
  }
}
