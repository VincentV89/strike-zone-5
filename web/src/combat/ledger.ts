// DamageLedger (rule BR-WC-76; decisions D-WC-18, SDD-WC-14; requirement SEC-WC-08).
//
// One key per applied (shot id, target id) for the round. The round engine creates it with the
// round and calls clear() on reset. A key is the shot id, a colon and the target id: a safe
// integer has no colon, so two different pairs never give one key. A missed clear() silently
// loses damage in the next round (shot ids restart at 0): a repeat of a stored pair is refused
// with false and stores nothing. The cap of 16,384 (against about 2,620 shots per round) only
// bounds a leak of unique ids; it does not detect a missed clear.

import { COMBAT_CONFIG, failAt, isId } from './combat-config';

export class DamageLedger {
  #keys: Set<string> = new Set();

  /**
   * True the first time a pair is seen. False for a repeat and for an invalid id (nothing is
   * stored then). A new key at the entry limit throws InvariantError.
   */
  tryApply(shotId: number, targetId: string): boolean {
    if (!(typeof shotId === 'number' && Number.isSafeInteger(shotId) && shotId >= 0)) return false;
    if (!isId(targetId)) return false;
    const key = shotId + ':' + targetId;
    if (this.#keys.has(key)) return false;
    if (this.#keys.size >= COMBAT_CONFIG.MAX_LEDGER_ENTRIES) {
      failAt('DamageLedger: entry limit reached', COMBAT_CONFIG.MAX_LEDGER_ENTRIES);
    }
    this.#keys.add(key);
    return true;
  }

  clear(): void {
    this.#keys.clear();
  }

  get size(): number {
    return this.#keys.size;
  }
}
