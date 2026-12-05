// Perception: the player view reader, sight and hearing (rules BR-BA-11 to BR-BA-18, BR-BA-71;
// decisions D-BA-6 to D-BA-8, D-BA-11; GT-BA-3, GT-BA-4).
//
// see() is the only source of a sighting. Sight needs range, field of view and line of sight,
// cheapest test first. Hearing needs the player as source and a distance within min(radius, 35).
// perceive() is pure except for the test counters. A malformed player view counts as no target and
// a malformed noise entry is skipped and counted; neither throws. Every ray goes through losRay so
// the per-tick ray budget can be counted.

import type { Vec3 } from '../sim-core/index';
import { hasLineOfSight } from '../world-collision/index';
import type { CollisionWorld } from '../world-collision/index';
import {
  BOT_CONFIG,
  BOT_LIMITS,
  cappedLength,
  isBoundedNumber,
  isId,
  isPositiveUpTo,
  readIndexed,
  readProp,
} from './bot-config';
import { brain } from './bot-instance';
import type { MutableBot } from './bot-instance';
import type {
  BotContext,
  BotInstance,
  HeardNoise,
  Perception,
  PerceptionReason,
  TargetReading,
} from './bot-types';

const ORIGIN: Vec3 = Object.freeze({ x: 0, y: 0, z: 0 });

/** Shared frozen failure readings (GT-BA-3). */
export const NO_TARGET: TargetReading = Object.freeze({
  ok: false,
  reason: 'no-target',
  id: '',
  pos: ORIGIN,
  height: 0,
  radius: 0,
});

const NOT_SEEN: Perception = Object.freeze({
  sees: false,
  reason: 'no-target',
  distance: 0,
  targetPos: null,
  heard: null,
});

/** One sight evaluation. */
export interface Sight {
  readonly sees: boolean;
  readonly reason: PerceptionReason;
  readonly distance: number;
}

/** True for a point whose three coordinates are bounded by the actor limit (GT-BA-2). */
export function isBoundedPoint(p: unknown): boolean {
  const max = BOT_LIMITS.maxActorCoordinate;
  return (
    isBoundedNumber(readProp(p, 'x'), max) &&
    isBoundedNumber(readProp(p, 'y'), max) &&
    isBoundedNumber(readProp(p, 'z'), max)
  );
}

/**
 * Reads the player view once into a validated copy. Missing or unusable fields give NO_TARGET.
 * A readable player that is not alive gives a reading with reason target-dead and its id.
 */
export function readTarget(source: unknown): TargetReading {
  const id = readProp(source, 'id');
  const alive = readProp(source, 'alive');
  const pos = readProp(source, 'pos');
  const x = readProp(pos, 'x');
  const y = readProp(pos, 'y');
  const z = readProp(pos, 'z');
  const height = readProp(source, 'height');
  const radius = readProp(source, 'radius');
  const max = BOT_LIMITS.maxActorCoordinate;
  if (typeof id !== 'string' || !isId(id) || typeof alive !== 'boolean') return NO_TARGET;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return NO_TARGET;
  if (!(isBoundedNumber(x, max) && isBoundedNumber(y, max) && isBoundedNumber(z, max))) {
    return NO_TARGET;
  }
  if (typeof height !== 'number' || typeof radius !== 'number') return NO_TARGET;
  const extent = BOT_LIMITS.maxExtent;
  if (!(isPositiveUpTo(height, extent) && isPositiveUpTo(radius, extent))) return NO_TARGET;
  return Object.freeze({
    ok: alive,
    reason: alive ? 'ok' : 'target-dead',
    id,
    pos: Object.freeze({ x, y, z }),
    height,
    radius,
  });
}

function freezePoint(p: Vec3): Vec3 {
  return Object.freeze({ x: p.x, y: p.y, z: p.z });
}

/** The eye and muzzle point of a bot: feet plus the eye height. */
export function eyeOf(pos: Vec3): Vec3 {
  return { x: pos.x, y: pos.y + BOT_CONFIG.eyeHeight, z: pos.z };
}

/** The chest sample of a target: feet plus half of its height. */
export function chestOf(t: TargetReading): Vec3 {
  return { x: t.pos.x, y: t.pos.y + BOT_CONFIG.targetChestFraction * t.height, z: t.pos.z };
}

/** The head sample of a target: feet plus nine tenths of its height. */
export function headOf(t: TargetReading): Vec3 {
  return { x: t.pos.x, y: t.pos.y + BOT_CONFIG.targetHeadFraction * t.height, z: t.pos.z };
}

/** One counted line-of-sight ray (BR-BA-71). */
export function losRay(bot: MutableBot, world: CollisionWorld, from: Vec3, to: Vec3): boolean {
  bot.rayCount += 1;
  return hasLineOfSight(world, from, to);
}

/** Squared 3-D distance. */
export function distSq(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

/** Squared horizontal distance. */
export function horizSq(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz;
}

/**
 * Horizontal dot of the unit facing with the direction to a point, in [-1, 1]. A horizontal
 * distance below the limit has no direction and counts as 1 (inside any arc).
 */
export function facingDot(facing: Vec3, from: Vec3, to: Vec3): number {
  const hx = to.x - from.x;
  const hz = to.z - from.z;
  const h = Math.sqrt(hx * hx + hz * hz);
  if (!(h >= BOT_LIMITS.minHorizontal)) return 1;
  return (hx * facing.x + hz * facing.z) / h;
}

/** Sight, cheapest test first (D-BA-8). Writes nothing but the ray counter. */
export function see(bot: MutableBot, target: TargetReading, world: CollisionWorld): Sight {
  if (!target.ok) {
    return { sees: false, reason: target.reason === 'ok' ? 'no-target' : target.reason, distance: 0 };
  }
  const eye = eyeOf(bot.pos);
  const chest = chestOf(target);
  const d2 = distSq(eye, chest);
  const distance = Math.sqrt(d2);
  const range = BOT_CONFIG.sightRange;
  if (!(d2 <= range * range)) return { sees: false, reason: 'out-of-range', distance };
  if (facingDot(bot.facing, bot.pos, target.pos) < BOT_CONFIG.cosHalfFov) {
    return { sees: false, reason: 'out-of-fov', distance };
  }
  if (losRay(bot, world, eye, chest) || losRay(bot, world, eye, headOf(target))) {
    return { sees: true, reason: 'seen', distance };
  }
  return { sees: false, reason: 'no-line-of-sight', distance };
}

/**
 * The nearest noise of the player within min(radius, 35) of the eye, or null (BR-BA-14). At most
 * noiseReadCap entries are read. A malformed entry of the player's own source is skipped and counted.
 */
export function hear(bot: MutableBot, noises: unknown, playerId: string): HeardNoise | null {
  const eye = eyeOf(bot.pos);
  const n = cappedLength(noises, BOT_CONFIG.noiseReadCap);
  let best: HeardNoise | null = null;
  let bestSq = Number.MAX_VALUE;
  for (let i = 0; i < n; i++) {
    const entry = readIndexed(noises, i);
    if (readProp(entry, 'type') !== 'NoiseEmitted') continue;
    if (readProp(entry, 'sourceId') !== playerId) continue;
    const p = readProp(entry, 'pos');
    const x = readProp(p, 'x');
    const y = readProp(p, 'y');
    const z = readProp(p, 'z');
    const radius = readProp(entry, 'radius');
    const max = BOT_LIMITS.maxActorCoordinate;
    if (
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      typeof z !== 'number' ||
      typeof radius !== 'number' ||
      !(isBoundedNumber(x, max) && isBoundedNumber(y, max) && isBoundedNumber(z, max)) ||
      !isPositiveUpTo(radius, BOT_LIMITS.maxNoiseRadius)
    ) {
      bot.gateRejects += 1;
      continue;
    }
    const reach = Math.min(radius, BOT_CONFIG.hearingRadius);
    const d2 = distSq({ x, y, z }, eye);
    if (d2 <= reach * reach && d2 < bestSq) {
      bestSq = d2;
      best = Object.freeze({ pos: Object.freeze({ x, y, z }), distance: Math.sqrt(d2) });
    }
  }
  return best;
}

/** Pure sense query for tests and tools (BR-BA-17). Writes nothing but the test counters. */
export function perceive(bot: BotInstance, ctx: BotContext): Perception {
  const b = brain(bot);
  if (b === null || !isBoundedPoint(b.pos)) return NOT_SEEN;
  const world = readProp(ctx, 'world');
  const target = readTarget(readProp(ctx, 'player'));
  const heard =
    target.id === '' ? null : hear(b, readProp(ctx, 'noises'), target.id);
  if (typeof world !== 'object' || world === null || !target.ok) {
    const reason: PerceptionReason = target.reason === 'target-dead' ? 'target-dead' : 'no-target';
    return Object.freeze({ sees: false, reason, distance: 0, targetPos: null, heard });
  }
  const sight = see(b, target, world as CollisionWorld);
  return Object.freeze({
    sees: sight.sees,
    reason: sight.reason,
    distance: sight.distance,
    targetPos: sight.sees ? freezePoint(target.pos) : null,
    heard,
  });
}
