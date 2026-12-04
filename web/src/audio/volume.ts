// Volume rules (BR-AU-VOL-01 to 05, requirement SEC-AU-07, gate GT-AU-6).
//
// Output gain is the plain product master x sfx x cue gain x layer gain. master and sfx are node
// gains held by the port, so a change reaches voices that already play. The initial values come
// from session-config, read inside a function (rule ST-AU-19), never at import. The clamp range
// is VOLUME_MIN to VOLUME_MAX; a test compares it with SETTINGS_SCHEMA.

import { DEFAULT_SETTINGS } from '../settings/index';
import { AUDIO_CONFIG, isFiniteNumber } from './audio-config';
import type { Volumes } from './audio-types';

/**
 * The new value of one volume. An argument that is not a finite number leaves the current value.
 * The result is clamped to the schema range and is never -0.
 */
export function normalizeVolume(current: number, arg: unknown): number {
  if (!isFiniteNumber(arg)) return current;
  return Math.max(AUDIO_CONFIG.VOLUME_MIN, Math.min(AUDIO_CONFIG.VOLUME_MAX, arg)) + 0;
}

/** Initial volumes: the session-config defaults, judged by the same rule as any later value. */
export function initialVolumes(): Volumes {
  return Object.freeze({
    master: normalizeVolume(0, DEFAULT_SETTINGS.masterVolume),
    sfx: normalizeVolume(0, DEFAULT_SETTINGS.sfxVolume),
  });
}

/** Plain product of the four gains. Exactly 0 when master is 0. */
export function outputGain(
  master: number,
  sfx: number,
  cueGain: number,
  layerGain: number,
): number {
  return master * sfx * cueGain * layerGain;
}
