import { BASE_RADIANS_PER_PIXEL } from '../config/settings';
import { emptyInputFrame, type PlayerInputFrame } from './inputFrame';

const GAME_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'Space',
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'KeyC',
  'KeyR',
  'Digit1',
  'Digit2',
  'Digit3',
]);

/**
 * Collects keyboard / mouse state and pointer lock, producing one PlayerInputFrame per frame.
 * Mouse deltas are accumulated between frames and consumed exactly once (no input lag).
 */
export class InputManager {
  private readonly keys = new Set<string>();
  private mouseButtons = 0;
  private lookX = 0;
  private lookY = 0;
  private wheel = 0;
  private pendingSlot = -1;
  private pendingReload = false;
  private pendingJump = false;
  sensitivity = 1;
  /** Gameplay input is only captured while enabled (in a live round). */
  enabled = false;
  /** Allow mouse look / fire without pointer lock (automated browser tests). */
  allowUnlockedInput = false;
  private readonly listeners: Array<[EventTarget, string, EventListener]> = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.listen(window, 'keydown', (e) => this.onKeyDown(e as KeyboardEvent));
    this.listen(window, 'keyup', (e) => this.onKeyUp(e as KeyboardEvent));
    this.listen(window, 'blur', () => this.reset());
    this.listen(document, 'mousemove', (e) => this.onMouseMove(e as MouseEvent));
    this.listen(canvas, 'mousedown', (e) => this.onMouseDown(e as MouseEvent));
    this.listen(window, 'mouseup', (e) => this.onMouseUp(e as MouseEvent));
    this.listen(canvas, 'contextmenu', (e) => e.preventDefault());
    this.listen(canvas, 'wheel', (e) => this.onWheel(e as WheelEvent));
  }

  private listen(target: EventTarget, type: string, handler: EventListener): void {
    const options: AddEventListenerOptions | undefined = type === 'wheel' ? { passive: false } : undefined;
    target.addEventListener(type, handler, options);
    this.listeners.push([target, type, handler]);
  }

  get pointerLocked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  private get capturing(): boolean {
    return this.enabled && (this.pointerLocked || this.allowUnlockedInput);
  }

  requestPointerLock(): void {
    if (this.pointerLocked) return;
    try {
      const result = this.canvas.requestPointerLock() as unknown;
      if (result instanceof Promise) {
        result.catch((err: unknown) => console.warn('[input] pointer lock request rejected', err));
      }
    } catch (err) {
      console.warn('[input] pointer lock unavailable', err);
    }
  }

  exitPointerLock(): void {
    if (this.pointerLocked) document.exitPointerLock();
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (!this.enabled) return;
    if (GAME_KEYS.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    this.keys.add(e.code);
    if (e.code === 'KeyR') this.pendingReload = true;
    if (e.code === 'Space') this.pendingJump = true;
    if (e.code === 'Digit1') this.pendingSlot = 0;
    if (e.code === 'Digit2') this.pendingSlot = 1;
    if (e.code === 'Digit3') this.pendingSlot = 2;
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.capturing) return;
    this.lookX += e.movementX || 0;
    this.lookY += e.movementY || 0;
  }

  private onMouseDown(e: MouseEvent): void {
    if (!this.capturing) return;
    e.preventDefault();
    this.mouseButtons |= 1 << e.button;
  }

  private onMouseUp(e: MouseEvent): void {
    this.mouseButtons &= ~(1 << e.button);
  }

  private onWheel(e: WheelEvent): void {
    if (!this.capturing) return;
    e.preventDefault();
    if (e.deltaY !== 0) this.wheel += Math.sign(e.deltaY);
  }

  reset(): void {
    this.keys.clear();
    this.mouseButtons = 0;
    this.lookX = this.lookY = this.wheel = 0;
    this.pendingSlot = -1;
    this.pendingReload = this.pendingJump = false;
  }

  /** Builds this frame's input and clears per-frame accumulators. */
  sample(out: PlayerInputFrame = emptyInputFrame()): PlayerInputFrame {
    const k = this.keys;
    const active = this.capturing;
    out.moveX = active ? (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0) : 0;
    out.moveZ = active ? (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0) : 0;
    out.jump = active && (this.pendingJump || k.has('Space'));
    out.sprint = active && (k.has('ShiftLeft') || k.has('ShiftRight'));
    out.crouch = active && (k.has('ControlLeft') || k.has('ControlRight') || k.has('KeyC'));
    out.fire = active && (this.mouseButtons & 1) !== 0;
    out.scope = active && (this.mouseButtons & 4) !== 0;
    out.reload = active && this.pendingReload;
    out.selectWeapon = active ? this.pendingSlot : -1;
    out.cycleWeapon = active ? Math.sign(this.wheel) : 0;
    const scale = BASE_RADIANS_PER_PIXEL * this.sensitivity;
    out.lookYaw = active ? this.lookX * scale : 0;
    out.lookPitch = active ? this.lookY * scale : 0;
    this.lookX = this.lookY = this.wheel = 0;
    this.pendingSlot = -1;
    this.pendingReload = this.pendingJump = false;
    return out;
  }

  dispose(): void {
    for (const [target, type, handler] of this.listeners) target.removeEventListener(type, handler);
    this.listeners.length = 0;
  }
}
