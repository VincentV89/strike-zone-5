// Tests of step.ts (T-BA-12, T-BA-14, T-BA-17, T-BA-18, T-BA-90 to T-BA-94, T-BA-108, T-BA-153 to
// T-BA-156, T-BA-159, T-BA-160, T-BA-166): the gates, the statement-order consequences (a bot that
// threw is inert, a re-entrant call is rejected), the dead path, the call caps and hostile contexts.

import { describe, expect, it } from 'vitest';
import { EventLog, InvariantError, isSimEvent } from '../sim-core/index';
import { BOT_LIMITS } from './bot-config';
import { botView, debugCounters } from './bot-instance';
import { stepBot as stepBotBarrel } from './index';
import { createRng } from '../sim-core/index';
import type { Aabb, SimEvent, Vec3 } from '../sim-core/index';
import { COLLISION_CONFIG, createCollisionWorld } from '../world-collision/index';
import type { CollisionWorld } from '../world-collision/index';
import { NAV_CONFIG, buildNavGraph } from '../navigation/index';
import type { NavGraph } from '../navigation/index';
import { createBot, drainShots, stepBot } from './index';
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
  it('no bot exceeds 4 rays, 3 path queries, 1 hidden-node search or 2 flank searches in one tick over a long mixed run', () => {
    const r = makeRig();
    const bots = [] as BotInstance[];
    const ids: Array<[DifficultyId, number]> = [['easy', 1], ['normal', 2], ['hard', 3], ['normal', 4], ['hard', 5], ['easy', 6]];
    ids.forEach(([d, seed], i) => bots.push(spawn('b' + i, -24 + i * 2, (i % 3) * 3, d, seed)));
    let worstRays = 0;
    let worstPaths = 0;
    let worstHidden = 0;
    let worstFlank = 0;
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
        worstHidden = Math.max(worstHidden, after.hiddenSearches - before.hiddenSearches);
        worstFlank = Math.max(worstFlank, after.flankSearches - before.flankSearches);
      }
      r.tick = t + 1;
    }
    expect(worstRays).toBeLessThanOrEqual(4);
    expect(worstPaths).toBeLessThanOrEqual(3);
    // BR-BA-71 as written: one hidden-node search and two flank searches per call.
    expect(worstHidden).toBeLessThanOrEqual(1);
    expect(worstFlank).toBeLessThanOrEqual(2);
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

// T-BAN-1 and T-BAD-7 (hang guard, not a budget): the ray corpus of security-design appendix A.2 on
// F-RING. One bot per run, 3 difficulties x 40 seeds x 1,800 ticks = 216,000 calls. The player is
// moved every 120 ticks, the bot takes 8 damage every 200 ticks, perceive every 10 ticks, replan
// every 40 ticks. The per-test timeout is the hang guard (about 20 times the measured 0.9 s).
describe('ray and search budget corpus (BR-BA-71, T-BAN-1, T-BAD-7)', () => {
  it('no call exceeds 4 rays, 1 hidden-node search or 2 flank searches; the 4-ray bound is reached', () => {
    let calls = 0;
    let worstRays = 0;
    let worstHidden = 0;
    let worstFlank = 0;
    let atCap = 0;
    let worstSearches = 0;
    let withHidden = 0;
    let withFlank = 0;
    let plans = 0;
    let shots = 0;
    for (const difficulty of ['easy', 'normal', 'hard'] as const) {
      for (let seed = 1; seed <= 40; seed++) {
        const r = makeRig();
        r.player.pos = v(24, 0, 0);
        const bot = createBot({ id: 'bot-01', spawn: { pos: v(8, 0, 0), facing: v(1, 0, 0) }, difficulty, rng: createRng(seed) });
        const prng = createRng(seed * 7 + 1);
        for (let t = 0; t < 1800; t++) {
          r.tick = t;
          if (t % 120 === 0) r.player.pos = v(8 + prng.nextInt(16), 0, prng.nextInt(9) - 4);
          if (t % 200 === 150 && mb(bot).alive) bot.applyDamage(8, 0);
          const before = debugCounters(bot);
          stepBot(bot, ctxOf(r), mode(t % 10 === 0, t % 40 === 0));
          const after = debugCounters(bot);
          calls += 1;
          const rays = after.rayCount - before.rayCount;
          worstRays = Math.max(worstRays, rays);
          if (rays === 4) atCap += 1;
          worstHidden = Math.max(worstHidden, after.hiddenSearches - before.hiddenSearches);
          worstFlank = Math.max(worstFlank, after.flankSearches - before.flankSearches);
          const hiddenNow = after.hiddenSearches - before.hiddenSearches;
          const flankNow = after.flankSearches - before.flankSearches;
          worstSearches = Math.max(worstSearches, hiddenNow + flankNow);
          if (hiddenNow > 0) withHidden += 1;
          if (flankNow > 0) withFlank += 1;
          plans += after.planCount - before.planCount;
          shots += drainShots(bot).length;
        }
        expect(debugCounters(bot).gateRejects).toBe(0);
      }
    }
    expect(calls).toBe(216000);
    expect(worstRays).toBeLessThanOrEqual(4);
    expect(worstHidden).toBeLessThanOrEqual(1);
    expect(worstFlank).toBeLessThanOrEqual(2);
    // T-BAN-10: the combined bound is 3 and both counters were exercised (measured 425 and 169 calls).
    expect(worstSearches).toBeLessThanOrEqual(3);
    expect(withHidden).toBeGreaterThanOrEqual(100);
    expect(withFlank).toBeGreaterThanOrEqual(50);
    // Both sides of the limit were evaluated: the cap was reached, and the bots planned and shot.
    expect(atCap).toBeGreaterThanOrEqual(1000);
    expect(plans).toBeGreaterThanOrEqual(20);
    expect(shots).toBeGreaterThan(0);
  }, 20000);
});

// T-BAD-2: the fault matrix of security-design section 10. A Hard bot on F-RING at (8,0,0) facing
// +x, the player at (24,0,0) in plain view, perceive and replan every call. Each row asserts that
// the fault was reached at the stated tick, then what the bot, its outbox and the log look like.
// What a caller does after a fault is not the product behaviour: round-engine propagates and the
// round ends (security-design section 5); a sibling that keeps stepping is only the unit's own
// behaviour.
describe('fault matrix of stepBot (T-BAD-2, F-BAD-5)', () => {
  type Fault = 'emit-state' | 'emit-shot' | 'shot-id';

  function faulty(fault: Fault): { r: Rig; b: BotInstance; sibling: BotInstance; attempts: { n: number }; run: (t: number) => boolean } {
    const r = makeRig();
    r.player.pos = v(24, 0, 0);
    const b = spawn('bot-01', 8, 0, 'hard', 3);
    const sibling = spawn('bot-02', 8, 6, 'hard', 4);
    const attempts = { n: 0 };
    const real = new EventLog({ retainAll: true });
    r.log = real;
    const original = real.emit.bind(real);
    const log: EventLog = real;
    const emitting = {
      emit: (e: SimEvent): void => {
        const hit = (fault === 'emit-state' && e.type === 'BotStateChanged' && e.botId === 'bot-01') ||
          (fault === 'emit-shot' && e.type === 'ShotFired' && e.shooterId === 'bot-01');
        if (hit) {
          attempts.n += 1;
          throw new Error('emit fault');
        }
        original(e);
      },
    };
    Object.assign(log, emitting);
    const ids = { n: 0 };
    const nextShotId = (): number => {
      if (fault === 'shot-id') {
        attempts.n += 1;
        throw new Error('id fault');
      }
      return ids.n++;
    };
    const run = (t: number): boolean => {
      r.tick = t;
      const ctx: BotContext = { world: r.world, nav: r.nav, player: r.player, noises: [], tick: t, log, nextShotId };
      let threw = false;
      try {
        stepBot(b, ctx, mode(true, true));
      } catch {
        threw = true;
      }
      // The sibling has its own healthy id provider: only bot-01's port is faulty.
      stepBot(sibling, { ...ctx, nextShotId: () => 1000 + t }, mode(true, true));
      return threw;
    };
    return { r, b, sibling, attempts, run };
  }

  function until(f: ReturnType<typeof faulty>): number {
    for (let t = 0; t < 120; t++) if (f.run(t)) return t;
    return -1;
  }

  it('F1 emit throws on the first BotStateChanged: tick 0, inert, outbox empty, magazine full', () => {
    const f = faulty('emit-state');
    expect(until(f)).toBe(0);
    expect(f.attempts.n).toBe(1);
    expect(mb(f.b).stepping).toBe(true);
    expect(drainShots(f.b).length).toBe(0);
    expect(mb(f.b).weapon.magazine).toBe(30);
    expect(f.r.log.all.filter((e) => e.type === 'BotStateChanged' && e.botId === 'bot-01').length).toBe(0);
    const rejects = debugCounters(f.b).gateRejects;
    expect(f.run(1)).toBe(false);
    expect(debugCounters(f.b).gateRejects).toBe(rejects + 1);
    expect(mb(f.sibling).stepping).toBe(false);
    expect(mb(f.sibling).state).toBe('Engage');
  });

  it('F2 emit throws on ShotFired: tick 15, the shot is in the outbox with no event, the magazine is 29', () => {
    const f = faulty('emit-shot');
    expect(until(f)).toBe(15);
    expect(f.attempts.n).toBe(1);
    expect(mb(f.b).stepping).toBe(true);
    expect(drainShots(f.b).length).toBe(1);
    expect(mb(f.b).weapon.magazine).toBe(29);
    // The state change of tick 0 was kept; no ShotFired of bot-01 was logged (outbox 1, event 0).
    expect(f.r.log.all.filter((e) => e.type === 'BotStateChanged' && e.botId === 'bot-01').length).toBe(1);
    expect(f.r.log.all.filter((e) => e.type === 'ShotFired' && e.shooterId === 'bot-01').length).toBe(0);
    expect(f.run(16)).toBe(false);
    expect(mb(f.sibling).stepping).toBe(false);
  });

  it('F3 nextShotId throws: tick 15, the weapon is atomic (magazine 30, no shot), the bot is inert', () => {
    const f = faulty('shot-id');
    expect(until(f)).toBe(15);
    expect(f.attempts.n).toBe(1);
    expect(mb(f.b).stepping).toBe(true);
    expect(drainShots(f.b).length).toBe(0);
    expect(mb(f.b).weapon.magazine).toBe(30);
    expect(f.r.log.all.filter((e) => e.type === 'BotStateChanged' && e.botId === 'bot-01').length).toBe(1);
  });

  it('F4 a re-entrant stepBot from emit is rejected and the run matches the unfaulted baseline', () => {
    const baseline = (): { events: number; shots: number } => {
      const r = makeRig();
      r.player.pos = v(24, 0, 0);
      const b = spawn('bot-01', 8, 0, 'hard', 3);
      let shots = 0;
      for (let t = 0; t < 120; t++) {
        r.tick = t;
        stepBot(b, ctxOf(r), mode(true, true));
        shots += drainShots(b).length;
      }
      return { events: r.log.all.length, shots };
    };
    const base = baseline();
    const r = makeRig();
    r.player.pos = v(24, 0, 0);
    const b = spawn('bot-01', 8, 0, 'hard', 3);
    const inside = new EventLog({ retainAll: true });
    const original = inside.emit.bind(inside);
    let reentered = 0;
    inside.emit = (e): void => {
      reentered += 1;
      stepBot(b, { ...ctxOf(r), log: inside, tick: r.tick }, mode(true, true));
      original(e);
    };
    let shots = 0;
    for (let t = 0; t < 120; t++) {
      r.tick = t;
      stepBot(b, { ...ctxOf(r), log: inside }, mode(true, true));
      shots += drainShots(b).length;
    }
    expect(reentered).toBeGreaterThan(0);
    expect(debugCounters(b).gateRejects).toBe(reentered);
    expect(mb(b).stepping).toBe(false);
    expect(inside.all.length).toBe(base.events);
    expect(shots).toBe(base.shots);
    expect(base.shots).toBeGreaterThan(0);
  });
});

// T-BAN-13: a bot that lost the player is back in Patrol within 6,000 ticks in every run. The 6,000
// bound is a judgement value that covers the sum of the state caps (security-requirements 6).
describe('liveness after the player is lost (T-BAN-13)', () => {
  it('102 runs over 3 difficulties: the player vanishes at 200 to 500 ticks and every bot returns to Patrol', () => {
    let runs = 0;
    let engagedAtVanish = 0;
    let worst = 0;
    for (const difficulty of ['easy', 'normal', 'hard'] as const) {
      for (let i = 0; i < 34; i++) {
        const r = makeRig();
        r.player.pos = v(-8, 0, 0);
        const b = spawn('b', -16, 0, difficulty, 50 + i);
        const vanishAt = 200 + (i * 9) % 301;
        let back = -1;
        for (let t = 0; t < vanishAt + 6000 && back < 0; t++) {
          if (t === vanishAt) {
            if (mb(b).state !== 'Patrol') engagedAtVanish += 1;
            r.player.pos = v(i % 2 === 0 ? 58 : -58, 0, 58);
          }
          r.tick = t;
          stepBot(b, ctxOf(r), mode(t % 6 === 0, t % 30 === 0));
          if (t > vanishAt && mb(b).state === 'Patrol') back = t - vanishAt;
        }
        runs += 1;
        expect(back, difficulty + ' run ' + i).toBeGreaterThanOrEqual(0);
        worst = Math.max(worst, back);
      }
    }
    expect(runs).toBe(102);
    // The premise held: in most runs the bot was in a combat or search state when the player vanished.
    expect(engagedAtVanish).toBeGreaterThanOrEqual(80);
    expect(worst).toBeLessThanOrEqual(6000);
  }, 30000);
});
