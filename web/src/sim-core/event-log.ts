// Event log (decisions D-8, SDD-SIM-8).
//
// Simulation units write with emit. Presentation reads with drain, once per frame. Only tests
// read all, and only when the log was built with retainAll true. emit stores whatever it is
// given: it never validates and never throws (use isSimEvent in tests to check a stream).

import { InvariantError } from './errors';
import type { SimEvent } from './sim-event';

export interface EventLogOptions {
  readonly retainAll?: boolean;
}

export class EventLog {
  #pending: SimEvent[] = [];
  // null unless retainAll is exactly true, so production never keeps history.
  #retained: SimEvent[] | null;

  constructor(opts?: EventLogOptions) {
    this.#retained = opts?.retainAll === true ? [] : null;
  }

  emit(e: SimEvent): void {
    this.#pending.push(e);
    if (this.#retained !== null) this.#retained.push(e);
  }

  /** Hands over every event emitted since the last drain, in emit order. The caller owns it. */
  drain(): readonly SimEvent[] {
    const out = this.#pending;
    this.#pending = [];
    return out;
  }

  /** The whole history. Throws InvariantError unless the log was built with retainAll true. */
  get all(): readonly SimEvent[] {
    if (this.#retained === null) {
      throw new InvariantError('EventLog.all: the log was not created with retainAll true');
    }
    return this.#retained;
  }

  /** Drops undrained and retained events (round reset). Arrays handed out earlier keep theirs. */
  clear(): void {
    this.#pending = [];
    if (this.#retained !== null) this.#retained = [];
  }
}
