import type { WeaponId } from '../weapons/weaponDefs';

/** Default key map (no rebinding). Codes are KeyboardEvent.code values. */
export const KEY_BINDINGS = {
  forward: ['KeyW'],
  back: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  jump: ['Space'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  crouch: ['KeyC', 'ControlLeft', 'ControlRight'],
  reload: ['KeyR'],
  weapon1: ['Digit1'],
  weapon2: ['Digit2'],
  weapon3: ['Digit3'],
  scoreboard: ['Tab'],
  pause: ['Escape', 'KeyP'],
} as const;

export const CONTROLS_HELP: { action: string; binding: string }[] = [
  { action: 'Move', binding: 'W / A / S / D' },
  { action: 'Look', binding: 'Mouse (click the game to lock the pointer)' },
  { action: 'Fire', binding: 'Left mouse (hold for automatic fire)' },
  { action: 'Scope (sniper)', binding: 'Right mouse' },
  { action: 'Reload', binding: 'R' },
  { action: 'Select weapon', binding: '1 rifle · 2 pistol · 3 sniper · mouse wheel cycles' },
  { action: 'Jump', binding: 'Space' },
  { action: 'Sprint', binding: 'Shift (hold)' },
  { action: 'Crouch', binding: 'C (hold) · Ctrl alternative' },
  { action: 'Scoreboard / stats', binding: 'Tab (hold)' },
  { action: 'Pause', binding: 'Esc (or P)' },
];

/**
 * Device-independent input state. DOM listeners (and the test hook, which dispatches real DOM
 * events) feed it; the simulation consumes edge-triggered presses once per tick.
 */
export class InputState {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  mouseDX = 0;
  mouseDY = 0;
  fireHeld = false;
  aimHeld = false;
  wheel = 0;

  keyDown(code: string): void {
    if (!this.down.has(code)) this.pressed.add(code);
    this.down.add(code);
  }

  keyUp(code: string): void {
    this.down.delete(code);
  }

  mouseMove(dx: number, dy: number): void {
    // Clamp pathological deltas some browsers emit right after pointer lock.
    if (Math.abs(dx) > 800 || Math.abs(dy) > 800) return;
    this.mouseDX += dx;
    this.mouseDY += dy;
  }

  mouseButton(button: number, isDown: boolean): void {
    if (button === 0) this.fireHeld = isDown;
    if (button === 2) this.aimHeld = isDown;
  }

  wheelScroll(deltaY: number): void {
    this.wheel += Math.sign(deltaY);
  }

  isDown(codes: readonly string[]): boolean {
    return codes.some((c) => this.down.has(c));
  }

  /** True once per physical press of any of `codes` (consumes the edge). */
  consumePress(codes: readonly string[]): boolean {
    let hit = false;
    for (const c of codes) {
      if (this.pressed.has(c)) {
        this.pressed.delete(c);
        hit = true;
      }
    }
    return hit;
  }

  consumeMouse(): { dx: number; dy: number } {
    const r = { dx: this.mouseDX, dy: this.mouseDY };
    this.mouseDX = 0;
    this.mouseDY = 0;
    return r;
  }

  consumeWheel(): number {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }

  /** Requested weapon slot from number keys this tick. */
  consumeWeaponSelect(): WeaponId | null {
    if (this.consumePress(KEY_BINDINGS.weapon1)) return 'rifle';
    if (this.consumePress(KEY_BINDINGS.weapon2)) return 'pistol';
    if (this.consumePress(KEY_BINDINGS.weapon3)) return 'sniper';
    return null;
  }

  /** Releases everything (blur, pause, round end) so no key stays stuck. */
  releaseAll(): void {
    this.down.clear();
    this.pressed.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.fireHeld = false;
    this.aimHeld = false;
    this.wheel = 0;
  }

  /** Clears pending edges without releasing held keys. */
  clearEdges(): void {
    this.pressed.clear();
    this.wheel = 0;
  }
}
