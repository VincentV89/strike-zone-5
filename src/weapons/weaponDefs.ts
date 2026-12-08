export type WeaponId = 'rifle' | 'pistol' | 'sniper';
export type FireMode = 'auto' | 'semi' | 'bolt';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  slot: 1 | 2 | 3;
  mode: FireMode;
  magSize: number;
  reserveMax: number;
  /** Minimum seconds between shots. */
  fireInterval: number;
  bodyDamage: number;
  headMultiplier: number;
  reloadTime: number;
  drawTime: number;
  range: number;
  /** Spread cone half-angle in degrees. */
  spreadBase: number;
  spreadPerShot: number;
  spreadMax: number;
  /** Degrees per second of spread recovery. */
  spreadRecovery: number;
  /** Extra spread (deg) at full run speed and when airborne. */
  moveSpread: number;
  airSpread: number;
  /** Camera pitch kick per shot (deg) and recovery rate (deg/s). */
  recoilPitch: number;
  recoilYawJitter: number;
  recoilRecovery: number;
  /** Sniper scope: spread while scoped and scoped camera FOV. */
  scopedSpread?: number;
  scopeFov?: number;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  rifle: {
    id: 'rifle',
    name: 'VK-7 Assault Rifle',
    slot: 1,
    mode: 'auto',
    magSize: 30,
    reserveMax: 90,
    fireInterval: 0.1,
    bodyDamage: 25,
    headMultiplier: 3,
    reloadTime: 2.5,
    drawTime: 0.45,
    range: 200,
    spreadBase: 0.5,
    spreadPerShot: 0.35,
    spreadMax: 4.5,
    spreadRecovery: 7,
    moveSpread: 2.0,
    airSpread: 4,
    recoilPitch: 0.5,
    recoilYawJitter: 0.25,
    recoilRecovery: 6,
  },
  pistol: {
    id: 'pistol',
    name: 'M9 Sidearm',
    slot: 2,
    mode: 'semi',
    magSize: 15,
    reserveMax: 45,
    fireInterval: 0.15,
    bodyDamage: 18,
    headMultiplier: 3,
    reloadTime: 1.3,
    drawTime: 0.25,
    range: 120,
    spreadBase: 0.4,
    spreadPerShot: 1.0,
    spreadMax: 3.5,
    spreadRecovery: 10,
    moveSpread: 1.2,
    airSpread: 3,
    recoilPitch: 1.2,
    recoilYawJitter: 0.3,
    recoilRecovery: 9,
  },
  sniper: {
    id: 'sniper',
    name: 'LR-50 Marksman Rifle',
    slot: 3,
    mode: 'bolt',
    magSize: 5,
    reserveMax: 15,
    fireInterval: 1.5,
    bodyDamage: 90,
    headMultiplier: 3,
    reloadTime: 3.0,
    drawTime: 0.6,
    range: 300,
    spreadBase: 4.0,
    spreadPerShot: 2.0,
    spreadMax: 8,
    spreadRecovery: 4,
    moveSpread: 3,
    airSpread: 6,
    recoilPitch: 4,
    recoilYawJitter: 0.6,
    recoilRecovery: 5,
    scopedSpread: 0.02,
    scopeFov: 25,
  },
};

export const WEAPON_ORDER: readonly WeaponId[] = ['rifle', 'pistol', 'sniper'];
