// stepBot: one tick of one bot, in the fixed statement order of security-design section 4.1
// (rules BR-BA-21, BR-BA-22, BR-BA-56 to BR-BA-65, BR-BA-71; decisions D-BA-1, D-BA-9; SDD-BA-1,
// SDD-BA-2, SDD-BA-10 to SDD-BA-12; GT-BA-2, GT-BA-5, GT-BA-10, GT-BA-15). A scan checks the order.
//
//   S0  a bot in Dead returns at once (silent)
//   S1  a bot that is stepping (poisoned by a throw, or re-entered) is rejected
//   S2  the context and the mode are read once into locals
//   S3  gates: the tick, the log, the world, the graph, the shot id provider
//   S4  the bot's own position gate (no write has happened yet)
//   S5  stepping = true and lastTick = tick: the first writes
//   S6  a dead bot reports Dead; a living bot ticks (senses, retreat check, handler, fire gate, weapon)
//   S15 one flush of at most four events; S16 stepping = false, the last statement
//
// There is no early return between S5 and S16, so only an exception skips S16. A bot that threw
// stays inert: its next call is rejected and counted. The exception is not caught.

import type { EventLog, SimEvent, Vec3 } from '../sim-core/index';
import { nodesHiddenFrom } from '../navigation/index';
import type { NavGraph } from '../navigation/index';
import { stepWeapon } from '../weapons/index';
import type { WeaponStep } from '../weapons/index';
import type { CollisionWorld } from '../world-collision/index';
import { BOT_CONFIG, BOT_LIMITS, readProp } from './bot-config';
import { brain } from './bot-instance';
import type { MutableBot } from './bot-instance';
import { decideFire, recordBurst } from './aim';
import { NO_TARGET, eyeOf, hear, isBoundedPoint, readTarget, see } from './perception';
import { retreatDue, runHandler, transition } from './fsm';
import { freezeVec } from './steering';
import { buildCommand } from './weapon-command';
import type {
  BotContext,
  BotInstance,
  BotMode,
  BotState,
  Senses,
  StateChange,
  TickCtx,
} from './bot-types';

const EMPTY_STEP: WeaponStep = Object.freeze({
  shots: Object.freeze([]),
  events: Object.freeze([]),
  recoilKickDeg: 0,
  scoped: false,
});

const FORWARD: Vec3 = Object.freeze({ x: 0, y: 0, z: 1 });

interface Tick {
  readonly change: StateChange | null;
  readonly step: WeaponStep;
}

function isLog(v: unknown): v is EventLog {
  return typeof readProp(v, 'emit') === 'function';
}

function isWorld(v: unknown): v is CollisionWorld {
  return typeof v === 'object' && v !== null;
}

function isGraph(v: unknown): v is NavGraph {
  return typeof v === 'object' && v !== null;
}

function isShotIds(v: unknown): v is () => number {
  return typeof v === 'function';
}

// The only function that contains an emit call (SDD-BA-10, GT-BA-10).
function emitOne(log: EventLog, event: SimEvent): void {
  log.emit(event);
}

// At most four events, from four literal call sites: the state change, the first and second
// weapon event, the shot. A weapon event of another kind is dropped and counted (SDD-BA-11).
function flushEvents(
  bot: MutableBot,
  log: EventLog,
  tick: number,
  change: StateChange | null,
  step: WeaponStep,
): void {
  const first = step.events[0];
  const second = step.events[1];
  const shot = step.shots[0];
  if (change !== null) {
    emitOne(
      log,
      Object.freeze({
        type: 'BotStateChanged',
        tick,
        botId: bot.id,
        from: change.from,
        to: change.to,
      }),
    );
  }
  if (first === 'reload-start' || first === 'reload-end') {
    emitOne(log, Object.freeze({ type: 'WeaponEvent', tick, entityId: bot.id, kind: first }));
  } else if (first !== undefined) {
    bot.gateRejects += 1;
  }
  if (second === 'reload-start' || second === 'reload-end') {
    emitOne(log, Object.freeze({ type: 'WeaponEvent', tick, entityId: bot.id, kind: second }));
  } else if (second !== undefined) {
    bot.gateRejects += 1;
  }
  if (shot !== undefined) {
    emitOne(
      log,
      Object.freeze({
        type: 'ShotFired',
        tick,
        shotId: shot.shotId,
        shooterId: bot.id,
        weaponId: shot.weaponId,
        origin: freezeVec(shot.origin),
        dir: freezeVec(shot.dir),
      }),
    );
  }
}

// S7 to S14 of a living bot.
function livingTick(bot: MutableBot, tc: TickCtx, player: unknown): Tick {
  const target = readTarget(player);
  if (target.reason === 'no-target') bot.gateRejects += 1;
  if (!bot.probed) {
    // GT-BA-15: the lower unit throws for a world that is not the graph's world.
    bot.probed = true;
    nodesHiddenFrom(tc.nav, tc.world, eyeOf(bot.pos), bot.pos, 0);
  }
  const heard = target.id === '' ? null : hear(bot, tc.noises, target.id);
  const seen = tc.perceive && target.ok && see(bot, target, tc.world).sees;
  if (seen) {
    bot.lastSeenTick = tc.tick;
    bot.lastKnownPos = freezeVec(target.pos);
  } else if (bot.lastSeenTick !== null && tc.tick - bot.lastSeenTick > BOT_CONFIG.memoryTicks) {
    bot.lastKnownPos = null;
  }
  const senses: Senses = { seen, heard };
  const request: BotState | null = retreatDue(bot)
    ? 'Retreat'
    : runHandler(bot, tc, senses, target);
  const change = request === null ? null : transition(bot, request, tc, target);
  const eye = eyeOf(bot.pos);
  const decision =
    change === null && bot.state === 'Engage'
      ? decideFire(bot, tc, target, eye)
      : { fire: false, dir: FORWARD };
  const inEngage = bot.state === 'Engage';
  const command = buildCommand(decision.fire, eye, decision.dir, bot.facing, bot.weapon, inEngage);
  const step = stepWeapon(bot.weapon, command, bot.rng, tc.nextShotId);
  for (let i = 0; i < step.shots.length; i++) {
    const shot = step.shots[i];
    if (shot !== undefined) bot.shots.push(shot);
  }
  recordBurst(bot, tc.tick, step.shots.length);
  bot.damagedSinceStep = false;
  return { change, step };
}

/**
 * One tick of one bot (D-BA-1). Never throws for a malformed context or mode: the unusable part
 * is absent and an unusable tick, log, world, graph or shot id provider makes the call a no-op
 * counted in gateRejects. Exceptions of the lower ports propagate and leave the bot inert.
 */
export function stepBot(bot: BotInstance, ctx: BotContext, mode: BotMode): void {
  const b = brain(bot);
  if (b === null || b.state === 'Dead') return;
  if (b.stepping) {
    b.gateRejects += 1;
    return;
  }
  const tick = readProp(ctx, 'tick');
  const log = readProp(ctx, 'log');
  const world = readProp(ctx, 'world');
  const nav = readProp(ctx, 'nav');
  const nextShotId = readProp(ctx, 'nextShotId');
  const player = readProp(ctx, 'player');
  const perceive = readProp(mode, 'perceive') === true;
  const replan = readProp(mode, 'replan') === true;
  if (typeof mode !== 'object' || mode === null) b.gateRejects += 1;
  const tickOk =
    typeof tick === 'number' &&
    Number.isSafeInteger(tick) &&
    tick >= 0 &&
    tick <= BOT_LIMITS.maxTick &&
    tick > b.lastTick;
  if (
    !tickOk ||
    typeof tick !== 'number' ||
    !isLog(log) ||
    !isWorld(world) ||
    !isGraph(nav) ||
    !isShotIds(nextShotId) ||
    !isBoundedPoint(b.pos)
  ) {
    b.gateRejects += 1;
    return;
  }
  const tc: TickCtx = {
    tick,
    log,
    world,
    nav,
    nextShotId,
    noises: readProp(ctx, 'noises'),
    others: readProp(ctx, 'others'),
    perceive,
    replan,
    rayStart: b.rayCount,
  };
  b.stepping = true;
  b.lastTick = tick;
  const result: Tick = b.alive
    ? livingTick(b, tc, player)
    : { change: transition(b, 'Dead', tc, NO_TARGET), step: EMPTY_STEP };
  flushEvents(b, log, tick, result.change, result.step);
  b.stepping = false;
}
