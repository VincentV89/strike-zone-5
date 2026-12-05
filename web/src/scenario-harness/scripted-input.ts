// A builder for a list of SimInput frames (BR-SH-07, BR-SH-08; amendment AM-SH-1). Actions use
// SimInput field names, so the unit needs no edge to input-platform. Every frame is a frozen
// plain object with exactly the 13 own data fields and passes normalizeSimInput unchanged.

import type { SimInput } from '../sim-core/index';
import { HARNESS_CONFIG, fail, isCount } from './harness-config';
import type { PressAction, ScriptAction } from './harness-config';

interface Pending {
  moveForward: number;
  moveRight: number;
  lookDeltaX: number;
  lookDeltaY: number;
  fireHeld: boolean;
  firePressed: boolean;
  scopeHeld: boolean;
  reloadPressed: boolean;
  jumpPressed: boolean;
  sprintHeld: boolean;
  crouchHeld: boolean;
  selectSlot: 0 | 1 | 2 | 3;
  pointerLocked: boolean;
}

function blank(locked: boolean): Pending {
  return {
    moveForward: 0,
    moveRight: 0,
    lookDeltaX: 0,
    lookDeltaY: 0,
    fireHeld: false,
    firePressed: false,
    scopeHeld: false,
    reloadPressed: false,
    jumpPressed: false,
    sprintHeld: false,
    crouchHeld: false,
    selectSlot: 0,
    pointerLocked: locked,
  };
}

function freezeFrame(p: Pending): SimInput {
  const frame: SimInput = {
    moveForward: p.moveForward,
    moveRight: p.moveRight,
    lookDeltaX: p.lookDeltaX,
    lookDeltaY: p.lookDeltaY,
    fireHeld: p.fireHeld,
    firePressed: p.firePressed,
    scopeHeld: p.scopeHeld,
    reloadPressed: p.reloadPressed,
    jumpPressed: p.jumpPressed,
    sprintHeld: p.sprintHeld,
    crouchHeld: p.crouchHeld,
    selectSlot: p.selectSlot,
    pointerLocked: p.pointerLocked,
  };
  return Object.freeze(frame);
}

function isScriptAction(action: unknown): action is ScriptAction {
  return (
    action === 'forward' ||
    action === 'back' ||
    action === 'left' ||
    action === 'right' ||
    action === 'sprint' ||
    action === 'crouch' ||
    action === 'scope' ||
    action === 'fire'
  );
}

function applyAction(p: Pending, action: ScriptAction, first: boolean): void {
  switch (action) {
    case 'forward':
      p.moveForward += 1;
      break;
    case 'back':
      p.moveForward -= 1;
      break;
    case 'right':
      p.moveRight += 1;
      break;
    case 'left':
      p.moveRight -= 1;
      break;
    case 'sprint':
      p.sprintHeld = true;
      break;
    case 'crouch':
      p.crouchHeld = true;
      break;
    case 'scope':
      p.scopeHeld = true;
      break;
    case 'fire':
      p.fireHeld = true;
      p.firePressed = first;
      break;
  }
}

export class ScriptedInput {
  readonly #frames: SimInput[] = [];

  #room(ticks: number): void {
    if (!isCount(ticks, 1, HARNESS_CONFIG.SCRIPT_MAX_TICKS)) {
      fail('scripted input: tick count is not an integer in range');
    }
    if (this.#frames.length + ticks > HARNESS_CONFIG.SCRIPT_MAX_TICKS) {
      fail('scripted input: script is too long');
    }
  }

  idle(ticks: number): this {
    this.#room(ticks);
    for (let i = 0; i < ticks; i++) this.#frames.push(freezeFrame(blank(true)));
    return this;
  }

  hold(action: ScriptAction, ticks: number): this {
    return this.holdAll([action], ticks);
  }

  /** Several actions on the same ticks. Opposite actions cancel to 0. */
  holdAll(actions: readonly ScriptAction[], ticks: number): this {
    for (let k = 0; k < actions.length; k++) {
      if (!isScriptAction(actions[k])) fail('scripted input: action is not known');
    }
    this.#room(ticks);
    for (let i = 0; i < ticks; i++) {
      const p = blank(true);
      for (let k = 0; k < actions.length; k++) {
        const action = actions[k];
        if (isScriptAction(action)) applyAction(p, action, i === 0);
      }
      this.#frames.push(freezeFrame(p));
    }
    return this;
  }

  /** One tick with an edge. fire sets firePressed and fireHeld, reload and jump set their edge. */
  press(action: PressAction): this {
    this.#room(1);
    const p = blank(true);
    if (action === 'fire') {
      p.firePressed = true;
      p.fireHeld = true;
    } else if (action === 'reload') {
      p.reloadPressed = true;
    } else if (action === 'jump') {
      p.jumpPressed = true;
    } else {
      fail('scripted input: action is not known');
    }
    this.#frames.push(freezeFrame(p));
    return this;
  }

  slot(n: 1 | 2 | 3): this {
    if (n !== 1 && n !== 2 && n !== 3) fail('scripted input: action is not known');
    this.#room(1);
    const p = blank(true);
    p.selectSlot = n;
    this.#frames.push(freezeFrame(p));
    return this;
  }

  /** The deltas apply on the first tick of the range only. */
  look(dx: number, dy: number, ticks?: number): this {
    const n = ticks === undefined ? 1 : ticks;
    this.#room(n);
    for (let i = 0; i < n; i++) {
      const p = blank(true);
      if (i === 0) {
        p.lookDeltaX = dx;
        p.lookDeltaY = dy;
      }
      this.#frames.push(freezeFrame(p));
    }
    return this;
  }

  lock(locked: boolean, ticks: number): this {
    this.#room(ticks);
    for (let i = 0; i < ticks; i++) this.#frames.push(freezeFrame(blank(locked)));
    return this;
  }

  /** A fresh frozen array on every call. */
  build(): readonly SimInput[] {
    const copy: SimInput[] = [];
    for (let i = 0; i < this.#frames.length; i++) {
      const frame = this.#frames[i];
      if (frame !== undefined) copy.push(frame);
    }
    return Object.freeze(copy);
  }
}
