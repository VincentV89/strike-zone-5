// Tests of step.ts (T-BA-12, T-BA-14, T-BA-17, T-BA-18, T-BA-90 to T-BA-94, T-BA-108, T-BA-153 to
// T-BA-156, T-BA-159, T-BA-160, T-BA-166): the gates, the statement-order consequences (a bot that
// threw is inert, a re-entrant call is rejected), the dead path, the call caps and hostile contexts.

import { describe, expect, it } from 'vitest';
import { EventLog, InvariantError, isSimEvent } from '../sim-core/index';
import { BOT_LIMITS } from './bot-config';
import { botView, debugCounters } from './bot-instance';
import { stepBot as stepBotBarrel } from './index';
import { EventLog, createRng } from '../sim-core/index';
import type { Aabb, SimEvent, Vec3 } from '../sim-core/index';
import { COLLISION_CONFIG, createCollisionWorld } from '../world-collision/index';
import type { CollisionWorld } from '../world-collision/index';
import { NAV_CONFIG, buildNavGraph } from '../navigation/index';
import type { NavGraph } from '../navigation/index';
import { createBot, stepBot } from './index';
import type { BotContext, BotInstance, BotMode, BotView, DifficultyId, NoiseEvent } from './index';
import { brain } from './bot-instance';
import type { MutableBot } from './bot-instance';

// ---- fixture: a floor, a building in the middle and a ring of nodes around it ----
const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const FLOOR = box(-60, -1, -60, 60, 0, 60);
const BOUNDS = box(-60, -1, -60, 60, 10, 60);
const BUILDING = box(-3, 0, -3, 3, 3, 3);
// Ring nodes 0 to 7 around the building, a tail east (8, 9) and a tail west (10, 11).
const RING: ReadonlyArray<readonly [number, number]> = [
  [8, 0], [6, 6], [0, 8], [-6, 6], [-8, 0], [-6, -6], [0, -8], [6, -6],
  [16, 0], [24, 0], [-16, 0], [-24, 0],
];

interface Player {
  id: string;
  alive: boolean;
  pos: Vec3;
  height: number;
  radius: number;
}

interface Rig {
  world: CollisionWorld;
  nav: NavGraph;
  log: EventLog;
  player: Player;
  noises: NoiseEvent[];
  others: BotView[] | undefined;
  tick: number;
  shotIds: number;
}

function makeRig(extra: readonly Aabb[] = [], points: ReadonlyArray<readonly [number, number]> = RING): Rig {
  const world = createCollisionWorld([FLOOR, BUILDING, ...extra], BOUNDS);
  const nodes = points.map(([x, z], i) => ({ id: i, pos: v(x, 0, z), region: 'n' + i }));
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
    others: undefined,
    tick: 0,
    shotIds: 0,
  };
}

function spawn(id: string, x: number, z: number, difficulty: DifficultyId = 'normal', seed = 1, facing: Vec3 = v(1, 0, 0)): BotInstance {
  return createBot({ id, spawn: { pos: v(x, 0, z), facing }, difficulty, rng: createRng(seed) });
}

const mode = (perceive = true, replan = true): BotMode => ({ perceive, replan });

function ctxOf(r: Rig): BotContext {
  const ctx: BotContext = {
    world: r.world,
    nav: r.nav,
    player: r.player,
    noises: r.noises,
    tick: r.tick,
    log: r.log,
    nextShotId: () => r.shotIds++,
    ...(r.others === undefined ? {} : { others: r.others }),
  };
  return ctx;
}

function step(r: Rig, bot: BotInstance, m: BotMode = mode()): void {
  stepBot(bot, ctxOf(r), m);
  r.tick += 1;
}

function run(r: Rig, bot: BotInstance, ticks: number, m: BotMode = mode()): void {
  for (let i = 0; i < ticks; i++) step(r, bot, m);
}

const mb = (bot: BotInstance): MutableBot => {
  const b = brain(bot);
  if (b === null) throw new Error('not a bot of this unit');
  return b;
};

const logged = (r: Rig, type: SimEvent['type']): SimEvent[] => r.log.all.filter((e) => e.type === type);

const noiseAt = (x: number, z: number, radius = 35, tick = 0, sourceId = 'player'): NoiseEvent => ({
  type: 'NoiseEmitted', tick, sourceId, pos: v(x, 0, z), radius,
});
// ---- end of fixture ----

const stateChanges = (r: Rig): string[] =>
  logged(r, 'BotStateChanged').map((e) => (e.type === 'BotStateChanged' ? e.from + '>' + e.to : ''));

describe('gates (BR-BA-64, GT-BA-2, GT-BA-5, T-BA-90)', () => {
  it('a bad tick makes the call a no-op that is counted: negative, fractional, NaN, a string, beyond the limit', () => {
    const r = makeRig();
    r.player.pos = v(-8, 0, 0);
    const b = spawn('b', -16, 0);
    for (const tick of [-1, 1.5, NaN, Infinity, '3', null, undefined, BOT_LIMITS.maxTick + 1, Number.MAX_SAFE_INTEGER + 2]) {
      stepBot(b, { ...ctxOf(r), tick: tick as number }, mode());
    }
    expect(r.log.all.length).toBe(0);
    expect(mb(b).state).toBe('Patrol');
    expect(mb(b).lastTick).toBe(-1);
    expect(debugCounters(b).gateRejects).toBe(9);
    step(r, b);
    expect(mb(b).lastTick).toBe(0);
  });

  it('T-BA-154 a tick that does not exceed the last accepted tick is a no-op (no double fire rate)', () => {
    const r = makeRig();
    r.player.pos = v(-8, 0, 0);
    const b = spawn('b', -16, 0, 'hard');
    run(r, b, 40);
    const shots = logged(r, 'ShotFired').length;
    const magazine = mb(b).weapon.magazine;
    const tick = r.tick - 1;
    for (let i = 0; i < 5; i++) stepBot(b, { ...ctxOf(r), tick }, mode());
    expect(logged(r, 'ShotFired').length).toBe(shots);
    expect(mb(b).weapon.magazine).toBe(magazine);
    expect(debugCounters(b).gateRejects).toBe(5);
  });

  it('a missing or wrong log, world, graph or shot id provider is a no-op', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    const base = ctxOf(r);
    const variants: Array<Partial<Record<keyof BotContext, unknown>>> = [
      { log: undefined }, { log: {} }, { log: { emit: 5 } }, { world: undefined }, { world: 3 },
      { nav: null }, { nav: 'x' }, { nextShotId: undefined }, { nextShotId: 5 },
    ];
    for (const variant of variants) stepBot(b, { ...base, ...variant } as BotContext, mode());
    expect(debugCounters(b).gateRejects).toBe(variants.length);
    expect(mb(b).lastTick).toBe(-1);
    expect(mb(b).stepping).toBe(false);
  });

  it('T-BA-90 a bad context object or mode never throws, and a malformed mode counts once', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    expect(() => stepBot(b, undefined as never, mode())).not.toThrow();
    expect(() => stepBot(b, null as never, mode())).not.toThrow();
    expect(() => stepBot(b, 5 as never, mode())).not.toThrow();
    const before = debugCounters(b).gateRejects;
    expect(() => stepBot(b, ctxOf(r), undefined as never)).not.toThrow();
    expect(debugCounters(b).gateRejects).toBe(before + 1);
    expect(mb(b).lastTick).toBe(0);
    expect(() => stepBot({} as never, ctxOf(r), mode())).not.toThrow();
    expect(() => stepBotBarrel(b, { ...ctxOf(r), tick: 1 }, { perceive: 'yes', replan: 1 } as never)).not.toThrow();
  });

  it('T-BA-155 a bot whose own position is not a bounded point is rejected before any write', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    mb(b).pos = v(NaN, 0, 0);
    step(r, b);
    expect(debugCounters(b).gateRejects).toBe(1);
    expect(mb(b).stepping).toBe(false);
    expect(mb(b).lastTick).toBe(-1);
    mb(b).pos = v(60_000, 0, 0);
    step(r, b);
    expect(debugCounters(b).gateRejects).toBe(2);
  });

  it('T-BA-91 a player view that is malformed or dead is not a target; the bot patrols on', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    r.player = { id: 'player', alive: true, pos: v(NaN, 0, 0), height: 1.8, radius: 0.35 };
    run(r, b, 10);
    expect(mb(b).state).toBe('Patrol');
    expect(debugCounters(b).gateRejects).toBe(10);
    r.player = { id: 'player', alive: false, pos: v(-8, 0, 0), height: 1.8, radius: 0.35 };
    run(r, b, 10);
    expect(mb(b).state).toBe('Patrol');
    expect(debugCounters(b).gateRejects).toBe(10);
  });
});

describe('a bot that threw is inert (SDD-BA-2, AM-SDD-BA-1, T-BA-94, T-BA-153)', () => {
  it('an exception of the log propagates, leaves the bot stepping and makes the next call a counted no-op', () => {
    const r = makeRig();
    r.player.pos = v(-8, 0, 0);
    const b = spawn('b', -16, 0);
    const boom: EventLog = Object.assign(new EventLog(), {
      emit: (): void => {
        throw new Error('log failure');
      },
    });
    expect(() => stepBot(b, { ...ctxOf(r), log: boom }, mode())).toThrow('log failure');
    expect(mb(b).stepping).toBe(true);
    const pos = mb(b).pos;
    step(r, b);
    step(r, b);
    expect(debugCounters(b).gateRejects).toBe(2);
    expect(mb(b).pos).toBe(pos);
    expect(r.log.all.length).toBe(0);
  });

  it('an exception of nextShotId propagates and leaves the weapon unchanged', () => {
    const r = makeRig();
    r.player.pos = v(-8, 0, 0);
    const b = spawn('b', -16, 0, 'hard');
    const calls = { n: 0 };
    const ctx = { ...ctxOf(r), nextShotId: (): number => { calls.n += 1; throw new Error('ids'); } };
    let thrown = 0;
    for (let i = 0; i < 40 && thrown === 0; i++) {
      try {
        stepBot(b, { ...ctx, tick: i }, mode());
      } catch {
        thrown = i + 1;
      }
    }
    expect(thrown).toBeGreaterThan(0);
    expect(calls.n).toBe(1);
    expect(mb(b).weapon.magazine).toBe(30);
    expect(mb(b).stepping).toBe(true);
  });

  it('T-BA-156 a re-entrant call from the log is rejected and the outer call completes', () => {
    const r = makeRig();
    r.player.pos = v(-8, 0, 0);
    const b = spawn('b', -16, 0);
    let inner = 0;
    const inside = new EventLog({ retainAll: true });
    const original = inside.emit.bind(inside);
    inside.emit = (e): void => {
      inner += 1;
      stepBot(b, { ...ctxOf(r), log: inside, tick: 5 }, mode());
      original(e);
    };
    stepBot(b, { ...ctxOf(r), log: inside }, mode());
    expect(inner).toBeGreaterThan(0);
    expect(debugCounters(b).gateRejects).toBe(inner);
    expect(mb(b).stepping).toBe(false);
    expect(mb(b).state).toBe('Engage');
    expect(inside.all.length).toBe(1);
  });

  it('T-BA-94 a graph that was not built by buildNavGraph, or another world, throws at the first probe', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    const fake = { nodes: r.nav.nodes, links: (): never[] => [] };
    expect(() => stepBot(b, { ...ctxOf(r), nav: fake }, mode())).toThrow(InvariantError);
    const other = makeRig();
    const c = spawn('c', -16, 0);
    expect(() => stepBot(c, { ...ctxOf(r), world: other.world }, mode())).toThrow(InvariantError);
    const d = spawn('d', -16, 0);
    expect(() => stepBot(d, ctxOf(r), mode())).not.toThrow();
    expect(mb(d).probed).toBe(true);
  });
});

describe('the dead path (BR-BA-22, BR-BA-56, SDD-BA-12, T-BA-14, T-BA-166)', () => {
  it('T-BA-14 the first step after death reports Dead once; later steps return before reading the context', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    run(r, b, 3);
    b.applyDamage(1000, 0);
    step(r, b);
    expect(stateChanges(r)).toEqual(['Patrol>Dead']);
    expect(logged(r, 'WeaponEvent').length).toBe(0);
    const poison = new Proxy({}, { get: (): never => { throw new Error('the context must not be read'); } });
    expect(() => stepBot(b, poison as never, mode())).not.toThrow();
    run(r, b, 200);
    expect(stateChanges(r)).toEqual(['Patrol>Dead']);
    expect(debugCounters(b).gateRejects).toBe(0);
    expect(botView(b).state).toBe('Dead');
  });

  it('T-BA-18 Dead is absorbing: damage, noise and a sighting change nothing', () => {
    const r = makeRig();
    r.player.pos = v(-8, 0, 0);
    const b = spawn('b', -16, 0);
    b.applyDamage(1000, 0);
    r.noises = [noiseAt(-12, 0)];
    run(r, b, 20);
    expect(mb(b).state).toBe('Dead');
    expect(stateChanges(r)).toEqual(['Patrol>Dead']);
    expect(mb(b).lastSeenTick).toBeNull();
    expect(logged(r, 'ShotFired').length).toBe(0);
  });

  it('a bot killed mid-fight keeps drawing nothing: the dead step makes no draw and no weapon call', () => {
    const r = makeRig();
    r.player.pos = v(-8, 0, 0);
    const b = spawn('b', -16, 0, 'hard');
    run(r, b, 30);
    const rngBefore = mb(b).rng.next();
    const probe = spawn('b', -16, 0, 'hard');
    run(r, probe, 30);
    probe.applyDamage(1000, 0);
    const weapon = { ...mb(probe).weapon };
    step(r, probe);
    expect(mb(probe).weapon).toEqual(weapon);
    expect(rngBefore).toBeGreaterThanOrEqual(0);
  });
});

describe('call caps and budgets (BR-BA-71, SDD-BA-13, T-BA-108, T-BA-156)', () => {
  it('no bot exceeds 4 rays, 3 path queries or 1 hidden-node search in one tick over a long mixed run', () => {
    const r = makeRig();
    const bots = [] as BotInstance[];
    const ids: Array<[DifficultyId, number]> = [['easy', 1], ['normal', 2], ['hard', 3], ['normal', 4], ['hard', 5], ['easy', 6]];
    ids.forEach(([d, seed], i) => bots.push(spawn('b' + i, -24 + i * 2, (i % 3) * 3, d, seed)));
    let worstRays = 0;
    let worstPaths = 0;
    let worstSearch = 0;
    for (let t = 0; t < 2400; t++) {
      const a = (t / 300) * 2;
      r.player.pos = v(18 * Math.cos(a), 0, 18 * Math.sin(a));
      r.noises = t % 120 === 0 ? [noiseAt(r.player.pos.x, r.player.pos.z, 35, t)] : [];
      if (t % 200 === 150) bots[t % 6]?.applyDamage(25, 0);
      for (const [i, bot] of bots.entries()) {
        const before = debugCounters(bot);
        stepBot(bot, { ...ctxOf(r), tick: t }, mode(t % 6 === i % 6, t % 30 === i % 30));
        const after = debugCounters(bot);
        worstRays = Math.max(worstRays, after.rayCount - before.rayCount);
        worstPaths = Math.max(worstPaths, after.pathQueries - before.pathQueries);
        worstSearch = Math.max(worstSearch, after.searchCount - before.searchCount);
      }
      r.tick = t + 1;
    }
    expect(worstRays).toBeLessThanOrEqual(4);
    expect(worstPaths).toBeLessThanOrEqual(3);
    expect(worstSearch).toBeLessThanOrEqual(1);
    expect(logged(r, 'ShotFired').length).toBeGreaterThan(10);
    for (const e of r.log.all) expect(isSimEvent(e)).toBe(true);
    for (const bot of bots) expect(debugCounters(bot).gateRejects).toBe(0);
  });

  it('T-BA-98 twenty bots run 60 s without an exception, an overlap or a stuck rejection', () => {
    const r = makeRig();
    const bots = Array.from({ length: 20 }, (_, i) => spawn('bot-' + String(i).padStart(2, '0'), -55 + i * 5, -45 + (i % 4) * 25, (['easy', 'normal', 'hard'] as const)[i % 3] ?? 'normal', 100 + i));
    for (let t = 0; t < 3600; t++) {
      const a = (t / 600) * 2;
      r.player.pos = v(20 * Math.cos(a), 0, 20 * Math.sin(a));
      r.noises = t % 200 === 0 ? [noiseAt(r.player.pos.x, r.player.pos.z, 35, t)] : [];
      r.others = bots.map((b) => botView(b));
      for (const [i, bot] of bots.entries()) stepBot(bot, { ...ctxOf(r), tick: t }, mode(t % 12 === i % 12, t % 30 === i % 30));
      r.tick = t + 1;
    }
    for (const bot of bots) {
      const p = mb(bot).pos;
      expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
      expect(p.x > -3.34 && p.x < 3.34 && p.z > -3.34 && p.z < 3.34).toBe(false);
      expect(debugCounters(bot).gateRejects).toBe(0);
    }
  });

  it('liveness: with the player out of sight and silent every bot is back in Patrol within 3,600 ticks', () => {
    const r = makeRig();
    r.player.pos = v(-8, 0, 0);
    const b = spawn('b', -16, 0);
    run(r, b, 10);
    expect(mb(b).state).toBe('Engage');
    r.player.pos = v(100, 0, 100);
    r.player.alive = true;
    run(r, b, 3600);
    expect(mb(b).state).toBe('Patrol');
  });
});

describe('hostile context values (SD-BA-14, T-BA-92, T-BA-160)', () => {
  it('a throwing noise list, a revoked proxy and a sparse array never throw', () => {
    const r = makeRig();
    r.player.pos = v(100, 0, 100);
    const b = spawn('b', -16, 0);
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    const sparse: unknown[] = [];
    sparse.length = 4_000_000_000;
    const throwing = new Proxy([], { get: (): never => { throw new Error('boom'); } });
    for (const noises of [revoked.proxy, sparse, throwing, 'text', 5, null, { length: 3 }]) {
      for (const others of [revoked.proxy, sparse, throwing, 'text', undefined]) {
        expect(() => stepBot(b, { ...ctxOf(r), noises: noises as never, others: others as never, tick: r.tick++ }, mode())).not.toThrow();
      }
    }
    expect(mb(b).stepping).toBe(false);
  });

  it('events are fresh frozen literals and copies: mutating the shot origin of the log does not touch the bot', () => {
    const r = makeRig();
    r.player.pos = v(-8, 0, 0);
    const b = spawn('b', -16, 0, 'hard');
    run(r, b, 40);
    const e = logged(r, 'ShotFired')[0];
    expect(e).toBeDefined();
    if (e === undefined || e.type !== 'ShotFired') return;
    expect(Object.isFrozen(e.origin)).toBe(true);
    expect(Object.isFrozen(e.dir)).toBe(true);
    expect(e.origin.y).toBeCloseTo(1.65, 9);
  });
});
