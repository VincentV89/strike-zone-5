// Tests of perception.ts (T-BA-20 to T-BA-29, T-BA-37, T-BA-91, T-BA-92, T-BA-106, T-BA-137):
// the player view reader, sight, hearing and the pure perceive query.

import { describe, expect, it } from 'vitest';
import { BOT_CONFIG } from './bot-config';
import { NO_TARGET, eyeOf, facingDot, hear, isBoundedPoint, perceive, readTarget, see } from './perception';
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

const WALL = box(-0.5, 0, 10, 0.5, 3, 16);

describe('readTarget (GT-BA-3)', () => {
  it('copies a valid view into a frozen reading', () => {
    const t = readTarget({ id: 'player', alive: true, pos: v(1, 2, 3), height: 1.8, radius: 0.35 });
    expect(t).toEqual({ ok: true, reason: 'ok', id: 'player', pos: v(1, 2, 3), height: 1.8, radius: 0.35 });
    expect(Object.isFrozen(t)).toBe(true);
    expect(Object.isFrozen(t.pos)).toBe(true);
  });

  it('T-BA-91 a malformed view is no target: missing field, NaN, bad id, out of range, throwing getter', () => {
    const good = { id: 'p', alive: true, pos: v(0, 0, 0), height: 1.8, radius: 0.35 };
    const bads: unknown[] = [
      undefined, null, 5, {}, { ...good, id: '' }, { ...good, id: 7 }, { ...good, alive: 'yes' },
      { ...good, pos: v(NaN, 0, 0) }, { ...good, pos: v(60_000, 0, 0) }, { ...good, pos: undefined },
      { ...good, height: 0 }, { ...good, height: 101 }, { ...good, radius: -1 }, { ...good, radius: NaN },
      { ...good, get pos(): Vec3 { throw new Error('boom'); } },
    ];
    for (const bad of bads) expect(readTarget(bad)).toBe(NO_TARGET);
    expect(NO_TARGET.ok).toBe(false);
    expect(NO_TARGET.reason).toBe('no-target');
  });

  it('a readable but dead player is a target-dead reading that keeps its id', () => {
    const t = readTarget({ id: 'p', alive: false, pos: v(0, 0, 0), height: 1.8, radius: 0.35 });
    expect(t.ok).toBe(false);
    expect(t.reason).toBe('target-dead');
    expect(t.id).toBe('p');
  });
});

describe('sight (BR-BA-11 to BR-BA-13, D-BA-8)', () => {
  const view = (b: BotInstance, r: Rig, over: Partial<Player> = {}) => perceive(b, { ...ctxOf(r), player: { ...r.player, ...over } });

  it('T-BA-20 sees a target in range, inside the field of view, with line of sight', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    r.player.pos = v(-8, 0, 0);
    const p = perceive(b, ctxOf(r));
    expect(p.sees).toBe(true);
    expect(p.reason).toBe('seen');
    expect(p.targetPos).toEqual(v(-8, 0, 0));
    expect(Math.abs(p.distance - Math.sqrt(64 + 0.75 * 0.75))).toBeLessThan(1e-12);
  });

  it('T-BA-21 a wall blocks sight even within 5 m', () => {
    const r = makeRig([WALL]);
    const b = spawn('b', -2, 12);
    r.player.pos = v(2.5, 0, 12);
    const p = perceive(b, ctxOf(r));
    expect(p.sees).toBe(false);
    expect(p.reason).toBe('no-line-of-sight');
    expect(p.targetPos).toBeNull();
  });

  it('T-BA-22 a target behind the bot in clear view is not seen (out-of-fov)', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    r.player.pos = v(-24, 0, 0);
    const p = perceive(b, ctxOf(r));
    expect(p.sees).toBe(false);
    expect(p.reason).toBe('out-of-fov');
  });

  it('T-BA-23 the half field of view is 55 degrees, inclusive of the literal cosine', () => {
    const r = makeRig();
    const b = spawn('b', -20, 20);
    const at = (deg: number): Vec3 => v(-20 + 10 * Math.cos((deg * Math.PI) / 180), 0, 20 + 10 * Math.sin((deg * Math.PI) / 180));
    r.player.pos = at(54);
    expect(perceive(b, ctxOf(r)).sees).toBe(true);
    r.player.pos = at(56);
    expect(perceive(b, ctxOf(r)).reason).toBe('out-of-fov');
    r.player.pos = at(-54);
    expect(perceive(b, ctxOf(r)).sees).toBe(true);
    expect(facingDot(v(1, 0, 0), v(0, 0, 0), v(BOT_CONFIG.cosHalfFov, 0, Math.sqrt(1 - BOT_CONFIG.cosHalfFov ** 2)))).toBeGreaterThanOrEqual(BOT_CONFIG.cosHalfFov - 1e-15);
  });

  it('T-BA-24 a target straight above or below counts as inside the field of view', () => {
    const r = makeRig();
    const b = spawn('b', -20, 20);
    r.player.pos = v(-20, 5, 20);
    expect(view(b, r).reason).not.toBe('out-of-fov');
    expect(facingDot(v(1, 0, 0), v(0, 0, 0), v(0, 9, 0))).toBe(1);
  });

  it('T-BA-25 the range is 50 m, inclusive, measured from the eye to the chest', () => {
    const r = makeRig();
    const b = spawn('b', -25, 12);
    // Chest height equal to eye height: a target 3.3 m tall has its chest at 1.65 m.
    r.player.pos = v(25, 0, 12);
    expect(view(b, r, { height: 3.3 }).sees).toBe(true);
    expect(view(b, r, { height: 3.3 }).distance).toBe(50);
    r.player.pos = v(25.01, 0, 12);
    expect(view(b, r, { height: 3.3 }).reason).toBe('out-of-range');
  });

  it('T-BA-26 perceive is pure: nothing changes except the ray counter, no draw, no event', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    r.player.pos = v(-8, 0, 0);
    const before = JSON.stringify({ ...mb(b), rng: null, weapon: null });
    const rngBefore = mb(b).rng.next();
    const probe = spawn('b', -16, 0);
    perceive(probe, ctxOf(r));
    expect(JSON.stringify({ ...mb(probe), rng: null, weapon: null, rayCount: 0 })).toBe(before.replace(/"rayCount":\d+/, '"rayCount":0'));
    expect(mb(probe).rng.next()).toBe(rngBefore);
    expect(r.log.all.length).toBe(0);
    expect(mb(probe).rayCount).toBeGreaterThan(0);
  });

  it('an out-of-range or out-of-fov target costs no ray; a visible one costs one (chest) ray', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    r.player.pos = v(-24, 0, 0);
    perceive(b, ctxOf(r));
    r.player.pos = v(90, 0, 0);
    perceive(b, ctxOf(r));
    expect(mb(b).rayCount).toBe(0);
    r.player.pos = v(-8, 0, 0);
    perceive(b, ctxOf(r));
    expect(mb(b).rayCount).toBe(1);
  });

  it('T-BA-92 a dead, missing or malformed player is not seen and nothing throws', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    r.player.pos = v(-8, 0, 0);
    expect(view(b, r, { alive: false }).reason).toBe('target-dead');
    expect(perceive(b, { ...ctxOf(r), player: undefined as never }).reason).toBe('no-target');
    expect(perceive(b, { ...ctxOf(r), world: undefined as never }).sees).toBe(false);
    expect(perceive({} as never, ctxOf(r)).sees).toBe(false);
    expect(perceive(b, undefined as never).sees).toBe(false);
  });

  it('see() on a bot computes the same answer as perceive and counts at most two rays', () => {
    const r = makeRig([WALL]);
    const b = spawn('b', -2, 12);
    const t = readTarget({ ...r.player, pos: v(2.5, 0, 12) });
    expect(see(mb(b), t, r.world).sees).toBe(false);
    expect(mb(b).rayCount).toBe(2);
  });

  it('eyeOf adds the project eye height of 1.65 m and isBoundedPoint gates the half limit', () => {
    expect(eyeOf(v(1, 2, 3))).toEqual(v(1, 3.65, 3));
    expect(isBoundedPoint(v(50_000, 0, -50_000))).toBe(true);
    expect(isBoundedPoint(v(50_001, 0, 0))).toBe(false);
    expect(isBoundedPoint(v(NaN, 0, 0))).toBe(false);
    expect(isBoundedPoint(undefined)).toBe(false);
  });
});

describe('hearing (BR-BA-14, BR-BA-15, D-BA-7)', () => {
  const heardBy = (b: BotInstance, noises: unknown): ReturnType<typeof hear> => hear(mb(b), noises, 'player');

  it('T-BA-27 hears a player noise within min(radius, 35) of the eye, through walls', () => {
    const b = spawn('b', -16, 0);
    const h = heardBy(b, [noiseAt(4, 0)]);
    expect(h).not.toBeNull();
    expect(h?.pos).toEqual(v(4, 0, 0));
    expect(h?.distance).toBeGreaterThan(19);
    expect(h?.distance).toBeLessThan(21);
  });

  it('T-BA-28 a noise at 40 m is not heard, and a small radius limits the reach', () => {
    const b = spawn('b', -16, 0);
    expect(heardBy(b, [noiseAt(24, 0)])).toBeNull();
    expect(heardBy(b, [noiseAt(-6, 0, 5)])).toBeNull();
    expect(heardBy(b, [noiseAt(-12, 0, 5)])).not.toBeNull();
  });

  it('the reach is inclusive at exactly 35 m of 3-D distance', () => {
    const b = spawn('b', 0, 0);
    // eye at y 1.65: a noise point 35 m away in 3-D, 3-4-5 style
    const dy = 1.65;
    const dx = Math.sqrt(35 * 35 - dy * dy);
    const noise: NoiseEvent = { type: 'NoiseEmitted', tick: 0, sourceId: 'player', pos: v(dx, 0, 0), radius: 100 };
    expect(heardBy(b, [noise])).not.toBeNull();
    expect(heardBy(b, [{ ...noise, pos: v(dx + 0.001, 0, 0) }])).toBeNull();
  });

  it('T-BA-29 ignores noises of other sources (bots included) and wins by distance, ties by index', () => {
    const b = spawn('b', 0, 0);
    expect(heardBy(b, [noiseAt(5, 0, 35, 0, 'bot-9')])).toBeNull();
    const near = noiseAt(3, 0);
    const far = noiseAt(10, 0);
    expect(heardBy(b, [far, near])?.pos).toEqual(v(3, 0, 0));
    const tieA = noiseAt(3, 0);
    const tieB = noiseAt(-3, 0);
    expect(heardBy(b, [tieA, tieB])?.pos).toEqual(v(3, 0, 0));
    expect(heardBy(b, [tieB, tieA])?.pos).toEqual(v(-3, 0, 0));
  });

  it('T-BA-92 malformed entries of the player are skipped and counted; at most 64 entries are read', () => {
    const b = spawn('b', 0, 0);
    const bad = [{ type: 'NoiseEmitted', sourceId: 'player', pos: v(NaN, 0, 0), radius: 5 }, { type: 'NoiseEmitted', sourceId: 'player', pos: v(1, 0, 0), radius: -1 }];
    expect(heardBy(b, [...bad, noiseAt(2, 0)])?.pos).toEqual(v(2, 0, 0));
    expect(mb(b).gateRejects).toBe(2);
    const many: unknown[] = [];
    for (let i = 0; i < 64; i++) many.push({ type: 'Other' });
    many.push(noiseAt(2, 0));
    expect(heardBy(b, many)).toBeNull();
    expect(heardBy(b, undefined)).toBeNull();
    expect(heardBy(b, 'not a list')).toBeNull();
    expect(heardBy(b, { length: 1, 0: noiseAt(2, 0) })).toBeNull();
  });

  it('perceive reports the heard noise next to the sight result', () => {
    const r = makeRig();
    const b = spawn('b', -16, 0);
    r.noises.push(noiseAt(-10, 0));
    r.player.pos = v(90, 0, 0);
    const p = perceive(b, ctxOf(r));
    expect(p.sees).toBe(false);
    expect(p.heard?.pos).toEqual(v(-10, 0, 0));
  });
});
