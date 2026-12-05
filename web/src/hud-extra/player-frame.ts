// The player frame shared by the radar, the indicator extraction and the projection, and the one
// place that takes an angle (business-logic-model-hud-extra 4.1 and section 3; amendments
// AM-NFR-HX-1 and AM-NFR-HX-3; gate GT-HX-1).
//
// Orientation convention (player unit): y up, yaw 0 faces -Z. For a frame, forward f is the
// normalised horizontal part of PlayerView.dir and right r = (-fz, fx). For an offset from the
// player's feet, `right` is positive to the player's right and `forward` positive ahead. The
// bearing is atan2(right, forward) in degrees: 0 ahead, 90 right, 180 behind, -90 left. It is the
// only trigonometry of the unit (HX-D6). Nothing here throws for any argument.

import { HUD_EXTRA_CONFIG } from './hud-extra-config';
import { isFiniteValue, isTickValue, readField } from './event-read';

export interface PlayerFrame {
  readonly tick: number;
  /** True exactly when the round phase is Combat. */
  readonly combat: boolean;
  readonly px: number;
  readonly pz: number;
  /** Unit forward vector on the floor plane. */
  readonly fx: number;
  readonly fz: number;
  /** Unit right vector on the floor plane. */
  readonly rx: number;
  readonly rz: number;
}

export interface FrameOffset {
  /** Metres to the player's right (negative to the left). */
  readonly right: number;
  /** Metres ahead of the player (negative behind). */
  readonly forward: number;
  /** Squared horizontal distance, finite. */
  readonly d2: number;
}

const DEGREES_PER_RADIAN = 180 / Math.PI;

/**
 * The frame of a view, or null when the view is unusable: `tick` is not a safe integer at or
 * above 0, one of the four coordinates is not finite, or the squared horizontal direction length
 * is below 1e-6 or above Number.MAX_VALUE (AM-NFR-HX-1: an overflowing direction would normalise
 * to (0, 0) and draw every bot at the centre). Each field is read once.
 */
export function readPlayerFrame(view: unknown): PlayerFrame | null {
  const tick = readField(view, 'tick');
  const phase = readField(view, 'phase');
  const player = readField(view, 'player');
  const pos = readField(player, 'pos');
  const dir = readField(player, 'dir');
  const px = readField(pos, 'x');
  const pz = readField(pos, 'z');
  const dx = readField(dir, 'x');
  const dz = readField(dir, 'z');
  if (!isTickValue(tick) || !isFiniteValue(px) || !isFiniteValue(pz)) return null;
  if (!isFiniteValue(dx) || !isFiniteValue(dz)) return null;
  const squared = dx * dx + dz * dz;
  if (!(squared >= HUD_EXTRA_CONFIG.MIN_HORIZONTAL_DIR_SQ && squared <= Number.MAX_VALUE)) {
    return null;
  }
  const length = Math.sqrt(squared);
  const fx = dx / length;
  const fz = dz / length;
  return { tick, combat: phase === 'Combat', px, pz, fx, fz, rx: 0 - fz, rz: fx };
}

/** True exactly when the frame is usable and the phase is Combat (HX-D12). */
export function isHudExtraVisible(view: unknown): boolean {
  const frame = readPlayerFrame(view);
  return frame !== null && frame.combat;
}

/**
 * The offset of a world point from the player's feet in the frame, or null when the squared
 * distance is not finite (an overflow or a NaN coordinate), so a caller never sees Infinity.
 */
export function offsetInFrame(frame: PlayerFrame, x: number, z: number): FrameOffset | null {
  const dx = x - frame.px;
  const dz = z - frame.pz;
  const d2 = dx * dx + dz * dz;
  if (!(d2 <= Number.MAX_VALUE)) return null;
  return { right: dx * frame.rx + dz * frame.rz, forward: dx * frame.fx + dz * frame.fz, d2 };
}

/**
 * The bearing in degrees, in (-180, 180]. `right + 0` turns a negative zero into +0. A result at
 * or below -180 (a tiny negative right component directly behind gives exactly -180, AM-NFR-HX-3)
 * becomes the value plus 360, so directly behind is exactly 180. A non-finite input gives 0.
 */
export function bearingDegrees(right: number, forward: number): number {
  if (!isFiniteValue(right) || !isFiniteValue(forward)) return 0;
  let degrees = Math.atan2(right + 0, forward) * DEGREES_PER_RADIAN;
  if (degrees <= -180) degrees += 360;
  return degrees + 0;
}
