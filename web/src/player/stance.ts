// Stance: the capsule height state and the stand-up clearance rule (rules BR-PL-10 to BR-PL-15;
// decisions D-PL-6, D-PL-7; SD-PL-10).
//
// The capsule height H is state in [1.2, 1.8] and moves by 0.6 / 9 m per tick, so the 0.15 s
// transition takes nine ticks. The eye is always H - 0.15 (1.65 standing, 1.05 crouched), which
// keeps the eye on the capsule axis and never above the capsule top. Crouching lowers H with no
// check. Standing up raises H only while the full standing capsule is clear at the current feet
// position; otherwise H is held. A value within 1e-9 of an end snaps to it, so the end states are
// exact and H never leaves its range.

import { capsule } from '../sim-core/index';
import type { Vec3 } from '../sim-core/index';
import { isCapsuleClear } from '../world-collision/index';
import type { CollisionWorld } from '../world-collision/index';
import { PLAYER_CONFIG } from './player-config';

const STAND = PLAYER_CONFIG.STAND_HEIGHT;
const CROUCH = PLAYER_CONFIG.CROUCH_HEIGHT;
const STANCE_STEP_M = (STAND - CROUCH) / PLAYER_CONFIG.STANCE_TICKS;

function snapHeight(h: number): number {
  if (Math.abs(h - STAND) <= PLAYER_CONFIG.SNAP_EPS) return STAND;
  if (Math.abs(h - CROUCH) <= PLAYER_CONFIG.SNAP_EPS) return CROUCH;
  return h;
}

/**
 * The capsule height after one tick. The clearance test runs at most once, and only while crouch
 * is released and H is below the standing height (BR-PL-15). A port exception from
 * isCapsuleClear propagates.
 */
export function stepStance(
  h: number,
  crouchHeld: boolean,
  world: CollisionWorld,
  pos: Vec3,
): number {
  if (crouchHeld) return snapHeight(Math.max(CROUCH, h - STANCE_STEP_M));
  if (h >= STAND) return h;
  if (!isCapsuleClear(world, pos, capsule(PLAYER_CONFIG.RADIUS, STAND))) return h;
  return snapHeight(Math.min(STAND, h + STANCE_STEP_M));
}
