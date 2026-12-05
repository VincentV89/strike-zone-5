// Tests of patrol.ts, steering.ts and the search-class half of fsm.ts (T-BA-30 to T-BA-39,
// T-BA-69 to T-BA-80, T-BA-103, T-BA-104, T-BA-110, T-BA-111): destination picks, dwell, noise,
// investigate and search, crowd rule, route following and the stuck ladder.

import { describe, expect, it } from 'vitest';
import { createRng } from '../sim-core/index';
import type { Rng } from '../sim-core/index';
import { BOT_CONFIG } from './bot-config';
import { debugCounters } from './bot-instance';
import { isBoundedPoint } from './perception';
import { requireBoundedPosition, turnOnSpot, turnToward } from './steering';
import { InvariantError } from '../sim-core/index';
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

function stubRng(over: Partial<Rng>): Rng {
  const base = createRng(1);
  return {
    next: () => base.next(),
    nextInt: (n: number) => base.nextInt(n),
    nextGaussian: () => base.nextGaussian(),
    fork: (label: string) => base.fork(label),
    ...over,
  };
}

const horiz = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.z - b.z);
const stateEvents = (r: Rig): Array<{ from: string; to: string; tick: number }> =>
  logged(r, 'BotStateChanged').map((e) => (e.type === 'BotStateChanged' ? { from: e.from, to: e.to, tick: e.tick } : { from: '', to: '', tick: -1 }));

describe('Patrol (BR-BA-25, BR-BA-26, D-BA-21)', () => {
  it('T-BA-30 picks a destination in another region at least 8 m away and walks to it at 2.5 m/s', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    step(r, b);
    const m = mb(b);
    expect(m.destination).not.toBeNull();
    const dest = m.destination ?? v(0, 0, 0);
    expect(horiz(dest, v(-16, 0, 0))).toBeGreaterThanOrEqual(8 - 1e-9);
    expect(m.phase).toBe('walking');
    const start = m.pos;
    run(r, b, 59, mode(false, false));
    const moved = horiz(start, m.pos);
    // 59 ticks at 2.5 m/s is 2.46 m (the first tick of motion is included).
    expect(moved).toBeGreaterThan(2.2);
    expect(moved).toBeLessThan(2.6);
    expect(stateEvents(r)).toEqual([]);
  });

  it('T-BA-31 a null path draws again, at most three tries per tick, then a 60 tick dwell', () => {
    // Cluster A of two nodes and an isolated node far away: every far pick has no path.
    const r = makeRig([], [[-20, 0], [-12, 0], [20, 0]]);
    const draws: number[] = [];
    const rng = stubRng({ nextInt: (n: number) => (draws.push(n), 1) });
    const b = createBot({ id: 'b', spawn: { pos: v(-12, 0, 0), facing: v(1, 0, 0) }, difficulty: 'normal', rng });
    // From node 1 (-12): candidates are node 0 (8 m away) and node 2; index 1 is the isolated node.
    step(r, b);
    expect(draws).toEqual([2, 2, 2]);
    expect(mb(b).phase).toBe('dwelling');
    expect(mb(b).dwellUntilTick).toBe(r.tick - 1 + BOT_CONFIG.patrol.noPathDwell);
    expect(debugCounters(b).pathQueries).toBe(3);
    run(r, b, 59, mode(false, false));
    expect(draws.length).toBe(3);
    step(r, b, mode(false, false));
    expect(draws.length).toBeGreaterThan(3);
  });

  it('T-BA-32 on arrival the bot dwells 30 + nextInt(91) ticks and then picks the next destination', () => {
    const r = makeRig();
    const rng = stubRng({ nextInt: (n: number) => (n === 91 ? 40 : 0) });
    const b = createBot({ id: 'b', spawn: { pos: v(-16, 0, 0), facing: v(1, 0, 0) }, difficulty: 'normal', rng });
    let arrivedAt = -1;
    for (let i = 0; i < 2000 && arrivedAt < 0; i++) {
      step(r, b, mode(false, false));
      if (mb(b).phase === 'dwelling') arrivedAt = r.tick - 1;
    }
    expect(arrivedAt).toBeGreaterThan(0);
    expect(mb(b).dwellUntilTick).toBe(arrivedAt + 30 + 40);
    expect(mb(b).destination).toBeNull();
    const pos = mb(b).pos;
    run(r, b, 60, mode(false, false));
    expect(horiz(pos, mb(b).pos)).toBe(0);
    run(r, b, 40, mode(false, false));
    expect(mb(b).destination).not.toBeNull();
  });

  it('T-BA-33 a long patrol visits several regions and never overlaps a solid', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0, 'normal', 5);
    const seen = new Set<string>();
    for (let i = 0; i < 6000; i++) {
      step(r, b, mode(false, i % 30 === 0));
      const p = mb(b).pos;
      expect(p.x > -3.35 && p.x < 3.35 && p.z > -3.35 && p.z < 3.35 && p.y < 3).toBe(false);
      const d = mb(b).destination;
      if (d !== null) seen.add(d.x + ',' + d.z);
    }
    expect(seen.size).toBeGreaterThan(3);
    expect(mb(b).state).toBe('Patrol');
  });

  it('T-BA-12 and T-BA-17 a sighting moves Patrol to Engage with exactly one event and no movement that tick', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    run(r, b, 3);
    r.player.pos = v(-8, 0, 0);
    const before = mb(b).pos;
    step(r, b);
    expect(mb(b).state).toBe('Engage');
    expect(mb(b).pos).toBe(before);
    expect(stateEvents(r)).toEqual([{ from: 'Patrol', to: 'Engage', tick: 3 }]);
    expect(mb(b).contactTick).toBe(3);
    expect(mb(b).lastSeenTick).toBe(3);
    expect(mb(b).lastKnownPos).toEqual(v(-8, 0, 0));
  });
});

describe('noise and Investigate (BR-BA-27 to BR-BA-29, D-BA-29)', () => {
  it('T-BA-27 and T-BA-110 a noise 20 m away with a path starts Investigate, keeping the first route', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    run(r, b, 2);
    r.player.pos = v(100, 0, 100);
    r.noises = [noiseAt(4, -6, 35, r.tick)];
    const queries = debugCounters(b).pathQueries;
    step(r, b);
    r.noises = [];
    expect(mb(b).state).toBe('Investigate');
    expect(stateEvents(r)).toEqual([{ from: 'Patrol', to: 'Investigate', tick: 2 }]);
    expect(debugCounters(b).pathQueries).toBe(queries + 1);
    expect(mb(b).investigateTarget).toEqual(v(4, 0, -6));
    expect(mb(b).destination).toEqual(v(4, 0, -6));
    expect(mb(b).route.length).toBeGreaterThan(1);
    expect(mb(b).tracked).toBe(true);
    expect(mb(b).phase).toBe('walking');
  });

  it('T-BA-28 a noise 40 m away is not heard and does not change the state', () => {
    const r = makeRig();
    const b = spawn('b', -24, 0);
    r.noises = [noiseAt(16, 0)];
    run(r, b, 5);
    expect(mb(b).state).toBe('Patrol');
  });

  it('T-BA-111 a noise with no path is ignored for 60 ticks within 1 m, without new path queries', () => {
    // Node 2 is isolated: no path from the cluster to a noise point beside it.
    const r = makeRig([], [[-20, 0], [-12, 0], [20, 0]]);
    const b = spawn('b', -20, 0);
    r.noises = [noiseAt(20, 0, 100)];
    // Out of reach (40 m): move the noise to 30 m, inside min(100, 35)? use radius and nearer point.
    r.noises = [noiseAt(10, 0, 100)];
    step(r, b, mode(false, false));
    // 30 m from -20 is inside 35: the path query fails, the bot stays in Patrol.
    expect(mb(b).state).toBe('Patrol');
    expect(mb(b).ignoredNoisePos).toEqual(v(10, 0, 0));
    expect(mb(b).ignoredNoiseUntil).toBe(0 + BOT_CONFIG.noise.ignoreTicks);
    // The bot dwells now, so a path query could only come from the noise.
    mb(b).dwellUntilTick = 10_000;
    const queries = debugCounters(b).pathQueries;
    r.noises = [noiseAt(10.5, 0, 100)];
    step(r, b, mode(false, false));
    expect(debugCounters(b).pathQueries).toBe(queries);
    expect(stateEvents(r)).toEqual([]);
  });

  it('T-BA-34 to T-BA-36 Investigate walks at 4.5 m/s, arrives, searches 480 ticks and returns to Patrol', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    r.noises = [noiseAt(-8, 0, 35, 0)];
    step(r, b);
    r.noises = [];
    expect(mb(b).state).toBe('Investigate');
    const start = mb(b).pos;
    run(r, b, 20, mode(false, false));
    expect(horiz(start, mb(b).pos)).toBeGreaterThan(1.2);
    let searching = -1;
    for (let i = 0; i < 600 && searching < 0; i++) {
      step(r, b, mode(false, false));
      if (mb(b).phase === 'searching') searching = r.tick - 1;
    }
    expect(searching).toBeGreaterThan(0);
    expect(horiz(mb(b).pos, v(-8, 0, 0))).toBeLessThanOrEqual(BOT_CONFIG.arriveRadius + 1e-9);
    expect(mb(b).searchUntilTick).toBe(searching + BOT_CONFIG.search.ticks);
    const facing = mb(b).facing;
    run(r, b, 100, mode(false, false));
    expect(mb(b).facing).not.toEqual(facing);
    expect(Math.abs(Math.hypot(mb(b).facing.x, mb(b).facing.z) - 1)).toBeLessThan(1e-9);
    run(r, b, 400, mode(false, false));
    expect(mb(b).state).toBe('Patrol');
    expect(stateEvents(r).map((e) => e.from + '>' + e.to)).toEqual(['Patrol>Investigate', 'Investigate>Patrol']);
  });

  it('T-BA-37 a noise in Investigate or later states changes nothing (only Patrol reacts)', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    r.noises = [noiseAt(-8, 0, 35, 0)];
    step(r, b);
    const target = mb(b).investigateTarget;
    r.noises = [noiseAt(8, 0, 35, 1)];
    step(r, b, mode(false, false));
    expect(mb(b).investigateTarget).toBe(target);
    expect(mb(b).lastSeenTick).toBeNull();
  });

  it('T-BA-38 a sighting in Investigate leads to Engage', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    r.noises = [noiseAt(-8, 0, 35, 0)];
    step(r, b);
    r.noises = [];
    r.player.pos = v(-4.5, 0, -6);
    run(r, b, 12);
    expect(mb(b).state).toBe('Engage');
    expect(stateEvents(r).map((e) => e.from + '>' + e.to).slice(0, 2)).toEqual(['Patrol>Investigate', 'Investigate>Engage']);
  });

  it('T-BA-39 a noise at the bot position searches at once (target within 0.75 m)', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    r.noises = [noiseAt(-16.2, 0, 35, 0)];
    step(r, b);
    r.noises = [];
    expect(mb(b).state).toBe('Investigate');
    run(r, b, 3, mode(false, false));
    expect(mb(b).phase).toBe('searching');
  });
});

describe('crowd rule (BR-BA-54, D-BA-21)', () => {
  it('T-BA-74 a dwelling bot with a living lower-id bot within 1 m picks a new destination after 120 ticks', () => {
    const r = makeRig();
    const b = spawn('b2', -16, 0);
    mb(b).dwellUntilTick = 10_000;
    mb(b).phase = 'dwelling';
    r.others = [{ id: 'b1', state: 'Patrol', pos: v(-15.5, 0, 0), facing: v(1, 0, 0), health: 100, alive: true }];
    run(r, b, 119, mode(false, false));
    expect(mb(b).destination).toBeNull();
    step(r, b, mode(false, false));
    expect(mb(b).destination).not.toBeNull();
    expect(mb(b).crowdTicks).toBe(0);
  });

  it('a higher id, a dead bot or a bot farther than 1 m does not block', () => {
    const r = makeRig();
    const b = spawn('b2', -16, 0);
    mb(b).dwellUntilTick = 10_000;
    const other = (id: string, x: number, alive = true): BotView => ({ id, state: 'Patrol', pos: v(x, 0, 0), facing: v(1, 0, 0), health: alive ? 100 : 0, alive });
    for (const others of [[other('b3', -16)], [other('b1', -16, false)], [other('b1', -14)]]) {
      r.others = others;
      run(r, b, 130, mode(false, false));
      expect(mb(b).destination).toBeNull();
      expect(mb(b).crowdTicks).toBe(0);
    }
  });
});

describe('steering (BR-BA-47 to BR-BA-53)', () => {
  it('T-BA-78 facing stays a unit horizontal vector, turns by at most the chord and reaches the goal; a reversal turns', () => {
    const b = spawn('b', 0, 0, 'normal', 1, v(1, 0, 0));
    const m = mb(b);
    let ticks = 0;
    for (let i = 0; i < 40 && Math.hypot(m.facing.x - 0, m.facing.z - 1) > 1e-6; i++) {
      const before = m.facing;
      turnToward(m, 0, 1, BOT_CONFIG.turnChord);
      ticks += 1;
      expect(Math.abs(Math.hypot(m.facing.x, m.facing.z) - 1)).toBeLessThan(1e-12);
      expect(m.facing.y).toBe(0);
      expect(Math.hypot(m.facing.x - before.x, m.facing.z - before.z)).toBeLessThanOrEqual(BOT_CONFIG.turnChord * 1.05);
    }
    expect(ticks).toBeLessThanOrEqual(9);
    // 180 degrees: the exact reversal must still turn.
    m.facing = v(1, 0, 0);
    for (let i = 0; i < 40; i++) turnToward(m, -1, 0, BOT_CONFIG.turnChord);
    expect(m.facing.x).toBeCloseTo(-1, 6);
    turnToward(m, 0, 0, BOT_CONFIG.turnChord);
    expect(m.facing.x).toBeCloseTo(-1, 6);
    m.facing = v(0, 0, 1);
    turnOnSpot(m, 1, 0.03);
    expect(m.facing.x).toBeLessThan(0);
    turnOnSpot(m, -1, 0.03);
    turnOnSpot(m, -1, 0.03);
    expect(m.facing.x).toBeGreaterThan(0);
  });

  it('T-BA-77 and T-BA-80 follows a route without overlapping a solid and arrives within 0.75 m', () => {
    const r = makeRig();
    const b = spawn('b', 8, 0);
    r.noises = [noiseAt(-8, 0, 35, 0)];
    r.noises = [noiseAt(-8, 0, 35, 0)];
    step(r, b);
    r.noises = [];
    expect(mb(b).state).toBe('Investigate');
    let arrived = -1;
    for (let i = 0; i < 1500 && arrived < 0; i++) {
      step(r, b, mode(false, i % 30 === 0));
      const p = mb(b).pos;
      expect(p.x > -3.34 && p.x < 3.34 && p.z > -3.34 && p.z < 3.34).toBe(false);
      if (mb(b).phase === 'searching') arrived = i;
    }
    expect(arrived).toBeGreaterThan(0);
    // Around the building: longer than the straight 16 m.
    expect(arrived / 60).toBeGreaterThan(16 / 4.5);
  });

  it('T-BA-72 requireBoundedPosition throws the one literal for a position that is not bounded', () => {
    expect(() => requireBoundedPosition(v(0, 0, 0))).not.toThrow();
    for (const bad of [v(NaN, 0, 0), v(0, Infinity, 0), v(60_000, 0, 0)]) {
      expect(() => requireBoundedPosition(bad)).toThrow(InvariantError);
      expect(() => requireBoundedPosition(bad)).toThrow('steering: moved position is not a bounded finite point');
    }
    expect(isBoundedPoint(v(0, 0, 0))).toBe(true);
  });
});

describe('stuck ladder (BR-BA-52, D-BA-20, RD-22)', () => {
  // The bot is pulled back to its start every tick, which is what a blocked bot looks like.
  it('T-BA-69 and T-BA-70 a bot cornered from the start replans at 180 and 240 and abandons at 300', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    const m = mb(b);
    step(r, b, mode(false, false));
    const start = m.pos;
    const firstDest = m.destination;
    const levels: number[] = [];
    let abandonedAt = -1;
    for (let i = 1; i < 340; i++) {
      m.pos = start;
      step(r, b, mode(false, false));
      m.pos = start;
      if (levels[levels.length - 1] !== m.stuckLevel) levels.push(m.stuckLevel);
      if (abandonedAt < 0 && m.destination !== firstDest) abandonedAt = i;
    }
    expect(levels[1]).toBe(1);
    expect(levels[2]).toBe(2);
    // The third detection abandons the destination at most 300 ticks after the stall began.
    expect(abandonedAt).toBeGreaterThan(0);
    expect(abandonedAt).toBeLessThanOrEqual(301);
    expect(abandonedAt).toBeGreaterThanOrEqual(298);
    expect(debugCounters(b).planCount).toBeGreaterThanOrEqual(3);
  });

  it('T-BA-103 and T-BA-104 a bot that walks 100 ticks and then stalls abandons within 300 ticks of the stall', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    const m = mb(b);
    run(r, b, 100, mode(false, false));
    expect(horiz(m.pos, v(-16, 0, 0))).toBeGreaterThan(1.5);
    const dest = m.destination;
    const spot = m.pos;
    let abandonedAt = -1;
    for (let i = 1; i <= 400 && abandonedAt < 0; i++) {
      m.pos = spot;
      step(r, b, mode(false, false));
      m.pos = spot;
      if (m.destination !== dest) abandonedAt = i;
    }
    expect(abandonedAt).toBeGreaterThan(0);
    expect(abandonedAt).toBeLessThanOrEqual(301);
  });

  it('T-BA-71 abandon by state: Investigate goes back to Patrol', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    r.noises = [noiseAt(-8, 0, 35, 0)];
    step(r, b);
    r.noises = [];
    const m = mb(b);
    const spot = m.pos;
    for (let i = 0; i < 400 && m.state === 'Investigate'; i++) {
      m.pos = spot;
      step(r, b, mode(false, false));
      m.pos = spot;
    }
    expect(m.state).toBe('Patrol');
  });

  it('T-BA-73 two null replans in a row abandon the destination', () => {
    const r = makeRig([], [[-20, 0], [-12, 0], [-4, 0]]);
    const b = spawn('b', -20, 0);
    step(r, b);
    const m = mb(b);
    expect(m.destination).not.toBeNull();
    // Make the destination unreachable: point it far from every node and replan.
    m.destination = v(40, 0, 40);
    m.pos = v(-20, 0, 0);
    // findPath drops the end point to the floor and needs a node within reach: none for (40, 40).
    step(r, b, mode(false, true));
    expect(m.pathFailures).toBe(1);
    expect(m.destination).not.toBeNull();
    step(r, b, mode(false, true));
    expect(m.destination === null || m.pathFailures === 0).toBe(true);
  });
});
