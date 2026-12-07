import type { WeaponDef } from './weaponDefs';

/** Runtime state of one weapon: ammunition, cooldown, reload and bloom. Pure logic, no I/O. */
export class WeaponState {
  magazine: number;
  reserve: number;
  cooldown = 0;
  reloadRemaining = 0;
  /** Current extra spread from sustained fire (radians). */
  bloom = 0;
  /** Seconds since the last shot; bloom only recovers once the shooter pauses. */
  sinceShot = Infinity;
  private triggerReady = true;

  constructor(readonly def: WeaponDef) {
    this.magazine = def.magazineSize;
    this.reserve = def.reserveAmmo;
  }

  get reloading(): boolean {
    return this.reloadRemaining > 0;
  }

  /** 0..1 reload progress for HUD/animation; 0 when not reloading. */
  get reloadProgress(): number {
    return this.reloading ? 1 - this.reloadRemaining / this.def.reloadTime : 0;
  }

  reset(): void {
    this.magazine = this.def.magazineSize;
    this.reserve = this.def.reserveAmmo;
    this.cooldown = 0;
    this.reloadRemaining = 0;
    this.bloom = 0;
    this.sinceShot = Infinity;
    this.triggerReady = true;
  }

  /** Call every frame with the trigger state so semi-automatic weapons need a fresh press. */
  setTrigger(held: boolean): void {
    if (!held) this.triggerReady = true;
  }

  canFire(): boolean {
    return !this.reloading && this.cooldown <= 0 && this.magazine > 0 && (this.def.automatic || this.triggerReady);
  }

  /** Consumes one round if possible. Returns true when a shot was fired. */
  tryFire(): boolean {
    if (!this.canFire()) return false;
    this.magazine--;
    this.cooldown += this.def.fireInterval;
    if (this.cooldown < 0) this.cooldown = 0;
    this.bloom = Math.min(this.def.maxSpread, this.bloom + this.def.spreadPerShot);
    this.sinceShot = 0;
    if (!this.def.automatic) this.triggerReady = false;
    return true;
  }

  /** True when a dry-fire click should play (trigger pulled on empty magazine). */
  isEmpty(): boolean {
    return this.magazine === 0;
  }

  canReload(): boolean {
    return !this.reloading && this.magazine < this.def.magazineSize && this.reserve > 0;
  }

  startReload(): boolean {
    if (!this.canReload()) return false;
    this.reloadRemaining = this.def.reloadTime;
    return true;
  }

  cancelReload(): void {
    this.reloadRemaining = 0;
  }

  /** Advances timers. Returns true on the frame a reload completes. */
  update(dt: number): boolean {
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
    this.sinceShot += dt;
    if (this.sinceShot > this.def.fireInterval * 1.5) {
      this.bloom = Math.max(0, this.bloom - this.def.spreadRecovery * dt);
    }
    if (this.reloading) {
      this.reloadRemaining -= dt;
      if (this.reloadRemaining <= 0) {
        this.reloadRemaining = 0;
        const needed = this.def.magazineSize - this.magazine;
        const moved = Math.min(needed, this.reserve);
        this.magazine += moved;
        this.reserve -= moved;
        return true;
      }
    }
    return false;
  }

  /** Effective cone half-angle for the next shot. */
  currentSpread(moving: boolean, scoped: boolean, crouched: boolean): number {
    const base = scoped && this.def.scopedSpread !== undefined ? this.def.scopedSpread : this.def.baseSpread;
    let spread = base + this.bloom * (scoped ? 0.3 : 1);
    if (moving) spread += this.def.movingSpreadPenalty;
    if (crouched) spread *= 0.75;
    return spread;
  }
}
