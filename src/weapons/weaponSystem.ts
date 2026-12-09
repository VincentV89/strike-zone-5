import { WEAPONS, WEAPON_ORDER, type WeaponDef, type WeaponId } from './weaponDefs';

export interface WeaponAmmo {
  mag: number;
  reserve: number;
}

export interface WeaponInput {
  /** Fire button currently held. */
  fireHeld: boolean;
  /** Secondary (scope) button held. */
  aimHeld: boolean;
  reloadPressed: boolean;
  /** Requested slot change this tick (absolute id), if any. */
  switchTo: WeaponId | null;
  /** Horizontal speed (m/s) and airborne flag used for movement inaccuracy. */
  moveSpeed: number;
  airborne: boolean;
}

export type WeaponEvent =
  | { type: 'fire'; weapon: WeaponId; spreadDeg: number; recoilPitch: number; recoilYaw: number }
  | { type: 'dryFire'; weapon: WeaponId }
  | { type: 'reloadStart'; weapon: WeaponId; duration: number }
  | { type: 'reloadEnd'; weapon: WeaponId }
  | { type: 'reloadCancel'; weapon: WeaponId }
  | { type: 'switch'; weapon: WeaponId; drawTime: number };

export type WeaponStateName = 'ready' | 'drawing' | 'reloading';

/**
 * Player weapon inventory and firing state machine. Pure logic: it decides *when* a shot happens
 * and with what spread; the caller resolves the hitscan ray. Random yaw jitter is injected.
 */
export class WeaponSystem {
  current: WeaponId = 'rifle';
  state: WeaponStateName = 'ready';
  readonly ammo: Record<WeaponId, WeaponAmmo>;
  private stateTimer = 0;
  private cooldown = 0;
  private triggerConsumed = false;
  private wasFireHeld = false;
  /** Accumulated bloom (deg) on top of base spread. */
  bloom = 0;
  /** Accumulated camera recoil (deg) that recovers over time. */
  recoilOffset = 0;
  scoped = false;
  private scopeBlocked = 0;
  private time = 0;
  private lastShotTime = -Infinity;

  constructor(private readonly random: () => number = Math.random) {
    this.ammo = {
      rifle: { mag: 0, reserve: 0 },
      pistol: { mag: 0, reserve: 0 },
      sniper: { mag: 0, reserve: 0 },
    };
    this.reset();
  }

  get def(): WeaponDef {
    return WEAPONS[this.current];
  }

  /** Full ammo on all weapons, rifle drawn and ready. */
  reset(): void {
    for (const id of WEAPON_ORDER) {
      this.ammo[id].mag = WEAPONS[id].magSize;
      this.ammo[id].reserve = WEAPONS[id].reserveMax;
    }
    this.current = 'rifle';
    this.state = 'ready';
    this.stateTimer = 0;
    this.cooldown = 0;
    this.bloom = 0;
    this.recoilOffset = 0;
    this.scoped = false;
    this.scopeBlocked = 0;
    this.triggerConsumed = false;
    this.wasFireHeld = false;
    this.lastShotTime = -Infinity;
  }

  /** Remaining reload time in seconds (0 when not reloading). */
  get reloadRemaining(): number {
    return this.state === 'reloading' ? this.stateTimer : 0;
  }

  /** Current spread cone (deg) including bloom, movement and scope state. */
  currentSpread(moveSpeed: number, airborne: boolean): number {
    const d = this.def;
    if (this.scoped && d.scopedSpread !== undefined) {
      return (
        d.scopedSpread + (moveSpeed > 0.5 ? d.moveSpread * 0.5 : 0) + (airborne ? d.airSpread : 0)
      );
    }
    const move = Math.min(1, moveSpeed / 5) * d.moveSpread;
    return Math.min(
      d.spreadMax + d.moveSpread + d.airSpread,
      d.spreadBase + this.bloom + move + (airborne ? d.airSpread : 0),
    );
  }

  canFire(): boolean {
    return this.state === 'ready' && this.cooldown <= 0;
  }

  startReload(events: WeaponEvent[]): boolean {
    const d = this.def;
    const a = this.ammo[this.current];
    if (this.state !== 'ready' || a.mag >= d.magSize || a.reserve <= 0) return false;
    this.state = 'reloading';
    this.stateTimer = d.reloadTime;
    this.scoped = false;
    events.push({ type: 'reloadStart', weapon: this.current, duration: d.reloadTime });
    return true;
  }

  private switchWeapon(id: WeaponId, events: WeaponEvent[]): void {
    if (id === this.current && this.state !== 'reloading') return;
    if (this.state === 'reloading') events.push({ type: 'reloadCancel', weapon: this.current });
    this.current = id;
    this.state = 'drawing';
    this.stateTimer = WEAPONS[id].drawTime;
    this.scoped = false;
    this.bloom = 0;
    this.cooldown = 0;
    this.triggerConsumed = this.wasFireHeld;
    events.push({ type: 'switch', weapon: id, drawTime: this.stateTimer });
  }

  update(dt: number, input: WeaponInput): WeaponEvent[] {
    const events: WeaponEvent[] = [];
    this.time += dt;
    const firePressed = input.fireHeld && !this.wasFireHeld;
    if (!input.fireHeld) this.triggerConsumed = false;

    if (input.switchTo && input.switchTo !== this.current)
      this.switchWeapon(input.switchTo, events);

    // State timers.
    if (this.state === 'drawing') {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.state = 'ready';
        this.stateTimer = 0;
      }
    } else if (this.state === 'reloading') {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        const d = this.def;
        const a = this.ammo[this.current];
        const moved = Math.min(d.magSize - a.mag, a.reserve);
        a.mag += moved;
        a.reserve -= moved;
        this.state = 'ready';
        this.stateTimer = 0;
        events.push({ type: 'reloadEnd', weapon: this.current });
      }
    }

    if (input.reloadPressed) this.startReload(events);

    const d = this.def;
    // Scope (sniper only); firing cycles the bolt and drops the scope until the next round chambers.
    this.scopeBlocked = Math.max(0, this.scopeBlocked - dt);
    this.scoped =
      d.scopeFov !== undefined && input.aimHeld && this.state === 'ready' && this.scopeBlocked <= 0;

    // Firing.
    let firedThisTick = false;
    if (this.cooldown > 0) this.cooldown -= dt;
    const wantsFire = d.mode === 'auto' ? input.fireHeld : input.fireHeld && !this.triggerConsumed;
    if (wantsFire && this.state === 'ready') {
      const a = this.ammo[this.current];
      if (a.mag <= 0) {
        if (!this.triggerConsumed) {
          events.push({ type: 'dryFire', weapon: this.current });
          this.triggerConsumed = true;
        }
        this.startReload(events);
      } else if (this.cooldown > 0 && d.mode !== 'auto' && firePressed) {
        // A click during the cooldown is swallowed, never buffered (minimum interval rule).
        this.triggerConsumed = true;
      } else {
        while (this.cooldown <= 0 && a.mag > 0) {
          const spreadDeg = this.currentSpread(input.moveSpeed, input.airborne);
          a.mag--;
          const recoilYaw = (this.random() * 2 - 1) * d.recoilYawJitter;
          this.recoilOffset += d.recoilPitch;
          this.bloom = Math.min(d.spreadMax - d.spreadBase, this.bloom + d.spreadPerShot);
          events.push({
            type: 'fire',
            weapon: this.current,
            spreadDeg,
            recoilPitch: d.recoilPitch,
            recoilYaw,
          });
          this.cooldown += d.fireInterval;
          firedThisTick = true;
          this.lastShotTime = this.time;
          if (d.mode !== 'auto') {
            this.triggerConsumed = true;
            break;
          }
        }
        if (firedThisTick && d.mode === 'bolt') {
          this.scopeBlocked = d.fireInterval;
          this.scoped = false;
        }
      }
    }
    if (this.cooldown < 0 && !wantsFire) this.cooldown = 0;

    // Recovery once sustained fire stops (no shot within 1.5 fire intervals).
    if (!firedThisTick && this.time - this.lastShotTime > d.fireInterval * 1.5) {
      this.bloom = Math.max(0, this.bloom - d.spreadRecovery * dt);
      this.recoilOffset = Math.max(0, this.recoilOffset - d.recoilRecovery * dt);
    }
    this.wasFireHeld = input.fireHeld;
    return events;
  }

  /** Mutable copy for snapshots. */
  ammoSnapshot(): Record<WeaponId, WeaponAmmo> {
    return {
      rifle: { ...this.ammo.rifle },
      pistol: { ...this.ammo.pistol },
      sniper: { ...this.ammo.sniper },
    };
  }
}

/** Next/previous weapon for mouse-wheel cycling. */
export function cycleWeapon(current: WeaponId, direction: 1 | -1): WeaponId {
  const i = WEAPON_ORDER.indexOf(current);
  const n = WEAPON_ORDER.length;
  return WEAPON_ORDER[(i + direction + n) % n] as WeaponId;
}
