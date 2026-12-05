// Quality plan: profile repair, base FOV repair, drawing-buffer size and the plan diff
// (business-logic-model-renderer section 4.8, BR-RN-30 to BR-RN-35; AM-NFR-RN-1, AM-NFR-RN-2,
// AM-SDD-RN-1; security-design-renderer GT-RN-2 and GT-RN-5).
//
// Render scale changes only the drawing-buffer size, never the pixel ratio (D-RN-6). The unit
// writes no CSS size: the canvas fills its host from a linked stylesheet rule (AM-NFR-RN-2), so
// there is no `restyle` flag. Nothing here throws, and no number from a caller reaches a plan
// without an accept form.

import type { GraphicsQuality } from '../settings/index';
import { SETTINGS_SCHEMA } from '../settings/index';
import { getQualityProfile } from '../quality-profile/index';
import { RENDERER_CONFIG, isFiniteNumber, readProp } from './renderer-config';

export type QualityId = GraphicsQuality;

export interface ProfileRead {
  readonly id: QualityId;
  readonly shadowMapSize: number;
  readonly renderScale: number;
}

export interface BackingPlan {
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly backingWidth: number;
  readonly backingHeight: number;
}

export interface QualityPlan extends BackingPlan {
  readonly id: QualityId;
  readonly renderScale: number;
  readonly shadowMapSize: number;
}

export interface QualityDiff {
  readonly resizeBacking: boolean;
  readonly reallocateShadow: boolean;
}

/**
 * A repaired `{ id, shadowMapSize, renderScale }`. The id must be exactly low, medium or high
 * (anything else, including inherited names, gives medium). An unusable field takes the value of
 * the table row for that id. Never throws.
 */
export function readProfile(profile: unknown): ProfileRead {
  const rawId = readProp(profile, 'id');
  const id: QualityId = rawId === 'low' ? 'low' : rawId === 'high' ? 'high' : 'medium';
  const row = getQualityProfile(id);
  const size = readProp(profile, 'shadowMapSize');
  const scale = readProp(profile, 'renderScale');
  const sizeOk =
    typeof size === 'number' &&
    Number.isInteger(size) &&
    size >= RENDERER_CONFIG.SHADOW_SIZE_MIN &&
    size <= RENDERER_CONFIG.SHADOW_SIZE_MAX;
  const scaleOk =
    isFiniteNumber(scale) && scale >= RENDERER_CONFIG.RENDER_SCALE_MIN && scale <= RENDERER_CONFIG.RENDER_SCALE_MAX;
  return Object.freeze({
    id,
    shadowMapSize: sizeOk ? size : row.shadowMapSize,
    renderScale: scaleOk ? scale : row.renderScale,
  });
}

/** A finite value is clamped to the settings range; anything else keeps the previous value. */
export function repairBaseFov(previous: number, value: unknown): number {
  if (!isFiniteNumber(value)) return previous;
  const range = SETTINGS_SCHEMA.fieldOfView;
  return Math.max(range.min, Math.min(range.max, value));
}

/**
 * The drawing-buffer size for a CSS size and a render scale. Each CSS side must be a finite
 * number of at least 1, else null (no coercion of '1920'). The sides are scaled as real numbers,
 * shrunk uniformly to at most 4,096 per side, shrunk uniformly to at most 8,294,400 pixels, and
 * floored once at the end, each at least 1 (AM-SDD-RN-1). An unusable scale counts as 1; callers
 * pass a repaired one.
 */
export function planBacking(cssWidth: unknown, cssHeight: unknown, renderScale: unknown): BackingPlan | null {
  if (!isFiniteNumber(cssWidth) || !isFiniteNumber(cssHeight)) return null;
  if (!(cssWidth >= 1) || !(cssHeight >= 1)) return null;
  const scaleOk =
    isFiniteNumber(renderScale) &&
    renderScale >= RENDERER_CONFIG.RENDER_SCALE_MIN &&
    renderScale <= RENDERER_CONFIG.RENDER_SCALE_MAX;
  const scale = scaleOk && isFiniteNumber(renderScale) ? renderScale : RENDERER_CONFIG.RENDER_SCALE_MAX;
  let width = cssWidth * scale;
  let height = cssHeight * scale;
  const longest = Math.max(width, height);
  if (longest > RENDERER_CONFIG.MAX_BACKING_DIM) {
    const shrink = RENDERER_CONFIG.MAX_BACKING_DIM / longest;
    width *= shrink;
    height *= shrink;
  }
  const pixels = width * height;
  if (pixels > RENDERER_CONFIG.MAX_BACKING_PIXELS) {
    const shrink = Math.sqrt(RENDERER_CONFIG.MAX_BACKING_PIXELS / pixels);
    width *= shrink;
    height *= shrink;
  }
  return Object.freeze({
    cssWidth,
    cssHeight,
    backingWidth: Math.max(1, Math.floor(width)),
    backingHeight: Math.max(1, Math.floor(height)),
  });
}

/** The frozen plan for a profile and a CSS size, or null when the CSS size is unusable. */
export function planQuality(profile: unknown, cssWidth: unknown, cssHeight: unknown): QualityPlan | null {
  const read = readProfile(profile);
  const backing = planBacking(cssWidth, cssHeight, read.renderScale);
  if (backing === null) return null;
  return Object.freeze({
    id: read.id,
    renderScale: read.renderScale,
    shadowMapSize: read.shadowMapSize,
    cssWidth: backing.cssWidth,
    cssHeight: backing.cssHeight,
    backingWidth: backing.backingWidth,
    backingHeight: backing.backingHeight,
  });
}

/** What a change from `prev` to `next` costs: a drawing-buffer resize, a shadow map reallocation. */
export function diffQuality(prev: QualityPlan | null, next: QualityPlan): QualityDiff {
  if (prev === null) return Object.freeze({ resizeBacking: true, reallocateShadow: true });
  return Object.freeze({
    resizeBacking: prev.backingWidth !== next.backingWidth || prev.backingHeight !== next.backingHeight,
    reallocateShadow: prev.shadowMapSize !== next.shadowMapSize,
  });
}
