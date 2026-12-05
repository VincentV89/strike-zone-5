// Loadout and weapon switching (rules BR-WC-30 to BR-WC-35; decisions D-WC-12, SDD-WC-15;
// amendments AM-WC-5, AM-WC-7).
//
// Slot 1 is the assault rifle, slot 2 the pistol, slot 3 the sniper (RD-1). Slot dispatch is a
// switch over the three literals, never an array indexed by a caller value. Only the active weapon
// is stepped, so a weapon keeps its own cooldown while it is not active: switching away from the
// sniper and back never shortens its 1.5 s cooldown.

import { SPREAD_RESET_TICKS, ticksFor } from './weapon-specs';
import type { Slot } from './weapon-specs';
import { createWeapon } from './weapon-state';
import type { MutableWeaponState, WeaponState } from './weapon-state';

export interface Loadout {
  readonly weapons: readonly [WeaponState, WeaponState, WeaponState];
  readonly activeSlot: Slot;
}

interface MutableLoadout {
  weapons: readonly [WeaponState, WeaponState, WeaponState];
  activeSlot: Slot;
}

/**
 * Three weapons with full ammunition, slot 1 active and ready (no draw at round start).
 * Mutated in place by this unit only. Never freeze, seal or replace; copy fields for a view.
 */
export function createLoadout(): Loadout {
  const loadout: MutableLoadout = {
    weapons: Object.freeze([
      createWeapon('assault-rifle'),
      createWeapon('pistol'),
      createWeapon('sniper'),
    ] as const),
    activeSlot: 1,
  };
  return loadout;
}

function weaponInSlot(loadout: Loadout, slot: Slot): WeaponState {
  switch (slot) {
    case 1:
      return loadout.weapons[0];
    case 2:
      return loadout.weapons[1];
    default:
      return loadout.weapons[2];
  }
}

export function activeWeapon(loadout: Loadout): WeaponState {
  return weaponInSlot(loadout, loadout.activeSlot);
}

/**
 * True when a switch started: slot 1, 2 or 3 that differs from the active slot. Any other value
 * returns false and changes nothing. The outgoing weapon becomes ready (a reload is cancelled, its
 * scope closes, ammunition and cooldown stay). The incoming weapon starts drawing, not scoped,
 * with spread growth reset and its own cooldown kept. The caller emits the switch event.
 * Mutated in place by this unit only. Never freeze, seal or replace; copy fields for a view.
 */
export function switchWeapon(loadout: Loadout, slot: number): boolean {
  const m: MutableLoadout = loadout;
  let next: Slot;
  switch (slot) {
    case 1:
      next = 1;
      break;
    case 2:
      next = 2;
      break;
    case 3:
      next = 3;
      break;
    default:
      return false;
  }
  if (next === m.activeSlot) return false;
  const outgoing: MutableWeaponState = weaponInSlot(loadout, m.activeSlot);
  const incoming: MutableWeaponState = weaponInSlot(loadout, next);
  outgoing.phase = 'ready';
  outgoing.phaseTicks = 0;
  outgoing.scoped = false;
  incoming.phase = 'drawing';
  incoming.phaseTicks = ticksFor(incoming.spec.id).drawTicks;
  incoming.scoped = false;
  incoming.burstShots = 0;
  incoming.idleTicks = SPREAD_RESET_TICKS;
  m.activeSlot = next;
  return true;
}
