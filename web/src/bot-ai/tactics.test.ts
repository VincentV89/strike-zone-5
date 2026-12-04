// Tests of tactics.ts and the combat half of fsm.ts (T-BA-15, T-BA-16, T-BA-50 to T-BA-68, T-BA-109):
// local reposition, flank, cover, exposure and retreat.

import { describe, expect, it } from 'vitest';
import type { Rng } from '../sim-core/index';
import { BOT_CONFIG } from './bot-config';
import { debugCounters } from './bot-instance';
import { isEdge, retreatDue, transition } from './fsm';
import { NO_TARGET } from './perception';
import { BOT_STATES } from './bot-types';
import type { BotState } from './bot-types';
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

function fixedRng(value: number, pick = 0): Rng {
  const base = createRng(77);
  return {
    next: () => value,
    nextInt: () => pick,
    nextGaussian: () => base.nextGaussian(),
    fork: (label: string) => base.fork(label),
  };
}

const edges = (r: Rig): string[] =>
  logged(r, 'BotStateChanged').map((e) => (e.type === 'BotStateChanged' ? e.from + '>' + e.to : ''));
const shotTicks = (r: Rig): number[] => logged(r, 'ShotFired').map((e) => e.tick);

// The bot stands at node 1 (6, 6) looking at a player at node 0 (8, 0). The building hides the
// node at (-6, 6) from the player, which is the cover node.
function setup(difficulty: DifficultyId, rng: Rng, mutate?: (r: Rig) => void): { r: Rig; b: BotInstance } {
  const r = makeRig();
  r.player.pos = v(8, 0, 0);
  mutate?.(r);
  const b = createBot({ id: 'b', spawn: { pos: v(6, 0, 6), facing: v(0, 0, -1) }, difficulty, rng });
  return { r, b };
}

describe('the edge set (BR-BA-19, BR-BA-20, BR-BA-24, GT-BA-14)', () => {
  it('T-BA-13 has exactly 14 edges between living states and six edges to Dead', () => {
    const living = BOT_STATES.filter((s) => s !== 'Dead');
    const pairs: string[] = [];
    for (const from of BOT_STATES) {
      for (const to of BOT_STATES) {
        if (isEdge(from, to)) pairs.push(from + '>' + to);
      }
    }
    expect(pairs.filter((p) => !p.endsWith('>Dead')).length).toBe(14);
    expect(pairs.filter((p) => p.endsWith('>Dead')).sort()).toEqual(living.map((s) => s + '>Dead').sort());
    expect(pairs.filter((p) => p.startsWith('Dead')).length).toBe(0);
    for (const s of BOT_STATES) expect(isEdge(s, s)).toBe(false);
    expect(pairs.filter((p) => !p.endsWith('>Dead')).sort()).toEqual([
      'Engage>Flank', 'Engage>Investigate', 'Engage>Retreat', 'Engage>TakeCover',
      'Flank>Engage', 'Flank>Retreat', 'Investigate>Engage', 'Investigate>Patrol',
      'Patrol>Engage', 'Patrol>Investigate', 'Retreat>Patrol', 'Retreat>TakeCover',
      'TakeCover>Engage', 'TakeCover>Retreat',
    ]);
  });

  it('transition refuses a self edge and an unlisted edge and changes nothing', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    const tc = {
      tick: 5, log: r.log, world: r.world, nav: r.nav, nextShotId: () => 0, noises: [], others: undefined,
      perceive: true, replan: true, rayStart: 0,
    };
    expect(transition(mb(b), 'Patrol', tc, NO_TARGET)).toBeNull();
    expect(transition(mb(b), 'Flank', tc, NO_TARGET)).toBeNull();
    expect(transition(mb(b), 'Retreat', tc, NO_TARGET)).toBeNull();
    expect(mb(b).state).toBe('Patrol');
    expect(mb(b).stateSinceTick).toBe(0);
    expect(transition(mb(b), 'Dead', tc, NO_TARGET)).toEqual({ from: 'Patrol', to: 'Dead' });
    expect(transition(mb(b), 'Patrol', tc, NO_TARGET)).toBeNull();
    expect(mb(b).state).toBe('Dead');
  });

  it('T-BA-13 a long seeded fuzz emits only listed pairs and never leaves Dead', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 6; seed++) {
      const r = makeRig();
      const bots = (['easy', 'normal', 'hard'] as const).map((d, i) => spawn('b' + i, -16 + i * 2, i, d, seed * 10 + i));
      for (let t = 0; t < 1500; t++) {
        // The player walks in a ring, shoots now and then and hurts a bot once in a while.
        const a = (t / 200) * 2;
        r.player.pos = v(20 * Math.cos(a), 0, 20 * Math.sin(a));
        r.noises = t % 90 === 0 ? [noiseAt(r.player.pos.x, r.player.pos.z, 35, t)] : [];
        if (t % 250 === 100) bots[seed % 3]?.applyDamage(30, 0);
        for (const b of bots) step({ ...r, tick: t }, b, mode(t % 6 === 0, t % 30 === 0));
        r.tick = t + 1;
      }
      for (const e of r.log.all) {
        if (e.type === 'BotStateChanged') {
          expect(isEdge(e.from as BotState, e.to as BotState), e.from + '>' + e.to).toBe(true);
          seen.add(e.from + '>' + e.to);
        }
      }
    }
    expect(seen.size).toBeGreaterThan(5);
  });
});

describe('cover (BR-BA-40 to BR-BA-42, D-BA-16, D-BA-17)', () => {
  it('T-BA-53 and T-BA-54 damage plus a successful roll sends the bot to the nearest hidden node, on a path', () => {
    const { r, b } = setup('normal', fixedRng(0.4));
    run(r, b, 3);
    expect(mb(b).state).toBe('Engage');
    b.applyDamage(10, 0);
    step(r, b);
    expect(mb(b).state).toBe('TakeCover');
    expect(edges(r)).toEqual(['Patrol>Engage', 'Engage>TakeCover']);
    expect(mb(b).coverNode).toBe(3);
    expect(mb(b).destination).toEqual(v(-6, 0, 6));
    expect(mb(b).phase).toBe('moving');
    expect(mb(b).coverRollLockoutUntil).toBe(r.tick - 1 + BOT_CONFIG.cover.rollLockoutTicks);
    expect(debugCounters(b).searchCount).toBe(1);
    expect(mb(b).damagedSinceStep).toBe(false);
  });

  it('T-BA-55 the roll is consumed even when it fails, and it is not drawn again within 120 ticks', () => {
    const draws: number[] = [];
    const rng: Rng = { ...fixedRng(0.9), next: () => (draws.push(1), 0.9) };
    const { r, b } = setup('normal', rng);
    run(r, b, 3);
    const spreadDraws = draws.length;
    b.applyDamage(10, 0);
    step(r, b);
    expect(draws.length).toBe(spreadDraws + 1);
    expect(mb(b).state).toBe('Engage');
    b.applyDamage(10, 0);
    const after = draws.length;
    run(r, b, 5);
    // The lockout holds: no roll draw (only weapon spread draws can follow, none before reaction ends).
    expect(draws.length).toBe(after);
    expect(mb(b).coverRollLockoutUntil).toBeGreaterThan(r.tick);
  });

  it('T-BA-56 with no hidden node the roll is spent and the bot stays in Engage', () => {
    const r = makeRig();
    r.player.pos = v(-24, 0, 0);
    // From node 11 at (-24, 0), the bot sees the whole west tail: nothing within 15 m is hidden.
    const b = createBot({ id: 'b', spawn: { pos: v(-12, 0, 0), facing: v(-1, 0, 0) }, difficulty: 'normal', rng: fixedRng(0.1) });
    run(r, b, 2);
    b.applyDamage(5, 0);
    step(r, b);
    expect(mb(b).state).not.toBe('TakeCover');
    expect(mb(b).coverRollLockoutUntil).toBeGreaterThan(0);
  });

  it('T-BA-57 and T-BA-58 hidden for 120 safe ticks returns to Engage, and the bot does not fire in TakeCover', () => {
    const { r, b } = setup('normal', fixedRng(0.4));
    run(r, b, 3);
    b.applyDamage(10, 0);
    step(r, b);
    const shotsBefore = shotTicks(r).length;
    let arrived = -1;
    for (let i = 0; i < 1200 && mb(b).state === 'TakeCover'; i++) {
      step(r, b);
      if (arrived < 0 && mb(b).phase === 'arrived') arrived = r.tick - 1;
    }
    expect(arrived).toBeGreaterThan(0);
    expect(mb(b).state).toBe('Engage');
    expect(edges(r).slice(-1)).toEqual(['TakeCover>Engage']);
    expect(shotTicks(r).length).toBe(shotsBefore);
    const exit = logged(r, 'BotStateChanged').slice(-1)[0]?.tick ?? 0;
    // Arrival tick is the first sample: 120 safe ticks end on arrival + 119.
    expect(exit).toBe(arrived + BOT_CONFIG.cover.safeTicks - 1);
    expect(mb(b).safeTicks).toBe(BOT_CONFIG.cover.safeTicks);
  });

  it('T-BA-59 and T-BA-109 an exposed cover node causes at most two re-selections and then Engage', () => {
    const { r, b } = setup('normal', fixedRng(0.4));
    run(r, b, 3);
    b.applyDamage(10, 0);
    step(r, b);
    // The player walks to where it can see the cover node.
    r.player.pos = v(-6, 0, 14);
    let ticks = 0;
    for (; ticks < 3000 && mb(b).state === 'TakeCover'; ticks++) step(r, b);
    expect(mb(b).state).toBe('Engage');
    expect(mb(b).coverRepositions).toBeLessThanOrEqual(BOT_CONFIG.cover.repositionsMax);
    expect(edges(r)).toEqual(['Patrol>Engage', 'Engage>TakeCover', 'TakeCover>Engage']);
    expect(mb(b).exposedTicks).toBeGreaterThanOrEqual(BOT_CONFIG.cover.exposedTicks);
  });

  it('T-BA-109 the exposure sample is held between perceive ticks and a dead player is safe', () => {
    const { r, b } = setup('normal', fixedRng(0.4));
    run(r, b, 3);
    b.applyDamage(10, 0);
    step(r, b);
    for (let i = 0; i < 600 && mb(b).phase !== 'arrived'; i++) step(r, b, mode(false, true));
    expect(mb(b).phase).toBe('arrived');
    expect(mb(b).exposureSampled).toBe(true);
    const rays = mb(b).rayCount;
    run(r, b, 10, mode(false, true));
    expect(mb(b).rayCount).toBe(rays);
    r.player.alive = false;
    run(r, b, 2, mode(true, true));
    expect(mb(b).exposureSample).toBe(false);
  });
});

describe('flank and reposition (BR-BA-38, BR-BA-43, BR-BA-44, D-BA-15, D-BA-18)', () => {
  // Bot west of the building, player east: the direct route and the flank route go round it on
  // opposite sides.
  function across(difficulty: DifficultyId, rng: Rng): { r: Rig; b: BotInstance } {
    const r = makeRig();
    r.player.pos = v(-5, 0, 0);
    const b = createBot({ id: 'b', spawn: { pos: v(-8, 0, 0), facing: v(1, 0, 0) }, difficulty, rng });
    return { r, b };
  }
  // The engagement starts in plain view; then the player steps behind the building.
  function engaged(difficulty: DifficultyId, rng: Rng): { r: Rig; b: BotInstance } {
    const s = across(difficulty, rng);
    run(s.r, s.b, 2);
    expect(mb(s.b).state).toBe('Engage');
    s.r.player.pos = v(8, 0, 0);
    mb(s.b).nextRepositionTick = s.r.tick;
    return s;
  }

  it('T-BA-50 and T-BA-52 a local reposition moves the bot at least 1 m within 60 ticks when the timer is due', () => {
    // The player is visible only from the ring side; the building blocks nothing here.
    const r = makeRig();
    r.player.pos = v(-24, 0, 0);
    const b = createBot({ id: 'b', spawn: { pos: v(-16, 0, 0), facing: v(-1, 0, 0) }, difficulty: 'hard', rng: fixedRng(0.9) });
    run(r, b, 2);
    expect(mb(b).state).toBe('Engage');
    mb(b).nextRepositionTick = r.tick;
    const start = mb(b).pos;
    step(r, b);
    expect(mb(b).phase).toBe('repositioning');
    expect(mb(b).nextRepositionTick).toBe(r.tick - 1 + 120);
    run(r, b, 60);
    expect(Math.hypot(mb(b).pos.x - start.x, mb(b).pos.z - start.z)).toBeGreaterThan(1);
    expect(edges(r)).toEqual(['Patrol>Engage']);
  });

  it('T-BA-51 and T-BA-60 a due timer with a successful roll plans a flank route and enters Flank', () => {
    const { r, b } = engaged('hard', fixedRng(0.1));
    step(r, b);
    expect(mb(b).state).toBe('Flank');
    expect(edges(r)).toEqual(['Patrol>Engage', 'Engage>Flank']);
    expect(mb(b).route.length).toBeGreaterThanOrEqual(2);
    expect(mb(b).flankGoal).not.toBeNull();
    expect(mb(b).lastFlankNodes?.length).toBeGreaterThan(0);
    const goal = mb(b).flankGoal ?? v(0, 0, 0);
    // The route stops at least 8 m of path short of the player.
    expect(Math.hypot(goal.x - 8, goal.z - 0)).toBeGreaterThan(5);
    expect(debugCounters(b).searchCount).toBeGreaterThanOrEqual(1);
    expect(mb(b).nextRepositionTick).toBe(r.tick - 1 + 120);
  });

  it('T-BA-61 to T-BA-63 the bot walks the flank without firing and returns to Engage at the goal', () => {
    const { r, b } = engaged('hard', fixedRng(0.1));
    step(r, b);
    expect(mb(b).state).toBe('Flank');
    const shots = shotTicks(r).length;
    let ticks = 0;
    for (; ticks < 1900 && mb(b).state === 'Flank'; ticks++) step(r, b, mode(true, false));
    expect(mb(b).state).toBe('Engage');
    expect(ticks).toBeLessThan(BOT_CONFIG.flank.maxTicks);
    expect(shotTicks(r).length).toBe(shots);
    expect(edges(r).slice(-1)).toEqual(['Flank>Engage']);
  });

  it('T-BA-63 a failed roll does a local reposition instead of a flank', () => {
    const { r, b } = engaged('hard', fixedRng(0.9));
    step(r, b);
    expect(mb(b).state).toBe('Engage');
    expect(debugCounters(b).searchCount).toBe(0);
    expect(edges(r)).toEqual(['Patrol>Engage']);
  });

  it('a flank that ends by the time limit goes back to Engage', () => {
    const { r, b } = engaged('hard', fixedRng(0.1));
    step(r, b);
    expect(mb(b).state).toBe('Flank');
    mb(b).flankStartTick = r.tick - BOT_CONFIG.flank.maxTicks;
    step(r, b);
    expect(mb(b).state).toBe('Engage');
  });
});

describe('retreat (BR-BA-23, BR-BA-45, BR-BA-46, D-BA-19)', () => {
  const threshold = (id: DifficultyId): number => (id === 'easy' ? 50 : id === 'normal' ? 35 : 25);

  it('T-BA-16 and T-BA-64 retreats strictly below the threshold of 100 * retreatBelow, at most once', () => {
    for (const id of ['easy', 'normal', 'hard'] as const) {
      const { r, b } = setup(id, fixedRng(0.95));
      run(r, b, 2);
      expect(mb(b).state).toBe('Engage');
      mb(b).health = threshold(id);
      expect(retreatDue(mb(b))).toBe(false);
      mb(b).health = threshold(id) - 1;
      expect(retreatDue(mb(b))).toBe(true);
      step(r, b);
      expect(mb(b).state).toBe('Retreat');
      expect(mb(b).retreatUsed).toBe(true);
      expect(retreatDue(mb(b))).toBe(false);
    }
  });

  it('T-BA-15 the retreat check wins over any handler transition and the bot does not move that tick', () => {
    const { r, b } = setup('normal', fixedRng(0.1));
    run(r, b, 3);
    mb(b).health = 10;
    b.applyDamage(0, 0);
    mb(b).damagedSinceStep = true;
    const pos = mb(b).pos;
    step(r, b);
    expect(mb(b).state).toBe('Retreat');
    expect(edges(r).slice(-1)).toEqual(['Engage>Retreat']);
    expect(mb(b).pos).toBe(pos);
  });

  it('T-BA-65 and T-BA-66 retreats to the hidden node farthest from the player, then returns to TakeCover after 180 unseen ticks', () => {
    const { r, b } = setup('normal', fixedRng(0.95));
    run(r, b, 3);
    mb(b).health = 20;
    step(r, b);
    expect(mb(b).state).toBe('Retreat');
    const dest = mb(b).destination;
    expect(dest).not.toBeNull();
    // Hidden from the player at (8, 0) by the building: x below zero and within 30 m.
    expect((dest?.x ?? 99) < 0).toBe(true);
    // The bot runs out of sight: the player cannot be seen after arrival.
    let arrived = -1;
    for (let i = 0; i < 1200 && arrived < 0; i++) {
      step(r, b, mode(true, false));
      if (mb(b).phase === 'arrived') arrived = r.tick - 1;
    }
    expect(arrived).toBeGreaterThan(0);
    // A sighting shortly before the quiet period keeps the memory valid.
    mb(b).lastSeenTick = r.tick - 10;
    r.player.pos = v(8, 0, 0);
    for (let i = 0; i < 400 && mb(b).state === 'Retreat'; i++) step(r, b, mode(true, false));
    expect(edges(r).slice(-1)).toEqual(['Retreat>TakeCover']);
    expect(mb(b).phase).toBe('arrived');
    expect(mb(b).exposureSampled).toBe(false);
    expect(mb(b).coverRepositions).toBe(0);
  });

  it('T-BA-67 and T-BA-68 with an old memory the bot goes back to Patrol; the 900 tick cap also ends Retreat', () => {
    const { r, b } = setup('normal', fixedRng(0.95));
    run(r, b, 3);
    mb(b).health = 20;
    step(r, b);
    mb(b).retreatStartTick = r.tick - BOT_CONFIG.retreat.maxTicks;
    step(r, b);
    expect(mb(b).state).toBe('Patrol');
    const second = setup('normal', fixedRng(0.95));
    run(second.r, second.b, 3);
    mb(second.b).health = 20;
    step(second.r, second.b);
    mb(second.b).phase = 'arrived';
    mb(second.b).unseenTicks = BOT_CONFIG.retreat.unseenTicks - 1;
    mb(second.b).lastSeenTick = second.r.tick - 1 - BOT_CONFIG.memoryTicks - 5;
    step(second.r, second.b, mode(false, false));
    expect(mb(second.b).state).toBe('Patrol');
  });

  it('a retreat with no reachable node ends in Patrol on the next tick', () => {
    const r = makeRig([], [[-20, 0]]);
    r.player.pos = v(-10, 0, 0);
    const b = createBot({ id: 'b', spawn: { pos: v(-20, 0, 0), facing: v(1, 0, 0) }, difficulty: 'normal', rng: fixedRng(0.95) });
    run(r, b, 2);
    expect(mb(b).state).toBe('Engage');
    mb(b).health = 5;
    step(r, b);
    expect(mb(b).state).toBe('Retreat');
    expect(mb(b).destination).toBeNull();
    step(r, b);
    expect(mb(b).state).toBe('Patrol');
  });
});

describe('out of combat and the retreat check by state', () => {
  it('T-BA-82 a bot with a part-empty magazine tops it up when not engaged, once, with both weapon events', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    mb(b).weapon = { ...mb(b).weapon, magazine: 12, reserve: 60 };
    run(r, b, 1);
    expect(logged(r, 'WeaponEvent').map((e) => (e.type === 'WeaponEvent' ? e.kind : ''))).toEqual(['reload-start']);
    run(r, b, 140, mode(false, false));
    expect(logged(r, 'WeaponEvent').map((e) => (e.type === 'WeaponEvent' ? e.kind : ''))).toEqual(['reload-start', 'reload-end']);
    expect(mb(b).weapon.magazine).toBe(30);
    expect(mb(b).weapon.reserve).toBe(42);
    run(r, b, 60, mode(false, false));
    expect(logged(r, 'WeaponEvent').length).toBe(2);
  });

  it('the retreat check applies in Engage, TakeCover and Flank and nowhere else', () => {
    const b = spawn('b', -16, 0);
    const m = mb(b);
    m.health = 1;
    const due = (s: BotState): boolean => {
      m.state = s;
      return retreatDue(m);
    };
    expect(due('Engage')).toBe(true);
    expect(due('TakeCover')).toBe(true);
    expect(due('Flank')).toBe(true);
    expect(due('Patrol')).toBe(false);
    expect(due('Investigate')).toBe(false);
    expect(due('Retreat')).toBe(false);
    expect(due('Dead')).toBe(false);
  });

  it('T-BA-37 a bot never reacts to another bot: others in view change neither state nor target', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    r.others = [{ id: 'z', state: 'Engage', pos: v(-12, 0, 0), facing: v(1, 0, 0), health: 100, alive: true }];
    run(r, b, 30);
    expect(mb(b).state).toBe('Patrol');
    expect(mb(b).lastSeenTick).toBeNull();
  });
});
