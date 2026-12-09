/** Health/armor damage model (SPEC §7). */
export interface Damageable {
  health: number;
  armor: number;
  alive: boolean;
}

export interface DamageResult {
  healthLoss: number;
  armorLoss: number;
  killed: boolean;
}

export const MAX_HEALTH = 100;
export const MAX_ARMOR = 100;

/**
 * Splits damage between armor and health. While armor > 0 the health share is ceil(D × 0.5)
 * and armor absorbs the rest; if armor cannot cover its share the remainder hits health.
 * Damage is never negative, health clamps at 0, and death is reported exactly once.
 */
export function computeDamageSplit(
  damage: number,
  armor: number,
): { health: number; armor: number } {
  const d = Math.max(0, Math.round(damage));
  if (d === 0) return { health: 0, armor: 0 };
  if (armor <= 0) return { health: d, armor: 0 };
  const healthShare = Math.ceil(d * 0.5);
  const armorShare = d - healthShare;
  const armorTaken = Math.min(armor, armorShare);
  return { health: healthShare + (armorShare - armorTaken), armor: armorTaken };
}

export function applyDamage(target: Damageable, damage: number): DamageResult {
  if (!target.alive) return { healthLoss: 0, armorLoss: 0, killed: false };
  const split = computeDamageSplit(damage, target.armor);
  const healthLoss = Math.min(target.health, split.health);
  target.health -= healthLoss;
  target.armor = Math.max(0, target.armor - split.armor);
  let killed = false;
  if (target.health <= 0) {
    target.health = 0;
    target.alive = false;
    killed = true;
  }
  return { healthLoss, armorLoss: split.armor, killed };
}
