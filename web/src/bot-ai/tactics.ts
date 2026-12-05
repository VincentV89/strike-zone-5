// Tactics: the Engage handler, cover, flank, local reposition and retreat (rules BR-BA-23,
// BR-BA-38 to BR-BA-46, BR-BA-53; decisions D-BA-15 to D-BA-19; GT-BA-6).
//
// These are the combat-class handlers. They receive the validated target reading, which also
// serves the uses of the true player position that SDD-BA-4 names: the exposure sample of
// TakeCover, the flank route cut and the retreat destination. Class C states are entered only
// through a see() sighting. Every handler first decides on a transition and only then moves, so a
// transition tick does not move (D-BA-9). Searches are budgeted per tick (SDD-BA-13): one
// nodesHiddenFrom, two findFlankPath, three findPath.

import { distance } from '../sim-core/index';
import type { Vec3 } from '../sim-core/index';
import { findFlankPath, findPath, nodesHiddenFrom } from '../navigation/index';
import type { NavNode, NavPath } from '../navigation/index';
import { BOT_CONFIG, at, pickIndex, rollBelow } from './bot-config';
import type { MutableBot } from './bot-instance';
import { mayFire, prefillHistory, recordHistory } from './aim';
import { chestOf, distSq, eyeOf, headOf, losRay } from './perception';
import {
  assignWaypoints,
  clearRoute,
  followRoute,
  freezeVec,
  planTo,
  replan,
  startTracking,
  turnToward,
} from './steering';
import type { BotState, Senses, TargetReading, TickCtx } from './bot-types';

/**
 * Rays the reposition search may still spend (BR-BA-71, AM-DSN-BA-1): the per-tick cap minus the
 * rays already spent, minus the rays the fire gate may need later in the same call.
 */
export function repositionRayBudget(spent: number, fireGateMayRun: boolean): number {
  const reserve = fireGateMayRun ? BOT_CONFIG.fireGateRays : 0;
  return Math.max(0, BOT_CONFIG.raysPerTick - spent - reserve);
}

function rayBudget(bot: MutableBot, tc: TickCtx, target: TargetReading): number {
  return repositionRayBudget(bot.rayCount - tc.rayStart, mayFire(bot, tc.tick, target));
}

/**
 * The point a class C state looks at (AM-DSN-BA-6a, SEC-BAN-06). While the player is seen this
 * tick the bot looks at the true position; between sightings it looks at the last known position.
 * The memory of a sighting ends after memoryTicks (step.ts) while Flank and TakeCover can outlast
 * it, so lastKnownPos can be null in a class C state. The null case fails closed: no look point
 * (null), so the caller turns toward its own movement or holds its facing. The true position is
 * never the fallback, because it would tell the facing where a hidden player is.
 */
export function facingPoint(bot: MutableBot, tc: TickCtx, target: TargetReading): Vec3 | null {
  if (bot.lastSeenTick === tc.tick) return target.pos;
  return bot.lastKnownPos;
}

function sameNodes(a: readonly number[], b: readonly number[] | null): boolean {
  if (b === null || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (at(a, i) !== at(b, i)) return false;
  }
  return true;
}

/** Picks the nearest hidden node with a path among the first three (BR-BA-41). */
function planCover(bot: MutableBot, tc: TickCtx, target: TargetReading): boolean {
  bot.hiddenSearches += 1;
  const radius = BOT_CONFIG.cover.searchRadius;
  const hidden = nodesHiddenFrom(tc.nav, tc.world, headOf(target), bot.pos, radius);
  const tries = Math.min(hidden.length, BOT_CONFIG.cover.tries);
  for (let i = 0; i < tries; i++) {
    const node = at(hidden, i);
    if (planTo(bot, tc, node.pos)) {
      bot.coverNode = node.id;
      return true;
    }
  }
  return false;
}

/** The cover roll of Engage (BR-BA-40). True when a cover route was planned. */
export function tryCover(bot: MutableBot, tc: TickCtx, target: TargetReading): boolean {
  if (!bot.damagedSinceStep || !target.ok || tc.tick < bot.coverRollLockoutUntil) return false;
  bot.coverRollLockoutUntil = tc.tick + BOT_CONFIG.cover.rollLockoutTicks;
  if (!rollBelow(bot.rng, bot.params.coverProbability)) return false;
  return planCover(bot, tc, target);
}

// The flank path cut at the last waypoint that is still at least `standoff` metres of path before
// the end (D-BA-18). Returns how many waypoints to keep, or 0 when no waypoint after the start qualifies.
function cutFlank(path: NavPath): number {
  const wps = path.waypoints;
  const last = wps.length - 1;
  let rest = 0;
  let cut = 0;
  for (let k = 0; k < last - 1; k++) {
    // Candidate index i runs from last - 1 down to 1; rest is the path length from i to the end.
    const i = last - 1 - k;
    rest += distance(at(wps, i), at(wps, i + 1));
    if (cut === 0 && rest >= BOT_CONFIG.flank.standoff) cut = i;
  }
  return cut === 0 ? 0 : cut + 1;
}

/**
 * The flank roll and plan (BR-BA-43, BR-BA-44): one draw for the roll, then a direct path and a
 * flank path. True when a flank route was planned.
 */
export function tryFlank(bot: MutableBot, tc: TickCtx, target: TargetReading): boolean {
  if (!rollBelow(bot.rng, bot.params.flankProbability) || !target.ok) return false;
  bot.pathQueries += 1;
  const direct = findPath(tc.nav, bot.pos, target.pos);
  if (direct === null) return false;
  bot.flankSearches += 1;
  let flank = findFlankPath(tc.nav, bot.pos, target.pos, direct, bot.rng);
  if (flank !== null && sameNodes(flank.nodes, bot.lastFlankNodes)) {
    bot.flankSearches += 1;
    const again = findFlankPath(tc.nav, bot.pos, target.pos, direct, bot.rng);
    if (again !== null) flank = again;
  }
  if (flank === null) return false;
  const count = cutFlank(flank);
  if (count < 2) return false;
  assignWaypoints(bot, flank.waypoints, count);
  bot.destination = freezeVec(at(flank.waypoints, count - 1));
  bot.flankGoal = bot.destination;
  bot.lastFlankNodes = Object.freeze(flank.nodes.slice());
  bot.flankStartTick = tc.tick;
  startTracking(bot, tc.tick);
  return true;
}

/**
 * A local reposition (BR-BA-38): up to six nodes 3 m to 10 m from the bot, nodes with a line of
 * sight to the target preferred as far as the ray budget allows, one draw to choose.
 */
export function planReposition(bot: MutableBot, tc: TickCtx, target: TargetReading): void {
  const nodes = tc.nav.nodes;
  const total = Math.min(nodes.length, BOT_CONFIG.nodeScanCap);
  const lo = BOT_CONFIG.reposition.min;
  const hi = BOT_CONFIG.reposition.max;
  const candidates: NavNode[] = [];
  for (let i = 0; i < total; i++) {
    if (candidates.length >= BOT_CONFIG.reposition.candidates) break;
    const node = at(nodes, i);
    const d2 = distSq(node.pos, bot.pos);
    if (d2 >= lo * lo && d2 <= hi * hi) candidates.push(node);
  }
  if (candidates.length === 0) return;
  const seen: NavNode[] = [];
  if (target.ok) {
    const chest = chestOf(target);
    for (let i = 0; i < candidates.length; i++) {
      if (rayBudget(bot, tc, target) < 1) break;
      const node = at(candidates, i);
      if (losRay(bot, tc.world, eyeOf(node.pos), chest)) seen.push(node);
    }
  }
  const pool = seen.length > 0 ? seen : candidates;
  const choice = at(pool, pickIndex(bot.rng, pool.length));
  if (planTo(bot, tc, choice.pos)) bot.phase = 'repositioning';
}

/** One tick of Engage up to, and not including, fire control (BR-BA-38, BR-BA-39). */
export function engageStep(
  bot: MutableBot,
  tc: TickCtx,
  target: TargetReading,
): BotState | null {
  if (target.ok) recordHistory(bot, target.pos);
  const since =
    bot.lastSeenTick === null ? bot.stateSinceTick : Math.max(bot.lastSeenTick, bot.stateSinceTick);
  if (tc.tick - since > BOT_CONFIG.lossGraceTicks) return 'Investigate';
  if (tryCover(bot, tc, target)) return 'TakeCover';
  // The tactic choice runs only on a replan tick (AM-DSN-BA-2): when it is not allowed nothing here
  // is written, drawn or searched, so a deferral has no side effect and the choice waits.
  if (tc.replan && tc.tick >= bot.nextRepositionTick) {
    bot.nextRepositionTick = tc.tick + bot.ticks.repositionTicks;
    if (tryFlank(bot, tc, target)) return 'Flank';
    planReposition(bot, tc, target);
  }
  const look = target.ok ? facingPoint(bot, tc, target) : null;
  if (bot.route.length > 0 && bot.destination !== null) {
    bot.phase = 'repositioning';
    const moved = followRoute(bot, tc, BOT_CONFIG.pursuitSpeed, look);
    if (moved !== 'moving') {
      clearRoute(bot);
      bot.phase = 'standing';
    }
  } else {
    bot.phase = 'standing';
    if (look !== null) {
      turnToward(bot, look.x - bot.pos.x, look.z - bot.pos.z, BOT_CONFIG.turnChord);
    }
  }
  return null;
}

/** Entry action of Engage: the history starts with the current position (BR-BA-34). */
export function enterEngageHistory(bot: MutableBot, target: TargetReading): void {
  if (target.ok) prefillHistory(bot, target.pos);
  else bot.history = [];
}

// Exposure: the player can see the bot's chest or head (BR-BA-42). Range and field of view are
// not applied. A dead or unreadable player is safe.
function sampleExposure(bot: MutableBot, tc: TickCtx, target: TargetReading): boolean {
  if (!target.ok) return false;
  const from = headOf(target);
  const chest = { x: bot.pos.x, y: bot.pos.y + BOT_CONFIG.exposure.botChestY, z: bot.pos.z };
  const head = { x: bot.pos.x, y: bot.pos.y + BOT_CONFIG.exposure.botHeadY, z: bot.pos.z };
  return losRay(bot, tc.world, from, chest) || losRay(bot, tc.world, from, head);
}

/** Puts a bot into the arrived phase of TakeCover with fresh counters (also from Retreat). */
export function setCoverArrived(bot: MutableBot): void {
  bot.phase = 'arrived';
  bot.coverArrived = true;
  bot.exposureSampled = false;
  bot.exposureSample = false;
  bot.exposedTicks = 0;
  bot.safeTicks = 0;
}

/** One tick of TakeCover (BR-BA-42): walk to the node, then count exposed and safe ticks. */
export function takeCoverStep(
  bot: MutableBot,
  tc: TickCtx,
  target: TargetReading,
): BotState | null {
  if (bot.phase === 'moving') {
    if (tc.replan && replan(bot, tc) === 'abandon') return 'Engage';
    const look = target.ok ? facingPoint(bot, tc, target) : null;
    const moved = followRoute(bot, tc, BOT_CONFIG.pursuitSpeed, look);
    if (moved === 'abandon') return 'Engage';
    if (moved === 'moving') return null;
    clearRoute(bot);
    setCoverArrived(bot);
  }
  bot.tracked = false;
  if (!bot.exposureSampled || tc.perceive) {
    bot.exposureSample = sampleExposure(bot, tc, target);
    bot.exposureSampled = true;
  }
  if (bot.exposureSample) {
    bot.exposedTicks += 1;
    bot.safeTicks = 0;
  } else {
    bot.safeTicks += 1;
    bot.exposedTicks = 0;
  }
  if (bot.safeTicks >= BOT_CONFIG.cover.safeTicks) return 'Engage';
  if (bot.exposedTicks < BOT_CONFIG.cover.exposedTicks) return null;
  if (bot.coverRepositions >= BOT_CONFIG.cover.repositionsMax || !target.ok) return 'Engage';
  bot.coverRepositions += 1;
  if (!planCover(bot, tc, target)) return 'Engage';
  bot.phase = 'moving';
  bot.coverArrived = false;
  bot.exposureSampled = false;
  bot.exposedTicks = 0;
  bot.safeTicks = 0;
  return null;
}

/** One tick of Flank (BR-BA-44). Routine replans are skipped: a replan would find the direct route. */
export function flankStep(bot: MutableBot, tc: TickCtx, target: TargetReading): BotState | null {
  if (tc.tick - bot.flankStartTick >= BOT_CONFIG.flank.maxTicks) return 'Engage';
  const look = target.ok ? facingPoint(bot, tc, target) : null;
  const moved = followRoute(bot, tc, BOT_CONFIG.pursuitSpeed, look);
  return moved === 'moving' ? null : 'Engage';
}

// The unused node farthest from the reference point, or null. A node within the arrival radius of
// the bot is no destination.
function farthestUnused(
  list: readonly NavNode[],
  from: Vec3,
  here: Vec3,
  used: readonly number[],
): NavNode | null {
  const total = Math.min(list.length, BOT_CONFIG.nodeScanCap);
  const near = BOT_CONFIG.arriveRadius;
  let best: NavNode | null = null;
  let bestSq = -1;
  for (let i = 0; i < total; i++) {
    const node = at(list, i);
    if (used.includes(node.id) || distSq(node.pos, here) <= near * near) continue;
    const d2 = distSq(node.pos, from);
    if (d2 > bestSq) {
      bestSq = d2;
      best = node;
    }
  }
  return best;
}

/**
 * Retreat destination (BR-BA-46): the hidden node farthest from the player with a path, else the
 * farthest reachable node. Three path queries in all. False when none has a path.
 */
export function planRetreat(bot: MutableBot, tc: TickCtx, target: TargetReading): boolean {
  const away = target.ok ? target.pos : bot.pos;
  const attacker = target.ok ? headOf(target) : eyeOf(bot.pos);
  bot.hiddenSearches += 1;
  const radius = BOT_CONFIG.retreat.searchRadius;
  const hidden = nodesHiddenFrom(tc.nav, tc.world, attacker, bot.pos, radius);
  const used: number[] = [];
  for (let q = 0; q < BOT_CONFIG.retreat.tries; q++) {
    const pool = farthestUnused(hidden, away, bot.pos, used);
    const node = pool !== null ? pool : farthestUnused(tc.nav.nodes, away, bot.pos, used);
    if (node === null) return false;
    used.push(node.id);
    if (planTo(bot, tc, node.pos)) return true;
  }
  return false;
}

/** One tick of Retreat (BR-BA-46): walk, then count unseen ticks after arrival. */
export function retreatStep(bot: MutableBot, tc: TickCtx, senses: Senses): BotState | null {
  if (tc.tick - bot.retreatStartTick >= BOT_CONFIG.retreat.maxTicks) return 'Patrol';
  if (bot.phase === 'arrived') {
    bot.unseenTicks = senses.seen ? 0 : bot.unseenTicks + 1;
    if (bot.unseenTicks < BOT_CONFIG.retreat.unseenTicks) return null;
    const known = bot.lastSeenTick !== null && tc.tick - bot.lastSeenTick <= BOT_CONFIG.memoryTicks;
    return known ? 'TakeCover' : 'Patrol';
  }
  if (bot.destination === null) return 'Patrol';
  if (tc.replan && replan(bot, tc) === 'abandon') return 'Patrol';
  const moved = followRoute(bot, tc, BOT_CONFIG.pursuitSpeed, null);
  if (moved === 'abandon') return 'Patrol';
  if (moved === 'moving') return null;
  clearRoute(bot);
  bot.phase = 'arrived';
  bot.tracked = false;
  bot.unseenTicks = 0;
  return null;
}
