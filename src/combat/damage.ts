/** Health / armor damage model shared by the player and bots. */

export interface Damageable {
  health: number;
  armor: number;
  alive: boolean;
}

export interface DamageResult {
  applied: boolean;
  healthDamage: number;
  armorDamage: number;
  killed: boolean;
}

/** Fraction of incoming damage that armor absorbs while it lasts. */
export const ARMOR_ABSORPTION = 0.5;

/**
 * Applies `amount` damage. Armor absorbs ARMOR_ABSORPTION of it (limited by remaining armor).
 * Dead targets ignore further damage, so a kill is reported exactly once.
 */
export function applyDamage(target: Damageable, amount: number): DamageResult {
  if (!target.alive || !(amount > 0)) {
    return { applied: false, healthDamage: 0, armorDamage: 0, killed: false };
  }
  // Armor absorbs part of the hit and is worn down point-for-point by what it absorbs.
  const armorDamage = Math.min(target.armor, amount * ARMOR_ABSORPTION);
  const healthDamage = Math.min(target.health, amount - armorDamage);
  target.armor -= armorDamage;
  target.health -= healthDamage;
  let killed = false;
  if (target.health <= 0) {
    target.health = 0;
    target.alive = false;
    killed = true;
  }
  return { applied: true, healthDamage, armorDamage, killed };
}

/** Linear damage falloff between `start` and `end` metres down to `minFactor`. */
export function falloffFactor(distance: number, start: number, end: number, minFactor: number): number {
  if (distance <= start) return 1;
  if (distance >= end) return minFactor;
  const t = (distance - start) / (end - start);
  return 1 - t * (1 - minFactor);
}

export function shotDamage(
  baseDamage: number,
  headshot: boolean,
  headshotMultiplier: number,
  distanceFactor = 1,
): number {
  return Math.round(baseDamage * (headshot ? headshotMultiplier : 1) * distanceFactor);
}
