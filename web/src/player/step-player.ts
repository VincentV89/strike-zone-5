// The tick pipeline of the player: stepPlayer (rules BR-PL-01 to BR-PL-08, BR-PL-51 to BR-PL-56,
// BR-PL-60 to BR-PL-63, BR-PL-80 to BR-PL-87; decisions D-PL-1, D-PL-13 to D-PL-19, D-PL-24;
// SDD-PL-2, 3, 7, 8, 9, 12, 14, 15; amendments AM-PL-1, AM-NFR-PL-1, AM-SDD-PL-1, 5, 6).
//
// One call is one tick of 1/60 s. Order: entry gate, input and settings, weapon switch, scope,
// look, finite-state gate (GT-PL-5), stance, motion, camera, stride, finite-state gate again
// (GT-PL-6), weapon step, recoil, build the events, commit in one block, emit the events. Pose,
// velocity, stance, recoil, stride and base FOV are computed on locals and written only in the
// commit block, which holds assignments of locals and nothing that can throw. The weapon switch is
// the one write before it (combat needs the new active weapon: OB-WC-1). stepWeapon is the last
// call that can throw and is atomic itself, so an exception of nextShotId or of the Rng leaves the
// player as it was (the switch of the same tick aside) and no event is emitted.
//
// Events are built before the commit and emitted after it, as fresh frozen literals. The unit has
// no loop: weapon events are read at the literal indices 0 and 1 (stepWeapon returns at most two,
// OB-SDD-PL-3), and emitIf holds the only call of log.emit. Residuals: a frozen player or a
// throwing event sink leaves a half-applied tick (RR-SDD-PL-1, RR-SDD-PL-2).

import { DT, normalizeSimInput } from '../sim-core/index';
import type { EventLog, Rng, SimEvent, Vec3 } from '../sim-core/index';
import type { Settings } from '../settings/index';
import { activeWeapon, scopeSensitivityScale, stepWeapon, switchWeapon } from '../weapons/index';
import type { ShotRequest } from '../weapons/index';
import type { CollisionWorld } from '../world-collision/index';
import { stepMotion, strideStep } from './motion';
import { directionFromAngles, viewPitch, wrapDeg } from './orientation';
import { PLAYER_CONFIG, fail, readSettings } from './player-config';
import type { MutablePlayer, PlayerState } from './player-state';
import { stepStance } from './stance';

/** Zero or one shot request per tick. */
export interface PlayerStepResult {
  readonly shots: readonly ShotRequest[];
}

type WeaponEventKind = Extract<SimEvent, { type: 'WeaponEvent' }>['kind'];

const EMPTY_STEP: PlayerStepResult = Object.freeze({ shots: Object.freeze([]) });

// The one predicate behind both finite-state gates. Number.isFinite does not coerce, so a string
// or undefined fails too. The message is a literal (SD-PL-15) and holds no value.
function requireFiniteState(
  yawDeg: number,
  pitchDeg: number,
  capsuleHeight: number,
  posX: number,
  posY: number,
  posZ: number,
  velX: number,
  velY: number,
  velZ: number,
  recoilDeg: number,
  strideM: number,
): void {
  const finite =
    Number.isFinite(yawDeg) &&
    Number.isFinite(pitchDeg) &&
    Number.isFinite(capsuleHeight) &&
    Number.isFinite(posX) &&
    Number.isFinite(posY) &&
    Number.isFinite(posZ) &&
    Number.isFinite(velX) &&
    Number.isFinite(velY) &&
    Number.isFinite(velZ) &&
    Number.isFinite(recoilDeg) &&
    Number.isFinite(strideM);
  if (!finite) fail('stepPlayer: computed state is not finite');
}

function clampLook(counts: number): number {
  const limit = PLAYER_CONFIG.LOOK_DELTA_LIMIT;
  return Math.max(-limit, Math.min(limit, counts));
}

/**
 * The recoil offset after one tick: add the kick (only a number from 0 to MAX_RECOIL_DEG counts,
 * anything else is 0), cap at MAX_RECOIL_DEG, then recover and never go below 0. Total.
 */
export function nextRecoil(recoil: number, kickDeg: unknown, recoverDegPerSec: number): number {
  const max = PLAYER_CONFIG.MAX_RECOIL_DEG;
  const kick = typeof kickDeg === 'number' && kickDeg >= 0 && kickDeg <= max ? kickDeg : 0;
  return Math.max(0, Math.min(max, recoil + kick) - recoverDegPerSec * DT);
}

export function weaponEvent(tick: number, kind: WeaponEventKind): SimEvent {
  return Object.freeze({
    type: 'WeaponEvent' as const,
    tick,
    entityId: PLAYER_CONFIG.ENTITY_ID,
    kind,
  });
}

/** A weapon event for one of the four known kinds, else undefined (an unknown kind is dropped). */
export function toWeaponEvent(tick: number, kind: unknown): SimEvent | undefined {
  if (
    kind === 'reload-start' ||
    kind === 'reload-end' ||
    kind === 'switch' ||
    kind === 'empty'
  ) {
    return weaponEvent(tick, kind);
  }
  return undefined;
}

/** The footstep carries a fresh frozen copy of the feet position, never the live object. */
export function footstepEvent(tick: number, pos: Vec3): SimEvent {
  return Object.freeze({
    type: 'Footstep' as const,
    tick,
    entityId: PLAYER_CONFIG.ENTITY_ID,
    pos: Object.freeze({ x: pos.x, y: pos.y, z: pos.z }),
  });
}

function emitIf(log: Pick<EventLog, 'emit'>, e: SimEvent | undefined): void {
  if (e !== undefined) log.emit(e);
}

/**
 * One tick. An unusable tick (not a safe integer at or above 0) or a dead player is inert: no
 * change, no event, the shared empty result. Otherwise it throws only the finite-state message
 * (unreachable for valid input) and the exceptions of its ports (world, rng, nextShotId, log).
 */
export function stepPlayer(
  p: PlayerState,
  input: unknown,
  world: CollisionWorld,
  settings: Settings,
  rng: Rng,
  nextShotId: () => number,
  log: Pick<EventLog, 'emit'>,
  tick: number,
): PlayerStepResult {
  if (!(Number.isSafeInteger(tick) && tick >= 0 && p.alive === true)) return EMPTY_STEP;
  const inp = normalizeSimInput(input);
  const cfg = readSettings(settings);

  const switched = inp.selectSlot !== 0 && switchWeapon(p.loadout, inp.selectSlot);
  const w = activeWeapon(p.loadout);
  const busy = w.phase === 'drawing' && w.phaseTicks > 0;
  const wantsScope = inp.scopeHeld && w.spec.scopeFovDeg !== null && !busy;

  const scale = scopeSensitivityScale(wantsScope, cfg.fovDeg);
  const k = cfg.sensitivity * PLAYER_CONFIG.LOOK_DEG_PER_COUNT * scale;
  const yawNext = wrapDeg(p.yawDeg - clampLook(inp.lookDeltaX) * k);
  const limit = PLAYER_CONFIG.PITCH_LIMIT_DEG;
  const pitchNext = Math.max(-limit, Math.min(limit, p.pitchDeg - clampLook(inp.lookDeltaY) * k));

  requireFiniteState(
    yawNext,
    pitchNext,
    p.capsuleHeight,
    p.pos.x,
    p.pos.y,
    p.pos.z,
    p.vel.x,
    p.vel.y,
    p.vel.z,
    p.recoilDeg,
    p.strideM,
  );

  const hNext = stepStance(p.capsuleHeight, inp.crouchHeld, world, p.pos);
  const mv = stepMotion(p, inp, { capsuleHeight: hNext, yawDeg: yawNext, wantsScope }, world);
  const eye = { x: mv.pos.x, y: mv.pos.y + hNext - PLAYER_CONFIG.EYE_BELOW_TOP, z: mv.pos.z };
  const dir = directionFromAngles(yawNext, viewPitch(pitchNext, p.recoilDeg));
  const stride = strideStep(p.pos, mv.pos, mv.grounded, hNext, p.strideM);

  requireFiniteState(
    yawNext,
    pitchNext,
    hNext,
    mv.pos.x,
    mv.pos.y,
    mv.pos.z,
    mv.vel.x,
    mv.vel.y,
    mv.vel.z,
    p.recoilDeg,
    stride.value,
  );

  const step = stepWeapon(
    w,
    {
      triggerHeld: inp.fireHeld,
      triggerPressed: inp.firePressed,
      reload: inp.reloadPressed,
      scope: wantsScope,
      aimOrigin: eye,
      aimDir: dir,
    },
    rng,
    nextShotId,
  );
  const recoilNext = nextRecoil(p.recoilDeg, step.recoilKickDeg, w.spec.recoilRecoverDegPerSec);

  const e0 = switched ? weaponEvent(tick, 'switch') : undefined;
  const e1 = toWeaponEvent(tick, step.events[0]);
  const e2 = toWeaponEvent(tick, step.events[1]);
  const e3 = stride.footstep ? footstepEvent(tick, mv.pos) : undefined;

  const m: MutablePlayer = p;
  // commit begin
  m.yawDeg = yawNext;
  m.pitchDeg = pitchNext;
  m.capsuleHeight = hNext;
  m.pos = mv.pos;
  m.vel = mv.vel;
  m.grounded = mv.grounded;
  m.recoilDeg = recoilNext;
  m.strideM = stride.value;
  m.baseFovDeg = cfg.fovDeg;
  // commit end

  emitIf(log, e0);
  emitIf(log, e1);
  emitIf(log, e2);
  emitIf(log, e3);
  return Object.freeze({ shots: step.shots });
}
