// Scope sensitivity (rule BR-WC-43, decision D-WC-10, open item OI-WC-1).
//
// While scoped, mouse sensitivity is scaled by the scope field of view divided by the unscoped
// field of view (20 / 75 by default). Reading "20 divided by the current FOV" literally would give
// 1.0 while scoped, which scales nothing, so the unscoped FOV is the divisor. Any case that does
// not give a finite factor above 0 returns 1.

import { WEAPON_SPECS } from './weapon-specs';

export function scopeSensitivityScale(scoped: boolean, baseFovDeg: number): number {
  const scopeFov = WEAPON_SPECS.sniper.scopeFovDeg;
  if (scoped !== true || scopeFov === null) return 1;
  if (typeof baseFovDeg !== 'number' || !(baseFovDeg > 0)) return 1;
  const factor = scopeFov / baseFovDeg;
  return Number.isFinite(factor) && factor > 0 ? factor : 1;
}
