// Damage direction indicators and the number text that goes into SVG attributes
// (business-logic-model-hud-extra 4.4; amendments AM-NFR-HX-3, AM-NFR-HX-5, AM-NFR-HX-7,
// AM-NFR-HX-8, AM-SDD-HX-1, AM-SDD-HX-4, AM-SDD-HX-5, AM-SDD-HX-9, AM-SDD-HX-10; decisions HX-D9,
// HX-D10; gates GT-HX-1, GT-HX-2, GT-HX-4, GT-HX-5, GT-HX-6, GT-HX-8).
//
// ShotHit has no shooter id, so a hit on the player is joined to the ShotFired with the same
// shotId in the SAME batch (one pass over the batch, each event read once, AM-NFR-HX-8). The
// indicator stores the shooter's world x and z, so its bearing is recomputed against the current
// view and follows the player's turning. A hit that cannot be attributed makes no indicator and
// adds to a saturating `unattributed` counter; the unit never guesses a direction (HX-D10).
// One indicator per attacker: a burst refreshes it. At most MAX_INDICATORS at once.
//
// Time is the tick of the view. The reducer rebuilds the state it receives into fresh frozen
// copies and never mutates an argument. Nothing here throws.
//
// This file is the only one that holds toFixed and Math.round (the three formatters) and keeps the
// merge in the order of AM-SDD-HX-4: build the list without the incoming key, append the incoming
// indicator, and only then drop the oldest entries above the cap.

import { HUD_EXTRA_CONFIG } from './hud-extra-config';
import {
  isFiniteValue,
  isIdValue,
  isTickValue,
  readAt,
  readField,
  readLength,
  saturatingAdd,
} from './event-read';
import { bearingDegrees, offsetInFrame, readPlayerFrame } from './player-frame';
import type { PlayerFrame } from './player-frame';

export interface DamageIndicator {
  /** The attacker id. */
  readonly key: string;
  readonly tick: number;
  readonly sourceX: number;
  readonly sourceZ: number;
  /** Degrees in (-180, 180]: 0 ahead, 90 right, 180 behind. */
  readonly bearingDeg: number;
}

export interface IndicatorState {
  readonly active: readonly DamageIndicator[];
  readonly lastTick: number;
  /** Hits that could not be attributed to a shooter. Saturating. */
  readonly unattributed: number;
  /** Events beyond the per-call cap. Saturating. */
  readonly droppedEvents: number;
}

export interface IndicatorView {
  readonly key: string;
  readonly bearingDeg: number;
  /** In (0, 1]. */
  readonly opacity: number;
}

interface IndicatorSnapshot {
  readonly active: DamageIndicator[];
  readonly lastTick: number;
  readonly unattributed: number;
  readonly dropped: number;
}

const EMPTY_INDICATORS: readonly DamageIndicator[] = Object.freeze([]);
const EMPTY_VIEWS: readonly IndicatorView[] = Object.freeze([]);

// ---- Number text (AM-SDD-HX-5, AM-SDD-HX-10) ----------------------------------------------

/** Cuts trailing zeros after the point and a trailing point, by character codes (no regex). */
function trimZeros(text: string): string {
  let point = -1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 46) {
      point = i;
      break;
    }
  }
  if (point < 0) return text;
  let end = text.length;
  for (let i = text.length - 1; i > point; i -= 1) {
    if (text.charCodeAt(i) !== 48) break;
    end = i;
  }
  return text.substring(0, end === point + 1 ? point : end);
}

/** Clamp, round to `scale` steps, add 0 (no negative zero), print `decimals` places, trim. */
function formatFixed(
  value: unknown,
  min: number,
  max: number,
  scale: number,
  places: number,
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  const clamped = Math.max(min, Math.min(max, value));
  return trimZeros((Math.round(clamped * scale) / scale + 0).toFixed(places));
}

/** Degrees for a transform: clamped to [-180, 180], one decimal, never an exponent or -0. */
export function formatDegrees(value: unknown): string {
  return formatFixed(value, -180, 180, 10, 1);
}

/** Opacity for an attribute: clamped to [0, 1], two decimals. */
export function formatOpacity(value: unknown): string {
  return formatFixed(value, 0, 1, 100, 2);
}

/** A radar coordinate for cx and cy: clamped to [-1.1, 1.1], three decimals. */
export function formatUnit(value: unknown): string {
  return formatFixed(value, -1.1, 1.1, 1000, 3);
}

// ---- State ------------------------------------------------------------------------------------

function emptySnapshot(): IndicatorSnapshot {
  return { active: [], lastTick: 0, unattributed: 0, dropped: 0 };
}

function readIndicator(value: unknown): DamageIndicator | null {
  const key = readField(value, 'key');
  const tick = readField(value, 'tick');
  const sourceX = readField(value, 'sourceX');
  const sourceZ = readField(value, 'sourceZ');
  const bearing = readField(value, 'bearingDeg');
  if (!isIdValue(key) || !isTickValue(tick)) return null;
  if (!isFiniteValue(sourceX) || !isFiniteValue(sourceZ) || !isFiniteValue(bearing)) return null;
  if (!(bearing > -180 && bearing <= 180)) return null;
  return Object.freeze({ key, tick, sourceX, sourceZ, bearingDeg: bearing });
}

/** A whole state rebuilt from guarded reads, or null when any part is out of its domain. */
function readIndicatorState(state: unknown): IndicatorSnapshot | null {
  const lastTick = readField(state, 'lastTick');
  const unattributed = readField(state, 'unattributed');
  const dropped = readField(state, 'droppedEvents');
  const active = readField(state, 'active');
  const count = readLength(active);
  if (!isTickValue(lastTick) || !isTickValue(unattributed) || !isTickValue(dropped)) return null;
  if (count < 0 || count > HUD_EXTRA_CONFIG.MAX_INDICATORS) return null;
  const rebuilt: DamageIndicator[] = [];
  for (let i = 0; i < count; i += 1) {
    const indicator = readIndicator(readAt(active, i));
    if (indicator === null) return null;
    rebuilt.push(indicator);
  }
  return { active: rebuilt, lastTick, unattributed, dropped };
}

function sealState(
  active: readonly DamageIndicator[],
  lastTick: number,
  unattributed: number,
  dropped: number,
): IndicatorState {
  const copy: DamageIndicator[] = [];
  for (let i = 0; i < active.length; i += 1) {
    const indicator = active[i];
    if (indicator === undefined) continue;
    copy.push(indicator);
  }
  return Object.freeze({
    active: copy.length === 0 ? EMPTY_INDICATORS : Object.freeze(copy),
    lastTick,
    unattributed,
    droppedEvents: dropped,
  });
}

export function createIndicatorState(): IndicatorState {
  return sealState([], 0, 0, 0);
}

/** The smallest squared horizontal distance from the player to a shooter that gives a direction. */
function minSourceSquared(): number {
  return HUD_EXTRA_CONFIG.MIN_SOURCE_DISTANCE_M * HUD_EXTRA_CONFIG.MIN_SOURCE_DISTANCE_M;
}

// ---- Extraction (one pass, typed snapshot, then the join) -----------------------------------

interface FiredShot {
  readonly shotId: number;
  readonly shooterId: string;
  readonly x: number;
  readonly z: number;
}

interface PlayerHit {
  readonly tick: number;
  readonly shotId: number;
}

interface Extraction {
  /** One indicator per attacker, in recency order (the newest last). */
  readonly fresh: DamageIndicator[];
  readonly unattributed: number;
  /** The claimed batch length, or -1 when the batch is not an array. */
  readonly length: number;
}

/** Appends `indicator` to a copy of `list` without any entry of the same key (AM-SDD-HX-4). */
function mergeByKey(
  list: readonly DamageIndicator[],
  indicator: DamageIndicator,
): DamageIndicator[] {
  const merged: DamageIndicator[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const earlier = list[i];
    if (earlier !== undefined && earlier.key !== indicator.key) merged.push(earlier);
  }
  merged.push(indicator);
  return merged;
}

function extract(frame: PlayerFrame, events: unknown): Extraction {
  const length = readLength(events);
  const count = length < 0 ? 0 : Math.min(length, HUD_EXTRA_CONFIG.MAX_EVENTS_PER_CALL);
  const fired: FiredShot[] = [];
  const hits: PlayerHit[] = [];
  for (let i = 0; i < count; i += 1) {
    const event = readAt(events, i);
    const type = readField(event, 'type');
    if (type === 'ShotFired') {
      const shotId = readField(event, 'shotId');
      const shooterId = readField(event, 'shooterId');
      const origin = readField(event, 'origin');
      const x = readField(origin, 'x');
      const z = readField(origin, 'z');
      if (!isTickValue(shotId) || !isIdValue(shooterId)) continue;
      if (shooterId === HUD_EXTRA_CONFIG.PLAYER_ID) continue;
      if (!isFiniteValue(x) || !isFiniteValue(z)) continue;
      fired.push({ shotId, shooterId, x, z });
    } else if (type === 'ShotHit') {
      const tick = readField(event, 'tick');
      const shotId = readField(event, 'shotId');
      const targetId = readField(event, 'targetId');
      if (!isTickValue(tick) || !isTickValue(shotId)) continue;
      if (targetId !== HUD_EXTRA_CONFIG.PLAYER_ID) continue;
      hits.push({ tick, shotId });
    }
  }
  const newest = HUD_EXTRA_CONFIG.MAX_FIRED_PER_CALL;
  const firstFired = fired.length > newest ? fired.length - newest : 0;
  const minSquared = minSourceSquared();
  let fresh: DamageIndicator[] = [];
  let unattributed = 0;
  for (let h = 0; h < hits.length; h += 1) {
    const hit = hits[h];
    if (hit === undefined) continue;
    let match: FiredShot | null = null;
    for (let j = fired.length - 1; j >= firstFired; j -= 1) {
      const candidate = fired[j];
      if (candidate !== undefined && candidate.shotId === hit.shotId) {
        match = candidate;
        break;
      }
    }
    const offset = match === null ? null : offsetInFrame(frame, match.x, match.z);
    if (match === null || offset === null || !(offset.d2 >= minSquared)) {
      unattributed = saturatingAdd(unattributed, 1);
      continue;
    }
    const bearing = bearingDegrees(offset.right, offset.forward);
    fresh = mergeByKey(
      fresh,
      Object.freeze({
        key: match.shooterId,
        tick: hit.tick,
        sourceX: match.x,
        sourceZ: match.z,
        bearingDeg: bearing,
      }),
    );
  }
  return { fresh, unattributed, length };
}

/** The oldest-first list cut to its newest `max` entries. */
function newestOf(list: readonly DamageIndicator[], max: number): DamageIndicator[] {
  const out: DamageIndicator[] = [];
  const first = list.length > max ? list.length - max : 0;
  for (let i = first; i < list.length; i += 1) {
    const indicator = list[i];
    if (indicator === undefined) continue;
    out.push(indicator);
  }
  return out;
}

/**
 * The indicators this batch creates, one per attacker, newest last, at most MAX_INDICATORS, with
 * the bearing computed against `view` now. No lifetime or memory: see reduceIndicators.
 */
export function damageIndicators(view: unknown, events: unknown): readonly DamageIndicator[] {
  const frame = readPlayerFrame(view);
  if (frame === null) return EMPTY_INDICATORS;
  const found = extract(frame, events);
  const newest = newestOf(found.fresh, HUD_EXTRA_CONFIG.MAX_INDICATORS);
  return newest.length === 0 ? EMPTY_INDICATORS : Object.freeze(newest);
}

export function reduceIndicators(state: unknown, view: unknown, events: unknown): IndicatorState {
  const frame = readPlayerFrame(view);
  const read = readIndicatorState(state);
  let current = read === null ? emptySnapshot() : read;
  if (frame === null) {
    return sealState(current.active, current.lastTick, current.unattributed, current.dropped);
  }
  if (frame.tick < current.lastTick) current = emptySnapshot();
  const found = extract(frame, events);
  const cap = HUD_EXTRA_CONFIG.MAX_EVENTS_PER_CALL;
  const over = found.length > cap ? found.length - cap : 0;
  const dropped = saturatingAdd(current.dropped, over);
  let active: DamageIndicator[] = current.active;
  for (let i = 0; i < found.fresh.length; i += 1) {
    const indicator = found.fresh[i];
    if (indicator === undefined) continue;
    if (Math.max(0, frame.tick - indicator.tick) >= HUD_EXTRA_CONFIG.INDICATOR_TTL_TICKS) continue;
    active = mergeByKey(active, indicator);
  }
  const live: DamageIndicator[] = [];
  for (let i = 0; i < active.length; i += 1) {
    const indicator = active[i];
    if (indicator === undefined) continue;
    if (Math.max(0, frame.tick - indicator.tick) < HUD_EXTRA_CONFIG.INDICATOR_TTL_TICKS) {
      live.push(indicator);
    }
  }
  const kept = newestOf(live, HUD_EXTRA_CONFIG.MAX_INDICATORS);
  const unattributed = saturatingAdd(current.unattributed, found.unattributed);
  return sealState(kept, frame.tick, unattributed, dropped);
}

/**
 * What the React layer draws: the bearing is recomputed from the stored source against the current
 * frame (the stored bearing when the source is now degenerate), expired entries are omitted, and
 * the opacity fades over the last INDICATOR_FADE_TICKS. Only an exact `false` for `reducedMotion`
 * allows the fade (AM-SDD-HX-9): anything else keeps opacity 1 until removal.
 */
export function projectIndicators(
  state: unknown,
  view: unknown,
  reducedMotion: unknown,
): readonly IndicatorView[] {
  const frame = readPlayerFrame(view);
  if (frame === null || !frame.combat) return EMPTY_VIEWS;
  const read = readIndicatorState(state);
  if (read === null) return EMPTY_VIEWS;
  const ttl = HUD_EXTRA_CONFIG.INDICATOR_TTL_TICKS;
  const fade = HUD_EXTRA_CONFIG.INDICATOR_FADE_TICKS;
  const minSquared = minSourceSquared();
  const fades = reducedMotion === false;
  const views: IndicatorView[] = [];
  for (let i = 0; i < read.active.length; i += 1) {
    const indicator = read.active[i];
    if (indicator === undefined) continue;
    const age = Math.max(0, frame.tick - indicator.tick);
    if (age >= ttl) continue;
    const offset = offsetInFrame(frame, indicator.sourceX, indicator.sourceZ);
    const usable = offset !== null && offset.d2 >= minSquared;
    const bearing = usable ? bearingDegrees(offset.right, offset.forward) : indicator.bearingDeg;
    const opacity = fades && age >= ttl - fade ? (ttl - age) / fade : 1;
    views.push(Object.freeze({ key: indicator.key, bearingDeg: bearing, opacity }));
  }
  return views.length === 0 ? EMPTY_VIEWS : Object.freeze(views);
}
