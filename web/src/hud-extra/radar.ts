// Radar model (business-logic-model-hud-extra 4.2; amendments AM-NFR-HX-1, AM-NFR-HX-2,
// AM-NFR-HX-6, AM-SDD-HX-1; HX-D4, HX-D5, HX-D12; gates GT-HX-1 to GT-HX-3).
//
// A player-relative, heading-up radar: the top is the way the player faces. It shows every living
// bot within RADAR_RANGE_M horizontally and applies no line-of-sight filter (OI-HX-1). A blip
// carries an id and a position only; `state`, `health` and `facing` of a bot are never read
// (SEC-HX-10). Coordinates are x = right / R and y = -forward / R, so a point at the range lies on
// the unit circle within UNIT_TOLERANCE; nothing is clamped. Nothing here throws.

import { HUD_EXTRA_CONFIG } from './hud-extra-config';
import { isFiniteValue, isIdValue, readAt, readField, readLength, saturatingAdd } from './event-read';
import { offsetInFrame, readPlayerFrame } from './player-frame';

export interface RadarBlip {
  readonly id: string;
  /** Right is positive, within [-1 - UNIT_TOLERANCE, 1 + UNIT_TOLERANCE]. */
  readonly x: number;
  /** Down is positive (forward is up), within the same interval. */
  readonly y: number;
}

export interface RadarModel {
  readonly visible: boolean;
  readonly rangeM: number;
  readonly blips: readonly RadarBlip[];
  /** Bots that were skipped as malformed, duplicated or beyond the cap. Per call, not kept. */
  readonly ignored: number;
}

/** Returned by reference for every non-Combat phase and every unusable view (PD-HXD-2). */
export const HIDDEN_RADAR: RadarModel = Object.freeze({
  visible: false,
  rangeM: HUD_EXTRA_CONFIG.RADAR_RANGE_M,
  blips: Object.freeze([]),
  ignored: 0,
});

export function selectRadarModel(view: unknown): RadarModel {
  const frame = readPlayerFrame(view);
  if (frame === null || !frame.combat) return HIDDEN_RADAR;
  const bots = readField(view, 'bots');
  const length = readLength(bots);
  const count = length < 0 ? 0 : Math.min(length, HUD_EXTRA_CONFIG.MAX_RADAR_BOTS);
  let ignored = length > count ? length - count : 0;
  const range = HUD_EXTRA_CONFIG.RADAR_RANGE_M;
  const blips: RadarBlip[] = [];
  for (let i = 0; i < count; i += 1) {
    const bot = readAt(bots, i);
    const id = readField(bot, 'id');
    const alive = readField(bot, 'alive');
    const pos = readField(bot, 'pos');
    const x = readField(pos, 'x');
    const z = readField(pos, 'z');
    if (!isIdValue(id) || !isFiniteValue(x) || !isFiniteValue(z)) {
      ignored = saturatingAdd(ignored, 1);
      continue;
    }
    if (alive !== true) continue;
    const offset = offsetInFrame(frame, x, z);
    if (offset === null) {
      ignored = saturatingAdd(ignored, 1);
      continue;
    }
    if (!(offset.d2 <= range * range)) continue;
    let repeated = false;
    for (let j = 0; j < blips.length; j += 1) {
      const earlier = blips[j];
      if (earlier !== undefined && earlier.id === id) repeated = true;
    }
    if (repeated) {
      ignored = saturatingAdd(ignored, 1);
      continue;
    }
    blips.push(Object.freeze({ id, x: offset.right / range + 0, y: -offset.forward / range + 0 }));
  }
  return Object.freeze({
    visible: true,
    rangeM: range,
    blips: Object.freeze(blips),
    ignored,
  });
}
