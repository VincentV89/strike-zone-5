// Tests of aim.ts and the Engage handler through stepBot (T-BA-40 to T-BA-49, T-BA-81 to T-BA-89,
// T-BA-101, T-BA-102, T-BA-105 to T-BA-108, T-BA-115, T-BA-137): reaction time, the fire gate, burst
// control, aim error draws, reload, events, the draw ledger and information flow.

import { describe, expect, it } from 'vitest';
import { isSimEvent } from '../sim-core/index';
import { resolveShot } from '../combat/index';
import type { DamageTarget } from '../combat/index';
import type { Rng } from '../sim-core/index';
import { BOT_CONFIG, DIFFICULTY_TICKS } from './bot-config';
import { botView, debugCounters } from './bot-instance';
import { drainShots } from './index';
import { laggedAimPoint, perturbAim, prefillHistory, recordBurst, recordHistory } from './aim';
import { readTarget } from './perception';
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

interface Counting extends Rng {
  calls: { next: number; nextInt: number; nextGaussian: number };
}

function counting(seed: number): Counting {
  const base = createRng(seed);
  const calls = { next: 0, nextInt: 0, nextGaussian: 0 };
  return {
    calls,
    next: () => ((calls.next += 1), base.next()),
    nextInt: (n: number) => ((calls.nextInt += 1), base.nextInt(n)),
    nextGaussian: () => ((calls.nextGaussian += 1), base.nextGaussian()),
    fork: (label: string) => base.fork(label),
  };
}

const fixed = (value: number): Rng => ({
  next: () => value,
  nextInt: () => 0,
  nextGaussian: () => 0,
  fork: () => fixed(value),
});

const shotTicks = (r: Rig): number[] => logged(r, 'ShotFired').map((e) => e.tick);

// A bot 8 m from the player in the open, already facing it.
function duel(difficulty: DifficultyId = 'normal', seed = 3): { r: Rig; b: BotInstance } {
  const r = makeRig();
  r.player.pos = v(-8, 0, 0);
  const b = spawn('b', -16, 0, difficulty, seed);
  return { r, b };
}

describe('reaction time (BR-BA-30, D-BA-10)', () => {
  it('T-BA-40 and T-BA-41 no shot before contactTick + reactionTicks, and the first shot comes right then', () => {
    for (const id of ['easy', 'normal', 'hard'] as const) {
      const { r, b } = duel(id);
      run(r, b, 120);
      const contact = mb(b).contactTick;
      expect(contact).toBe(0);
      const ticks = shotTicks(r);
      expect(ticks.length).toBeGreaterThan(0);
      expect(ticks[0]).toBe((contact ?? 0) + DIFFICULTY_TICKS[id].reactionTicks);
    }
  });

  it('T-BA-42 the delay after the first sight is at most c - 1 + reactionTicks for perception cadence c', () => {
    const cadence = 6;
    const { r, b } = duel('hard');
    for (let i = 0; i < 90; i++) step(r, b, mode(i % cadence === 0, true));
    expect(shotTicks(r)[0] ?? Infinity).toBeLessThanOrEqual(DIFFICULTY_TICKS.hard.reactionTicks + cadence - 1 + 1);
  });
});

describe('the fire gate (BR-BA-31, BR-BA-32, D-BA-12)', () => {
  it('T-BA-43 and T-BA-105 never fires without a fresh line of sight, however recent the last sighting', () => {
    const { r, b } = duel('hard');
    run(r, b, 4);
    // The player steps behind the building: out of sight, but the sighting is recent.
    r.player.pos = v(8, 0, 0);
    mb(b).pos = v(-8, 0, 0);
    mb(b).facing = v(1, 0, 0);
    const before = shotTicks(r).length;
    run(r, b, 28, mode(false, true));
    expect(mb(b).state).toBe('Engage');
    expect(shotTicks(r).length).toBe(before);
    // No sighting for 10 s of ticks: still no shot.
    run(r, b, 600, mode(true, true));
    expect(shotTicks(r).length).toBe(before);
  });

  it('T-BA-44 a target beyond 50 m is not fired at even with line of sight', () => {
    const { r, b } = duel('hard');
    run(r, b, 20);
    const before = shotTicks(r).length;
    expect(before).toBeGreaterThan(0);
    r.player.pos = v(-8 + 70, 0, 0);
    run(r, b, 25, mode(false, true));
    expect(shotTicks(r).length).toBe(before);
  });

  it('T-BA-106 the gate never writes a sighting: lastSeenTick only moves on perceive ticks', () => {
    const { r, b } = duel('hard');
    step(r, b, mode(true, true));
    const seenAt = mb(b).lastSeenTick;
    run(r, b, 25, mode(false, true));
    expect(shotTicks(r).length).toBeGreaterThan(0);
    expect(mb(b).lastSeenTick).toBe(seenAt);
  });

  it('T-BA-48 Engage returns to Investigate once 30 ticks pass without a sighting, towards the last known position', () => {
    const { r, b } = duel('normal');
    run(r, b, 5);
    const lastSeen = mb(b).lastSeenTick ?? -1;
    r.player.pos = v(8, 0, 0);
    run(r, b, 40, mode(true, true));
    const e = logged(r, 'BotStateChanged').filter((x) => x.type === 'BotStateChanged' && x.to === 'Investigate');
    expect(e.length).toBe(1);
    expect(e[0]?.tick).toBe(lastSeen + BOT_CONFIG.lossGraceTicks + 1);
    expect(mb(b).state).toBe('Investigate');
    expect(mb(b).investigateTarget).toEqual(v(-8, 0, 0));
    expect(debugCounters(b).gateRejects).toBe(0);
  });
});

describe('aim error and the draw ledger (BR-BA-34, BR-BA-35, BR-BA-62)', () => {
  it('T-BA-46 and T-BA-102 24 aim draws on exactly the ticks with a held trigger, none on other ticks', () => {
    const rng = counting(8);
    const r = makeRig();
    r.player.pos = v(-8, 0, 0);
    const b = createBot({ id: 'b', spawn: { pos: v(-16, 0, 0), facing: v(1, 0, 0) }, difficulty: 'easy', rng });
    run(r, b, 200);
    const shots = shotTicks(r).length;
    expect(shots).toBeGreaterThan(3);
    // Two Gaussian calls (24 draws) per shot, 32 spread draws per shot, nothing else on this path.
    expect(rng.calls.nextGaussian).toBe(2 * shots);
    expect(rng.calls.next).toBe(32 * shots);
    expect(rng.calls.nextInt).toBeLessThanOrEqual(1);
  });

  it('T-BAN-2 nextGaussian calls equal two per drained shot for 3 difficulties x 10 seeds, with shots greater than 0', () => {
    let cells = 0;
    for (const id of ['easy', 'normal', 'hard'] as const) {
      for (let seed = 1; seed <= 10; seed++) {
        const rng = counting(seed);
        const r = makeRig();
        r.player.pos = v(-8, 0, 0);
        const b = createBot({ id: 'b', spawn: { pos: v(-16, 0, 0), facing: v(1, 0, 0) }, difficulty: id, rng });
        run(r, b, 200);
        const shots = shotTicks(r).length;
        expect(shots, id + ' seed ' + seed).toBeGreaterThan(0);
        expect(rng.calls.nextGaussian, id + ' seed ' + seed).toBe(2 * shots);
        cells += 1;
      }
    }
    expect(cells).toBe(30);
  });

  it('T-BA-47 the aim error is larger on Easy than on Hard (standard deviation of the angle)', () => {
    const spread = (id: DifficultyId): number => {
      const { r, b } = duel(id, 5);
      const angles: number[] = [];
      let counted = 0;
      for (let i = 0; i < 4000 && angles.length < 120; i++) {
        step(r, b, mode(true, true));
        const fired = logged(r, 'ShotFired');
        for (; counted < fired.length; counted++) {
          const e = fired[counted];
          if (e !== undefined && e.type === 'ShotFired') angles.push(Math.atan2(e.dir.z, e.dir.x));
        }
        if (mb(b).weapon.magazine === 0) mb(b).weapon = { ...mb(b).weapon, magazine: 30 };
      }
      const mean = angles.reduce((a, c) => a + c, 0) / angles.length;
      return Math.sqrt(angles.reduce((a, c) => a + (c - mean) ** 2, 0) / angles.length);
    };
    expect(spread('easy')).toBeGreaterThan(spread('hard'));
  });

  it('perturbAim keeps a unit vector, stays within the analytic bound and falls back to the axis', () => {
    const { b } = duel('easy', 2);
    const axis = { x: 0, y: 0, z: 1 };
    let worst = 0;
    for (let i = 0; i < 2000; i++) {
      const d = perturbAim(mb(b), axis);
      expect(Math.abs(Math.hypot(d.x, d.y, d.z) - 1)).toBeLessThan(1e-9);
      worst = Math.max(worst, (Math.acos(Math.min(1, d.z)) * 180) / Math.PI);
    }
    expect(worst).toBeLessThan(41.7);
    expect(worst).toBeGreaterThan(1);
    // A vertical axis uses the x axis as the reference, so the basis is defined.
    const up = perturbAim(mb(b), { x: 0, y: 1, z: 0 });
    expect(Math.abs(Math.hypot(up.x, up.y, up.z) - 1)).toBeLessThan(1e-9);
    // Gaussian draws that are not numbers give zero error: the base aim comes back.
    const dead = spawn('d', 0, 0, 'easy', 1);
    mb(dead).rng = { next: () => 0, nextInt: () => 0, nextGaussian: () => NaN, fork: () => mb(dead).rng };
    expect(perturbAim(mb(dead), axis)).toEqual(axis);
  });

  it('T-BA-45 the aim point is the position trackingLagTicks ago, raised to half the height', () => {
    const b = spawn('b', 0, 0, 'normal');
    const m = mb(b);
    const target = readTarget({ id: 'p', alive: true, pos: v(30, 0, 0), height: 2, radius: 0.35 });
    prefillHistory(m, v(0, 0, 0));
    for (let i = 1; i <= 20; i++) recordHistory(m, v(i, 0, 0));
    // normal lag is 12 ticks: the entry 12 back from the newest (20) is 8
    expect(laggedAimPoint(m, target)).toEqual(v(8, 1, 0));
    m.history = [];
    expect(laggedAimPoint(m, target)).toEqual(v(30, 1, 0));
    prefillHistory(m, v(5, 0, 5));
    expect(laggedAimPoint(m, target)).toEqual(v(5, 1, 5));
    for (let i = 0; i < 100; i++) recordHistory(m, v(i, 0, 0));
    expect(m.history.length).toBe(BOT_CONFIG.historySize);
  });
});

describe('burst control (BR-BA-33, D-BA-14)', () => {
  it('T-BA-49 after burstShots shots the trigger is released for burstPauseTicks after the last shot', () => {
    const { r, b } = duel('normal');
    run(r, b, 200);
    const ticks = shotTicks(r);
    expect(ticks.slice(0, 5).map((t, i, all) => (i === 0 ? 0 : t - (all[i - 1] ?? 0)))).toEqual([0, 6, 6, 6, 6]);
    expect(ticks[5]).toBe((ticks[4] ?? 0) + DIFFICULTY_TICKS.normal.burstPauseTicks);
    expect(ticks[6]).toBe((ticks[5] ?? 0) + 6);
  });

  it('recordBurst counts shots, starts the pause at the burst length and resets the counter', () => {
    const b = spawn('b', 0, 0, 'easy');
    const m = mb(b);
    recordBurst(m, 10, 0);
    expect(m.burstCount).toBe(0);
    recordBurst(m, 10, 1);
    recordBurst(m, 16, 1);
    expect(m.pauseUntilTick).toBe(0);
    recordBurst(m, 22, 1);
    expect(m.burstCount).toBe(0);
    expect(m.pauseUntilTick).toBe(22 + DIFFICULTY_TICKS.easy.burstPauseTicks);
  });
});

describe('reload, events and the outbox (BR-BA-36, BR-BA-58 to BR-BA-61, T-BA-81 to T-BA-89)', () => {
  it('T-BA-81 and T-BA-82 an empty magazine reloads in Engage, emits reload-start and reload-end once each, then shoots again', () => {
    const { r, b } = duel('hard');
    run(r, b, 1200);
    const weaponEvents = logged(r, 'WeaponEvent').map((e) => (e.type === 'WeaponEvent' ? e.kind : ''));
    expect(weaponEvents.slice(0, 2)).toEqual(['reload-start', 'reload-end']);
    const shots = shotTicks(r);
    expect(shots.slice(0, 30).length).toBe(30);
    // After 30 shots the reserve funds exactly three more magazines in all: 120 rounds.
    expect(shots.length).toBeLessThanOrEqual(120);
    const startTick = logged(r, 'WeaponEvent')[0]?.tick ?? 0;
    const endTick = logged(r, 'WeaponEvent')[1]?.tick ?? 0;
    expect(endTick - startTick).toBe(132);
    // A shot on the very tick on which the reload completes: the mirror lets the bot fire at once.
    expect(shots.includes(endTick)).toBe(true);
    expect(weaponEvents.includes('empty')).toBe(false);
  });

  it('T-BA-84 a bot never fires more than 120 rounds in a round (30 loaded and 90 in reserve)', () => {
    const { r, b } = duel('hard');
    run(r, b, 6000);
    expect(shotTicks(r).length).toBe(120);
    expect(mb(b).weapon.magazine + mb(b).weapon.reserve).toBe(0);
    expect(logged(r, 'WeaponEvent').filter((e) => e.type === 'WeaponEvent' && e.kind === 'empty').length).toBe(0);
  });

  it('T-BA-87 events come in the order state change, weapon events, shot; all are valid and carry the tick', () => {
    const { r, b } = duel('normal');
    run(r, b, 400);
    expect(r.log.all.length).toBeGreaterThan(5);
    for (const e of r.log.all) {
      expect(isSimEvent(e)).toBe(true);
      expect(Object.isFrozen(e)).toBe(true);
    }
    const order: number[] = [];
    for (const e of r.log.all) {
      order.push(e.type === 'BotStateChanged' ? 0 : e.type === 'WeaponEvent' ? 1 : e.type === 'ShotFired' ? 2 : 3);
    }
    expect(order.includes(3)).toBe(false);
    for (let i = 1; i < r.log.all.length; i++) {
      const prev = r.log.all[i - 1];
      const cur = r.log.all[i];
      if (prev !== undefined && cur !== undefined && prev.tick === cur.tick) {
        expect(order[i] ?? 0).toBeGreaterThanOrEqual(order[i - 1] ?? 0);
      }
    }
    const first = r.log.all[0];
    expect(first?.type).toBe('BotStateChanged');
    expect(first).toMatchObject({ botId: 'b', from: 'Patrol', to: 'Engage', tick: 0 });
  });

  it('T-BA-58 and T-BA-89 each ShotFired matches one drained ShotRequest, in firing order, with ids from nextShotId', () => {
    const { r, b } = duel('normal');
    run(r, b, 150);
    const fired = logged(r, 'ShotFired');
    const drained = drainShots(b);
    expect(drained.length).toBe(fired.length);
    expect(drained.length).toBeGreaterThan(4);
    drained.forEach((s, i) => {
      const e = fired[i];
      expect(e?.type === 'ShotFired' && e.shotId === s.shotId && e.weaponId === 'assault-rifle').toBe(true);
      expect(s.shotId).toBe(i);
      expect(e?.type === 'ShotFired' ? e.shooterId : '').toBe('b');
    });
    expect(drainShots(b)).toEqual([]);
  });

  it('T-BA-85 and T-BA-86 a bot killed before its step reports Dead once, never moves or fires again, keeps queued shots', () => {
    const { r, b } = duel('normal');
    run(r, b, 45);
    const queued = mb(b).shots.length;
    expect(queued).toBeGreaterThan(0);
    b.applyDamage(500, 0);
    const pos = mb(b).pos;
    run(r, b, 30);
    expect(mb(b).state).toBe('Dead');
    expect(logged(r, 'BotStateChanged').filter((e) => e.type === 'BotStateChanged' && e.to === 'Dead').length).toBe(1);
    expect(mb(b).pos).toBe(pos);
    const shotsAfter = shotTicks(r).filter((t) => t >= 45);
    expect(shotsAfter.length).toBeLessThanOrEqual(queued);
    expect(drainShots(b).length).toBe(queued);
    run(r, b, 100);
    expect(drainShots(b).length).toBe(0);
    expect(botView(b)).toMatchObject({ state: 'Dead', alive: false, health: 0 });
  });
});

describe('determinism and information flow (BR-BA-62, BR-BA-63, SEC-BA-06)', () => {
  const trace = (id: DifficultyId, seed: number, hidden: Vec3): string => {
    const r = makeRig();
    r.player.pos = hidden;
    const b = spawn('b', -16, 0, id, seed);
    for (let i = 0; i < 900; i++) step(r, b, mode(i % 6 === 0, i % 30 === 0));
    return JSON.stringify({ log: r.log.all, view: botView(b), counters: debugCounters(b), draws: mb(b).rng.next() });
  };

  it('T-BA-88 and T-BA-95 the same seed and inputs give a deep-equal log, and a different seed differs', () => {
    const a = trace('normal', 4, v(-8, 0, 0));
    expect(trace('normal', 4, v(-8, 0, 0))).toBe(a);
    expect(trace('normal', 5, v(-8, 0, 0))).not.toBe(a);
  });

  it('T-BA-137 a silent player out of reach changes nothing: positions beyond sight give identical runs', () => {
    expect(trace('hard', 7, v(59, 0, 59))).toBe(trace('hard', 7, v(-59, 0, 59)));
  });
  // T-BAN-3 (SEC-BAN-06, AM-DSN-BA-6a). Engage starts in plain view; at tick 60 the player moves to
  // one of two places that are more than 50 m from every bot position, so no sighting is possible.
  // The facing of the bot during the grace must not tell the two apart.
  const vanish = (id: DifficultyId, seed: number, to: Vec3): { facing: string[]; shots: number; engaged: boolean; sightings: number } => {
    const r = makeRig();
    r.player.pos = v(-8, 0, 0);
    const b = spawn('b', -16, 0, id, seed);
    const facing: string[] = [];
    let engaged = false;
    let sightings = 0;
    let shotsAtVanish = 0;
    for (let t = 0; t < 100; t++) {
      if (t === 60) {
        engaged = mb(b).state === 'Engage';
        shotsAtVanish = shotTicks(r).length;
        r.player.pos = to;
      }
      const before = mb(b).lastSeenTick;
      step(r, b, mode(t % 6 === 0, t % 30 === 0));
      if (t >= 60 && mb(b).lastSeenTick !== before) sightings += 1;
      if (t >= 60) facing.push(JSON.stringify(mb(b).facing));
    }
    return { facing, shots: shotTicks(r).length - shotsAtVanish, engaged, sightings };
  };

  it('T-BAN-3 the facing during the loss grace is the same for two hidden positions (30 runs) and a visible position differs', () => {
    let runs = 0;
    let engagedRuns = 0;
    for (const id of ['easy', 'normal', 'hard'] as const) {
      for (let seed = 1; seed <= 10; seed++) {
        const a = vanish(id, seed, v(58, 0, 58));
        const b = vanish(id, seed, v(-58, 0, 58));
        runs += 1;
        if (a.engaged && b.engaged) engagedRuns += 1;
        expect(a.facing, id + ' seed ' + seed).toEqual(b.facing);
        expect(a.shots + b.shots).toBe(0);
        expect(a.sightings + b.sightings).toBe(0);
      }
    }
    expect(runs).toBe(30);
    expect(engagedRuns).toBe(30);
    // Control: two positions that the bot can see give different facing, so the comparison can fail.
    const c = vanish('hard', 3, v(-8, 0, 6));
    const d = vanish('hard', 3, v(-8, 0, -6));
    expect(c.sightings + d.sightings).toBeGreaterThan(0);
    expect(c.facing).not.toEqual(d.facing);
  });
});

// T-BAN-8 (req-difficulty-parameters AC2): 100 seeded engagements per difficulty against a
// stationary player, every drained shot resolved through the real resolveShot. The order is pinned,
// not the values; the reaction ticks are the committed table.
describe('difficulty ordering through the real shot resolution (T-BAN-8)', () => {
  function playerTarget(pos: Vec3): DamageTarget {
    return {
      id: 'player', kind: 'player', health: 100, armor: 0, alive: true,
      volumes: () => ({ body: { pos, radius: 0.35, height: 1.8 }, head: null }),
      applyDamage: () => undefined,
    };
  }

  function engagements(id: DifficultyId): { meanFirst: number; hitRate: number; withShot: number; shots: number } {
    let firstSum = 0;
    let withShot = 0;
    let shots = 0;
    let hits = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const r = makeRig();
      r.player.pos = v(-8, 0, 0);
      const target = playerTarget(r.player.pos);
      const b = spawn('bot-01', -16, 0, id, seed);
      let entry = -1;
      let first = -1;
      for (let t = 0; t < 200; t++) {
        step(r, b);
        if (entry < 0 && mb(b).state === 'Engage') entry = t;
        for (const shot of drainShots(b)) {
          if (first < 0) first = t;
          shots += 1;
          const res = resolveShot(r.world, [target], shot, { id: 'bot-01', kind: 'bot' });
          if (res.kind === 'target') hits += 1;
        }
      }
      expect(entry).toBeGreaterThanOrEqual(0);
      if (first >= 0) {
        withShot += 1;
        firstSum += first - entry;
      }
    }
    return { meanFirst: firstSum / Math.max(1, withShot), hitRate: hits / Math.max(1, shots), withShot, shots };
  }

  it('first shot comes at the reaction ticks and hit rate is strictly ordered Easy < Normal < Hard', () => {
    const easy = engagements('easy');
    const normal = engagements('normal');
    const hard = engagements('hard');
    for (const e of [easy, normal, hard]) {
      expect(e.withShot).toBe(100);
      expect(e.shots).toBeGreaterThan(0);
    }
    expect(easy.meanFirst).toBe(DIFFICULTY_TICKS.easy.reactionTicks);
    expect(normal.meanFirst).toBe(DIFFICULTY_TICKS.normal.reactionTicks);
    expect(hard.meanFirst).toBe(DIFFICULTY_TICKS.hard.reactionTicks);
    expect(easy.meanFirst).toBeGreaterThan(normal.meanFirst);
    expect(normal.meanFirst).toBeGreaterThan(hard.meanFirst);
    expect(easy.hitRate).toBeLessThan(normal.hitRate);
    expect(normal.hitRate).toBeLessThan(hard.hitRate);
  }, 30000);
});
