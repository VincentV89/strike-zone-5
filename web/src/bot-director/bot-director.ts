// BotDirector: one tick of every bot of a round (rules BR-BD-21 to BR-BD-27, BR-BD-40 to BR-BD-52;
// decisions DD-BD-5 to DD-BD-12, SDD-BD-6 to SDD-BD-10; gates GT-BD-4 to GT-BD-9; amendments
// AM-NFR-BD-2 to AM-NFR-BD-4, AM-NFR-BD-6, AM-SDD-BD-5, AM-SDD-BD-6, AM-DSN-BD-8; security design
// section 6).
//
// step runs in the fixed statement order S0 to S10 and a scan checks it (ST-BD-6):
//
//   S0  every context member is read once, no write has happened yet
//   S1  a call while another call is running, or after a throw, is rejected and counted
//   S2  an unusable tick, world, graph, log or shot id source is rejected and counted
//   S3  lastTick, startTick (once) and running are written: the first writes
//   S4  the schedule is read once into a local; sinceStart = tick - startTick
//   S5  an empty roster skips S6 to S9 (no early return)
//   S6  one snapshot of every bot's view, and the number of living bots
//   S7  the `others` array: empty when fewer than two bots are alive
//   S8  one frozen context with eight keys for every bot of this tick
//   S9  one stepBot call per started bot, in roster order: the only stepBot call site;
//       bot i starts on startTick + (i mod Pp) (AM-DSN-BD-8, first-step stagger)
//   S10 running = false, the last statement
//
// An exception from a bot or from log.emit skips S10, so the director stays inert: the next call
// is rejected and counted. Nothing is caught. The queries (views, roster, aliveCount, drainShots,
// schedule, counters) stay callable. The director never reads the player (ST-BD-8): it passes the
// reference to bot-ai, or a frozen inert target when none was given.

import { botView, drainShots as drainBotShots, stepBot } from '../bot-ai/index';
import type { BotContext, BotInstance, BotView } from '../bot-ai/index';
import type { QualityProfile } from '../quality-profile/index';
import type { ShotRequest } from '../weapons/index';
import { DIRECTOR_CONFIG, at, fail, isRosterId, readIndexed, readProp } from './director-config';
import { modeFor, resolveSchedule } from './schedule';
import type { Schedule } from './schedule';

export interface DirectorCounters {
  /** Calls of step that did nothing: bad tick, repeat, re-entry, inert, unusable context part. */
  readonly rejectedSteps: number;
  /** Unusable profile rates that were replaced by a Medium value or by the cap. */
  readonly profileFallbacks: number;
}

// An id of '' fails bot-ai's isId and a height of 0 fails its size test, so readTarget reads this
// as no target, which is what bot-ai does with an absent player (OI-SDD-BD-3, T-BD-129).
const ABSENT_PLAYER: BotContext['player'] = Object.freeze({
  id: '',
  alive: false,
  pos: Object.freeze({ x: 0, y: 0, z: 0 }),
  height: 0,
  radius: 0,
});
const EMPTY_NOISES: BotContext['noises'] = Object.freeze([]);
const EMPTY_VIEWS: readonly BotView[] = Object.freeze([]);

// Shallow type predicates, so the context needs no cast. They say "object" or "function" and
// nothing more: bot-ai owns the deep checks (SDD-BD-6, RR-SDD-BD-2).
function isTick(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= DIRECTOR_CONFIG.maxTick;
}

function isWorld(v: unknown): v is BotContext['world'] {
  return typeof v === 'object' && v !== null;
}

function isGraph(v: unknown): v is BotContext['nav'] {
  return typeof v === 'object' && v !== null;
}

function isLog(v: unknown): v is BotContext['log'] {
  return typeof readProp(v, 'emit') === 'function';
}

function isShotIds(v: unknown): v is BotContext['nextShotId'] {
  return typeof v === 'function';
}

function isPlayer(v: unknown): v is BotContext['player'] {
  return typeof v === 'object' && v !== null;
}

function isNoises(v: unknown): v is BotContext['noises'] {
  return typeof readProp(v, 'length') === 'number';
}

function isBotMember(v: unknown): v is BotInstance {
  return typeof v === 'object' && v !== null;
}

/** The `others` array of one tick: empty when fewer than two bots are alive, else the views. */
export function buildOthers(views: readonly BotView[], living: number): readonly BotView[] {
  return living >= 2 ? Object.freeze(views) : EMPTY_VIEWS;
}

export class BotDirector {
  // Plain own data fields at run time (ST-BD-15): the modifiers exist for the compiler only.
  private bots: readonly BotInstance[];
  private periods: Schedule;
  private lastTick: number;
  // The first accepted tick, written once (AM-DSN-BD-8). -1 until then.
  private startTick: number;
  private running: boolean;
  private rejectedSteps: number;
  private profileFallbacks: number;

  /** Throws InvariantError, with one of three literal messages, for an unusable roster. */
  constructor(bots: readonly BotInstance[], profile: QualityProfile) {
    const length = readProp(bots, 'length');
    if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) {
      fail('BotDirector: roster is not a usable list');
    }
    if (length > DIRECTOR_CONFIG.maxRoster) fail('BotDirector: roster is too long');
    const members: BotInstance[] = [];
    const ids: string[] = [];
    for (let i = 0; i < length; i++) {
      const member = readIndexed(bots, i);
      const id = readProp(member, 'id');
      if (!isRosterId(id) || !isBotMember(member)) {
        fail('BotDirector: bot id missing or duplicated');
      }
      for (let j = 0; j < i; j++) {
        if (at(ids, j) === id) fail('BotDirector: bot id missing or duplicated');
      }
      ids.push(id);
      members.push(member);
    }
    const resolved = resolveSchedule(profile);
    this.bots = Object.freeze(members);
    this.periods = resolved.schedule;
    this.lastTick = -1;
    this.startTick = -1;
    this.running = false;
    this.rejectedSteps = 0;
    this.profileFallbacks = resolved.fallbacks;
  }

  /** One tick of every bot. Never throws itself; a bot or log exception passes through. */
  step(ctx: BotContext): void {
    const tick = readProp(ctx, 'tick');
    const world = readProp(ctx, 'world');
    const nav = readProp(ctx, 'nav');
    const log = readProp(ctx, 'log');
    const nextShotId = readProp(ctx, 'nextShotId');
    const rawPlayer = readProp(ctx, 'player');
    const rawNoises = readProp(ctx, 'noises');
    if (this.running) {
      this.rejectedSteps += 1;
      return;
    }
    if (
      !isTick(tick) ||
      tick <= this.lastTick ||
      !isWorld(world) ||
      !isGraph(nav) ||
      !isLog(log) ||
      !isShotIds(nextShotId)
    ) {
      this.rejectedSteps += 1;
      return;
    }
    this.lastTick = tick;
    if (this.startTick < 0) this.startTick = tick;
    const sinceStart = tick - this.startTick;
    this.running = true;
    const periods = this.periods;
    const n = this.bots.length;
    if (n > 0) {
      const views: BotView[] = [];
      let living = 0;
      for (let i = 0; i < n; i++) {
        const view = botView(at(this.bots, i));
        views.push(view);
        if (view.alive === true) living += 1;
      }
      const others = buildOthers(views, living);
      const player = isPlayer(rawPlayer) ? rawPlayer : ABSENT_PLAYER;
      const noises = isNoises(rawNoises) ? rawNoises : EMPTY_NOISES;
      const tc: BotContext = Object.freeze({
        world,
        nav,
        player,
        noises,
        tick,
        log,
        nextShotId,
        others,
      });
      for (let i = 0; i < n; i++) {
        // First-step stagger (AM-DSN-BD-8): bot i is first stepped on startTick + (i mod Pp), so
        // the first-route planning that bot-ai does on a bot's first call is spread over Pp ticks
        // instead of landing on one tick. From then on every accepted tick steps the bot.
        if (sinceStart >= i % periods.perceivePeriodTicks) {
          stepBot(at(this.bots, i), tc, modeFor(i, tick, periods));
        }
      }
    }
    this.running = false;
  }

  /** The shots the bots queued, in roster order and firing order. Empties every outbox. */
  drainShots(): readonly ShotRequest[] {
    const out: ShotRequest[] = [];
    const n = this.bots.length;
    for (let i = 0; i < n; i++) {
      const shots = drainBotShots(at(this.bots, i));
      const m = shots.length;
      for (let j = 0; j < m; j++) out.push(at(shots, j));
    }
    return Object.freeze(out);
  }

  /** The same frozen array on every call: the combat target list. Dead bots stay in it. */
  roster(): readonly BotInstance[] {
    return this.bots;
  }

  schedule(): Schedule {
    return this.periods;
  }

  /** Replaces the periods only. Takes effect on the next accepted tick (BR-BD-49). */
  setProfile(profile: QualityProfile): void {
    const resolved = resolveSchedule(profile);
    this.periods = resolved.schedule;
    this.profileFallbacks += resolved.fallbacks;
  }

  /** Bots whose `alive` is exactly true. A member whose getter throws makes this throw. */
  aliveCount(): number {
    let alive = 0;
    const n = this.bots.length;
    for (let i = 0; i < n; i++) {
      if (at(this.bots, i).alive === true) alive += 1;
    }
    return alive;
  }

  /** A fresh frozen array of views in roster order. Nothing is cached. */
  views(): readonly BotView[] {
    const out: BotView[] = [];
    const n = this.bots.length;
    for (let i = 0; i < n; i++) out.push(botView(at(this.bots, i)));
    return Object.freeze(out);
  }

  counters(): DirectorCounters {
    return Object.freeze({
      rejectedSteps: this.rejectedSteps,
      profileFallbacks: this.profileFallbacks,
    });
  }
}
