// Damage application (rules BR-WC-74, BR-WC-75; decisions D-WC-15 to D-WC-17, SDD-WC-12,
// SDD-WC-13; amendment AM-WC-3).
//
// applyShot validates everything before it mutates anything: the tick, the resolution, the roster
// and the target are checked and every field of both events is a validated local before
// applyDamage runs, so after the first mutation no event can be invalid. It emits only ShotImpact,
// ShotHit and EntityKilled (the union stays closed at ten variants). ShotHit.damage is gross
// damage before armor and before clamping to the target's remaining health, absorbed is the armor
// share. The outcomes are three shared frozen constants.
//
// A throwing port (applyDamage, a getter, log.emit) propagates. A port that throws after
// ledger.tryApply leaves the key stored and a half-applied hit: the round is over then (RR-WC-4).

import type { EventLog } from '../sim-core/index';
import { COMBAT_CONFIG, isId, isPositiveUpTo, readProp } from './combat-config';
import { computeDamage } from './damage';
import type { DamageTarget, Zone } from './damage-target';
import { readUnitVec3, readVec3 } from './damage-target';
import type { DamageLedger } from './ledger';
import type { ShotResolution } from './resolve';

export interface ApplyOutcome {
  readonly applied: boolean;
  readonly killed: boolean;
}

const INERT: ApplyOutcome = Object.freeze({ applied: false, killed: false });
const APPLIED: ApplyOutcome = Object.freeze({ applied: true, killed: false });
const KILLED: ApplyOutcome = Object.freeze({ applied: true, killed: true });

function readShotId(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function readZone(value: unknown): Zone | null {
  return value === 'head' || value === 'body' ? value : null;
}

function applySolid(res: unknown, log: EventLog, tick: number): void {
  const shotId = readShotId(readProp(res, 'shotId'));
  const point = readVec3(readProp(res, 'point'));
  const normal = readUnitVec3(readProp(res, 'normal'));
  if (shotId === null || point === null || normal === null) return;
  log.emit(
    Object.freeze({
      type: 'ShotImpact' as const,
      tick,
      shotId,
      point: Object.freeze({ x: point.x, y: point.y, z: point.z }),
      normal: Object.freeze({ x: normal.x, y: normal.y, z: normal.z }),
    }),
  );
}

// The first element of the roster whose id equals targetId. Counted loop over a length read once.
function findTarget(targets: readonly DamageTarget[], targetId: string): DamageTarget | null {
  const n = readProp(targets, 'length');
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return null;
  if (n > COMBAT_CONFIG.MAX_TARGETS) return null;
  for (let i = 0; i < n; i += 1) {
    const t = targets[i];
    if (typeof t !== 'object' || t === null) continue;
    if (t.id === targetId) return t;
  }
  return null;
}

function applyTarget(
  res: unknown,
  targets: readonly DamageTarget[],
  ledger: DamageLedger,
  log: EventLog,
  tick: number,
): ApplyOutcome {
  const shotId = readShotId(readProp(res, 'shotId'));
  const targetId = readProp(res, 'targetId');
  const zone = readZone(readProp(res, 'zone'));
  const bodyDamage = readProp(res, 'bodyDamage');
  const killerId = readProp(readProp(res, 'shooter'), 'id');
  if (shotId === null || zone === null) return INERT;
  if (typeof targetId !== 'string' || !isId(targetId)) return INERT;
  if (typeof bodyDamage !== 'number') return INERT;
  if (!isPositiveUpTo(bodyDamage, COMBAT_CONFIG.MAX_BASE_DAMAGE)) return INERT;
  if (typeof killerId !== 'string' || !isId(killerId)) return INERT;

  const target = findTarget(targets, targetId);
  if (target === null || target.alive !== true) return INERT;
  const armor = target.armor;
  const usableArmor = typeof armor === 'number' && Number.isFinite(armor) && armor > 0 ? armor : 0;
  const d = computeDamage(bodyDamage, zone, usableArmor);
  if (!ledger.tryApply(shotId, targetId)) return INERT;

  target.applyDamage(d.healthLost, d.armorLost);
  log.emit(
    Object.freeze({
      type: 'ShotHit' as const,
      tick,
      shotId,
      targetId,
      zone,
      damage: d.damage,
      absorbed: d.armorLost,
    }),
  );
  // The one deliberate second read of alive: it observes the mutation. Anything but true is dead.
  if (target.alive === true) return APPLIED;
  log.emit(
    Object.freeze({
      type: 'EntityKilled' as const,
      tick,
      targetId,
      killerId,
      headshot: zone === 'head',
    }),
  );
  return KILLED;
}

/**
 * Applies one resolution. A solid result emits one ShotImpact. A target result applies damage at
 * most once per (shot id, target), emits ShotHit and, when the target is no longer alive,
 * EntityKilled. Every other input (invalid, none, a bad tick, a malformed result, a missing or
 * dead target, a repeat) is inert: no event, no damage, no ledger entry.
 */
export function applyShot(
  res: ShotResolution,
  targets: readonly DamageTarget[],
  ledger: DamageLedger,
  log: EventLog,
  tick: number,
): ApplyOutcome {
  if (!(typeof tick === 'number' && Number.isSafeInteger(tick) && tick >= 0)) return INERT;
  const kind = readProp(res, 'kind');
  switch (kind) {
    case 'solid':
      applySolid(res, log, tick);
      return INERT;
    case 'target':
      return applyTarget(res, targets, ledger, log, tick);
    default:
      return INERT;
  }
}
