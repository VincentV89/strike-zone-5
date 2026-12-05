// Public surface of the weapons directory (contract-weapon-specs, domain-entities section 8).
//
// Other features import this unit only through this file: `../weapons/index`. The bare directory
// form fails the import-graph check. A new export is a contract change: update the name lists in
// public-surface.test.ts in the same review. The helper block, WEAPON_CONFIG, MutableWeaponState,
// specFor and ticksFor are internal and not exported here.

export {
  SLOT_WEAPON_IDS,
  SPREAD_RESET_TICKS,
  WEAPON_IDS,
  WEAPON_SPECS,
  WEAPON_TICKS,
} from './weapon-specs';
export type { FireMode, Slot, WeaponId, WeaponSpec, WeaponTicks } from './weapon-specs';

export { createWeapon, stepWeapon } from './weapon-state';
export type {
  ShotRequest,
  WeaponCommand,
  WeaponEventKind,
  WeaponPhase,
  WeaponState,
  WeaponStep,
} from './weapon-state';

export { activeWeapon, createLoadout, switchWeapon } from './loadout';
export type { Loadout } from './loadout';

export { sampleSpread, spreadDeg } from './spread';
export { scopeSensitivityScale } from './scope';
