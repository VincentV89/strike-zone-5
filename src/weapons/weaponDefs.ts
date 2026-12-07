/** Weapon tuning. Relative orderings (damage, reload, fire rate) are asserted by unit tests. */

export type WeaponId = 'rifle' | 'pistol' | 'sniper';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  /** Keyboard slot (1-based) used by the HUD and input. */
  slot: 1 | 2 | 3;
  automatic: boolean;
  magazineSize: number;
  reserveAmmo: number;
  /** Seconds between shots. */
  fireInterval: number;
  damage: number;
  headshotMultiplier: number;
  range: number;
  falloffStart: number;
  falloffEnd: number;
  falloffMin: number;
  reloadTime: number;
  drawTime: number;
  /** Cone half-angles in radians. */
  baseSpread: number;
  spreadPerShot: number;
  maxSpread: number;
  spreadRecovery: number;
  movingSpreadPenalty: number;
  /** Vertical camera kick per shot (radians) and random horizontal jitter. */
  recoilPitch: number;
  recoilYaw: number;
  recoilRecovery: number;
  /** Scoped field of view in degrees (sniper only). */
  scopedFov?: number;
  scopedSpread?: number;
  /** Radius within which bots hear this weapon. */
  soundRadius: number;
}

export const WEAPONS: Readonly<Record<WeaponId, WeaponDef>> = Object.freeze({
  rifle: {
    id: 'rifle',
    name: 'AR-7 Assault Rifle',
    slot: 1,
    automatic: true,
    magazineSize: 30,
    reserveAmmo: 90,
    fireInterval: 0.1,
    damage: 30,
    headshotMultiplier: 2.5,
    range: 150,
    falloffStart: 35,
    falloffEnd: 110,
    falloffMin: 0.7,
    reloadTime: 2.4,
    drawTime: 0.45,
    baseSpread: 0.004,
    spreadPerShot: 0.0065,
    maxSpread: 0.055,
    spreadRecovery: 0.11,
    movingSpreadPenalty: 0.02,
    recoilPitch: 0.011,
    recoilYaw: 0.006,
    recoilRecovery: 0.9,
    soundRadius: 42,
  },
  pistol: {
    id: 'pistol',
    name: 'P-15 Sidearm',
    slot: 2,
    automatic: false,
    magazineSize: 15,
    reserveAmmo: 60,
    fireInterval: 0.15,
    damage: 22,
    headshotMultiplier: 3,
    range: 90,
    falloffStart: 20,
    falloffEnd: 60,
    falloffMin: 0.6,
    reloadTime: 1.5,
    drawTime: 0.25,
    baseSpread: 0.003,
    spreadPerShot: 0.012,
    maxSpread: 0.04,
    spreadRecovery: 0.12,
    movingSpreadPenalty: 0.012,
    recoilPitch: 0.02,
    recoilYaw: 0.006,
    recoilRecovery: 1.4,
    soundRadius: 30,
  },
  sniper: {
    id: 'sniper',
    name: 'LR-50 Sniper Rifle',
    slot: 3,
    automatic: false,
    magazineSize: 5,
    reserveAmmo: 20,
    fireInterval: 1.3,
    damage: 95,
    headshotMultiplier: 2.5,
    range: 300,
    falloffStart: 300,
    falloffEnd: 400,
    falloffMin: 1,
    reloadTime: 3.2,
    drawTime: 0.8,
    baseSpread: 0.05,
    spreadPerShot: 0.04,
    maxSpread: 0.09,
    spreadRecovery: 0.08,
    movingSpreadPenalty: 0.06,
    recoilPitch: 0.06,
    recoilYaw: 0.012,
    recoilRecovery: 0.6,
    scopedFov: 22,
    scopedSpread: 0.0008,
    soundRadius: 60,
  },
});

export const WEAPON_ORDER: readonly WeaponId[] = ['rifle', 'pistol', 'sniper'];
