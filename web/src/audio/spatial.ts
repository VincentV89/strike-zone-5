// Spatial placement (BR-AU-SPA-01 to 09, requirement SD-AU-5, amendment AM-SDD-AU-15).
//
// The only file with trig. Pan is the dot product of the unit horizontal direction to the source
// with the listener's right vector (cos yaw, 0, -sin yaw) of the player convention. Distance is
// tested by component before any square root, in accept form so NaN fails closed. Attenuation is
// clamped to 0 at 60 m BEFORE it is squared, because the squared curve rises again beyond 60 m.

import { degToRad } from '../sim-core/index';
import { AUDIO_CONFIG, isFiniteNumber, readProp, readVec3 } from './audio-config';
import type { ListenerPose, Placement, Vec3Like } from './audio-types';

const SILENT: Placement = Object.freeze({ pan: 0, gain: 0 });

/** The listener from view.player (eye, yawDeg), or null when either is missing or not finite. */
export function listenerFrom(view: unknown): ListenerPose | null {
  const player = readProp(view, 'player');
  const pos = readVec3(readProp(player, 'eye'));
  const yawDeg = readProp(player, 'yawDeg');
  if (pos === null || !isFiniteNumber(yawDeg)) return null;
  return Object.freeze({ pos, yawDeg });
}

/** Distance gain: 1 up to 2 m, 0 from 60 m, squared linear between. Non-finite gives 0. */
export function attenuationAt(distance: number): number {
  if (!(distance < AUDIO_CONFIG.MAX_DISTANCE_M)) return 0;
  if (distance <= AUDIO_CONFIG.REF_DISTANCE_M) return 1;
  const t = 1 - (distance - AUDIO_CONFIG.REF_DISTANCE_M) / 58;
  return t * t;
}

/** Stereo pan in [-1, 1], never NaN and never -0. */
export function panFor(listener: ListenerPose, dx: number, dz: number): number {
  const h = Math.sqrt(dx * dx + dz * dz);
  if (!(h >= AUDIO_CONFIG.PAN_DEADZONE_M)) return 0;
  const yaw = degToRad(listener.yawDeg);
  const raw = (dx / h) * Math.cos(yaw) + (dz / h) * -Math.sin(yaw);
  if (!Number.isFinite(raw)) return 0;
  return Math.max(-1, Math.min(1, raw)) + 0;
}

/** Pan and gain of a world cue. Gain 0 means: drop the cue (inaudible). */
export function placeCue(listener: ListenerPose, source: Vec3Like): Placement {
  const dx = source.x - listener.pos.x;
  const dy = source.y - listener.pos.y;
  const dz = source.z - listener.pos.z;
  const limit = AUDIO_CONFIG.MAX_DISTANCE_M;
  if (!(Math.abs(dx) < limit && Math.abs(dy) < limit && Math.abs(dz) < limit)) return SILENT;
  const gain = attenuationAt(Math.sqrt(dx * dx + dy * dy + dz * dz));
  if (!(gain >= AUDIO_CONFIG.MIN_AUDIBLE_GAIN)) return SILENT;
  return Object.freeze({ pan: panFor(listener, dx, dz), gain });
}
