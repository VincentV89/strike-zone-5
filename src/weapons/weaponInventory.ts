import { WEAPONS, WEAPON_ORDER, type WeaponId } from './weaponDefs';
import { WeaponState } from './weaponState';

/** The player's three weapons plus switching / draw timing. */
export class WeaponInventory {
  readonly weapons: WeaponState[];
  currentIndex = 0;
  drawRemaining = 0;

  constructor() {
    this.weapons = WEAPON_ORDER.map((id) => new WeaponState(WEAPONS[id]));
  }

  get current(): WeaponState {
    return this.weapons[this.currentIndex]!;
  }

  get currentId(): WeaponId {
    return this.current.def.id;
  }

  get drawing(): boolean {
    return this.drawRemaining > 0;
  }

  reset(): void {
    for (const w of this.weapons) w.reset();
    this.currentIndex = 0;
    this.drawRemaining = 0;
  }

  /** Switches weapon, cancelling any reload in progress. Returns true if the weapon changed. */
  switchTo(index: number): boolean {
    if (index < 0 || index >= this.weapons.length || index === this.currentIndex) return false;
    this.current.cancelReload();
    this.currentIndex = index;
    this.drawRemaining = this.current.def.drawTime;
    return true;
  }

  cycle(direction: 1 | -1): boolean {
    const n = this.weapons.length;
    return this.switchTo((this.currentIndex + direction + n) % n);
  }

  /** Advances all weapon timers. Returns true if the current weapon finished reloading. */
  update(dt: number): boolean {
    if (this.drawRemaining > 0) this.drawRemaining = Math.max(0, this.drawRemaining - dt);
    let reloaded = false;
    this.weapons.forEach((w, i) => {
      const done = w.update(dt);
      if (done && i === this.currentIndex) reloaded = true;
    });
    return reloaded;
  }

  canFire(): boolean {
    return !this.drawing && this.current.canFire();
  }
}
