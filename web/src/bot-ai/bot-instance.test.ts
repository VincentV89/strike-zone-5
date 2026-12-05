// Tests of bot-instance.ts (T-BA-5 to T-BA-7, T-BA-93, T-BA-112, T-BA-114, T-BA-115, T-BA-130,
// T-BA-146, T-BA-162, ST-BA-18 as a run-time check): creation gates, the DamageTarget port,
// volumes through the real resolveShot, the outbox, views and counters.

import { describe, expect, it } from 'vitest';
import { EventLog, InvariantError, createRng } from '../sim-core/index';
import type { Aabb, Vec3 } from '../sim-core/index';
import { createCollisionWorld } from '../world-collision/index';
import { DamageLedger, applyShot, resolveShot } from '../combat/index';
import type { DamageTarget } from '../combat/index';
import { createWeapon } from '../weapons/index';
import type { ShotRequest } from '../weapons/index';
import { BotImpl, botView, brain, createBot, debugCounters, drainShots } from './bot-instance';
import type { BotInit } from './bot-types';

const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: { x: a, y: b, z: c },
  max: { x: d, y: e, z: f },
});
const world = createCollisionWorld([box(-30, -1, -30, 30, 0, 30)], box(-30, -1, -30, 30, 10, 30));

function init(over: Partial<Record<keyof BotInit, unknown>> = {}): BotInit {
  const base = {
    id: 'bot-1',
    spawn: { pos: { x: 1, y: 0, z: 2 }, facing: { x: 0, y: 0, z: 1 } },
    difficulty: 'normal',
    rng: createRng(5),
  };
  return { ...base, ...over } as BotInit;
}

function message(run: () => unknown): string {
  try {
    run();
  } catch (e) {
    expect(e).toBeInstanceOf(InvariantError);
    return (e as Error).message;
  }
  return 'no throw';
}

// The pinned field list of the brain (security-design section 9.3).
const FIELDS = [
  'id', 'kind', 'difficulty', 'params', 'ticks', 'health', 'armor', 'alive', 'pos', 'grounded', 'facing',
  'state', 'phase', 'stateSinceTick', 'lastSeenTick', 'lastKnownPos', 'contactTick',
  'destination', 'route', 'routeIndex', 'pathFailures', 'tracked', 'anchorPos', 'anchorTick', 'stuckLevel',
  'dwellUntilTick', 'crowdTicks', 'ignoredNoisePos', 'ignoredNoiseUntil',
  'investigateTarget', 'searchUntilTick', 'searchTurn',
  'nextRepositionTick', 'burstCount', 'pauseUntilTick', 'history',
  'coverRollLockoutUntil', 'coverNode', 'coverArrived', 'exposureSample', 'exposureSampled',
  'exposedTicks', 'safeTicks', 'coverRepositions',
  'flankGoal', 'flankStartTick', 'lastFlankNodes', 'retreatUsed', 'retreatStartTick', 'unseenTicks',
  'damagedSinceStep', 'weapon', 'shots', 'rng', 'lastTick', 'stepping', 'probed',
  'planCount', 'pathQueries', 'rayCount', 'hiddenSearches', 'flankSearches', 'gateRejects',
];

describe('createBot (BR-BA-05, BR-BA-07, GT-BA-1)', () => {
  it('T-BA-5 makes a bot in Patrol with a full rifle, health 100, no armor, at the spawn', () => {
    const bot = createBot(init());
    const b = brain(bot);
    expect(b).not.toBeNull();
    if (b === null) return;
    expect(bot.id).toBe('bot-1');
    expect(bot.kind).toBe('bot');
    expect(bot.difficulty).toBe('normal');
    expect(bot.health).toBe(100);
    expect(bot.armor).toBe(0);
    expect(bot.alive).toBe(true);
    expect(b.state).toBe('Patrol');
    expect(b.pos).toEqual({ x: 1, y: 0, z: 2 });
    expect(b.facing).toEqual({ x: 0, y: 0, z: 1 });
    expect(b.weapon.magazine).toBe(30);
    expect(b.weapon.reserve).toBe(90);
    expect(b.weapon.spec.id).toBe('assault-rifle');
    expect(b.lastTick).toBe(-1);
    expect(b.stepping).toBe(false);
    expect(botView(bot).state).toBe('Patrol');
  });

  it('T-BA-130 and T-BA-162 throws exactly five literal messages, in the stated order, without echoing the input', () => {
    expect(message(() => createBot(null as never))).toBe('createBot: init is not an object');
    expect(message(() => createBot(init({ id: '' })))).toBe('createBot: id is not a usable id');
    expect(message(() => createBot(init({ id: 'x'.repeat(65) })))).toBe('createBot: id is not a usable id');
    expect(message(() => createBot(init({ id: 7 })))).toBe('createBot: id is not a usable id');
    expect(message(() => createBot(init({ difficulty: 'nightmare' })))).toBe('createBot: unknown difficulty');
    expect(message(() => createBot(init({ difficulty: 'constructor' })))).toBe('createBot: unknown difficulty');
    expect(message(() => createBot(init({ spawn: { pos: { x: NaN, y: 0, z: 0 } } })))).toBe(
      'createBot: spawn position is not a bounded finite point',
    );
    expect(message(() => createBot(init({ spawn: { pos: { x: 60_000, y: 0, z: 0 } } })))).toBe(
      'createBot: spawn position is not a bounded finite point',
    );
    expect(message(() => createBot(init({ spawn: undefined })))).toBe('createBot: spawn position is not a bounded finite point');
    expect(message(() => createBot(init({ rng: { next: () => 0 } })))).toBe('createBot: rng is not an Rng');
    expect(message(() => createBot(init({ rng: undefined })))).toBe('createBot: rng is not an Rng');
    // Order: a bad id is reported before a bad difficulty.
    expect(message(() => createBot(init({ id: '', difficulty: 'x' })))).toBe('createBot: id is not a usable id');
  });

  it('T-BA-93 normalises the facing: horizontal part, default (0,0,1), never a throw', () => {
    const f = (facing: unknown): Vec3 => {
      const b = brain(createBot(init({ spawn: { pos: { x: 0, y: 0, z: 0 }, facing } })));
      if (b === null) throw new Error('no brain');
      return b.facing;
    };
    expect(f({ x: 3, y: 5, z: 4 })).toEqual({ x: 0.6, y: 0, z: 0.8 });
    expect(f({ x: 0, y: 1, z: 0 })).toEqual({ x: 0, y: 0, z: 1 });
    expect(f({ x: NaN, y: 0, z: 0 })).toEqual({ x: 0, y: 0, z: 1 });
    expect(f(undefined)).toEqual({ x: 0, y: 0, z: 1 });
    expect(f({ x: 1e-9, y: 0, z: 0 })).toEqual({ x: 0, y: 0, z: 1 });
  });

  it('reads each init field once (a getter that counts reads)', () => {
    const reads: Record<string, number> = {};
    const counted = (name: string, value: unknown) => ({
      get [name](): unknown {
        reads[name] = (reads[name] ?? 0) + 1;
        return value;
      },
    });
    const source = Object.assign({}, counted('id', 'b'), counted('spawn', init().spawn), counted('difficulty', 'easy'), counted('rng', createRng(1)));
    createBot(source as unknown as BotInit);
    expect(reads).toEqual({ id: 1, spawn: 1, difficulty: 1, rng: 1 });
  });

  it('ST-BA-18 (run time) the instance has exactly the pinned own data fields and no accessor', () => {
    const bot = createBot(init());
    expect(bot).toBeInstanceOf(BotImpl);
    expect(Object.keys(bot).sort()).toEqual([...FIELDS].sort());
    for (const key of Object.keys(bot)) {
      const d = Object.getOwnPropertyDescriptor(bot, key);
      expect(d !== undefined && d.get === undefined && d.set === undefined, key).toBe(true);
    }
    expect(Object.prototype.hasOwnProperty.call(bot, 'volumes')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(bot, 'applyDamage')).toBe(false);
  });

  it('T-BA-83 bots share no mutable state: damaging or stepping one never changes another', () => {
    const a = createBot(init({ id: 'a' }));
    const b = createBot(init({ id: 'b', rng: createRng(9) }));
    a.applyDamage(30, 0);
    expect(b.health).toBe(100);
    expect(brain(a)?.weapon).not.toBe(brain(b)?.weapon);
    expect(brain(a)?.history).not.toBe(brain(b)?.history);
  });
});

describe('the DamageTarget port (BR-BA-09, BR-BA-10, BR-BA-57)', () => {
  it('T-BA-7 applyDamage lowers health, ignores armorLost, clamps at 0, sets alive and the flag', () => {
    const bot = createBot(init());
    bot.applyDamage(22, 99);
    expect(bot.health).toBe(78);
    expect(bot.armor).toBe(0);
    expect(brain(bot)?.damagedSinceStep).toBe(true);
    bot.applyDamage(500, 0);
    expect(bot.health).toBe(0);
    expect(bot.alive).toBe(false);
    bot.applyDamage(10, 0);
    expect(bot.health).toBe(0);
    expect(bot.alive).toBe(false);
  });

  it('treats a non-finite or negative healthLost as 0 and never throws', () => {
    const bot = createBot(init());
    for (const bad of [NaN, Infinity, -Infinity, -5, 0, '5' as never, null as never, undefined as never]) {
      bot.applyDamage(bad, 0);
    }
    expect(bot.health).toBe(100);
    expect(brain(bot)?.damagedSinceStep).toBe(false);
  });

  it('T-BA-114 combat reads id, kind, health, armor and alive by plain access and hits the bot (positive count)', () => {
    const bot = createBot(init({ spawn: { pos: { x: 0, y: 0, z: 0 }, facing: { x: 0, y: 0, z: 1 } } }));
    const targets: DamageTarget[] = [bot];
    const origin = { x: 0, y: 1.0, z: 10 };
    const request: ShotRequest = {
      shotId: 0, weaponId: 'assault-rifle', origin, dir: { x: 0, y: 0, z: -1 }, bodyDamage: 22, noiseRadius: 35, spreadDeg: 0,
    };
    const resolution = resolveShot(world, targets, request, { id: 'player', kind: 'player' });
    expect(resolution.kind).toBe('target');
    if (resolution.kind !== 'target') return;
    expect(resolution.targetId).toBe('bot-1');
    const ledger = new DamageLedger();
    const log = new EventLog({ retainAll: true });
    applyShot(resolution, targets, ledger, log, 1);
    expect(bot.health).toBe(78);
    // A second shot id lowers health again; the same shot id is applied once (the ledger).
    applyShot({ ...resolution, shotId: 1 }, targets, ledger, log, 2);
    applyShot({ ...resolution, shotId: 1 }, targets, ledger, log, 2);
    expect(bot.health).toBe(56);
    expect(log.all.filter((e) => e.type === 'ShotHit').length).toBe(2);
  });

  it('T-BA-6 and T-BA-112 volumes: a fresh frozen pair; the head is hit above 1.33 m, the body below', () => {
    const bot = createBot(init({ spawn: { pos: { x: 0, y: 0, z: 0 }, facing: { x: 0, y: 0, z: 1 } } }));
    const v1 = bot.volumes();
    const v2 = bot.volumes();
    expect(v1).not.toBe(v2);
    expect(v1).toEqual(v2);
    expect(Object.isFrozen(v1)).toBe(true);
    expect(Object.isFrozen(v1.body)).toBe(true);
    expect(v1.body).toEqual({ pos: { x: 0, y: 0, z: 0 }, radius: 0.35, height: 1.8 });
    expect(v1.head).toEqual({ center: { x: 0, y: 1.55, z: 0 }, radius: 0.22 });
    const shoot = (y: number, x = 0): { kind: string; zone?: string } => {
      const req: ShotRequest = {
        shotId: 0, weaponId: 'assault-rifle', origin: { x, y, z: 10 }, dir: { x: 0, y: 0, z: -1 }, bodyDamage: 22, noiseRadius: 35, spreadDeg: 0,
      };
      const r = resolveShot(world, [bot], req, { id: 'player', kind: 'player' });
      return r.kind === 'target' ? { kind: r.kind, zone: r.zone } : { kind: r.kind };
    };
    expect(shoot(1.55)).toEqual({ kind: 'target', zone: 'head' });
    expect(shoot(1.0)).toEqual({ kind: 'target', zone: 'body' });
    expect(shoot(1.9).kind).not.toBe('target');
    expect(shoot(1.0, 0.6).kind).not.toBe('target');
  });

  it('volumes follow the current feet position', () => {
    const bot = createBot(init());
    const b = brain(bot);
    if (b === null) return;
    b.pos = { x: 5, y: 1, z: -3 };
    expect(bot.volumes().body.pos).toEqual({ x: 5, y: 1, z: -3 });
    expect(bot.volumes().head?.center).toEqual({ x: 5, y: 2.55, z: -3 });
  });
});

describe('outbox, views and counters (BR-BA-59, D-BA-31, D-BA-32)', () => {
  const shot = (id: number): ShotRequest => ({
    shotId: id, weaponId: 'assault-rifle', origin: { x: 0, y: 1, z: 0 }, dir: { x: 0, y: 0, z: 1 }, bodyDamage: 22, noiseRadius: 35, spreadDeg: 0,
  });

  it('T-BA-89 and T-BA-115 drainShots returns the outbox frozen in firing order and empties it; death keeps it', () => {
    const bot = createBot(init());
    const b = brain(bot);
    if (b === null) return;
    b.shots.push(shot(1), shot(2));
    bot.applyDamage(1000, 0);
    const first = drainShots(bot);
    expect(first.map((s) => s.shotId)).toEqual([1, 2]);
    expect(Object.isFrozen(first)).toBe(true);
    expect(drainShots(bot)).toEqual([]);
    expect(drainShots({} as never)).toEqual([]);
  });

  it('botView is a fresh frozen snapshot with no counters and no brain fields', () => {
    const bot = createBot(init());
    const v = botView(bot);
    expect(Object.keys(v).sort()).toEqual(['alive', 'facing', 'health', 'id', 'pos', 'state']);
    expect(Object.isFrozen(v)).toBe(true);
    expect(Object.isFrozen(v.pos)).toBe(true);
    expect(botView(bot)).not.toBe(v);
    const b = brain(bot);
    if (b === null) return;
    b.pos = { x: 9, y: 0, z: 9 };
    expect(v.pos).toEqual({ x: 1, y: 0, z: 2 });
  });

  it('botView and debugCounters tolerate an object that is not a bot of this unit', () => {
    const foreign = { id: 'f', kind: 'bot', health: 10, armor: 0, alive: false, volumes: () => ({}), applyDamage: () => undefined };
    expect(botView(foreign as never)).toMatchObject({ id: 'f', state: 'Dead', alive: false });
    expect(botView({ ...foreign, alive: true } as never).state).toBe('Patrol');
    expect(debugCounters(foreign as never)).toEqual({ planCount: 0, pathQueries: 0, rayCount: 0, hiddenSearches: 0, flankSearches: 0, gateRejects: 0 });
    expect(brain(foreign as never)).toBeNull();
  });

  it('debugCounters reads the six test counters as a frozen copy', () => {
    const bot = createBot(init());
    const b = brain(bot);
    if (b === null) return;
    b.planCount = 1;
    b.pathQueries = 2;
    b.rayCount = 3;
    b.hiddenSearches = 4;
    b.flankSearches = 6;
    b.gateRejects = 5;
    const c = debugCounters(bot);
    expect(c).toEqual({ planCount: 1, pathQueries: 2, rayCount: 3, hiddenSearches: 4, flankSearches: 6, gateRejects: 5 });
    expect(Object.isFrozen(c)).toBe(true);
  });

  it('uses a private rifle: createWeapon gives an independent state per bot', () => {
    const a = brain(createBot(init({ id: 'a' })));
    const b = brain(createBot(init({ id: 'b' })));
    expect(a?.weapon).toEqual(createWeapon('assault-rifle'));
    expect(a?.weapon).not.toBe(b?.weapon);
  });
});
