// The voice pool (BR-AU-POOL-01 to 06, decisions D-AU-12, D-AU-13, SDD-AU-8).
//
// At most MAX_VOICES voices are active. A voice is active from commit until its stop time. When
// the pool is full, the victim is the voice with the lowest priority (ties: earliest stop time,
// then earliest admitted); it is stolen only when its priority is STRICTLY lower than the new
// cue's, otherwise the new cue is dropped. admit is a query: it changes nothing. The engine calls
// port.play after admit and commits the returned id afterwards, and commit re-checks the cap
// because a port callback can re-enter the engine between the two.

import { AUDIO_CONFIG } from './audio-config';
import type { CommitResult, PoolVerdict, Priority } from './audio-types';

interface Voice {
  readonly id: number;
  readonly priority: Priority;
  readonly stopS: number;
  readonly order: number;
}

const OK: PoolVerdict = Object.freeze({ kind: 'ok' } as const);
const DROP: PoolVerdict = Object.freeze({ kind: 'drop' } as const);

/** True when voice a is a better steal victim than voice b. */
function isWeaker(a: Voice, b: Voice): boolean {
  if (a.priority !== b.priority) return a.priority < b.priority;
  if (a.stopS !== b.stopS) return a.stopS < b.stopS;
  return a.order < b.order;
}

export class VoicePool {
  #voices: Voice[] = [];
  #next = 0;

  size(): number {
    return this.#voices.length;
  }

  has(id: number): boolean {
    for (let i = 0; i < this.#voices.length; i++) {
      if (this.#voices[i]?.id === id) return true;
    }
    return false;
  }

  /** Removes voices whose stop time is at or before now. */
  expire(now: number): void {
    const kept: Voice[] = [];
    for (let i = 0; i < this.#voices.length; i++) {
      const voice = this.#voices[i];
      if (voice !== undefined && voice.stopS > now) kept.push(voice);
    }
    this.#voices = kept;
  }

  /** Decides what a new cue of this priority does when it asks for a voice. */
  admit(priority: Priority): PoolVerdict {
    if (this.#voices.length < AUDIO_CONFIG.MAX_VOICES) return OK;
    let victim: Voice | null = null;
    for (let i = 0; i < this.#voices.length; i++) {
      const voice = this.#voices[i];
      if (voice !== undefined && (victim === null || isWeaker(voice, victim))) victim = voice;
    }
    if (victim === null || victim.priority >= priority) return DROP;
    return Object.freeze({ kind: 'steal', id: victim.id } as const);
  }

  /** Removes a voice by id (the victim of a steal). */
  remove(id: number): void {
    const kept: Voice[] = [];
    for (let i = 0; i < this.#voices.length; i++) {
      const voice = this.#voices[i];
      if (voice !== undefined && voice.id !== id) kept.push(voice);
    }
    this.#voices = kept;
  }

  /** Records a started voice. A duplicate id or a full pool is refused and nothing is stored. */
  commit(id: number, stopS: number, priority: Priority): CommitResult {
    if (this.has(id)) return 'duplicate';
    if (this.#voices.length >= AUDIO_CONFIG.MAX_VOICES) return 'full';
    this.#voices.push(Object.freeze({ id, priority, stopS, order: this.#next }));
    this.#next = this.#next + 1;
    return 'ok';
  }
}
