import { describe, expect, it } from 'vitest';
import { WEAPONS } from '../../src/weapons/weaponDefs';
import { WeaponInventory } from '../../src/weapons/weaponInventory';
import { WeaponState } from '../../src/weapons/weaponState';

function fireAll(w: WeaponState, seconds: number, dt = 1 / 120): number {
  let shots = 0;
  for (let t = 0; t < seconds; t += dt) {
    w.setTrigger(true);
    if (w.tryFire()) shots++;
    w.update(dt);
  }
  return shots;
}

describe('weapon definitions', () => {
  it('match the spec characteristics', () => {
    expect(WEAPONS.rifle.magazineSize).toBe(30);
    expect(WEAPONS.rifle.automatic).toBe(true);
    expect(WEAPONS.pistol.magazineSize).toBe(15);
    expect(WEAPONS.pistol.automatic).toBe(false);
    expect(WEAPONS.sniper.magazineSize).toBeLessThanOrEqual(10);
    expect(WEAPONS.sniper.scopedFov).toBeDefined();
  });

  it('body damage sniper > rifle > pistol and headshots are at least 2x', () => {
    expect(WEAPONS.sniper.damage).toBeGreaterThan(WEAPONS.rifle.damage);
    expect(WEAPONS.rifle.damage).toBeGreaterThan(WEAPONS.pistol.damage);
    for (const w of Object.values(WEAPONS)) expect(w.headshotMultiplier).toBeGreaterThanOrEqual(2);
  });

  it('pistol reloads and draws fastest; sniper fires slowest', () => {
    expect(WEAPONS.pistol.reloadTime).toBeLessThan(WEAPONS.rifle.reloadTime);
    expect(WEAPONS.pistol.reloadTime).toBeLessThan(WEAPONS.sniper.reloadTime);
    expect(WEAPONS.pistol.drawTime).toBeLessThan(WEAPONS.rifle.drawTime);
    expect(WEAPONS.sniper.fireInterval).toBeGreaterThan(WEAPONS.rifle.fireInterval * 5);
    expect(WEAPONS.sniper.scopedSpread!).toBeLessThan(WEAPONS.sniper.baseSpread);
  });
});

describe('weapon state', () => {
  it('automatic rifle fires repeatedly at its fire rate and empties at 30', () => {
    const w = new WeaponState(WEAPONS.rifle);
    const shots = fireAll(w, 1);
    expect(shots).toBeGreaterThanOrEqual(9);
    expect(shots).toBeLessThanOrEqual(11);
    fireAll(w, 5);
    expect(w.magazine).toBe(0);
    expect(w.tryFire()).toBe(false);
  });

  it('semi-automatic pistol fires once per trigger press', () => {
    const w = new WeaponState(WEAPONS.pistol);
    expect(fireAll(w, 1)).toBe(1);
    w.setTrigger(false);
    w.update(1);
    w.setTrigger(true);
    expect(w.tryFire()).toBe(true);
  });

  it('reload refills from reserve after the reload time', () => {
    const w = new WeaponState(WEAPONS.rifle);
    for (let i = 0; i < 12; i++) {
      w.cooldown = 0;
      w.tryFire();
    }
    expect(w.magazine).toBe(18);
    expect(w.startReload()).toBe(true);
    expect(w.tryFire()).toBe(false);
    w.update(WEAPONS.rifle.reloadTime - 0.1);
    expect(w.magazine).toBe(18);
    expect(w.update(0.2)).toBe(true);
    expect(w.magazine).toBe(30);
    expect(w.reserve).toBe(90 - 12);
  });

  it('reload with partial reserve fills only what is available', () => {
    const w = new WeaponState(WEAPONS.pistol);
    w.magazine = 2;
    w.reserve = 5;
    w.startReload();
    w.update(10);
    expect(w.magazine).toBe(7);
    expect(w.reserve).toBe(0);
  });

  it('does not reload with a full magazine or empty reserve', () => {
    const w = new WeaponState(WEAPONS.sniper);
    expect(w.startReload()).toBe(false);
    w.magazine = 1;
    w.reserve = 0;
    expect(w.startReload()).toBe(false);
  });

  it('spread blooms with sustained fire and recovers', () => {
    const w = new WeaponState(WEAPONS.rifle);
    const base = w.currentSpread(false, false, false);
    fireAll(w, 0.5);
    const bloomed = w.currentSpread(false, false, false);
    expect(bloomed).toBeGreaterThan(base);
    w.setTrigger(false);
    w.update(2);
    expect(w.currentSpread(false, false, false)).toBeCloseTo(base, 5);
    expect(w.currentSpread(true, false, false)).toBeGreaterThan(base);
  });

  it('scoped sniper is more accurate than unscoped', () => {
    const w = new WeaponState(WEAPONS.sniper);
    expect(w.currentSpread(false, true, false)).toBeLessThan(w.currentSpread(false, false, false));
  });
});

describe('weapon inventory', () => {
  it('starts with all three weapons and the rifle selected', () => {
    const inv = new WeaponInventory();
    expect(inv.weapons.map((w) => w.def.id)).toEqual(['rifle', 'pistol', 'sniper']);
    expect(inv.currentId).toBe('rifle');
  });

  it('switching cancels a reload without granting ammo', () => {
    const inv = new WeaponInventory();
    inv.current.magazine = 10;
    inv.current.startReload();
    expect(inv.switchTo(1)).toBe(true);
    const rifle = inv.weapons[0]!;
    expect(rifle.reloading).toBe(false);
    inv.update(5);
    expect(rifle.magazine).toBe(10);
    expect(rifle.reserve).toBe(90);
  });

  it('cannot fire while drawing; wheel cycling wraps around', () => {
    const inv = new WeaponInventory();
    inv.switchTo(2);
    expect(inv.canFire()).toBe(false);
    inv.update(1);
    expect(inv.canFire()).toBe(true);
    inv.cycle(1);
    expect(inv.currentId).toBe('rifle');
    inv.cycle(-1);
    expect(inv.currentId).toBe('sniper');
    expect(inv.switchTo(2)).toBe(false);
    expect(inv.switchTo(7)).toBe(false);
  });
});
