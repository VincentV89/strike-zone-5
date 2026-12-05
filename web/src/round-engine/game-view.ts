// Views of the round: GameView, TimerView and RoundResultView, and their pure builders (rules
// BR-RE-19, BR-RE-49, BR-RE-66 to BR-RE-72; decisions D-RE-11, D-RE-13; amendment AM-RE-4;
// SDD-RE-19; security design section 6).
//
// Every builder takes the values of the NEXT view as arguments, reads no engine field, and calls
// nothing but Object.freeze and ceilSec. There is no loop, no `at` and no readProp here, so after
// the session counters changed (finishRound in assembleStep) nothing in this file can throw
// (ST-RE-22). Views are frozen at depth two by these builders; the player view, the bot views, the
// statistics and the session counters arrive already frozen by their owners. A view holds no
// reference to a live object.
//
// Display seconds use integer arithmetic only: ceilSec(n) = ceil(n / 60) without Math.floor or
// Math.ceil (the scan kit allows Math.min only here).

import type { BotView } from '../bot-director/index';
import type { RoundStats, SessionCounters } from '../match-stats/index';
import type { PlayerView } from '../player/index';
import type { EndCondition } from './end-condition';
import type { Phase } from './round-config';

export interface TimerView {
  readonly remainingTicks: number;
  /** Integer ceiling of remainingTicks / 60. */
  readonly remainingSec: number;
  readonly totalTicks: number;
  readonly totalSec: number;
}

export interface GameView {
  /** Steps processed since create or reset. */
  readonly tick: number;
  readonly phase: Phase;
  /** 3, 2, 1 in Countdown, else 0. */
  readonly countdownSec: number;
  readonly timer: TimerView;
  readonly mapId: string;
  readonly player: PlayerView;
  /** Roster order, dead bots included. */
  readonly bots: readonly BotView[];
  readonly enemiesRemaining: number;
  readonly stats: RoundStats;
  readonly session: SessionCounters;
}

export interface RoundResultView {
  readonly result: 'Victory' | 'Defeat';
  readonly reason: EndCondition['reason'];
  readonly stats: RoundStats;
  readonly enemiesRemaining: number;
  readonly durationTicks: number;
  readonly durationSec: number;
  /** The counters after this round was counted. */
  readonly session: SessionCounters;
  readonly endedAtTick: number;
}

/** Integer ceiling of n / 60 for a non-negative integer n, 0 for anything at or below 0. */
export function ceilSec(n: number): number {
  return n <= 0 ? 0 : (n + 59 - ((n + 59) % 60)) / 60;
}

export function buildView(
  tick: number,
  phase: Phase,
  countdownTicks: number,
  timerTicks: number,
  totalTicks: number,
  mapId: string,
  player: PlayerView,
  bots: readonly BotView[],
  enemies: number,
  stats: RoundStats,
  session: SessionCounters,
): GameView {
  return Object.freeze({
    tick,
    phase,
    countdownSec: phase === 'Countdown' ? ceilSec(countdownTicks) : 0,
    timer: Object.freeze({
      remainingTicks: timerTicks,
      remainingSec: ceilSec(timerTicks),
      totalTicks,
      totalSec: ceilSec(totalTicks),
    }),
    mapId,
    player,
    bots,
    enemiesRemaining: enemies,
    stats,
    session,
  });
}

/** durationTicks is the total minus the timer before the ending step's own decrement (BR-RE-50). */
export function buildResult(
  end: EndCondition,
  stats: RoundStats,
  enemies: number,
  durationTicks: number,
  session: SessionCounters,
  endedAtTick: number,
): RoundResultView {
  return Object.freeze({
    result: end.result,
    reason: end.reason,
    stats,
    enemiesRemaining: enemies,
    durationTicks,
    durationSec: durationTicks / 60,
    session,
    endedAtTick,
  });
}
