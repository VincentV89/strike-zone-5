import { COUNTDOWN_SECONDS } from '../config/gameConfig';

export type RoundPhase = 'countdown' | 'live' | 'ended';
export type RoundOutcome = 'victory' | 'defeat';
export type RoundEndReason = 'allEliminated' | 'playerKilled' | 'timeExpired';

export interface RoundSnapshot {
  playerAlive: boolean;
  botsRemaining: number;
}

/**
 * Round lifecycle state machine: countdown -> live -> ended.
 * Timeout rule (decision D1): timer expiry with the player alive and bots remaining is a
 * Defeat with reason "timeExpired".
 */
export class RoundState {
  phase: RoundPhase = 'countdown';
  countdownRemaining: number;
  timeRemaining: number;
  elapsed = 0;
  outcome: RoundOutcome | null = null;
  reason: RoundEndReason | null = null;
  /** Seconds since the round ended. */
  sinceEnded = 0;

  constructor(
    readonly duration: number,
    countdown = COUNTDOWN_SECONDS,
  ) {
    if (!(duration > 0)) throw new Error('Round duration must be positive');
    this.countdownRemaining = countdown;
    this.timeRemaining = duration;
  }

  get isLive(): boolean {
    return this.phase === 'live';
  }

  /** Advances the round. Returns the phase transition that happened this step, if any. */
  update(dt: number, snapshot: RoundSnapshot): 'started' | 'ended' | null {
    switch (this.phase) {
      case 'countdown':
        this.countdownRemaining -= dt;
        if (this.countdownRemaining <= 0) {
          this.countdownRemaining = 0;
          this.phase = 'live';
          return 'started';
        }
        return null;
      case 'live':
        this.elapsed += dt;
        this.timeRemaining = Math.max(0, this.duration - this.elapsed);
        if (!snapshot.playerAlive) return this.end('defeat', 'playerKilled');
        if (snapshot.botsRemaining <= 0) return this.end('victory', 'allEliminated');
        if (this.timeRemaining <= 0) return this.end('defeat', 'timeExpired');
        return null;
      case 'ended':
        this.sinceEnded += dt;
        return null;
    }
  }

  private end(outcome: RoundOutcome, reason: RoundEndReason): 'ended' {
    this.phase = 'ended';
    this.outcome = outcome;
    this.reason = reason;
    this.sinceEnded = 0;
    return 'ended';
  }

  /** Test / debug helper. */
  setTimeRemaining(seconds: number): void {
    this.elapsed = Math.max(0, this.duration - seconds);
    this.timeRemaining = Math.max(0, seconds);
  }
}

export function describeEndReason(reason: RoundEndReason | null): string {
  switch (reason) {
    case 'allEliminated':
      return 'All enemies eliminated';
    case 'playerKilled':
      return 'You were eliminated';
    case 'timeExpired':
      return 'Time Expired';
    default:
      return '';
  }
}
