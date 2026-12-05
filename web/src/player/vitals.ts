// Vitals and the hit volumes of the damage port (rules BR-PL-72 to BR-PL-79; decisions D-PL-22,
// D-PL-23; SDD-PL-11; amendment AM-SDD-PL-8).
//
// The player subtracts what combat computed (healthLost, armorLost) and applies no damage formula
// of its own. Health and armor only fall and never go below 0; alive is health above 0; a dead
// player ignores damage. An argument that is not a finite number above 0 counts as 0, so a bad
// call changes nothing. volumes() returns a fresh body cylinder at the feet and head null (RD-6:
// bots hit the player in the body only), frozen at depth two so a reader cannot change the player.

import type { HitVolumes } from '../combat/index';
import type { Vec3 } from '../sim-core/index';
import { PLAYER_CONFIG } from './player-config';

/** The three fields that damage changes. The player root satisfies this structurally. */
export interface Vitals {
  health: number;
  armor: number;
  alive: boolean;
}

/** A fresh frozen body volume for a feet position and a capsule height. */
export function buildVolumes(pos: Vec3, height: number): HitVolumes {
  return Object.freeze({
    body: Object.freeze({
      pos: Object.freeze({ x: pos.x, y: pos.y, z: pos.z }),
      radius: PLAYER_CONFIG.RADIUS,
      height,
    }),
    head: null,
  });
}

function lostAmount(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Subtracts, floors at 0 and updates alive. Does nothing once the player is dead. */
export function applyDamageTo(vitals: Vitals, healthLost: number, armorLost: number): void {
  if (!vitals.alive) return;
  vitals.health = Math.max(0, vitals.health - lostAmount(healthLost));
  vitals.armor = Math.max(0, vitals.armor - lostAmount(armorLost));
  vitals.alive = vitals.health > 0;
}
