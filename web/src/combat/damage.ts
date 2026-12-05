// Damage arithmetic (rules BR-WC-02, BR-WC-70 to BR-WC-73; decisions D-WC-15, D-WC-23; SDD-WC-11;
// amendment AM-WC-4).
//
// gross = base (body) or base * HEAD_MULTIPLIER (head). Armor absorbs min(armor, 0.5 * gross) and
// the rest goes to health. All values are multiples of 0.25 for armor in 0.25 steps, so the
// arithmetic is exact in binary. A base that is not a number in (0, MAX_BASE_DAMAGE] gives the
// shared zero result. An armor that is not finite and above 0 counts as 0 (Infinity included).
// Any zone other than head counts as body.

import { COMBAT_CONFIG, isPositiveUpTo } from './combat-config';
import type { Zone } from './damage-target';

export interface DamageResult {
  /** Gross damage after the zone multiplier and before armor. */
  readonly damage: number;
  readonly healthLost: number;
  readonly armorLost: number;
}

const ZERO_DAMAGE: DamageResult = Object.freeze({ damage: 0, healthLost: 0, armorLost: 0 });

export function computeDamage(base: number, zone: Zone, armor: number): DamageResult {
  if (!isPositiveUpTo(base, COMBAT_CONFIG.MAX_BASE_DAMAGE)) return ZERO_DAMAGE;
  const gross = zone === 'head' ? base * COMBAT_CONFIG.HEAD_MULTIPLIER : base;
  const usable = typeof armor === 'number' && Number.isFinite(armor) && armor > 0 ? armor : 0;
  const absorbed = Math.min(usable, COMBAT_CONFIG.ARMOR_ABSORB_FRACTION * gross);
  return Object.freeze({ damage: gross, healthLost: gross - absorbed, armorLost: absorbed });
}
