/** The seven bot behaviour states (spec §6). */
export const BOT_STATES = ['patrol', 'investigate', 'engage', 'takeCover', 'flank', 'retreat', 'dead'] as const;
export type BotStateName = (typeof BOT_STATES)[number];

/** Everything the transition function needs. Stochastic choices are pre-rolled by the bot. */
export interface BrainContext {
  state: BotStateName;
  alive: boolean;
  health: number;
  retreatHealth: number;
  /** Retreat is allowed (cool-down elapsed). */
  canRetreat: boolean;
  canSeeTarget: boolean;
  hasLastKnown: boolean;
  /** Seconds since the target was last seen. */
  timeSinceSeen: number;
  /** A gunshot / footstep / call-out was heard since the last decision. */
  heardNoise: boolean;
  /** Pre-rolled: the bot decided to seek cover after being hit. */
  wantsCover: boolean;
  /** Pre-rolled: the bot decided to flank after losing sight. */
  wantsFlank: boolean;
  /** Reached the destination of the current movement state. */
  arrived: boolean;
  /** No valid destination could be found for the current movement state. */
  destinationFailed: boolean;
  timeInState: number;
  /** How long to hold a cover / retreat position once reached. */
  holdTime: number;
  /** The investigation search time has elapsed. */
  searchDone: boolean;
}

/** Grace period after losing sight before giving up the engagement. */
export const LOST_SIGHT_GRACE = 0.8;
export const FLANK_TIMEOUT = 20;
export const MOVE_STATE_TIMEOUT = 12;

/**
 * Pure finite-state-machine transition function. Deterministic for a given context so the
 * behaviour table can be unit tested exhaustively.
 */
export function decideState(ctx: BrainContext): BotStateName {
  if (!ctx.alive || ctx.state === 'dead') return 'dead';

  const holdingPosition = ctx.state === 'takeCover' || ctx.state === 'retreat';
  const holdFinished =
    ctx.destinationFailed || (ctx.arrived && ctx.timeInState >= ctx.holdTime) || ctx.timeInState > MOVE_STATE_TIMEOUT;

  if (ctx.canSeeTarget) {
    if (ctx.state !== 'retreat' && ctx.canRetreat && ctx.health <= ctx.retreatHealth) return 'retreat';
    if (holdingPosition) return holdFinished ? 'engage' : ctx.state;
    if (ctx.wantsCover) return 'takeCover';
    return 'engage';
  }

  if (holdingPosition) {
    if (!holdFinished) return ctx.state;
    return ctx.hasLastKnown ? 'investigate' : 'patrol';
  }

  if (ctx.state === 'engage') {
    if (ctx.timeSinceSeen < LOST_SIGHT_GRACE) return 'engage';
    if (ctx.wantsFlank && ctx.hasLastKnown) return 'flank';
    return ctx.hasLastKnown ? 'investigate' : 'patrol';
  }

  if (ctx.state === 'flank') {
    if (ctx.arrived || ctx.destinationFailed || ctx.timeInState > FLANK_TIMEOUT) return 'investigate';
    return 'flank';
  }

  if (ctx.heardNoise) return 'investigate';

  if (ctx.state === 'investigate') {
    if (ctx.searchDone || ctx.destinationFailed) return 'patrol';
    return 'investigate';
  }

  return 'patrol';
}
