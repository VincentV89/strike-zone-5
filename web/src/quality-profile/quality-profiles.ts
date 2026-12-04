// Quality profiles (BR-QP-01 to BR-QP-09, FD-SC-10). The values are PROVISIONAL and unmeasured
// (OI-4): no GPU run backs them. They live only in this table, tests read them by import, and a
// retune must keep BR-QP-02 (Low strictly below High), BR-QP-04 (60 divides by each rate) and
// BR-QP-05 (High perception 10 Hz, replans at most 2 Hz). Lowering Low's aiPerceptionHz below 5
// breaks the Hard-versus-Normal latency margin and needs bot-ai's confirmation (H-3).
//
// This module only provides the profiles. It does not apply them: game-runtime owns the single
// settings subscription that does (FD-SC-17).

import type { GraphicsQuality } from '../settings/index';

export interface QualityProfile {
  readonly id: GraphicsQuality;
  /** Shadow map edge in pixels. One shadow-casting light. */
  readonly shadowMapSize: number;
  /** Fraction of the canvas resolution that is rendered. */
  readonly renderScale: number;
  /** Fraction of the muzzle flash, impact and particle budget. */
  readonly effectDensity: number;
  /** Perception updates per bot per second. 60 divides by it. */
  readonly aiPerceptionHz: number;
  /** Path replans per bot per second. 60 divides by it into whole ticks. */
  readonly aiReplanHz: number;
  /** Switch for the Could story story-advanced-effects. */
  readonly advancedEffects: boolean;
}

export const QUALITY_PROFILES: Readonly<Record<GraphicsQuality, QualityProfile>> = Object.freeze({
  low: Object.freeze({
    id: 'low',
    shadowMapSize: 512,
    renderScale: 0.6,
    effectDensity: 0.35,
    aiPerceptionHz: 5,
    aiReplanHz: 1,
    advancedEffects: false,
  } as const),
  medium: Object.freeze({
    id: 'medium',
    shadowMapSize: 1024,
    renderScale: 0.85,
    effectDensity: 0.7,
    aiPerceptionHz: 6,
    aiReplanHz: 1.5,
    advancedEffects: true,
  } as const),
  high: Object.freeze({
    id: 'high',
    shadowMapSize: 2048,
    renderScale: 1,
    effectDensity: 1,
    aiPerceptionHz: 10,
    aiReplanHz: 2,
    advancedEffects: true,
  } as const),
});

/**
 * The profile for an id. Any value that is not exactly 'low', 'medium' or 'high' (including
 * inherited names such as 'constructor' and non-strings) gives Medium. Never throws.
 */
export function getQualityProfile(id: unknown): QualityProfile {
  switch (id) {
    case 'low':
      return QUALITY_PROFILES.low;
    case 'high':
      return QUALITY_PROFILES.high;
    default:
      return QUALITY_PROFILES.medium;
  }
}
