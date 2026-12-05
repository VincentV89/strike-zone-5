// Public surface of the combat directory (contract-shot-and-damage, domain-entities section 8).
//
// Other features import this unit only through this file: `../combat/index`. The bare directory
// form fails the import-graph check. A new export is a contract change: update the name lists in
// public-surface.test.ts in the same review. The helper block, readVolumes, the ray functions and
// the vector readers are internal and not exported here. ShotRequest is a type-only re-export so
// round-engine needs one barrel for the shot types.

export { COMBAT_CONFIG } from './combat-config';
export { computeDamage } from './damage';
export type { DamageResult } from './damage';
export type {
  BodyVolume,
  DamageTarget,
  HeadVolume,
  HitVolumes,
  ShooterKind,
  ShooterRef,
  Zone,
} from './damage-target';
export { DamageLedger } from './ledger';
export { resolveShot } from './resolve';
export type { ShotResolution } from './resolve';
export { applyShot } from './apply';
export type { ApplyOutcome } from './apply';
export type { ShotRequest } from '../weapons/index';
