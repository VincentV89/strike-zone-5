// Aim and fire control of Engage (rules BR-BA-30 to BR-BA-35, BR-BA-62; decisions D-BA-12 to
// D-BA-14, D-BA-27; SDD-BA-6, SDD-BA-7, SDD-BA-9; GT-BA-9).
//
// The trigger is held on exactly the ticks on which a shot will occur, so the 24 aim-error draws
// are made on exactly those ticks. The ray goes to the TRUE target samples, the direction to the
// lagged aim point: the bot never fires without line of sight to where the player really is, and
// tracking lag only shifts where the bullet goes. The gate never writes a sighting (BR-BA-16).
// The aim error is a first-order offset in the plane perpendicular to the aim direction, normalised,
// with the base aim as the fallback; there is no trigonometric function except degToRad.

import { UP, cross, degToRad, dot, lengthSq, normalize, sub } from '../sim-core/index';
import type { Vec3 } from '../sim-core/index';
import { BOT_CONFIG, BOT_LIMITS, at, gaussianOrZero } from './bot-config';
import type { MutableBot } from './bot-instance';
import { chestOf, distSq, facingDot, headOf, losRay } from './perception';
import { freezeVec } from './steering';
import { willShoot } from './weapon-command';
import type { TargetReading, TickCtx } from './bot-types';

export interface FireDecision {
  readonly fire: boolean;
  readonly dir: Vec3;
}

const NO_FIRE: FireDecision = Object.freeze({
  fire: false,
  dir: Object.freeze({ x: 0, y: 0, z: 1 }),
});
const X_AXIS: Vec3 = Object.freeze({ x: 1, y: 0, z: 0 });

/** Appends a frozen copy of the target position; at most historySize entries (BR-BA-34). */
export function recordHistory(bot: MutableBot, pos: Vec3): void {
  bot.history.push(freezeVec(pos));
  if (bot.history.length > BOT_CONFIG.historySize) bot.history.shift();
}

/** Resets the history to one copy of the current position (entry into Engage). */
export function prefillHistory(bot: MutableBot, pos: Vec3): void {
  bot.history = [freezeVec(pos)];
}

/** The target position `trackingLagTicks` ago (the oldest when fewer exist), at half height. */
export function laggedAimPoint(bot: MutableBot, target: TargetReading): Vec3 {
  const n = bot.history.length;
  if (n === 0) return chestOf(target);
  const lag = Math.min(bot.ticks.trackingLagTicks, n - 1);
  const p = at(bot.history, n - 1 - lag);
  return { x: p.x, y: p.y + BOT_CONFIG.targetChestFraction * target.height, z: p.z };
}

/**
 * Perturbs a unit aim direction by two Gaussian errors, in degrees times aimErrorDeg (24 draws,
 * SDD-BA-6). The offsets are perpendicular to the axis, so the sum is at least 1 long and
 * normalising cannot fail; an unusable result gives the axis itself.
 */
export function perturbAim(bot: MutableBot, axis: Vec3): Vec3 {
  const ref = Math.abs(axis.y) >= 0.99 ? X_AXIS : UP;
  const right = normalize(cross(ref, axis));
  const up = cross(axis, right);
  const k = degToRad(bot.params.aimErrorDeg);
  const yaw = gaussianOrZero(bot.rng) * k;
  const pitch = gaussianOrZero(bot.rng) * k;
  const v = normalize({
    x: axis.x + right.x * yaw + up.x * pitch,
    y: axis.y + right.y * yaw + up.y * pitch,
    z: axis.z + right.z * yaw + up.z * pitch,
  });
  const lenSq = lengthSq(v);
  const ok =
    Number.isFinite(lenSq) && Math.abs(Math.sqrt(lenSq) - 1) <= BOT_LIMITS.unitTolerance;
  return ok ? v : axis;
}

/** The two time terms of the fire gate: the reaction delay has passed and no burst pause runs (D-BA-12). */
export function fireDue(bot: MutableBot, tick: number): boolean {
  const contact = bot.contactTick === null ? tick : bot.contactTick;
  return tick >= contact + bot.ticks.reactionTicks && tick >= bot.pauseUntilTick;
}

/**
 * True when the fire gate may spend rays on this tick: a readable target, the time terms and a
 * weapon that will shoot. Conservative on purpose: range, field of view and the aim length are not
 * tested, so a true answer reserves rays that the gate may not need (AM-DSN-BA-1, BR-BA-71).
 */
export function mayFire(bot: MutableBot, tick: number, target: TargetReading): boolean {
  return target.ok && fireDue(bot, tick) && willShoot(bot.weapon);
}

/**
 * The fire gate (D-BA-12), cheap terms first, then the shot predicate, then the usable aim, then
 * the rays. `eye` is the bot eye after this tick's movement. Draws 24 numbers only when the
 * trigger will be held.
 */
export function decideFire(
  bot: MutableBot,
  tc: TickCtx,
  target: TargetReading,
  eye: Vec3,
): FireDecision {
  if (!target.ok) return NO_FIRE;
  if (!fireDue(bot, tc.tick)) return NO_FIRE;
  const chest = chestOf(target);
  const range = BOT_CONFIG.sightRange;
  if (!(distSq(eye, chest) <= range * range)) return NO_FIRE;
  if (facingDot(bot.facing, bot.pos, target.pos) < BOT_CONFIG.cosFireArc) return NO_FIRE;
  if (!willShoot(bot.weapon)) return NO_FIRE;
  const base = sub(laggedAimPoint(bot, target), eye);
  if (!(lengthSq(base) > BOT_LIMITS.minAimDistanceSq)) return NO_FIRE;
  if (!(losRay(bot, tc.world, eye, chest) || losRay(bot, tc.world, eye, headOf(target)))) {
    return NO_FIRE;
  }
  const axis = normalize(base);
  if (!(dot(axis, axis) > 0)) return NO_FIRE;
  return { fire: true, dir: perturbAim(bot, axis) };
}

/** Counts the shots of a step against the burst and starts the pause at the burst length (D-BA-14). */
export function recordBurst(bot: MutableBot, tick: number, shots: number): void {
  if (shots <= 0) return;
  bot.burstCount += shots;
  if (bot.burstCount >= bot.params.burstShots) {
    bot.pauseUntilTick = tick + bot.ticks.burstPauseTicks;
    bot.burstCount = 0;
  }
}
