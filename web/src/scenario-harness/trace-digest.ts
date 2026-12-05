// The trajectory digest and the structural comparer (BR-SH-47, BR-SH-50, BR-SH-51).
//
// The digest is FNV-1a 32 over the exact decimal text of every number (String(n), with -0 kept
// apart from 0), so a one-coordinate change changes it. Equality is always between two runs of the
// same process: no golden digest or seed-derived literal is recorded anywhere in this unit. The
// comparer never builds JSON text: finite numbers compare by Object.is, so +0 and -0 differ.

import type { GameView, SimEvent } from '../round-engine/index';
import { numText } from './harness-config';

export const FNV_OFFSET_BASIS = 0x811c9dc5;
export const FNV_PRIME = 0x01000193;

const MAX_COMPARE_DEPTH = 4;

export function fnvText(hash: number, text: string): number {
  let h = hash;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), FNV_PRIME) >>> 0;
  }
  return h;
}

/** One digest per round and one for the whole run. The run digest also sees a separator per round. */
export class TraceDigest {
  #round = FNV_OFFSET_BASIS;
  #run = FNV_OFFSET_BASIS;

  add(text: string): void {
    this.#round = fnvText(this.#round, text);
    this.#run = fnvText(this.#run, text);
  }

  /** The round digest so far; the run digest is unaffected. */
  roundValue(): number {
    return this.#round;
  }

  /** Closes the round: returns its digest and restarts the round hash. */
  endRound(): number {
    const value = this.#round;
    this.#run = fnvText(this.#run, '|');
    this.#round = FNV_OFFSET_BASIS;
    return value;
  }

  runValue(): number {
    return this.#run;
  }

  /** Folds one step: the phase, every bot (id, state, position), the player position and the events. */
  addStep(view: GameView, events: readonly SimEvent[]): void {
    let text = String(view.tick) + view.phase;
    const bots = view.bots;
    for (let i = 0; i < bots.length; i++) {
      const bot = bots[i];
      if (bot === undefined) continue;
      text +=
        ';' + bot.id + ',' + bot.state + ',' + numText(bot.pos.x) + ',' + numText(bot.pos.y) + ',' + numText(bot.pos.z);
    }
    const pos = view.player.pos;
    text += ';p,' + numText(pos.x) + ',' + numText(pos.y) + ',' + numText(pos.z);
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      if (event === undefined) continue;
      text += ';e,' + event.type + ',' + String(event.tick);
    }
    this.add(text + '\n');
  }
}

function hasOwn(target: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(target, key);
}

/** Structural equality to a bounded depth. Numbers by Object.is; key order is irrelevant. */
export function valuesEqual(a: unknown, b: unknown, depth: number): boolean {
  if (typeof a === 'number' || typeof b === 'number') return Object.is(a, b);
  if (typeof a !== 'object' || typeof b !== 'object') return a === b;
  if (a === null || b === null) return a === b;
  if (depth >= MAX_COMPARE_DEPTH) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const key = keysA[i];
    if (key === undefined || !hasOwn(b, key)) return false;
    if (!valuesEqual(Reflect.get(a, key), Reflect.get(b, key), depth + 1)) return false;
  }
  return true;
}

/** The index of the first difference between two event arrays, or -1 when they are equal. */
export function firstEventMismatch(a: readonly SimEvent[], b: readonly SimEvent[]): number {
  const common = a.length < b.length ? a.length : b.length;
  for (let i = 0; i < common; i++) {
    if (!valuesEqual(a[i], b[i], 0)) return i;
  }
  return a.length === b.length ? -1 : common;
}
