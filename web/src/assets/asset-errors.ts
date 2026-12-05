// Error types and the closed label vocabulary of the assets unit (BR-PA-18, BR-PA-19, SDD-PA-5).
//
// Error construction is total: a label that is not one of the 20 vocabulary labels becomes the word
// 'unknown', so a Symbol, a null-prototype object or an object with a throwing toString can never
// make a constructor throw. The caught value is kept only as `cause`, always passed in the options
// object so an undefined cause is still an own property. No message, label or name holds caller
// text.

import type { MaterialId } from '../maps/index';

/** The label of one texture step. Shared by AssetLabel (failures) and ProgressLabel (progress). */
export type TextureLabel = `texture:${MaterialId}`;

export type AssetLabel = 'map' | 'materials' | 'geometry' | 'audio-recipes' | 'progress-callback' | TextureLabel;

/**
 * The third argument of a progress call (D-PAD-3, RW-PA-2): 'start', 'geometry', one texture label
 * per material, then 'audio-recipes' (18 values at 15 materials). The type is compile-time only;
 * a host that switches on it needs a default branch (AM-DSN-PA-4).
 */
export type ProgressLabel = 'start' | 'geometry' | 'audio-recipes' | TextureLabel;

/** The 20 labels: five fixed ones, then one per material id in MATERIAL_IDS order. */
export const ASSET_LABELS: readonly AssetLabel[] = Object.freeze([
  'map',
  'materials',
  'geometry',
  'audio-recipes',
  'progress-callback',
  'texture:sand-ground',
  'texture:adobe-wall',
  'texture:adobe-roof',
  'texture:compound-wall',
  'texture:crate-wood',
  'texture:metal-sheet',
  'texture:stone-trim',
  'texture:dune-sand',
  'texture:concrete-floor',
  'texture:concrete-wall',
  'texture:steel-beam',
  'texture:container-green',
  'texture:container-orange',
  'texture:rust-plate',
  'texture:grating',
] as const);

/** True only for the 20 labels. Total: any value, no coercion, no property read. */
export function isAssetLabel(value: unknown): value is AssetLabel {
  if (typeof value !== 'string') return false;
  for (let i = 0; i < ASSET_LABELS.length; i += 1) {
    if (ASSET_LABELS[i] === value) return true;
  }
  return false;
}

/**
 * Rejection of AssetLoader.load. `assetLabel` is a vocabulary label or the word 'unknown' (AM-SDD-PA-3).
 * Consumers show a generic failure and never the message or cause.
 */
export class AssetLoadError extends Error {
  readonly assetLabel: AssetLabel | 'unknown';

  constructor(assetLabel: AssetLabel, cause?: unknown) {
    super('Asset failed to load: ' + (isAssetLabel(assetLabel) ? assetLabel : 'unknown'), { cause });
    this.name = 'AssetLoadError';
    this.assetLabel = isAssetLabel(assetLabel) ? assetLabel : 'unknown';
  }
}

/** Programmer error: a malformed option or a domain violation of an exported function. Literal messages only. */
export class AssetConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssetConfigError';
  }
}

/**
 * The one throw site for AssetConfigError. Every call site passes its own string literal, so a scan
 * can read every message (rule range-checks-need-typeof-guard-and-literal-throw-sites).
 */
export function fail(message: string): never {
  throw new AssetConfigError(message);
}
