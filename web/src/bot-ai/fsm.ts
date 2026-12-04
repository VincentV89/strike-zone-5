// The state machine: the closed edge set, entry actions and the handler dispatch (rules BR-BA-19
// to BR-BA-24, BR-BA-45, BR-BA-72; decisions D-BA-9, D-BA-33; SDD-BA-4; GT-BA-14).
//
// transition() is the only writer of `state`. It refuses a self edge and any edge that is not in
// the table, and changes nothing then. There are 14 edges between living states and six edges to
// Dead (any living state to Dead). The retreat check runs before the handler (BR-BA-23).
// Search-class handlers (Patrol, Investigate) get Senses and no target; combat-class handlers get
// the target reading and are entered only through a see() sighting.

import { BOT_CONFIG } from './bot-config';
import type { MutableBot } from './bot-instance';
import { beginSearch, investigateStep, patrolStep } from './patrol';
import { horizSq } from './perception';
import { clearRoute, freezeVec, planTo, startTracking } from './steering';
import {
  engageStep,
  enterEngageHistory,
  flankStep,
  planRetreat,
  retreatStep,
  setCoverArrived,
  takeCoverStep,
} from './tactics';
import type { BotState, Senses, StateChange, TargetReading, TickCtx } from './bot-types';

/** True for the 14 living edges and the six edges to Dead (BR-BA-24). A self edge is not an edge. */
export function isEdge(from: BotState, to: BotState): boolean {
  if (to === 'Dead') return from !== 'Dead';
  switch (from) {
    case 'Patrol':
      return to === 'Engage' || to === 'Investigate';
    case 'Investigate':
      return to === 'Engage' || to === 'Patrol';
    case 'Engage':
      return to === 'Investigate' || to === 'TakeCover' || to === 'Flank' || to === 'Retreat';
    case 'TakeCover':
      return to === 'Engage' || to === 'Retreat';
    case 'Flank':
      return to === 'Engage' || to === 'Retreat';
    case 'Retreat':
      return to === 'TakeCover' || to === 'Patrol';
    case 'Dead':
      return false;
  }
}

// Entry into Investigate: from Patrol the route is already set (D-BA-29); from Engage the target
// is the last known position when it exists and has a path, else the bot searches where it stands.
function enterInvestigate(bot: MutableBot, tc: TickCtx, from: BotState): void {
  if (from === 'Engage') {
    const last = bot.lastKnownPos;
    clearRoute(bot);
    const here = BOT_CONFIG.search.hereRadius;
    const planned = last !== null && horizSq(bot.pos, last) > here * here && planTo(bot, tc, last);
    bot.investigateTarget = freezeVec(planned && last !== null ? last : bot.pos);
  }
  if (bot.route.length > 0 && bot.destination !== null) {
    bot.phase = 'walking';
    bot.searchUntilTick = null;
    startTracking(bot, tc.tick);
  } else {
    beginSearch(bot, tc.tick);
  }
}

function enterEngage(bot: MutableBot, tc: TickCtx, from: BotState, target: TargetReading): void {
  if (from === 'Patrol' || from === 'Investigate') bot.contactTick = tc.tick;
  clearRoute(bot);
  bot.phase = 'standing';
  bot.nextRepositionTick = tc.tick + bot.ticks.repositionTicks;
  bot.burstCount = 0;
  bot.pauseUntilTick = 0;
  bot.flankGoal = null;
  enterEngageHistory(bot, target);
}

function enterPatrol(bot: MutableBot): void {
  clearRoute(bot);
  bot.phase = 'walking';
  bot.dwellUntilTick = 0;
  bot.crowdTicks = 0;
  bot.flankGoal = null;
  bot.investigateTarget = null;
  bot.searchUntilTick = null;
}

function enterTakeCover(bot: MutableBot, from: BotState): void {
  bot.coverRepositions = 0;
  if (from === 'Retreat') {
    clearRoute(bot);
    setCoverArrived(bot);
    return;
  }
  bot.phase = 'moving';
  bot.coverArrived = false;
  bot.exposureSampled = false;
  bot.exposureSample = false;
  bot.exposedTicks = 0;
  bot.safeTicks = 0;
}

function enterRetreat(bot: MutableBot, tc: TickCtx, target: TargetReading): void {
  bot.retreatUsed = true;
  bot.retreatStartTick = tc.tick;
  bot.unseenTicks = 0;
  bot.phase = 'moving';
  clearRoute(bot);
  planRetreat(bot, tc, target);
}

/**
 * Changes the state along one edge and runs the entry action (D-BA-9). Returns the change, or
 * null (and changes nothing) for a self edge or an edge that is not in the table (GT-BA-14).
 */
export function transition(
  bot: MutableBot,
  to: BotState,
  tc: TickCtx,
  target: TargetReading,
): StateChange | null {
  const from = bot.state;
  if (!isEdge(from, to)) return null;
  switch (to) {
    case 'Patrol':
      enterPatrol(bot);
      break;
    case 'Investigate':
      enterInvestigate(bot, tc, from);
      break;
    case 'Engage':
      enterEngage(bot, tc, from, target);
      break;
    case 'TakeCover':
      enterTakeCover(bot, from);
      break;
    case 'Flank':
      bot.phase = 'moving';
      break;
    case 'Retreat':
      enterRetreat(bot, tc, target);
      break;
    case 'Dead':
      clearRoute(bot);
      bot.phase = 'standing';
      break;
  }
  bot.state = to;
  bot.stateSinceTick = tc.tick;
  return { from, to };
}

/** The retreat check (BR-BA-23, BR-BA-45): strictly below the threshold, once per bot. */
export function retreatDue(bot: MutableBot): boolean {
  const combat = bot.state === 'Engage' || bot.state === 'TakeCover' || bot.state === 'Flank';
  return combat && !bot.retreatUsed && bot.health < BOT_CONFIG.health * bot.params.retreatBelow;
}

/** Runs the handler of the current state. It requests a transition or moves for this tick. */
export function runHandler(
  bot: MutableBot,
  tc: TickCtx,
  senses: Senses,
  target: TargetReading,
): BotState | null {
  switch (bot.state) {
    case 'Patrol':
      return patrolStep(bot, tc, senses);
    case 'Investigate':
      return investigateStep(bot, tc, senses);
    case 'Engage':
      return engageStep(bot, tc, target);
    case 'TakeCover':
      return takeCoverStep(bot, tc, target);
    case 'Flank':
      return flankStep(bot, tc, target);
    case 'Retreat':
      return retreatStep(bot, tc, senses);
    case 'Dead':
      return null;
  }
}
