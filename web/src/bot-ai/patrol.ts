// Patrol and Investigate: destination picks, dwell, the noise guard, the search and the crowd
// rule (rules BR-BA-25 to BR-BA-29, BR-BA-54; decisions D-BA-21, D-BA-29; SDD-BA-4).
//
// These are the search-class handlers. They receive Senses (a sighting flag and a heard noise) and
// never the player's position (SDD-BA-4, scan ST-BA-21): a sighting only requests Engage, and the
// entry action into Engage, which has the target, is in fsm.ts.

import { findPath, nearestNode } from '../navigation/index';
import type { NavNode } from '../navigation/index';
import type { Vec3 } from '../sim-core/index';
import { BOT_CONFIG, at, cappedLength, pickIndex, readIndexed, readProp } from './bot-config';
import type { MutableBot } from './bot-instance';
import { distSq, horizSq } from './perception';
import {
  assignRoute,
  clearRoute,
  followRoute,
  freezeVec,
  planTo,
  replan,
  turnOnSpot,
} from './steering';
import type { BotState, Senses, TickCtx } from './bot-types';

/** True when a living bot with a smaller id stands within the crowd radius (BR-BA-54). */
export function crowdBlocked(bot: MutableBot, others: unknown): boolean {
  const n = cappedLength(others, BOT_CONFIG.noiseReadCap);
  const r = BOT_CONFIG.crowd.radius;
  for (let i = 0; i < n; i++) {
    const other = readIndexed(others, i);
    const id = readProp(other, 'id');
    const alive = readProp(other, 'alive');
    const p = readProp(other, 'pos');
    const x = readProp(p, 'x');
    const z = readProp(p, 'z');
    if (typeof id !== 'string' || typeof x !== 'number' || typeof z !== 'number') continue;
    if (alive !== true || !(id < bot.id)) continue;
    if (horizSq(bot.pos, { x, y: 0, z }) <= r * r) return true;
  }
  return false;
}

function isIgnored(bot: MutableBot, noise: Vec3, tick: number): boolean {
  const at0 = bot.ignoredNoisePos;
  if (at0 === null || tick > bot.ignoredNoiseUntil) return false;
  const r = BOT_CONFIG.noise.ignoreRadius;
  return distSq(noise, at0) <= r * r;
}

// A patrol candidate: not the nearest node, in another region and far enough (strict), or any
// other node (relaxed, used only when no strict candidate exists).
function isCandidate(
  node: NavNode,
  here: number,
  region: string,
  pos: Vec3,
  strict: boolean,
): boolean {
  if (node.id === here) return false;
  if (!strict) return true;
  const min = BOT_CONFIG.patrol.minDistance;
  return node.region !== region && distSq(node.pos, pos) >= min * min;
}

function countCandidates(
  nodes: readonly NavNode[],
  here: number,
  region: string,
  pos: Vec3,
  strict: boolean,
): number {
  const total = Math.min(nodes.length, BOT_CONFIG.nodeScanCap);
  let count = 0;
  for (let i = 0; i < total; i++) {
    if (isCandidate(at(nodes, i), here, region, pos, strict)) count += 1;
  }
  return count;
}

function nthCandidate(
  nodes: readonly NavNode[],
  k: number,
  here: number,
  region: string,
  pos: Vec3,
  strict: boolean,
): NavNode | null {
  const total = Math.min(nodes.length, BOT_CONFIG.nodeScanCap);
  let seen = 0;
  for (let i = 0; i < total; i++) {
    const node = at(nodes, i);
    if (!isCandidate(node, here, region, pos, strict)) continue;
    if (seen === k) return node;
    seen += 1;
  }
  return null;
}

// BR-BA-25: a node of another region at least 8 m away, one draw per try, at most three tries; no
// route in three tries is a 60 tick dwell.
function pickPatrolDestination(bot: MutableBot, tc: TickCtx): void {
  const nodes = tc.nav.nodes;
  const hereId = nearestNode(tc.nav, bot.pos);
  const region = hereId >= 0 ? at(nodes, hereId).region : '';
  let strict = true;
  let count = countCandidates(nodes, hereId, region, bot.pos, strict);
  if (count === 0) {
    strict = false;
    count = countCandidates(nodes, hereId, region, bot.pos, strict);
  }
  for (let t = 0; t < BOT_CONFIG.patrol.pickTries; t++) {
    if (count === 0) break;
    const k = pickIndex(bot.rng, count);
    const node = nthCandidate(nodes, k, hereId, region, bot.pos, strict);
    if (node !== null && planTo(bot, tc, node.pos)) {
      bot.phase = 'walking';
      return;
    }
  }
  bot.phase = 'dwelling';
  bot.dwellUntilTick = tc.tick + BOT_CONFIG.patrol.noPathDwell;
}

/** One tick of Patrol (BR-BA-25 to BR-BA-27). Returns a requested state or null. */
export function patrolStep(bot: MutableBot, tc: TickCtx, senses: Senses): BotState | null {
  if (senses.seen) return 'Engage';
  const heard = senses.heard;
  if (heard !== null && !isIgnored(bot, heard.pos, tc.tick)) {
    bot.pathQueries += 1;
    const path = findPath(tc.nav, bot.pos, heard.pos);
    if (path !== null) {
      // The route is kept as the first route of Investigate: no second query (D-BA-29).
      assignRoute(bot, path);
      bot.destination = freezeVec(heard.pos);
      bot.investigateTarget = freezeVec(heard.pos);
      return 'Investigate';
    }
    bot.ignoredNoisePos = freezeVec(heard.pos);
    bot.ignoredNoiseUntil = tc.tick + BOT_CONFIG.noise.ignoreTicks;
    // The failed query used one of the three path queries of this tick (SDD-BA-13): a bot that
    // still needs a destination picks one on the next tick.
    if (bot.destination === null && tc.tick >= bot.dwellUntilTick) return null;
  }
  if (tc.tick < bot.dwellUntilTick) {
    bot.phase = 'dwelling';
    bot.tracked = false;
    bot.crowdTicks = crowdBlocked(bot, tc.others) ? bot.crowdTicks + 1 : 0;
    if (bot.crowdTicks < BOT_CONFIG.crowd.ticks) return null;
    bot.crowdTicks = 0;
    bot.dwellUntilTick = tc.tick;
  }
  if (bot.destination === null) {
    pickPatrolDestination(bot, tc);
    if (bot.destination === null) return null;
  }
  bot.phase = 'walking';
  if (tc.replan && replan(bot, tc) === 'abandon') {
    clearRoute(bot);
    return null;
  }
  const moved = followRoute(bot, tc, BOT_CONFIG.patrolSpeed, null);
  if (moved === 'arrived') {
    clearRoute(bot);
    bot.phase = 'dwelling';
    bot.dwellUntilTick =
      tc.tick + BOT_CONFIG.patrol.dwellMin + pickIndex(bot.rng, BOT_CONFIG.patrol.dwellSpan);
  } else if (moved === 'abandon') {
    clearRoute(bot);
  }
  return null;
}

/** Starts the search on the spot: 480 ticks, one draw for the turn direction (BR-BA-28). */
export function beginSearch(bot: MutableBot, tick: number): void {
  bot.phase = 'searching';
  bot.tracked = false;
  bot.searchUntilTick = tick + BOT_CONFIG.search.ticks;
  bot.searchTurn = pickIndex(bot.rng, 2) === 0 ? 1 : -1;
  bot.crowdTicks = 0;
}

/** One tick of Investigate (BR-BA-28). Returns a requested state or null. */
export function investigateStep(bot: MutableBot, tc: TickCtx, senses: Senses): BotState | null {
  if (senses.seen) return 'Engage';
  if (bot.phase === 'searching') {
    const until = bot.searchUntilTick;
    if (until !== null && tc.tick >= until) return 'Patrol';
    bot.crowdTicks = crowdBlocked(bot, tc.others) ? bot.crowdTicks + 1 : 0;
    if (bot.crowdTicks >= BOT_CONFIG.crowd.ticks) return 'Patrol';
    turnOnSpot(bot, bot.searchTurn, BOT_CONFIG.searchTurnChord);
    return null;
  }
  bot.phase = 'walking';
  if (tc.replan && replan(bot, tc) === 'abandon') return 'Patrol';
  const moved = followRoute(bot, tc, BOT_CONFIG.pursuitSpeed, null);
  if (moved === 'abandon') return 'Patrol';
  if (moved === 'arrived' || moved === 'none') beginSearch(bot, tc.tick);
  return null;
}
