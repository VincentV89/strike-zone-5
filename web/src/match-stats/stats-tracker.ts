// StatsTracker: folds the events of a round into figures and holds the page-session counters
// (rules BR-RE-57 to BR-RE-67; decisions D-RE-11 to D-RE-13; SDD-RE-9, SDD-RE-19; gate GT-RE-10;
// amendments AM-RE-1, AM-SDD-RE-7; security design sections 5.1, 7.4).
//
// The fold never throws: an event is checked by isSimEvent, then each field that is used is read
// once more through readProp and judged by an accept form, so an object that answers differently
// on a second read is ignored (a hostile getter, a flipping proxy). A list that is not an array,
// or longer than MAX_EVENTS_PER_CALL, is ignored as a whole. Counters go through bump
// (saturating) and damage through addDamage (capped). finishRound counts a round once and is the
// last tracker mutation of a step (SDD-RE-19). resetRound never touches the counters.
//
// The only fail call of the directory outside the helper block is in the constructor, and the
// engine hands it a validated frozen literal, so the engine never reaches it.

import { isSimEvent } from '../sim-core/index';
import {
  STATS_CONFIG,
  addDamage,
  bump,
  computeAccuracy,
  fail,
  isCounter,
  readIndexed,
  readProp,
} from './round-stats';
import type { RoundStats, SessionCounters } from './round-stats';

export class StatsTracker {
  // Plain own data fields at run time: the modifiers exist for the compiler only.
  private won: number;
  private lost: number;
  private kills: number;
  private deaths: number;
  private headshots: number;
  private shotsFired: number;
  private shotsHit: number;
  private damageDealt: number;
  private damageReceived: number;
  private finished: boolean;

  /** Throws InvariantError with one literal message for counters that are not two safe integers. */
  constructor(session: unknown) {
    const won = readProp(session, 'won');
    const lost = readProp(session, 'lost');
    if (!isCounter(won) || !isCounter(lost)) fail('StatsTracker: session counters are not usable');
    this.won = won;
    this.lost = lost;
    this.kills = 0;
    this.deaths = 0;
    this.headshots = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.damageDealt = 0;
    this.damageReceived = 0;
    this.finished = false;
  }

  /** Counts each event once, in order. Never throws; hostile or unknown events are ignored. */
  onEvents(events: unknown): void {
    const length = readProp(events, 'length');
    if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) return;
    if (length > STATS_CONFIG.MAX_EVENTS_PER_CALL) return;
    for (let i = 0; i < length; i++) this.fold(readIndexed(events, i));
  }

  private fold(e: unknown): void {
    if (!isSimEvent(e)) return;
    const type = readProp(e, 'type');
    if (type === 'ShotFired') {
      if (readProp(e, 'shooterId') === STATS_CONFIG.PLAYER_ID) {
        this.shotsFired = bump(this.shotsFired);
      }
    } else if (type === 'ShotHit') {
      const target = readProp(e, 'targetId');
      const damage = readProp(e, 'damage');
      if (typeof target !== 'string' || typeof damage !== 'number') return;
      if (!(damage >= 0 && damage <= STATS_CONFIG.MAX_EVENT_DAMAGE)) return;
      if (target === STATS_CONFIG.PLAYER_ID) {
        this.damageReceived = addDamage(this.damageReceived, damage);
      } else {
        this.shotsHit = bump(this.shotsHit);
        this.damageDealt = addDamage(this.damageDealt, damage);
      }
    } else if (type === 'EntityKilled') {
      const target = readProp(e, 'targetId');
      const killer = readProp(e, 'killerId');
      const headshot = readProp(e, 'headshot');
      if (typeof target !== 'string' || typeof killer !== 'string') return;
      if (typeof headshot !== 'boolean') return;
      if (target === STATS_CONFIG.PLAYER_ID) {
        this.deaths = bump(this.deaths);
      } else if (killer === STATS_CONFIG.PLAYER_ID) {
        this.kills = bump(this.kills);
        if (headshot) this.headshots = bump(this.headshots);
      }
    }
  }

  /** A fresh frozen snapshot on every call. */
  round(): RoundStats {
    return Object.freeze({
      kills: this.kills,
      deaths: this.deaths,
      headshots: this.headshots,
      shotsFired: this.shotsFired,
      shotsHit: this.shotsHit,
      accuracy: computeAccuracy(this.shotsHit, this.shotsFired),
      damageDealt: this.damageDealt,
      damageReceived: this.damageReceived,
    });
  }

  /** A fresh frozen copy of the page-session counters. */
  session(): SessionCounters {
    return Object.freeze({ won: this.won, lost: this.lost });
  }

  /**
   * Counts the round once: 'Victory' adds to won, 'Defeat' adds to lost. A repeat call in the same
   * round, and any other argument, change nothing. Returns the counters. Never throws.
   */
  finishRound(result: unknown): SessionCounters {
    if (!this.finished) {
      if (result === 'Victory') {
        this.won = bump(this.won);
        this.finished = true;
      } else if (result === 'Defeat') {
        this.lost = bump(this.lost);
        this.finished = true;
      }
    }
    return this.session();
  }

  /** Zeroes the round figures and re-arms finishRound. The counters stay. */
  resetRound(): void {
    this.kills = 0;
    this.deaths = 0;
    this.headshots = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.damageDealt = 0;
    this.damageReceived = 0;
    this.finished = false;
  }
}
