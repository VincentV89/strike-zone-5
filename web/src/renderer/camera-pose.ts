// First-person camera pose from two GameView snapshots (business-logic-model-renderer section 4.6,
// BR-RN-20 to BR-RN-26; security-design-renderer GT-RN-3, AM-SDD-RN-2).
//
// Convention (committed player rule): y up, yaw 0 faces -Z, positive yaw turns left, positive
// pitch looks up. Interpolation is `a * (1 - t) + b * t`, which returns each endpoint exactly at
// t = 0 and t = 1 for any finite magnitude; `a + (b - a) * t` does not (NC-RND-3a). Yaw takes the
// shortest arc through a wrap range of [-180, 180), so an exact 180 degree difference goes
// negative. Every view read goes through readProp and is judged by an accept form, so a hostile
// view gives null (the driver then keeps the last good pose) and never a NaN.

import type { Vec3 } from '../sim-core/index';
import { degToRad } from '../sim-core/index';
import { RENDERER_CONFIG, isFiniteNumber, readProp } from './renderer-config';
import { solveNear } from './near-plane';

export interface CameraPose {
  readonly eye: Vec3;
  readonly yawDeg: number;
  readonly pitchDeg: number;
  readonly fovDeg: number;
  readonly near: number;
  readonly far: number;
  readonly aspect: number;
}

interface PoseNumbers {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yawDeg: number;
  readonly pitchDeg: number;
  /** NaN when the view value is unusable. */
  readonly fovDeg: number;
}

/** NaN, infinities and non-numbers give 1; the rest is clamped to [0, 1]. */
export function sanitiseAlpha(alpha: unknown): number {
  if (typeof alpha !== 'number' || !Number.isFinite(alpha)) return 1;
  return Math.max(0, Math.min(1, alpha));
}

function lerp(a: number, b: number, t: number): number {
  return a * (1 - t) + b * t;
}

/** Wraps a finite angle difference into [-180, 180). */
function wrap180(difference: number): number {
  return ((((difference + 180) % 360) + 360) % 360) - 180;
}

/**
 * Yaw from `from` towards `to` along the shortest arc. At t = 1 the result equals `to` modulo 360.
 * Non-finite angles give the other operand, or 0 when both are unusable.
 */
export function shortestArcDeg(from: number, to: number, t: number): number {
  if (!isFiniteNumber(from) || !isFiniteNumber(to)) {
    if (isFiniteNumber(to)) return to;
    return isFiniteNumber(from) ? from : 0;
  }
  const u = sanitiseAlpha(t);
  return from * (1 - u) + (from + wrap180(to - from)) * u;
}

function blend(a: unknown, b: unknown, t: number): number {
  const first = isFiniteNumber(a) ? a : isFiniteNumber(b) ? b : 0;
  const second = isFiniteNumber(b) ? b : first;
  return lerp(first, second, t);
}

/** Per-axis interpolation. A non-finite component takes the other operand's value, else 0. */
export function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  const u = sanitiseAlpha(t);
  return Object.freeze({
    x: blend(readProp(a, 'x'), readProp(b, 'x'), u),
    y: blend(readProp(a, 'y'), readProp(b, 'y'), u),
    z: blend(readProp(a, 'z'), readProp(b, 'z'), u),
  });
}

/** Unit view direction for yaw and pitch in degrees (the committed player convention). */
export function forwardFromAngles(yawDeg: unknown, pitchDeg: unknown): Vec3 {
  const yaw = degToRad(isFiniteNumber(yawDeg) ? yawDeg : 0);
  const pitch = degToRad(isFiniteNumber(pitchDeg) ? pitchDeg : 0);
  return Object.freeze({
    x: -Math.sin(yaw) * Math.cos(pitch),
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * Math.cos(pitch),
  });
}

/** A frame is usable when it has a player object, a safe-integer tick and a string map id. */
export function isUsableFrame(view: unknown): boolean {
  const tick = readProp(view, 'tick');
  if (typeof tick !== 'number' || !Number.isSafeInteger(tick) || tick < 0) return false;
  if (typeof readProp(view, 'mapId') !== 'string') return false;
  const player = readProp(view, 'player');
  return typeof player === 'object' && player !== null;
}

function readPose(player: unknown): PoseNumbers | null {
  const eye = readProp(player, 'eye');
  const x = readProp(eye, 'x');
  const y = readProp(eye, 'y');
  const z = readProp(eye, 'z');
  const yawDeg = readProp(player, 'yawDeg');
  const pitchDeg = readProp(player, 'pitchDeg');
  const fovDeg = readProp(player, 'fovDeg');
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) return null;
  if (!isFiniteNumber(yawDeg) || !isFiniteNumber(pitchDeg)) return null;
  return { x, y, z, yawDeg, pitchDeg, fovDeg: isFiniteNumber(fovDeg) ? fovDeg : Number.NaN };
}

function isTeleport(prev: unknown, curr: unknown, from: PoseNumbers, to: PoseNumbers): boolean {
  const prevTick = readProp(prev, 'tick');
  const currTick = readProp(curr, 'tick');
  if (typeof prevTick !== 'number' || typeof currTick !== 'number' || prevTick > currTick) return true;
  if (readProp(prev, 'mapId') !== readProp(curr, 'mapId')) return true;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  return !(Math.sqrt(dx * dx + dz * dz) <= RENDERER_CONFIG.TELEPORT_SNAP_M);
}

/**
 * The pose for one frame. `curr` must be a usable frame (see isUsableFrame). Returns null when a
 * number of the current pose is not finite; the caller keeps its last good pose. An unusable
 * `prev` is replaced by `curr`. The pose is snapped to `curr` when the tick goes backwards, the
 * map id differs or the horizontal eye distance exceeds TELEPORT_SNAP_M. `baseFovDeg`, `aspect`
 * and `far` come from the caller and are already finite.
 */
export function computeCameraPose(
  prev: unknown,
  curr: unknown,
  alpha: unknown,
  baseFovDeg: number,
  aspect: number,
  far: number,
): CameraPose | null {
  const to = readPose(readProp(curr, 'player'));
  if (to === null) return null;
  const before = isUsableFrame(prev) ? readPose(readProp(prev, 'player')) : null;
  const snap = before === null || isTeleport(prev, curr, before, to);
  const from = snap || before === null ? to : before;
  const t = snap ? 1 : sanitiseAlpha(alpha);
  const fovOk = to.fovDeg >= RENDERER_CONFIG.FOV_MIN_DEG && to.fovDeg <= RENDERER_CONFIG.FOV_MAX_DEG;
  const fovDeg = fovOk ? to.fovDeg : baseFovDeg;
  return Object.freeze({
    eye: Object.freeze({ x: lerp(from.x, to.x, t), y: lerp(from.y, to.y, t), z: lerp(from.z, to.z, t) }),
    yawDeg: shortestArcDeg(from.yawDeg, to.yawDeg, t),
    pitchDeg: Math.max(
      -RENDERER_CONFIG.PITCH_LIMIT_DEG,
      Math.min(RENDERER_CONFIG.PITCH_LIMIT_DEG, lerp(from.pitchDeg, to.pitchDeg, t)),
    ),
    fovDeg,
    near: solveNear(fovDeg, aspect),
    far,
    aspect,
  });
}
