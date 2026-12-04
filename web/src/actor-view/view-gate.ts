// The read gates of the unit (security-design-actor-view gates GT-AV-1 to GT-AV-9, AM-SDD-AV-6;
// business-logic-model-actor-view sections 5.2 and 5.3; requirements SEC-AV-02, SEC-AV-03).
//
// Every value that comes from a caller (a GameView, a bot, a player, an event batch, a quality
// profile, a scene host) is read here, once per field and call, through readProp, and judged by
// an accept form (a comparison that holds for the good values, so NaN fails closed). The results
// are copied into preallocated snapshot records and private event records. No later file calls
// readProp or readAt (ST-AV-18), so the cost of a hostile input is paid once and bounded, and a
// getter that answers differently on a second read changes nothing.
//
// The bot snapshot reads only id, pos, facing, state and alive; bot health is never read. The
// player snapshot reads only the fields of BR-AV-30 to BR-AV-37. Events are read by their closed
// set of fields; origin and dir are never read.
//
// This file is the only one with type predicates (ST-AV-15).

import { ACTOR_CONFIG, clamp, lengthOf, readAt, readProp } from './actor-config';

export const PHASE_COUNTDOWN = 0;
export const PHASE_AWAITING_LOCK = 1;
export const PHASE_COMBAT = 2;
export const PHASE_ENDED = 3;

export const REJECT_NONE = 0;
export const REJECT_NOT_OBJECT = 1;
export const REJECT_BAD_TICK = 2;
export const REJECT_BAD_PHASE = 3;
export const REJECT_BAD_PLAYER = 4;
export const REJECT_BAD_BOTS = 5;
export const REJECT_MAP_MISMATCH = 6;

export const EV_UNUSED = 0;
export const EV_SHOT_FIRED = 1;
export const EV_SHOT_HIT = 2;
export const EV_SHOT_IMPACT = 3;
export const EV_ENTITY_KILLED = 4;
export const EV_WEAPON = 5;
export const EV_BAD_IMPACT = 6;

export const WEAPON_EMPTY = 4;
export const WEAPON_PHASE_READY = 0;
export const WEAPON_PHASE_DRAWING = 1;
export const WEAPON_PHASE_RELOADING = 2;

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isTick(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= ACTOR_CONFIG.MAX_TICK
  );
}

function isShotId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isId(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length >= 1 && value.length <= ACTOR_CONFIG.MAX_ID_UNITS
  );
}

function isCoordinate(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    value >= -ACTOR_CONFIG.MAX_COORD_M &&
    value <= ACTOR_CONFIG.MAX_COORD_M
  );
}

function isAngle(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    value >= -ACTOR_CONFIG.MAX_ANGLE_DEG &&
    value <= ACTOR_CONFIG.MAX_ANGLE_DEG
  );
}

export class Vec {
  x = 0;
  y = 0;
  z = 0;
}

/** Reads x, y and z of a vector-like once each. Writes `out` only when all three are usable. */
function readVecInto(source: unknown, out: Vec): boolean {
  const x = readProp(source, 'x');
  const y = readProp(source, 'y');
  const z = readProp(source, 'z');
  if (!isCoordinate(x) || !isCoordinate(y) || !isCoordinate(z)) return false;
  out.x = x;
  out.y = y;
  out.z = z;
  return true;
}

export function phaseCode(value: unknown): number {
  switch (value) {
    case 'Countdown':
      return PHASE_COUNTDOWN;
    case 'AwaitingLock':
      return PHASE_AWAITING_LOCK;
    case 'Combat':
      return PHASE_COMBAT;
    case 'Ended':
      return PHASE_ENDED;
    default:
      return -1;
  }
}

/** The weapon model index of a weapon id, or -1 for anything but the three real ids. */
export function weaponCodeOf(value: unknown): number {
  switch (value) {
    case 'assault-rifle':
      return 0;
    case 'pistol':
      return 1;
    case 'sniper':
      return 2;
    default:
      return -1;
  }
}

function weaponPhaseCode(value: unknown): number {
  switch (value) {
    case 'ready':
      return WEAPON_PHASE_READY;
    case 'drawing':
      return WEAPON_PHASE_DRAWING;
    case 'reloading':
      return WEAPON_PHASE_RELOADING;
    default:
      return -1;
  }
}

function weaponEventCode(value: unknown): number {
  switch (value) {
    case 'reload-start':
      return 1;
    case 'reload-end':
      return 2;
    case 'switch':
      return 3;
    case 'empty':
      return WEAPON_EMPTY;
    default:
      return 0;
  }
}

export class BotSnap {
  /** Position usable: the rig is drawn. */
  usable = false;
  alive = false;
  engage = false;
  /** Facing finite with a horizontal length above the threshold. */
  facingOk = false;
  /** Empty string when the id is unusable. */
  id = '';
  readonly pos = new Vec();
  readonly facing = new Vec();
}

export class PlayerSnap {
  /** Every pose field is usable; the view model is drawn only then. */
  usable = false;
  cameraOk = false;
  id = '';
  alive = false;
  scoped = false;
  grounded = false;
  slot = 1;
  yawDeg = 0;
  pitchDeg = 0;
  readonly eye = new Vec();
  readonly velocity = new Vec();
  readonly weaponCode: number[] = [0, 0, 0];
  readonly weaponPhase: number[] = [0, 0, 0];
}

export class ViewSnapshot {
  ok = false;
  tick = 0;
  phase = PHASE_COMBAT;
  /** The reported roster length (it may be huge); only `count` entries are read. */
  reported = 0;
  count = 0;
  readonly player = new PlayerSnap();
  readonly bots: BotSnap[] = [];

  constructor() {
    for (let k = 0; k < ACTOR_CONFIG.MAX_BOTS; k += 1) this.bots.push(new BotSnap());
  }
}

function readBot(source: unknown, out: BotSnap): void {
  const id = readProp(source, 'id');
  const state = readProp(source, 'state');
  const alive = readProp(source, 'alive');
  out.id = isId(id) ? id : '';
  out.alive = alive === true;
  out.engage = state === 'Engage';
  const posOk = readVecInto(readProp(source, 'pos'), out.pos);
  out.usable = posOk;
  const facingOk = readVecInto(readProp(source, 'facing'), out.facing);
  out.facingOk =
    facingOk &&
    out.facing.x * out.facing.x + out.facing.z * out.facing.z > ACTOR_CONFIG.FACING_EPS_SQ;
}

function readPlayer(source: unknown, out: PlayerSnap): void {
  const id = readProp(source, 'id');
  const alive = readProp(source, 'alive');
  const scoped = readProp(source, 'scoped');
  const grounded = readProp(source, 'grounded');
  const slot = readProp(source, 'activeSlot');
  const yaw = readProp(source, 'yawDeg');
  const pitch = readProp(source, 'pitchDeg');
  out.id = isId(id) ? id : '';
  const flagsOk =
    typeof alive === 'boolean' && typeof scoped === 'boolean' && typeof grounded === 'boolean';
  const slotOk = slot === 1 || slot === 2 || slot === 3;
  out.cameraOk = isAngle(yaw) && isAngle(pitch);
  if (out.cameraOk && isFiniteNumber(yaw) && isFiniteNumber(pitch)) {
    out.yawDeg = yaw;
    out.pitchDeg = pitch;
  }
  const eyeOk = readVecInto(readProp(source, 'eye'), out.eye);
  const velocityOk = readVecInto(readProp(source, 'velocity'), out.velocity);
  const weapons = readProp(source, 'weapons');
  let weaponsOk = true;
  for (let i = 0; i < 3; i += 1) {
    const w = readAt(weapons, i);
    const code = weaponCodeOf(readProp(w, 'id'));
    const phase = weaponPhaseCode(readProp(w, 'phase'));
    out.weaponCode[i] = code;
    out.weaponPhase[i] = phase;
    if (code < 0 || phase < 0) weaponsOk = false;
  }
  out.alive = alive === true;
  out.scoped = scoped === true;
  out.grounded = grounded === true;
  if (slot === 1 || slot === 2 || slot === 3) out.slot = slot;
  out.usable = flagsOk && slotOk && out.cameraOk && eyeOk && velocityOk && weaponsOk;
}

/**
 * Copies one GameView into `into`. Returns REJECT_NONE or the closed reject code of GT-AV-3; on a
 * reject `into.ok` is false and the caller skips the frame. A bad bot is hidden, never fatal; a
 * bad player turns the view model off (`player.usable` false), never skips the frame.
 */
export function snapshotView(source: unknown, into: ViewSnapshot, mapId: string): number {
  into.ok = false;
  if (typeof source !== 'object' || source === null) return REJECT_NOT_OBJECT;
  const tick = readProp(source, 'tick');
  if (!isTick(tick)) return REJECT_BAD_TICK;
  const phase = phaseCode(readProp(source, 'phase'));
  if (phase < 0) return REJECT_BAD_PHASE;
  if (readProp(source, 'mapId') !== mapId) return REJECT_MAP_MISMATCH;
  const player = readProp(source, 'player');
  if (typeof player !== 'object' || player === null) return REJECT_BAD_PLAYER;
  const bots = readProp(source, 'bots');
  const length = lengthOf(bots);
  if (length < 0) return REJECT_BAD_BOTS;
  into.tick = tick;
  into.phase = phase;
  into.reported = length;
  readPlayer(player, into.player);
  const count = Math.min(length, ACTOR_CONFIG.MAX_BOTS);
  into.count = count;
  for (let k = 0; k < ACTOR_CONFIG.MAX_BOTS; k += 1) {
    const slot = into.bots[k];
    if (slot === undefined) continue;
    if (k < count) {
      readBot(readAt(bots, k), slot);
    } else {
      slot.usable = false;
      slot.alive = false;
      slot.id = '';
    }
  }
  into.ok = true;
  return REJECT_NONE;
}

/** A private event record. Never leaves the unit and is never frozen (AM-SDD-AV-8). */
export interface PendingEvent {
  readonly kind: number;
  readonly tick: number;
  readonly shotId: number;
  /** shooterId, targetId or entityId; empty for the unused and bad records. */
  readonly id: string;
  /** Weapon model index; unknown ids give the rifle table (0). */
  readonly weapon: number;
  readonly head: boolean;
  /** WeaponEvent kind code; WEAPON_EMPTY is the dry fire. */
  readonly wkind: number;
  readonly px: number;
  readonly py: number;
  readonly pz: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
}

function record(
  kind: number,
  tick: number,
  shotId: number,
  id: string,
  weapon: number,
  head: boolean,
  wkind: number,
): PendingEvent {
  return { kind, tick, shotId, id, weapon, head, wkind, px: 0, py: 0, pz: 0, nx: 0, ny: 0, nz: 0 };
}

/** Frozen markers returned for the two records that carry no data (literals: no work at import). */
export const UNUSED_EVENT: PendingEvent = Object.freeze({
  kind: EV_UNUSED,
  tick: 0,
  shotId: 0,
  id: '',
  weapon: 0,
  head: false,
  wkind: 0,
  px: 0,
  py: 0,
  pz: 0,
  nx: 0,
  ny: 0,
  nz: 0,
});
export const BAD_IMPACT_EVENT: PendingEvent = Object.freeze({
  kind: EV_BAD_IMPACT,
  tick: 0,
  shotId: 0,
  id: '',
  weapon: 0,
  head: false,
  wkind: 0,
  px: 0,
  py: 0,
  pz: 0,
  nx: 0,
  ny: 0,
  nz: 0,
});

function gateImpact(source: unknown, tick: number, shotId: number): PendingEvent | null {
  const p = new Vec();
  const n = new Vec();
  const pointOk = readVecInto(readProp(source, 'point'), p);
  const normalOk = readVecInto(readProp(source, 'normal'), n);
  if (!pointOk) return null;
  if (!normalOk) return BAD_IMPACT_EVENT;
  const lenSq = n.x * n.x + n.y * n.y + n.z * n.z;
  const lo = ACTOR_CONFIG.NORMAL_LEN_MIN * ACTOR_CONFIG.NORMAL_LEN_MIN;
  const hi = ACTOR_CONFIG.NORMAL_LEN_MAX * ACTOR_CONFIG.NORMAL_LEN_MAX;
  if (!(lenSq >= lo && lenSq <= hi)) return BAD_IMPACT_EVENT;
  return {
    kind: EV_SHOT_IMPACT,
    tick,
    shotId,
    id: '',
    weapon: 0,
    head: false,
    wkind: 0,
    px: p.x,
    py: p.y,
    pz: p.z,
    nx: n.x,
    ny: n.y,
    nz: n.z,
  };
}

/**
 * Gate of one event (GT-AV-8). Returns a private record, UNUSED_EVENT for the five known types the
 * unit does not draw (not counted), BAD_IMPACT_EVENT for a ShotImpact whose point or normal is
 * unusable, or null for anything else that is malformed (counted by the caller).
 */
export function gateEvent(source: unknown): PendingEvent | null {
  const type = readProp(source, 'type');
  switch (type) {
    case 'NoiseEmitted':
    case 'Footstep':
    case 'BotStateChanged':
    case 'RoundPhaseChanged':
    case 'RoundEnded':
      return UNUSED_EVENT;
    case 'ShotFired': {
      const tick = readProp(source, 'tick');
      const shotId = readProp(source, 'shotId');
      const shooter = readProp(source, 'shooterId');
      const weapon = Math.max(0, weaponCodeOf(readProp(source, 'weaponId')));
      if (!isTick(tick) || !isShotId(shotId) || !isId(shooter)) return null;
      return record(EV_SHOT_FIRED, tick, shotId, shooter, weapon, false, 0);
    }
    case 'ShotHit': {
      const tick = readProp(source, 'tick');
      const shotId = readProp(source, 'shotId');
      const target = readProp(source, 'targetId');
      const zone = readProp(source, 'zone');
      if (!isTick(tick) || !isShotId(shotId) || !isId(target) || typeof zone !== 'string') {
        return null;
      }
      return record(EV_SHOT_HIT, tick, shotId, target, 0, zone === 'head', 0);
    }
    case 'ShotImpact': {
      const tick = readProp(source, 'tick');
      const shotId = readProp(source, 'shotId');
      if (!isTick(tick) || !isShotId(shotId)) return null;
      return gateImpact(source, tick, shotId);
    }
    case 'EntityKilled': {
      const tick = readProp(source, 'tick');
      const target = readProp(source, 'targetId');
      if (!isTick(tick) || !isId(target)) return null;
      return record(EV_ENTITY_KILLED, tick, 0, target, 0, false, 0);
    }
    case 'WeaponEvent': {
      const tick = readProp(source, 'tick');
      const entity = readProp(source, 'entityId');
      const kind = readProp(source, 'kind');
      if (!isTick(tick) || !isId(entity) || typeof kind !== 'string') return null;
      return record(EV_WEAPON, tick, 0, entity, 0, false, weaponEventCode(kind));
    }
    default:
      return null;
  }
}

/** Length of an event batch: a non-negative integer, else -1 (GT-AV-7). */
export function batchLength(batch: unknown): number {
  return lengthOf(batch);
}

/** The gated event at one index of a batch. */
export function readBatchEvent(batch: unknown, index: number): PendingEvent | null {
  return gateEvent(readAt(batch, index));
}

export interface QualityValues {
  density: number;
  advanced: boolean;
}

/** GT-AV-2: a non-finite density counts as 1, a finite one is clamped to [0, 1]; only `true` enables. */
export function readQuality(source: unknown, out: QualityValues): void {
  const density = readProp(source, 'effectDensity');
  const advanced = readProp(source, 'advancedEffects');
  out.density = isFiniteNumber(density) ? clamp(density, 0, 1) : 1;
  out.advanced = advanced === true;
}

/** Reduced motion is on only for the value `true`. */
export function isTrue(value: unknown): boolean {
  return value === true;
}

export function readReducedOption(options: unknown): boolean {
  return readProp(options, 'reducedMotion') === true;
}

function isGroupLike(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof readProp(value, 'add') === 'function' &&
    typeof readProp(value, 'remove') === 'function'
  );
}

/** GT-AV-1: the host has a scene and three anchors whose add and remove are functions. */
export function gateHost(host: unknown): boolean {
  const anchors = readProp(host, 'anchors');
  return (
    isGroupLike(readProp(host, 'scene')) &&
    isGroupLike(readProp(anchors, 'actors')) &&
    isGroupLike(readProp(anchors, 'effects')) &&
    isGroupLike(readProp(anchors, 'viewModel'))
  );
}

/** The map id of the assets, or the empty string when it is not usable. */
export function readMapId(assets: unknown): string {
  const id = readProp(assets, 'mapId');
  return isId(id) ? id : '';
}
