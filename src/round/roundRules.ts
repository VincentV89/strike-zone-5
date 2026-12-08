export type RoundPhase = 'idle' | 'loading' | 'countdown' | 'combat' | 'ended';

export const COUNTDOWN_SECONDS = 3;

export type RoundOutcome =
  | { result: 'victory'; reason: 'All enemies eliminated' }
  | { result: 'defeat'; reason: 'You were eliminated' | 'Time Expired' };

export interface OutcomeInput {
  playerHealth: number;
  botsAlive: number;
  timeRemaining: number;
}

/**
 * Evaluates the round outcome once per frame in the mandated order:
 * 1) player dead → defeat, 2) all bots dead → victory, 3) timer expired → defeat (Time Expired).
 * Returns null while the round continues.
 */
export function evaluateOutcome(input: OutcomeInput): RoundOutcome | null {
  if (input.playerHealth <= 0) return { result: 'defeat', reason: 'You were eliminated' };
  if (input.botsAlive <= 0) return { result: 'victory', reason: 'All enemies eliminated' };
  if (input.timeRemaining <= 0) return { result: 'defeat', reason: 'Time Expired' };
  return null;
}

/** Round clock: counts down only during combat; frozen during countdown and pause. */
export class RoundClock {
  phase: RoundPhase = 'idle';
  countdownRemaining = COUNTDOWN_SECONDS;
  timeRemaining: number;
  elapsedCombat = 0;

  constructor(public duration: number) {
    this.timeRemaining = duration;
  }

  reset(duration: number): void {
    this.duration = duration;
    this.timeRemaining = duration;
    this.countdownRemaining = COUNTDOWN_SECONDS;
    this.elapsedCombat = 0;
    this.phase = 'countdown';
  }

  /** Advances the clock. Returns true on the frame the countdown completes. */
  tick(dt: number): boolean {
    if (this.phase === 'countdown') {
      this.countdownRemaining -= dt;
      if (this.countdownRemaining <= 0) {
        this.countdownRemaining = 0;
        this.phase = 'combat';
        return true;
      }
      return false;
    }
    if (this.phase === 'combat') {
      this.timeRemaining = Math.max(0, this.timeRemaining - dt);
      this.elapsedCombat += dt;
    }
    return false;
  }
}
