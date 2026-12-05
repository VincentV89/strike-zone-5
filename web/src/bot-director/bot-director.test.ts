// Tests of bot-director.ts (T-BD-21 to T-BD-28, T-BD-40 to T-BD-54, T-BD-105 to T-BD-108,
// T-BD-111 to T-BD-113, T-BD-116, T-BD-120, T-BD-128, T-BD-130, T-BD-134; rules BR-BD-21 to
// BR-BD-27, BR-BD-40 to BR-BD-52; gates GT-BD-4 to GT-BD-9).

import { describe, expect, it, vi } from 'vitest';
import { EventLog, InvariantError, createRng } from '../sim-core/index';
import type { Aabb, SimEvent, Vec3 } from '../sim-core/index';
import { COLLISION_CONFIG, createCollisionWorld } from '../world-collision/index';
import type { CollisionWorld } from '../world-collision/index';
import { NAV_CONFIG, buildNavGraph } from '../navigation/index';
import type { NavGraph } from '../navigation/index';
import { QUALITY_PROFILES } from '../quality-profile/index';
import { botView, createBot, drainShots, stepBot } from '../bot-ai/index';
import type { BotContext, BotInstance, NoiseEvent } from '../bot-ai/index';
import { BotDirector, buildOthers } from './bot-director';
import { modeFor, scheduleFor } from './schedule';
import { spawnBots } from './spawn-bots';
import type { SpawnBotsArgs } from './spawn-bots';

// ---- fixture: a floor, a building in the middle and a ring of nodes around it ----
const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const FLOOR = box(-60, -1, -60, 60, 0, 60);
const BOUNDS = box(-60, -1, -60, 60, 10, 60);
const BUILDING = box(-3, 0, -3, 3, 3, 3);
const RING: ReadonlyArray<readonly [number, number]> = [
  [8, 0], [6, 6], [0, 8], [-6, 6], [-8, 0], [-6, -6], [0, -8], [6, -6],
  [16, 0], [24, 0], [-16, 0], [-24, 0],
];
const LOW = QUALITY_PROFILES.low;
const MEDIUM = QUALITY_PROFILES.medium;
const HIGH = QUALITY_PROFILES.high;

interface Player {
  id: string;
  alive: boolean;
  pos: Vec3;
  height: number;
  radius: number;
}

interface Rig {
  readonly world: CollisionWorld;
  readonly nav: NavGraph;
  log: EventLog;
  player: Player;
  noises: NoiseEvent[];
  shotIds: number;
}

function makeRig(): Rig {
  const world = createCollisionWorld([FLOOR, BUILDING], BOUNDS);
  const nodes = RING.map(([x, z], i) => ({ id: i, pos: v(x, 0, z), region: 'n' + i }));
  const nav = buildNavGraph(nodes, world, {
    agent: NAV_CONFIG.DEFAULT_AGENT,
    stepHeight: COLLISION_CONFIG.STEP_HEIGHT,
    maxLinkDist: 10,
  });
  return {
    world,
    nav,
    log: new EventLog({ retainAll: true }),
    player: { id: 'player', alive: true, pos: v(100, 0, 100), height: 1.8, radius: 0.35 },
    noises: [],
    shotIds: 0,
  };
}

function ctxOf(r: Rig, tick: number, extra: Record<string, unknown> = {}): BotContext {
  return {
    world: r.world,
    nav: r.nav,
    player: r.player,
    noises: r.noises,
    tick,
    log: r.log,
    nextShotId: () => r.shotIds++,
    ...extra,
  } as BotContext;
}

function bot(id: string, x: number, z: number, difficulty: 'easy' | 'normal' | 'hard' = 'normal', seed = 1, facing: Vec3 = v(0, 0, 1)): BotInstance {
  return createBot({ id, spawn: { pos: v(x, 0, z), facing }, difficulty, rng: createRng(seed) });
}

const ringBots = (n: number, difficulty: 'easy' | 'normal' | 'hard' = 'normal'): BotInstance[] =>
  Array.from({ length: n }, (_, i) => bot('bot-' + String(i + 1).padStart(2, '0'), RING[i]?.[0] ?? 0, RING[i]?.[1] ?? 0, difficulty, i + 1));

const events = (r: Rig, type?: SimEvent['type']): SimEvent[] => (type === undefined ? [...r.log.all] : r.log.all.filter((e) => e.type === type));

function run(r: Rig, d: BotDirector, from: number, ticks: number): void {
  for (let t = from; t < from + ticks; t++) d.step(ctxOf(r, t));
}

const internals = (d: BotDirector): { lastTick: number; startTick: number; running: boolean } =>
  d as unknown as { lastTick: number; startTick: number; running: boolean };

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}
const messageOf = (fn: () => unknown): string => {
  const e = thrown(fn);
  expect(e).toBeInstanceOf(InvariantError);
  return (e as Error).message;
};
const viewsText = (d: BotDirector): string => JSON.stringify(d.views());
// ---- end of fixture ----

describe('construction (T-BD-21, T-BD-22, BR-BD-21, BR-BD-22, GT-BD-4)', () => {
  it('copies the roster into a frozen array; later changes to the source change nothing', () => {
    const source = ringBots(5);
    const d = new BotDirector(source, MEDIUM);
    source.length = 0;
    expect(d.roster().length).toBe(5);
    expect(Object.isFrozen(d.roster())).toBe(true);
    expect(d.roster()).toBe(d.roster());
    expect(d.roster().map((b) => b.id)).toEqual(['bot-01', 'bot-02', 'bot-03', 'bot-04', 'bot-05']);
  });

  it('accepts an empty roster; step on it is a no-op that advances the tick and counts nothing', () => {
    const d = new BotDirector([], MEDIUM);
    const r = makeRig();
    d.step(ctxOf(r, 0));
    d.step(ctxOf(r, 1));
    expect(internals(d).lastTick).toBe(1);
    expect(internals(d).running).toBe(false);
    expect(d.counters().rejectedSteps).toBe(0);
    d.step(ctxOf(r, 1));
    expect(d.counters().rejectedSteps).toBe(1);
    expect(d.aliveCount()).toBe(0);
    expect(d.views()).toEqual([]);
    expect(d.drainShots()).toEqual([]);
    expect(events(r)).toEqual([]);
  });

  it('throws the literal messages for a bad roster', () => {
    const stub = (id: unknown): BotInstance => ({ id, alive: true }) as unknown as BotInstance;
    const make = (roster: unknown): (() => unknown) => () => new BotDirector(roster as BotInstance[], MEDIUM);
    const notList = 'BotDirector: roster is not a usable list';
    const tooLong = 'BotDirector: roster is too long';
    const badId = 'BotDirector: bot id missing or duplicated';
    expect(messageOf(make(null))).toBe(notList);
    expect(messageOf(make(undefined))).toBe(notList);
    expect(messageOf(make({ length: 2 }))).toBe(notList);
    expect(messageOf(make('ab'))).toBe(notList);
    expect(messageOf(make(5))).toBe(notList);
    expect(messageOf(make(Array.from({ length: 65 }, (_, i) => stub('b' + i))))).toBe(tooLong);
    expect(messageOf(make([stub('a'), stub('a')]))).toBe(badId);
    expect(messageOf(make([stub('')]))).toBe(badId);
    expect(messageOf(make([stub('x'.repeat(65))]))).toBe(badId);
    expect(messageOf(make([stub(5)]))).toBe(badId);
    expect(messageOf(make([null]))).toBe(badId);
    expect(messageOf(make([5]))).toBe(badId);
    expect(messageOf(make([stub('a'), undefined]))).toBe(badId);
    // 64 members are fine, and 64 units is a usable id.
    expect(new BotDirector(Array.from({ length: 64 }, (_, i) => stub('b' + i)), MEDIUM).roster().length).toBe(64);
    expect(new BotDirector([stub('x'.repeat(64))], MEDIUM).roster().length).toBe(1);
  });

  it('reads every id through readProp: a throwing id getter is a bad id, a real bot is fine (T-BD-113)', () => {
    const hostile = {
      get id(): string {
        throw new Error('getter');
      },
      alive: true,
    } as unknown as BotInstance;
    expect(messageOf(() => new BotDirector([hostile], MEDIUM))).toBe('BotDirector: bot id missing or duplicated');
    expect(new BotDirector(ringBots(2), MEDIUM).roster().length).toBe(2);
    // A revoked proxy as a member reads as no id.
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(messageOf(() => new BotDirector([revoked.proxy as BotInstance], MEDIUM))).toBe('BotDirector: bot id missing or duplicated');
  });

  it('an alive getter that throws makes aliveCount propagate the same exception (T-BD-113)', () => {
    const boom = new Error('alive');
    const member = {
      id: 'a',
      get alive(): boolean {
        throw boom;
      },
    } as unknown as BotInstance;
    const d = new BotDirector([member], MEDIUM);
    expect(thrown(() => d.aliveCount())).toBe(boom);
  });
});

describe('queries (T-BD-23 to T-BD-26, T-BD-112, BR-BD-22 to BR-BD-25)', () => {
  it('aliveCount counts only members whose alive is exactly true (T-BD-112)', () => {
    const values: readonly unknown[] = [true, false, 1, 'yes', undefined, null, {}];
    const roster = values.map((alive, i) => ({ id: 'm' + i, alive }) as unknown as BotInstance);
    expect(new BotDirector(roster, MEDIUM).aliveCount()).toBe(1);
  });

  it('lethal damage to one bot lowers aliveCount by 1 and changes no other bot; two hits in a tick count once', () => {
    const bots = ringBots(6);
    const d = new BotDirector(bots, MEDIUM);
    const before = d.views().map((x) => JSON.stringify(x));
    expect(d.aliveCount()).toBe(6);
    bots[2]?.applyDamage(60, 0);
    bots[2]?.applyDamage(60, 0);
    expect(d.aliveCount()).toBe(5);
    expect(bots[2]?.health).toBe(0);
    const after = d.views().map((x) => JSON.stringify(x));
    for (let i = 0; i < 6; i++) {
      if (i !== 2) expect(after[i]).toBe(before[i]);
    }
    expect(JSON.parse(after[2] ?? '{}').alive).toBe(false);
  });

  it('aliveCount never increases over a damage script', () => {
    const bots = ringBots(8);
    const d = new BotDirector(bots, MEDIUM);
    const rng = createRng(21);
    let last = d.aliveCount();
    let evaluated = 0;
    for (let k = 0; k < 40; k++) {
      bots[rng.nextInt(8)]?.applyDamage(rng.nextInt(60), 0);
      const now = d.aliveCount();
      expect(now).toBeLessThanOrEqual(last);
      last = now;
      evaluated += 1;
    }
    expect(evaluated).toBe(40);
    expect(last).toBeLessThan(8);
  });

  it('views is a fresh frozen array in roster order, equal to botView of each bot', () => {
    const bots = ringBots(4);
    const d = new BotDirector(bots, MEDIUM);
    const a = d.views();
    const b = d.views();
    expect(a).toEqual(bots.map((x) => botView(x)));
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(Object.isFrozen(a)).toBe(true);
    for (const view of a) expect(Object.isFrozen(view)).toBe(true);
  });

  it('buildOthers is empty and frozen for 0 or 1 living bots and the views otherwise (T-BD-47)', () => {
    const views = ringBots(3).map((x) => botView(x));
    const empty0 = buildOthers(views, 0);
    expect(empty0).toEqual([]);
    expect(Object.isFrozen(empty0)).toBe(true);
    expect(buildOthers(views, 1)).toBe(empty0);
    const all = buildOthers(views, 2);
    expect(all).toEqual(views);
    expect(Object.isFrozen(all)).toBe(true);
    expect(buildOthers(views, 3)).toBe(views);
  });
});

describe('the schedule is applied (T-BD-27, T-BD-28, T-BD-41, T-BD-42, T-BD-111, BR-BD-26, BR-BD-27, BR-BD-39)', () => {
  it('schedule() equals the table and changes after setProfile; the roster and state do not', () => {
    const d = new BotDirector(ringBots(3), LOW);
    expect(d.schedule()).toEqual({ perceivePeriodTicks: 12, replanPeriodTicks: 60 });
    const before = viewsText(d);
    d.setProfile(HIGH);
    expect(d.schedule()).toEqual({ perceivePeriodTicks: 6, replanPeriodTicks: 30 });
    expect(d.schedule()).toEqual(scheduleFor(HIGH));
    expect(viewsText(d)).toBe(before);
    expect(d.roster().length).toBe(3);
    expect(d.counters().profileFallbacks).toBe(0);
  });

  it('an unusable profile gives the Medium periods and counts per field, in the constructor and in setProfile', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const throwing = { get aiPerceptionHz(): number { throw new Error('x'); }, aiReplanHz: 2 };
    const hostile: readonly unknown[] = [null, undefined, {}, throwing, revoked.proxy, Object(6), 6n, 'text'];
    const fields: readonly number[] = [2, 2, 2, 1, 2, 2, 2, 2];
    let evaluated = 0;
    for (let i = 0; i < hostile.length; i++) {
      const d = new BotDirector([], hostile[i] as typeof MEDIUM);
      expect(d.counters().profileFallbacks, 'constructor ' + i).toBe(fields[i]);
      d.setProfile(LOW);
      d.setProfile(hostile[i] as typeof MEDIUM);
      expect(d.counters().profileFallbacks, 'setProfile ' + i).toBe((fields[i] ?? 0) * 2);
      expect(d.schedule().perceivePeriodTicks).toBeGreaterThan(0);
      evaluated += 1;
    }
    expect(evaluated).toBe(8);
  });

  it('a bot enters Engage on the first tick of its own perception phase that is not before its first step, for Low and High (T-BD-41)', () => {
    let evaluated = 0;
    for (const profile of [LOW, HIGH]) {
      const r = makeRig();
      // Eight bots in a row 30 m south of the building, all facing the player, all with a clear view.
      r.player = { id: 'player', alive: true, pos: v(0, 0, -10), height: 1.8, radius: 0.35 };
      const bots = Array.from({ length: 8 }, (_, i) => bot('bot-0' + (i + 1), -7 + i * 2, -30, 'normal', i + 1, v(0, 0, 1)));
      const d = new BotDirector(bots, profile);
      run(r, d, 0, 40);
      const period = d.schedule().perceivePeriodTicks;
      for (let i = 0; i < 8; i++) {
        const engage = events(r, 'BotStateChanged').filter((e) => e.type === 'BotStateChanged' && e.botId === 'bot-0' + (i + 1) && e.to === 'Engage');
        const first = engage[0];
        expect(first, 'bot ' + i).toBeDefined();
        // A bot is not stepped before startTick + (i mod period) (AM-DSN-BD-8), so the first
        // perception is the smallest t at or after that with (t + i) mod period equal to 0.
        let expected = i % period;
        while ((expected + i) % period !== 0) expected += 1;
        expect(first?.tick, 'bot ' + i + ' period ' + period).toBe(expected);
        evaluated += 1;
      }
    }
    expect(evaluated).toBe(16);
  });

  it('the first-step stagger counts from the first accepted tick, not from tick 0 (AM-DSN-BD-8)', () => {
    let evaluated = 0;
    for (const first of [1, 100, 1_000_003]) {
      const r = makeRig();
      const bots = ringBots(8);
      const d = new BotDirector(bots, MEDIUM);
      const period = d.schedule().perceivePeriodTicks;
      const start = bots.map((b) => JSON.stringify(botView(b).pos));
      const movedAt = (): number => bots.filter((b, i) => JSON.stringify(botView(b).pos) !== start[i]).length;
      d.step(ctxOf(r, first));
      expect(internals(d).startTick, 'startTick for first tick ' + first).toBe(first);
      // Only the bots whose index is 0 mod the period are stepped on the first accepted tick.
      expect(movedAt(), 'moved on the first tick ' + first).toBe(Math.ceil(8 / period));
      for (let t = first + 1; t < first + period; t++) d.step(ctxOf(r, t));
      expect(internals(d).startTick, 'startTick is written once').toBe(first);
      expect(movedAt(), 'every bot has moved by first + period - 1, from ' + first).toBe(8);
      evaluated += 1;
    }
    expect(evaluated).toBe(3);
  });

  it('hearing is not scheduled: a noise changes a patrolling bot on the tick it arrives (T-BD-42)', () => {
    const r = makeRig();
    const bots = ringBots(5);
    const d = new BotDirector(bots, MEDIUM);
    run(r, d, 0, 3);
    const noise: NoiseEvent = { type: 'NoiseEmitted', tick: 3, sourceId: 'player', pos: v(6, 0, 6), radius: 35 };
    r.noises = [noise];
    d.step(ctxOf(r, 3));
    r.noises = [];
    const changed = events(r, 'BotStateChanged').filter((e) => e.type === 'BotStateChanged' && e.tick === 3 && e.to === 'Investigate');
    // Bots 0 to 4 have no perception on tick 3 (their phases are 0, 9, 8, 7 and 6 of 10).
    for (let i = 0; i < 5; i++) expect((3 + i) % 10 === 0, 'bot ' + i).toBe(false);
    expect(changed.length).toBeGreaterThan(0);
  });
});

describe('the tick gate and the context gate (T-BD-44, T-BD-45, T-BD-128, T-BD-134, BR-BD-41, BR-BD-46)', () => {
  it('a bad, repeated or earlier tick is a counted no-op; a later valid tick works', () => {
    const r = makeRig();
    const d = new BotDirector(ringBots(3), MEDIUM);
    d.step(ctxOf(r, 5));
    expect(internals(d).lastTick).toBe(5);
    const bad: readonly unknown[] = [Number.NaN, -1, 1.5, 1e10, '6', null, undefined, Infinity, 5, 4, 0, 1_000_000_001, {}, 7n];
    let count = 0;
    for (const tick of bad) {
      d.step(ctxOf(r, 0, { tick }));
      count += 1;
      expect(d.counters().rejectedSteps).toBe(count);
      expect(internals(d).lastTick).toBe(5);
    }
    d.step(ctxOf(r, 6));
    expect(internals(d).lastTick).toBe(6);
    expect(d.counters().rejectedSteps).toBe(count);
    d.step(ctxOf(r, 1_000_000_000));
    expect(internals(d).lastTick).toBe(1_000_000_000);
    expect(bad.length).toBe(14);
  });

  it('a hostile context never throws and counts one rejection each; the next good call runs the same tick', () => {
    const r = makeRig();
    const d = new BotDirector(ringBots(3), MEDIUM);
    const throwing = {
      get tick(): number {
        throw new Error('getter');
      },
    };
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const contexts: readonly unknown[] = [null, undefined, 5, 'ctx', {}, throwing, revoked.proxy, ctxOf(r, 0, { world: null }), ctxOf(r, 0, { nav: 5 }), ctxOf(r, 0, { log: {} }), ctxOf(r, 0, { log: null }), ctxOf(r, 0, { nextShotId: 5 }), ctxOf(r, 0, { nextShotId: null }), ctxOf(r, 0, { world: undefined })];
    let count = 0;
    for (const ctx of contexts) {
      d.step(ctx as BotContext);
      count += 1;
      expect(d.counters().rejectedSteps).toBe(count);
      expect(internals(d).lastTick).toBe(-1);
    }
    expect(contexts.length).toBe(14);
    // Positive control: the same tick with a good context runs and counts nothing more.
    d.step(ctxOf(r, 0));
    expect(internals(d).lastTick).toBe(0);
    expect(d.counters().rejectedSteps).toBe(count);
  });

  it('a missing player and a bad noise list run the tick and count nothing', () => {
    const r = makeRig();
    const d = new BotDirector(ringBots(4), MEDIUM);
    let tick = 0;
    for (const extra of [{ player: undefined }, { player: null }, { player: 5 }, { noises: 'text' }, { noises: undefined }, { noises: { length: 2 } }, { noises: null }]) {
      d.step(ctxOf(r, tick, extra));
      tick += 1;
    }
    expect(tick).toBe(7);
    expect(internals(d).lastTick).toBe(6);
    expect(d.counters().rejectedSteps).toBe(0);
  });

  it('step has one parameter and returns nothing (T-BD-53)', () => {
    expect(BotDirector.prototype.step.length).toBe(1);
    const r = makeRig();
    expect(new BotDirector(ringBots(1), MEDIUM).step(ctxOf(r, 0))).toBeUndefined();
  });

  it('a context with extra fields behaves like one without; a caller others and rng are dropped (T-BD-52, T-BD-116)', () => {
    const outcome = (extra: Record<string, unknown>): string => {
      const r = makeRig();
      const d = new BotDirector(ringBots(6, 'hard'), HIGH);
      for (let t = 0; t < 240; t++) d.step(ctxOf(r, t, extra));
      return JSON.stringify(events(r)) + viewsText(d);
    };
    const plain = outcome({});
    const hostileOthers = [{ id: 'bot-01', state: 'Patrol', pos: v(8, 0, 0), facing: v(0, 0, 1), health: 100, alive: true }];
    expect(outcome({ rng: createRng(99), others: hostileOthers, unknown: 1 })).toBe(plain);
    expect(plain.length).toBeGreaterThan(100);
  });
});

describe('re-entry, inert after a throw and exception identity (T-BD-48, T-BD-105 to T-BD-108, T-BD-130, SEC-BD-10)', () => {
  // A log that wraps a real one and runs `hook` once, on the first event it receives.
  function hookedLog(inner: EventLog, hook: () => void): { emit: (e: SimEvent) => void } {
    let fired = false;
    return {
      emit: (e) => {
        inner.emit(e);
        if (!fired) {
          fired = true;
          hook();
        }
      },
    };
  }

  const sighting = (): Rig => {
    const r = makeRig();
    // One bot with a clear view of the player produces an event on the first tick.
    r.player = { id: 'player', alive: true, pos: v(0, 0, -10), height: 1.8, radius: 0.35 };
    return r;
  };
  // Bots 1 and 2 have a clear view of the player (index 1 perceives on tick 11 under Low and on
  // tick 5 under High); bot 3 faces away and stays in Patrol.
  const watchers = (): BotInstance[] => [bot('bot-01', 0, -30, 'normal', 1), bot('bot-02', 4, -30, 'normal', 2), bot('bot-03', -20, 30, 'normal', 3)];

  it('a nested call on the same tick, or on tick + 1, is rejected and counted; each bot is stepped once', () => {
    let evaluated = 0;
    for (const delta of [0, 1]) {
      const control = sighting();
      const dc = new BotDirector(watchers(), MEDIUM);
      run(control, dc, 0, 3);

      const r = sighting();
      const d = new BotDirector(watchers(), MEDIUM);
      const log = new EventLog({ retainAll: true });
      r.log = hookedLog(log, () => d.step(ctxOf(r, 0 + delta))) as unknown as EventLog;
      d.step(ctxOf(r, 0));
      expect(d.counters().rejectedSteps, 'delta ' + delta).toBe(1);
      expect(internals(d).lastTick).toBe(0);
      r.log = log;
      d.step(ctxOf(r, 1));
      d.step(ctxOf(r, 2));
      expect(JSON.stringify(log.all)).toBe(JSON.stringify(control.log.all));
      expect(viewsText(d)).toBe(viewsText(dc));
      evaluated += 1;
    }
    expect(evaluated).toBe(2);
  });

  it('a bot that throws leaves the director inert: the same object is thrown, later calls are counted no-ops', () => {
    const boom = new Error('log');
    const r = sighting();
    const d = new BotDirector(watchers(), MEDIUM);
    r.log = {
      emit: () => {
        throw boom;
      },
    } as unknown as EventLog;
    expect(thrown(() => d.step(ctxOf(r, 0)))).toBe(boom);
    expect(internals(d).running).toBe(true);
    expect(internals(d).lastTick).toBe(0);
    const frozenViews = viewsText(d);
    r.log = new EventLog({ retainAll: true });
    d.step(ctxOf(r, 1));
    d.step(ctxOf(r, 2));
    expect(d.counters().rejectedSteps).toBe(2);
    expect(internals(d).lastTick).toBe(0);
    expect(viewsText(d)).toBe(frozenViews);
    expect(r.log.all.length).toBe(0);
    // The queries still work.
    expect(d.aliveCount()).toBe(3);
    expect(d.views().length).toBe(3);
    expect(d.roster().length).toBe(3);
    expect(d.drainShots()).toEqual([]);
    expect(d.counters().rejectedSteps).toBe(2);
  });

  it('the bots after the one that threw were not stepped in that tick (T-BD-48)', () => {
    const boom = new Error('emit');
    // Eleven bots: indices 0 and 10 both perceive on tick 0 under Medium (period 10) and both have
    // a clear view of the player. The other nine face away and stay in Patrol.
    const roster = (): BotInstance[] =>
      Array.from({ length: 11 }, (_, i) =>
        i === 0 ? bot('bot-01', 0, -30, 'normal', 1) : i === 10 ? bot('bot-11', 4, -30, 'normal', 11) : bot('bot-' + String(i + 1).padStart(2, '0'), -50 + i * 2, 40, 'normal', i + 1),
      );
    const states = (throwing: boolean): string[] => {
      const r = sighting();
      const d = new BotDirector(roster(), MEDIUM);
      if (throwing) {
        r.log = {
          emit: () => {
            throw boom;
          },
        } as unknown as EventLog;
        expect(thrown(() => d.step(ctxOf(r, 0)))).toBe(boom);
      } else {
        d.step(ctxOf(r, 0));
      }
      return d.views().map((x) => x.state);
    };
    const normal = states(false);
    const thrownRun = states(true);
    // In a normal tick both bots with a view sight the player; after a throw at the first event
    // only the first bot has stepped, the last one is untouched.
    expect(normal[0]).toBe('Engage');
    expect(normal[10]).toBe('Engage');
    expect(thrownRun[0]).toBe('Engage');
    expect(thrownRun[10]).toBe('Patrol');
  });

  it('a nextShotId that throws reaches the caller as the same object', () => {
    const boom = new Error('shot id');
    const r = sighting();
    const d = new BotDirector([bot('bot-01', 0, -30, 'hard', 1)], HIGH);
    let caught: unknown;
    for (let t = 0; t < 200 && caught === undefined; t++) {
      caught = thrown(() => d.step(ctxOf(r, t, { nextShotId: () => { throw boom; } })));
    }
    expect(caught).toBe(boom);
    d.step(ctxOf(r, 500));
    expect(d.counters().rejectedSteps).toBe(1);
  });

  it('setProfile from a log consumer takes effect on the next tick, not in the middle of this one (T-BD-108)', () => {
    // Bot 0 sights the player on tick 0 and its event runs the hook. Bot 1 shows that the new
    // profile is used afterwards (it sights on tick 11 under Low and tick 5 under High). Bot 6
    // would perceive on tick 0 under High but not under Low: it shows that the rest of tick 0 still
    // uses the old periods. The other bots face away.
    const roster = (): BotInstance[] =>
      Array.from({ length: 7 }, (_, i) =>
        i === 0 || i === 1 || i === 6
          ? bot('bot-0' + (i + 1), [0, 2, 0, 0, 0, 0, 4][i] ?? 0, -30, 'normal', i + 1)
          : bot('bot-0' + (i + 1), -50 + i * 2, 40, 'normal', i + 1),
      );
    const outcome = (mode: 'none' | 'inside' | 'between'): string => {
      const r = sighting();
      const real = new EventLog({ retainAll: true });
      r.log = real;
      const d = new BotDirector(roster(), LOW);
      if (mode === 'inside') r.log = hookedLog(real, () => d.setProfile(HIGH)) as unknown as EventLog;
      d.step(ctxOf(r, 0));
      if (mode === 'between') d.setProfile(HIGH);
      for (let t = 1; t < 60; t++) d.step(ctxOf(r, t));
      return JSON.stringify(real.all) + viewsText(d);
    };
    const inside = outcome('inside');
    const between = outcome('between');
    const none = outcome('none');
    expect(inside).toBe(between);
    expect(inside).not.toBe(none);
    // Bot 1 sighted on tick 5, bot 6 not before tick 6.
    const engage = (text: string, id: string): number => {
      const log = JSON.parse(text.slice(0, text.indexOf(']') + 1)) as Array<{ type: string; tick: number; botId?: string; to?: string }>;
      return log.find((e) => e.type === 'BotStateChanged' && e.botId === id && e.to === 'Engage')?.tick ?? -1;
    };
    expect(engage(inside, 'bot-02')).toBe(5);
    expect(engage(none, 'bot-02')).toBe(11);
    expect(engage(inside, 'bot-07')).toBeGreaterThan(0);
  });
});

describe('order, dead bots and shots (T-BD-26, T-BD-40, T-BD-43, BR-BD-25, BR-BD-42, BR-BD-43)', () => {
  const botIndexOf = (e: SimEvent, bots: readonly BotInstance[]): number => {
    const id = e.type === 'BotStateChanged' ? e.botId : e.type === 'WeaponEvent' ? e.entityId : e.type === 'ShotFired' ? e.shooterId : '';
    return bots.findIndex((b) => b.id === id);
  };

  it('within a tick the events of bot k come before those of bot k + 1', () => {
    const r = makeRig();
    r.player = { id: 'player', alive: true, pos: v(0, 0, -10), height: 1.8, radius: 0.35 };
    const bots = Array.from({ length: 10 }, (_, i) => bot('bot-' + String(i + 1).padStart(2, '0'), -9 + i * 2, -30, 'hard', i + 1));
    const d = new BotDirector(bots, HIGH);
    run(r, d, 0, 300);
    const all = events(r);
    expect(all.length).toBeGreaterThan(10);
    let checked = 0;
    for (let i = 1; i < all.length; i++) {
      const a = all[i - 1];
      const b = all[i];
      if (a === undefined || b === undefined || !('tick' in a) || !('tick' in b)) continue;
      const ia = botIndexOf(a, bots);
      const ib = botIndexOf(b, bots);
      if (a.tick === b.tick && ia >= 0 && ib >= 0) {
        expect(ia).toBeLessThanOrEqual(ib);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(8);
  });

  it('drainShots returns the shots in roster order and firing order, then nothing; ids are distinct', () => {
    const r = makeRig();
    r.player = { id: 'player', alive: true, pos: v(0, 0, -10), height: 1.8, radius: 0.35 };
    const bots = Array.from({ length: 4 }, (_, i) => bot('bot-0' + (i + 1), -3 + i * 2, -30, 'hard', i + 1));
    const d = new BotDirector(bots, HIGH);
    run(r, d, 0, 240);
    const drained = d.drainShots();
    expect(drained.length).toBeGreaterThan(4);
    expect(Object.isFrozen(drained)).toBe(true);
    const shooter = new Map<number, number>();
    for (const e of events(r, 'ShotFired')) {
      if (e.type === 'ShotFired') shooter.set(e.shotId, bots.findIndex((b) => b.id === e.shooterId));
    }
    let last = -1;
    const lastShotOfBot = new Map<number, number>();
    for (const shot of drained) {
      const owner = shooter.get(shot.shotId);
      expect(owner).toBeDefined();
      expect(owner ?? -1).toBeGreaterThanOrEqual(last);
      last = owner ?? -1;
      const prev = lastShotOfBot.get(owner ?? -1);
      if (prev !== undefined) expect(shot.shotId).toBeGreaterThan(prev);
      lastShotOfBot.set(owner ?? -1, shot.shotId);
    }
    expect(new Set(drained.map((s) => s.shotId)).size).toBe(drained.length);
    expect(d.drainShots()).toEqual([]);
    expect(d.drainShots()).toEqual([]);
  });

  it('a bot killed before step emits one Dead transition on the next call and nothing afterwards', () => {
    const r = makeRig();
    r.player = { id: 'player', alive: true, pos: v(0, 0, -10), height: 1.8, radius: 0.35 };
    const bots = [bot('bot-01', 0, -30, 'hard', 1), bot('bot-02', 6, -30, 'hard', 2)];
    const d = new BotDirector(bots, HIGH);
    run(r, d, 0, 20);
    bots[0]?.applyDamage(100, 0);
    expect(d.aliveCount()).toBe(1);
    d.drainShots();
    const mark = events(r).length;
    run(r, d, 20, 60);
    const mine = events(r).slice(mark).filter((e) => botIndexOf(e, bots) === 0);
    expect(mine.length).toBe(1);
    expect(mine[0]).toMatchObject({ type: 'BotStateChanged', botId: 'bot-01', to: 'Dead' });
    run(r, d, 80, 60);
    expect(events(r).slice(mark).filter((e) => botIndexOf(e, bots) === 0).length).toBe(1);
    // Its outbox adds no shot after death: every drained shot belongs to the other bot.
    const owners = new Set(events(r, 'ShotFired').filter((e) => e.type === 'ShotFired' && e.tick >= 21).map((e) => (e.type === 'ShotFired' ? e.shooterId : '')));
    expect(owners.has('bot-01')).toBe(false);
  });
});

describe('crowd rule (T-BD-46, BR-BD-44)', () => {
  it('two bots 0.5 m apart separate: the one with the larger id is more than 1 m away within 6 s', () => {
    const r = makeRig();
    const bots = [bot('bot-01', 8, 0, 'normal', 1), bot('bot-02', 8.5, 0, 'normal', 2)];
    const d = new BotDirector(bots, HIGH);
    run(r, d, 0, 360);
    const [a, b] = d.views();
    expect(Math.hypot((a?.pos.x ?? 0) - (b?.pos.x ?? 0), (a?.pos.z ?? 0) - (b?.pos.z ?? 0))).toBeGreaterThan(1);
  });
});

describe('independence and determinism (T-BD-49, T-BD-50, T-BD-51, T-BD-54, BR-BD-48, BR-BD-52)', () => {
  const make = (seed: number): { r: Rig; d: BotDirector } => {
    const r = makeRig();
    r.player = { id: 'player', alive: true, pos: v(0, 0, -10), height: 1.8, radius: 0.35 };
    return { r, d: new BotDirector(Array.from({ length: 5 }, (_, i) => bot('bot-0' + (i + 1), -4 + i * 2, -30, 'hard', seed * 10 + i)), HIGH) };
  };
  const snapshot = (x: { r: Rig; d: BotDirector }): string => JSON.stringify(x.r.log.all) + viewsText(x.d) + JSON.stringify(x.d.drainShots());

  it('two runs of 600 ticks give deep-equal events, views and shots', () => {
    const a = make(1);
    const b = make(1);
    run(a.r, a.d, 0, 600);
    run(b.r, b.d, 0, 600);
    expect(snapshot(a)).toBe(snapshot(b));
    expect(a.r.log.all.length).toBeGreaterThan(10);
  });

  it('stepping one director leaves another untouched, and lockstep equals a run alone', () => {
    const alone = make(2);
    run(alone.r, alone.d, 0, 300);
    const x = make(2);
    const y = make(2);
    const untouched = viewsText(y.d);
    run(x.r, x.d, 0, 150);
    expect(viewsText(y.d)).toBe(untouched);
    for (let t = 0; t < 300; t++) {
      if (t >= 150) x.d.step(ctxOf(x.r, t));
      y.d.step(ctxOf(y.r, t));
    }
    const expected = snapshot(alone);
    expect(snapshot(x)).toBe(expected);
    expect(snapshot(y)).toBe(expected);
    expect(expected.length).toBeGreaterThan(1000);
  });

  it('switching Low to High at tick 300 keeps every bot state and throws nothing (T-BD-51)', () => {
    const { r, d } = make(3);
    d.setProfile(LOW);
    run(r, d, 0, 300);
    const before = d.views().map((x) => x.state);
    d.setProfile(HIGH);
    expect(d.views().map((x) => x.state)).toEqual(before);
    expect(() => run(r, d, 300, 120)).not.toThrow();
    expect(d.counters().rejectedSteps).toBe(0);
  });

  it('has no hidden clock or random source: with Date.now and Math.random throwing, spawn and 100 steps work', () => {
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('clock');
    });
    const dice = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('dice');
    });
    try {
      const r = makeRig();
      const bots = spawnBots({
        config: { mapId: 'x', botCount: 3, difficulty: 'normal' },
        map: { id: 'x', botSpawns: Array.from({ length: 6 }, (_, i) => ({ id: 's' + i, pos: v(20 + i * 10, 0, -40), facing: v(0, 0, 1) })) },
        playerSpawn: { id: 'p', pos: v(0, 0, 0), facing: v(0, 0, 1) },
        rng: createRng(1),
      } as unknown as SpawnBotsArgs);
      const d = new BotDirector(bots, MEDIUM);
      run(r, d, 0, 100);
      expect(d.counters().rejectedSteps).toBe(0);
      expect(clock).not.toHaveBeenCalled();
      expect(dice).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
      dice.mockRestore();
    }
  });
});

describe('an absent player is invisible to the bots (T-BD-129, SDD-BD-8, OI-SDD-BD-3)', () => {
  // The director substitutes a frozen inert target for a missing player. A hand loop that calls
  // stepBot with the player left out must give exactly the same events, views and shots.
  function viaDirector(seed: number, player: Player | undefined): string {
    const r = makeRig();
    const bots = Array.from({ length: 5 }, (_, i) => bot('bot-0' + (i + 1), -4 + i * 2, -30, 'hard', seed * 10 + i));
    const d = new BotDirector(bots, HIGH);
    for (let t = 0; t < 600; t++) d.step(ctxOf(r, t, { player }));
    return JSON.stringify(r.log.all) + JSON.stringify(d.views()) + JSON.stringify(d.drainShots());
  }

  function byHand(seed: number): string {
    const r = makeRig();
    const bots = Array.from({ length: 5 }, (_, i) => bot('bot-0' + (i + 1), -4 + i * 2, -30, 'hard', seed * 10 + i));
    const schedule = scheduleFor(HIGH);
    for (let t = 0; t < 600; t++) {
      const views = bots.map((b) => botView(b));
      const living = views.filter((x) => x.alive === true).length;
      const tc = {
        world: r.world,
        nav: r.nav,
        player: undefined,
        noises: [],
        tick: t,
        log: r.log,
        nextShotId: () => r.shotIds++,
        others: living >= 2 ? views : [],
      } as unknown as BotContext;
      for (let i = 0; i < bots.length; i++) stepBot(bots[i] as BotInstance, tc, modeFor(i, t, schedule));
    }
    const shots = bots.flatMap((b) => [...drainShots(b)]);
    return JSON.stringify(r.log.all) + JSON.stringify(bots.map((b) => botView(b))) + JSON.stringify(shots);
  }

  it('over seeds 1 to 4 the director with no player equals the hand loop without a player', () => {
    let evaluated = 0;
    for (let seed = 1; seed <= 4; seed++) {
      expect(viaDirector(seed, undefined)).toBe(byHand(seed));
      // The same for a player that is not an object: it is replaced too.
      expect(viaDirector(seed, null as unknown as undefined)).toBe(byHand(seed));
      evaluated += 1;
    }
    expect(evaluated).toBe(4);
  });

  it('control: a visible player gives a different run', () => {
    const visible: Player = { id: 'player', alive: true, pos: v(0, 0, -10), height: 1.8, radius: 0.35 };
    expect(viaDirector(1, visible)).not.toBe(viaDirector(1, undefined));
  });
});

describe('counters (T-BD-120, T-BD-134, SD-BD-8)', () => {
  it('counters() is a fresh frozen object; each kind of rejected call counts once', () => {
    const r = makeRig();
    const d = new BotDirector(ringBots(2), MEDIUM);
    const c0 = d.counters();
    expect(c0).toEqual({ rejectedSteps: 0, profileFallbacks: 0 });
    expect(Object.isFrozen(c0)).toBe(true);
    expect(d.counters()).not.toBe(c0);
    d.step(ctxOf(r, 3));
    const kinds: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
      ['bad tick', { tick: -1 }],
      ['repeated tick', { tick: 3 }],
      ['earlier tick', { tick: 2 }],
      ['unusable world', { tick: 4, world: null }],
      ['unusable graph', { tick: 4, nav: 7 }],
      ['unusable log', { tick: 4, log: {} }],
      ['unusable shot id source', { tick: 4, nextShotId: 'x' }],
    ];
    let n = 0;
    for (const [label, extra] of kinds) {
      d.step(ctxOf(r, 0, extra));
      n += 1;
      expect(d.counters().rejectedSteps, label).toBe(n);
    }
    // The counter of the snapshot taken earlier did not change.
    expect(c0.rejectedSteps).toBe(0);
    expect(n).toBe(7);
  });
});

describe('limits copied from bot-ai agree with bot-ai (T-BDX-2, T-BDX-3, SEC-BDX-12)', () => {
  // gateRejects is an own data field of the bot instance (bot-ai keeps the brain on the same object).
  // It is read as a plain property so no deep import of bot-ai is needed. The first check makes a
  // rename fail loudly instead of reading undefined.
  const gateRejectsOf = (b: BotInstance): number => {
    const value = (b as unknown as { gateRejects?: unknown }).gateRejects;
    expect(typeof value, 'gateRejects is a number on the instance').toBe('number');
    return value as number;
  };
  const posOf = (b: BotInstance): string => JSON.stringify(botView(b).pos);

  // n bots around the ring nodes, never inside the building; unique ids bot-01 and up.
  const crowd = (n: number): BotInstance[] =>
    Array.from({ length: n }, (_, i) => {
      const node = RING[i % 8] ?? [8, 0];
      const lap = Math.floor(i / 8);
      return bot('bot-' + String(i + 1).padStart(2, '0'), node[0] + (lap % 4) * 0.9, node[1] + Math.floor(lap / 4) * 0.9, 'normal', i + 1);
    });

  it('tick 1e9 is accepted by the director and by bot-ai; 1e9 + 1 is rejected by both (T-BDX-2)', () => {
    let evaluated = 0;
    const r = makeRig();
    const bots = ringBots(1);
    const d = new BotDirector(bots, MEDIUM);
    const first = bots[0] as BotInstance;
    d.step(ctxOf(r, 1_000_000_000));
    expect(d.counters().rejectedSteps).toBe(0);
    expect(gateRejectsOf(first)).toBe(0);
    expect(internals(d).lastTick).toBe(1_000_000_000);
    evaluated += 1;
    d.step(ctxOf(r, 1_000_000_001));
    expect(d.counters().rejectedSteps).toBe(1);
    expect(internals(d).lastTick).toBe(1_000_000_000);
    evaluated += 1;
    // bot-ai itself: the same limit, from the other side.
    const alone = ringBots(1);
    const b = alone[0] as BotInstance;
    stepBot(b, ctxOf(r, 1_000_000_000), modeFor(0, 1_000_000_000, scheduleFor(MEDIUM)));
    expect(gateRejectsOf(b)).toBe(0);
    stepBot(b, ctxOf(r, 1_000_000_001), modeFor(0, 1_000_000_001, scheduleFor(MEDIUM)));
    expect(gateRejectsOf(b)).toBe(1);
    evaluated += 2;
    expect(evaluated).toBe(4);
  });

  it('a roster of 64 runs 600 ticks with no bot-ai rejection and moves; 65 throws (T-BDX-3)', () => {
    const r = makeRig();
    const bots = crowd(64);
    const d = new BotDirector(bots, MEDIUM);
    const before = bots.map(posOf);
    run(r, d, 0, 600);
    expect(d.counters().rejectedSteps).toBe(0);
    let evaluated = 0;
    let moved = 0;
    for (let i = 0; i < bots.length; i++) {
      expect(gateRejectsOf(bots[i] as BotInstance), 'bot ' + i).toBe(0);
      if (posOf(bots[i] as BotInstance) !== before[i]) moved += 1;
      evaluated += 1;
    }
    expect(evaluated).toBe(64);
    // Positive control: a roster that bot-ai silently ignored would not move at all.
    expect(moved).toBeGreaterThan(32);
    expect(messageOf(() => new BotDirector(crowd(65), MEDIUM))).toBe('BotDirector: roster is too long');
  }, 30000);
});

describe('an unusable world or graph stops the director at tick 0 and leaves it inert (T-BDX-1, AM-DSN-BD-4)', () => {
  // The first stepBot call of a bot probes the pair with nodesHiddenFrom, so a graph that
  // buildNavGraph did not build, or a world that is not the graph's world, throws a literal at once.
  // A NaN-bound world cannot be made the graph's world: buildNavGraph itself refuses it, so the
  // reachable form of that row is a NaN-bound copy beside the real graph (deviation from the design
  // text, which expected bot-ai's finite-position literal).
  const nanBounds = (r: Rig): CollisionWorld => ({ ...r.world, bounds: box(Number.NaN, -1, -60, 60, 10, 60) }) as CollisionWorld;
  const ROWS: ReadonlyArray<readonly [string, (r: Rig) => { world: unknown; nav: unknown }, string]> = [
    ['an empty world and an empty graph', () => ({ world: {}, nav: {} }), 'nodesHiddenFrom: g was not built by buildNavGraph'],
    ['a spread copy of the world', (r) => ({ world: { ...r.world }, nav: r.nav }), 'nodesHiddenFrom: world is not the world the graph was built from'],
    ['a NaN-bound copy of the world', (r) => ({ world: nanBounds(r), nav: r.nav }), 'nodesHiddenFrom: world is not the world the graph was built from'],
  ];

  it('each row throws its literal InvariantError on tick 0, then every later call is a counted no-op', () => {
    let evaluated = 0;
    for (const [label, parts, literal] of ROWS) {
      const r = makeRig();
      const bots = ringBots(3);
      const d = new BotDirector(bots, MEDIUM);
      const before = viewsText(d);
      const { world, nav } = parts(r);
      const ctx = (tick: number): BotContext => ctxOf(r, tick, { world, nav });
      const first = thrown(() => d.step(ctx(0)));
      expect(first, label).toBeInstanceOf(InvariantError);
      expect((first as Error).message, label).toBe(literal);
      // The fault was reached, the director is inert, and nothing moved.
      expect(internals(d).running, label).toBe(true);
      expect(d.counters().rejectedSteps, label).toBe(0);
      d.step(ctx(1));
      expect(d.counters().rejectedSteps, label).toBe(1);
      d.step(ctxOf(r, 2));
      expect(d.counters().rejectedSteps, label + ' even with a good context').toBe(2);
      expect(viewsText(d), label).toBe(before);
      expect(events(r), label).toEqual([]);
      evaluated += 1;
    }
    expect(evaluated).toBe(3);
  });

  it('control: the real pair runs the same roster without a throw', () => {
    const r = makeRig();
    const d = new BotDirector(ringBots(3), MEDIUM);
    run(r, d, 0, 5);
    expect(internals(d).running).toBe(false);
    expect(d.counters().rejectedSteps).toBe(0);
  });
});

describe('a roster member that createBot did not make (T-BDX-4)', () => {
  it('is accepted, never throws, counts no rejection and keeps its default view', () => {
    const r = makeRig();
    const fake = { id: 'bot-01', alive: true } as unknown as BotInstance;
    const real = bot('bot-02', 8, 0, 'normal', 2);
    const d = new BotDirector([fake, real], MEDIUM);
    expect(d.roster().length).toBe(2);
    const before = JSON.stringify(botView(real));
    run(r, d, 0, 30);
    expect(d.counters().rejectedSteps).toBe(0);
    expect(internals(d).running).toBe(false);
    // The real member is stepped (positive control); the fake one is silently inert.
    expect(JSON.stringify(botView(real))).not.toBe(before);
    const view = d.views()[0];
    expect(view?.id).toBe('bot-01');
    expect(view?.state).toBe('Patrol');
  });
});

describe('exceptions from a port or a member getter (T-BDD-3)', () => {
  it('a log.emit that throws gives the same exception, an inert director, counted later calls and working queries', () => {
    const r = makeRig();
    r.player = { id: 'player', alive: true, pos: v(0, 0, -10), height: 1.8, radius: 0.35 };
    const d = new BotDirector([bot('bot-01', 0, -30, 'normal', 1), bot('bot-02', 4, -30, 'normal', 2)], HIGH);
    const boom = new Error('emit failed');
    let emits = 0;
    const log = {
      emit: (): void => {
        emits += 1;
        throw boom;
      },
    };
    let caught: unknown;
    for (let t = 0; t < 60 && caught === undefined; t++) caught = thrown(() => d.step(ctxOf(r, t, { log })));
    expect(emits, 'the fault was reached').toBe(1);
    expect(caught).toBe(boom);
    expect(internals(d).running).toBe(true);
    const rejected = d.counters().rejectedSteps;
    d.step(ctxOf(r, 100));
    expect(d.counters().rejectedSteps).toBe(rejected + 1);
    expect(d.views().length).toBe(2);
    expect(d.roster().length).toBe(2);
    expect(d.aliveCount()).toBe(2);
    expect(d.drainShots()).toEqual([]);
  });

  it('a member whose alive getter throws makes the next step throw that exception and leaves the director inert', () => {
    const r = makeRig();
    const members = ringBots(2);
    const boom = new Error('alive getter');
    const d = new BotDirector(members, MEDIUM);
    d.step(ctxOf(r, 0));
    let reached = 0;
    Object.defineProperty(members[1], 'alive', {
      get(): boolean {
        reached += 1;
        throw boom;
      },
    });
    const got = thrown(() => d.step(ctxOf(r, 1)));
    expect(reached, 'the getter was read').toBeGreaterThan(0);
    // botView reads alive, so the exception comes out of step; the director is inert afterwards.
    expect(got).toBe(boom);
    // botView runs in S6, after running was set: the exception skips S10, so the director is inert.
    expect(internals(d).running).toBe(true);
    d.step(ctxOf(r, 2));
    expect(d.counters().rejectedSteps).toBe(1);
    expect(thrown(() => d.aliveCount())).toBe(boom);
  });
});

describe('a hostile noise list (T-BDD-5)', () => {
  it('a Proxy list with length 1e9 passes the director gate and bot-ai reads at most its own cap; the tick completes and the bots move', () => {
    const r = makeRig();
    let lengthReads = 0;
    let elementReads = 0;
    const hostile = new Proxy([] as NoiseEvent[], {
      get(target, key, receiver): unknown {
        if (key === 'length') {
          lengthReads += 1;
          return 1e9;
        }
        elementReads += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    const bots = ringBots(3);
    const d = new BotDirector(bots, MEDIUM);
    const before = bots.map((b) => JSON.stringify(botView(b).pos));
    for (let t = 0; t < 30; t++) d.step(ctxOf(r, t, { noises: hostile }));
    expect(lengthReads, 'the list was asked for its length').toBeGreaterThan(0);
    expect(d.counters().rejectedSteps).toBe(0);
    expect(internals(d).lastTick).toBe(29);
    // Moved bots prove the tick completed; 1e9 element reads would not have finished at all.
    expect(bots.filter((b, i) => JSON.stringify(botView(b).pos) !== before[i]).length).toBeGreaterThan(0);
    // bot-ai reads at most 64 entries per call (noiseReadCap), so 3 bots over 30 ticks stay far below 1e9.
    expect(elementReads, 'the list was read').toBeGreaterThan(0);
    expect(elementReads).toBeLessThanOrEqual(64 * 3 * 30);
  }, 5000);
});

describe('hang guards, labelled as such (T-BD-118, SD-BD-3)', () => {
  it('20,000 rejected step calls', () => {
    const r = makeRig();
    const d = new BotDirector(ringBots(5), MEDIUM);
    d.step(ctxOf(r, 5));
    const stale = ctxOf(r, 5);
    for (let i = 0; i < 20000; i++) d.step(stale);
    expect(d.counters().rejectedSteps).toBe(20000);
  }, 2000);

  it('200 spawnBots calls of 20 from 24 spawns', () => {
    const map = { id: 'x', botSpawns: Array.from({ length: 24 }, (_, i) => ({ id: 's' + i, pos: v(30 + (i % 8) * 10, 0, Math.floor(i / 8) * 10), facing: v(0, 0, 1) })) };
    const root = createRng(5);
    let made = 0;
    for (let i = 0; i < 200; i++) {
      made += spawnBots({ config: { mapId: 'x', botCount: 20, difficulty: 'normal' }, map, playerSpawn: { id: 'p', pos: v(0, 0, 0), facing: v(0, 0, 1) }, rng: root } as unknown as SpawnBotsArgs).length;
    }
    expect(made).toBe(4000);
  }, 2000);

  it('1,000 accepted ticks of 5 bots', () => {
    const r = makeRig();
    const d = new BotDirector(ringBots(5), MEDIUM);
    run(r, d, 0, 1000);
    expect(internals(d).lastTick).toBe(999);
    expect(d.counters().rejectedSteps).toBe(0);
  }, 2000);
});
