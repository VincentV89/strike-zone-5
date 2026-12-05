// Steering: routes, movement, facing and the stuck ladder (rules BR-BA-47 to BR-BA-53;
// decisions D-BA-20, D-BA-22; SDD-BA-3; GT-BA-7).
//
// A route is the waypoint list of findPath. The bot skips index 0 (its own position at planning
// time), advances at 0.3 m and arrives at the final waypoint within 0.75 m. It moves only through
// moveCapsule with the default agent shape. Facing turns by a bounded chord per tick and uses no
// trigonometric function. The progress anchor of D-BA-20 detects a stall at most 300 ticks after
// it begins. requireBoundedPosition is the one throw of this file (the position moveCapsule returns).

import { DT } from '../sim-core/index';
import type { Vec3 } from '../sim-core/index';
import { COLLISION_CONFIG, moveCapsule } from '../world-collision/index';
import { NAV_CONFIG, findPath } from '../navigation/index';
import type { NavPath } from '../navigation/index';
import { BOT_CONFIG, BOT_LIMITS, at, fail, isBoundedNumber } from './bot-config';
import type { MutableBot } from './bot-instance';
import { horizSq } from './perception';
import type { TickCtx } from './bot-types';

export type FollowResult = 'none' | 'moving' | 'arrived' | 'abandon';
export type ReplanResult = 'ok' | 'kept' | 'abandon';
type StuckResult = 'none' | 'replan' | 'abandon';

/** GT-BA-7: the position moveCapsule returned must be a bounded finite point. */
export function requireBoundedPosition(p: Vec3): void {
  const max = BOT_LIMITS.maxActorCoordinate;
  if (!(isBoundedNumber(p.x, max) && isBoundedNumber(p.y, max) && isBoundedNumber(p.z, max))) {
    fail('steering: moved position is not a bounded finite point');
  }
}

/** A frozen copy of a point. */
export function freezeVec(v: Vec3): Vec3 {
  return Object.freeze({ x: v.x, y: v.y, z: v.z });
}

// True when p already lies beyond waypoint a on the way to b: it projects forward of a on the segment
// a to b and stays within a metre of that segment. Such a waypoint is behind the bot and skipped, so
// a replan from the middle of a link does not send the bot back to the node it just left.
function isPast(p: Vec3, a: Vec3, b: Vec3): boolean {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const len2 = abx * abx + abz * abz;
  if (len2 < 1e-9) return true;
  const apx = p.x - a.x;
  const apz = p.z - a.z;
  if (apx * abx + apz * abz < 0) return false;
  const cross = apx * abz - apz * abx;
  return (cross * cross) / len2 <= BOT_CONFIG.pastWaypointOffset * BOT_CONFIG.pastWaypointOffset;
}

/** Replaces the route as a whole with the first `count` waypoints of a list (IV-BA-12). Counts a plan. */
export function assignWaypoints(bot: MutableBot, waypoints: readonly Vec3[], count: number): void {
  const copies: Vec3[] = [];
  const n = Math.min(count, waypoints.length);
  for (let i = 0; i < n; i++) copies.push(freezeVec(at(waypoints, i)));
  bot.route = Object.freeze(copies);
  let first = Math.min(1, n - 1);
  for (let k = 0; k < BOT_CONFIG.pastWaypointSkips; k++) {
    if (first >= n - 1 || !isPast(bot.pos, at(copies, first), at(copies, first + 1))) break;
    first += 1;
  }
  bot.routeIndex = first;
  bot.pathFailures = 0;
  bot.planCount += 1;
}

/** Replaces the route as a whole with the waypoints of a path. */
export function assignRoute(bot: MutableBot, path: NavPath): void {
  assignWaypoints(bot, path.waypoints, path.waypoints.length);
}

/** Arms the progress anchor: a new destination or an entry into a moving state (BR-BA-52). */
export function startTracking(bot: MutableBot, tick: number): void {
  bot.tracked = true;
  bot.anchorPos = bot.pos;
  bot.anchorTick = tick;
  bot.stuckLevel = 0;
}

/** Drops the route, the destination and the tracking. */
export function clearRoute(bot: MutableBot): void {
  bot.route = Object.freeze([]);
  bot.routeIndex = 0;
  bot.destination = null;
  bot.tracked = false;
  bot.pathFailures = 0;
}

/** Plans a route to a point. True and a new route and a new anchor when a path exists. */
export function planTo(bot: MutableBot, tc: TickCtx, dest: Vec3): boolean {
  bot.pathQueries += 1;
  const path = findPath(tc.nav, bot.pos, dest);
  if (path === null) return false;
  assignRoute(bot, path);
  bot.destination = freezeVec(dest);
  startTracking(bot, tc.tick);
  return true;
}

/**
 * Recomputes the route to the destination. A path replaces the route and keeps the anchor (a
 * routine replan does not re-arm it). A null path keeps the old route; the second null in a row
 * abandons the destination (BR-BA-51).
 */
export function replan(bot: MutableBot, tc: TickCtx): ReplanResult {
  const dest = bot.destination;
  if (dest === null) return 'kept';
  bot.pathQueries += 1;
  const path = findPath(tc.nav, bot.pos, dest);
  if (path !== null) {
    assignRoute(bot, path);
    return 'ok';
  }
  bot.pathFailures += 1;
  return bot.pathFailures >= 2 ? 'abandon' : 'kept';
}

/** Progress anchor after a tracked tick's movement (D-BA-20, BR-BA-52). */
function trackStuck(bot: MutableBot, tick: number): StuckResult {
  if (!bot.tracked) return 'none';
  const dist = BOT_CONFIG.stuck.distance;
  if (horizSq(bot.pos, bot.anchorPos) >= dist * dist) {
    bot.anchorPos = bot.pos;
    bot.anchorTick = tick;
    bot.stuckLevel = 0;
    return 'none';
  }
  const limit = bot.stuckLevel === 0 ? BOT_CONFIG.stuck.windowTicks : BOT_CONFIG.stuck.recheckTicks;
  if (tick - bot.anchorTick < limit) return 'none';
  bot.stuckLevel += 1;
  bot.anchorTick = tick;
  return bot.stuckLevel >= 3 ? 'abandon' : 'replan';
}

/**
 * Turns the facing toward the horizontal direction (dx, dz) by a chord of at most `chord`. The
 * result stays a unit horizontal vector. An exact reversal turns to the left.
 */
export function turnToward(bot: MutableBot, dx: number, dz: number, chord: number): void {
  const len = Math.sqrt(dx * dx + dz * dz);
  if (!(len >= BOT_LIMITS.minHorizontal)) return;
  const wx = dx / len;
  const wz = dz / len;
  const fx = bot.facing.x;
  const fz = bot.facing.z;
  let ex = wx - fx;
  let ez = wz - fz;
  const cross = fx * wz - fz * wx;
  const dot = fx * wx + fz * wz;
  if (Math.abs(cross) < 1e-9 && dot < 0) {
    ex = -fz;
    ez = fx;
  }
  const el = Math.sqrt(ex * ex + ez * ez);
  let nx = wx;
  let nz = wz;
  if (el > chord) {
    nx = fx + (ex / el) * chord;
    nz = fz + (ez / el) * chord;
  }
  const nl = Math.sqrt(nx * nx + nz * nz);
  if (!(nl > 0)) return;
  bot.facing = { x: nx / nl, y: 0, z: nz / nl };
}

/** Turns on the spot by a fixed chord, left for +1 and right for -1 (Investigate search). */
export function turnOnSpot(bot: MutableBot, sign: number, chord: number): void {
  const fx = bot.facing.x;
  const fz = bot.facing.z;
  const nx = fx + sign * chord * -fz;
  const nz = fz + sign * chord * fx;
  const nl = Math.sqrt(nx * nx + nz * nz);
  if (!(nl > 0)) return;
  bot.facing = { x: nx / nl, y: 0, z: nz / nl };
}

/**
 * Follows the route for one tick at `speed` (BR-BA-47). Advances waypoints, stops on arrival,
 * moves through moveCapsule, turns toward the movement (or toward `look` when given) and runs the
 * stuck ladder. 'none' means no route; 'abandon' means the destination must be dropped (two null replans or a third detection).
 */
export function followRoute(
  bot: MutableBot,
  tc: TickCtx,
  speed: number,
  look: Vec3 | null,
): FollowResult {
  const count = bot.route.length;
  if (count === 0 || bot.destination === null) return 'none';
  let dx = 0;
  let dz = 0;
  let d = 0;
  for (let step = 0; step < 3; step++) {
    const wp = at(bot.route, Math.min(bot.routeIndex, count - 1));
    dx = wp.x - bot.pos.x;
    dz = wp.z - bot.pos.z;
    d = Math.sqrt(dx * dx + dz * dz);
    const final = bot.routeIndex >= count - 1;
    if (final) {
      if (d <= BOT_CONFIG.arriveRadius) {
        bot.tracked = false;
        return 'arrived';
      }
      break;
    }
    if (d <= BOT_CONFIG.waypointReach) bot.routeIndex += 1;
    else break;
  }
  const v = Math.min(speed, d / DT);
  const ux = d > 0 ? dx / d : 0;
  const uz = d > 0 ? dz / d : 0;
  const vy = bot.grounded ? 0 : -COLLISION_CONFIG.KINEMATIC_FALL_SPEED;
  const moved = moveCapsule(
    tc.world,
    bot.pos,
    { x: ux * v, y: vy, z: uz * v },
    NAV_CONFIG.DEFAULT_AGENT,
    DT,
    { stepHeight: COLLISION_CONFIG.STEP_HEIGHT },
  );
  requireBoundedPosition(moved.pos);
  bot.pos = moved.pos;
  bot.grounded = moved.grounded;
  if (look === null) turnToward(bot, ux, uz, BOT_CONFIG.turnChord);
  else turnToward(bot, look.x - bot.pos.x, look.z - bot.pos.z, BOT_CONFIG.turnChord);
  const stuck = trackStuck(bot, tc.tick);
  if (stuck === 'abandon') return 'abandon';
  if (stuck === 'replan' && replan(bot, tc) === 'abandon') return 'abandon';
  return 'moving';
}
