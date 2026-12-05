// Shot resolution (T-WC-60 to T-WC-68, T-WC-72, T-WC-102, T-WC-103, T-WC-108, T-WC-116, T-WC-119,
// T-WC-120, T-WC-124; rules BR-WC-60 to BR-WC-66, BR-WC-77; decisions SDD-WC-8 to SDD-WC-10).
//
// Fixtures stand in for player and bot-ai. Their sizes are test data, not product constants.

import { describe, expect, it } from 'vitest';
import type { Aabb, Vec3 } from '../sim-core/index';
import type { ShotRequest } from '../weapons/index';
import { createCollisionWorld, raycast } from '../world-collision/index';
import type { CollisionWorld } from '../world-collision/index';
import type { DamageTarget, HitVolumes, ShooterKind, ShooterRef } from './damage-target';
import { resolveShot } from './resolve';
import { rayVsCylinder } from './volumes';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const box = (a: number, b: number, c: number, d: number, e: number, f: number): Aabb => ({
  min: v(a, b, c),
  max: v(d, e, f),
});
const BOUNDS = box(-30, -1, -30, 30, 10, 30);
const FLOOR = box(-30, -1, -30, 30, 0, 30);
const PLAYER: ShooterRef = { id: 'player', kind: 'player' };
const BOT: ShooterRef = { id: 'bot-1', kind: 'bot' };

function worldOf(...solids: Aabb[]): CollisionWorld {
  return createCollisionWorld([FLOOR, ...solids], BOUNDS);
}

class Dummy implements DamageTarget {
  id: string;
  kind: ShooterKind;
  health = 100;
  armor = 0;
  alive = true;
  pos: Vec3;
  hasHead: boolean;
  applied: Array<readonly [number, number]> = [];
  constructor(id: string, kind: ShooterKind, pos: Vec3, hasHead = true) {
    this.id = id;
    this.kind = kind;
    this.pos = pos;
    this.hasHead = hasHead;
  }
  volumes(): HitVolumes {
    return {
      body: { pos: this.pos, radius: 0.5, height: 2 },
      head: this.hasHead ? { center: v(this.pos.x, this.pos.y + 1.7, this.pos.z), radius: 0.25 } : null,
    };
  }
  applyDamage(healthLost: number, armorLost: number): void {
    this.applied.push([healthLost, armorLost]);
    this.health = Math.max(0, this.health - healthLost);
    this.armor = Math.max(0, this.armor - armorLost);
    if (this.health <= 0) this.alive = false;
  }
}

const bot = (id: string, z: number, x = 0): Dummy => new Dummy(id, 'bot', v(x, 0, z));
const player = (z: number): Dummy => new Dummy('player', 'player', v(0, 0, z));

function req(over: Record<string, unknown> = {}): ShotRequest {
  return {
    shotId: 1,
    weaponId: 'assault-rifle',
    origin: v(0, 1.6, 0),
    dir: v(0, 0, -1),
    bodyDamage: 22,
    noiseRadius: 35,
    spreadDeg: 1,
    ...over,
  } as ShotRequest;
}

describe('hits and zones (T-WC-62, T-WC-63, T-WC-69)', () => {
  it('hits a bot at the entry distance with the head zone at head height and the body zone at chest height', () => {
    const w = worldOf();
    const target = bot('b1', -10);
    const atHead = resolveShot(w, [target], req(), PLAYER);
    expect(atHead).toEqual({
      kind: 'target',
      shotId: 1,
      shooter: PLAYER,
      bodyDamage: 22,
      targetId: 'b1',
      zone: 'head',
      distance: 9.5,
      point: v(0, 1.6, -9.5),
    });
    const atChest = resolveShot(w, [target], req({ origin: v(0, 1.0, 0) }), PLAYER);
    expect(atChest.kind === 'target' && atChest.zone).toBe('body');
  });

  it('never gives the head zone to a bot shooter, even for a ray through the head sphere', () => {
    const w = worldOf();
    const result = resolveShot(w, [player(-10)], req(), BOT);
    expect(result.kind === 'target' && result.zone).toBe('body');
    expect(result.kind === 'target' && result.shooter).toEqual(BOT);
  });

  it('gives the body zone for a target without a head volume', () => {
    const result = resolveShot(worldOf(), [new Dummy('b1', 'bot', v(0, 0, -10), false)], req(), PLAYER);
    expect(result.kind === 'target' && result.zone).toBe('body');
  });

  it('gives the body zone when the head sphere is behind a solid that the torso is in front of', () => {
    // A thin pillar between the torso entry (9.5) and the head entry (about 9.77).
    const w = worldOf(box(-0.1, 1.5, -9.8, 0.1, 1.7, -9.7));
    const result = resolveShot(w, [bot('b1', -10)], req(), PLAYER);
    expect(result.kind).toBe('target');
    expect(result.kind === 'target' && result.zone).toBe('body');
    expect(result.kind === 'target' && result.distance).toBe(9.5);
  });

  it('gives distance 0 and that target when the origin is inside the body or the head volume (T-WC-69)', () => {
    const t = bot('b1', -10);
    const inside = resolveShot(worldOf(), [t], req({ origin: v(0, 1, -10) }), PLAYER);
    expect(inside.kind === 'target' && inside.distance).toBe(0);
    const inHead = resolveShot(worldOf(), [t], req({ origin: v(0, 1.7, -10) }), PLAYER);
    expect(inHead.kind === 'target' && inHead.distance).toBe(0);
  });

  it('shoots straight down through the head and straight up from below (vertical rays)', () => {
    const t = bot('b1', -10);
    const down = resolveShot(worldOf(), [t], req({ origin: v(0, 5, -10), dir: v(0, -1, 0) }), PLAYER);
    expect(down.kind === 'target' && down.zone).toBe('head');
    const beside = resolveShot(worldOf(), [t], req({ origin: v(0.7, 5, -10), dir: v(0, -1, 0) }), PLAYER);
    expect(beside.kind).toBe('solid');
    const up = resolveShot(worldOf(), [t], req({ origin: v(0.7, 1, -10), dir: v(0, 1, 0) }), PLAYER);
    expect(up.kind).toBe('none');
  });

  it('normalises a direction that is not unit length', () => {
    const result = resolveShot(worldOf(), [bot('b1', -10)], req({ dir: v(0, 0, -250) }), PLAYER);
    expect(result.kind === 'target' && result.distance).toBe(9.5);
  });
});

describe('occlusion (T-WC-60, T-WC-61, T-WC-62, T-WC-64)', () => {
  const wall = box(-3, 0, -6, 3, 3, -5);

  it('gives a solid result for a wall between the player and a bot, with point, unit normal and index', () => {
    const w = worldOf(wall);
    const result = resolveShot(w, [bot('b1', -10)], req(), PLAYER);
    expect(result.kind).toBe('solid');
    if (result.kind !== 'solid') return;
    expect(result.shotId).toBe(1);
    expect(Math.abs(result.distance - 5)).toBeLessThan(1e-6);
    expect(Math.abs(result.point.z + 5)).toBeLessThan(1e-6);
    expect(result.point.x).toBe(0);
    expect(result.normal).toEqual(v(0, 0, 1));
    expect(result.solidIndex).toBe(1);
  });

  it('gives a solid result for a wall between a bot and the player', () => {
    const result = resolveShot(worldOf(wall), [player(-10)], req(), BOT);
    expect(result.kind).toBe('solid');
  });

  it('hits only the first of two bots in line', () => {
    const near = bot('near', -6);
    const far = bot('far', -12);
    const result = resolveShot(worldOf(), [far, near], req(), PLAYER);
    expect(result.kind === 'target' && result.targetId).toBe('near');
  });

  it('gives the target when it is in front of the wall, and none for open sky or an empty roster', () => {
    const w = worldOf(wall);
    expect(resolveShot(w, [bot('b1', -4)], req(), PLAYER).kind).toBe('target');
    expect(resolveShot(worldOf(), [], req({ dir: v(0, 1, 0) }), PLAYER)).toEqual({ kind: 'none', shotId: 1 });
  });

  it('breaks a tie between two targets at one distance in favour of the earlier one', () => {
    const first = bot('first', -10);
    const second = bot('second', -10);
    expect(resolveShot(worldOf(), [first, second], req(), PLAYER).kind === 'target' && true).toBe(true);
    const a = resolveShot(worldOf(), [first, second], req(), PLAYER);
    const b = resolveShot(worldOf(), [second, first], req(), PLAYER);
    expect(a.kind === 'target' && a.targetId).toBe('first');
    expect(b.kind === 'target' && b.targetId).toBe('second');
  });

  it('gives the solid when a solid and a target are at exactly the same distance, and each side of the tie otherwise', () => {
    // The wall face is placed so that raycast reports exactly 9.5, the body entry of the target.
    const tie = worldOf(box(-3, 0, -12, 3, 3, -9.500000001));
    const t = bot('b1', -10);
    const hit = raycast(tie, v(0, 1.6, 0), v(0, 0, -1), 500);
    expect(hit?.distance).toBe(9.5);
    expect(rayVsCylinder(v(0, 1.6, 0), v(0, 0, -1), t.volumes().body)).toBe(9.5);
    expect(resolveShot(tie, [t], req(), PLAYER).kind).toBe('solid');
    const behind = worldOf(box(-3, 0, -12, 3, 3, -9.4999));
    expect(resolveShot(behind, [t], req(), PLAYER).kind).toBe('solid');
    const beyond = worldOf(box(-3, 0, -12, 3, 3, -9.6));
    expect(resolveShot(beyond, [t], req(), PLAYER).kind).toBe('target');
  });
});

describe('who can be hit (T-WC-65, T-WC-66)', () => {
  it('skips the shooter itself, dead targets and targets of the wrong kind, and does not let them block', () => {
    const w = worldOf();
    const dead = bot('dead', -4);
    dead.alive = false;
    const self = bot('player', -5);
    const friendly = player(-6);
    const live = bot('live', -10);
    const result = resolveShot(w, [dead, self, friendly, live], req(), PLAYER);
    expect(result.kind === 'target' && result.targetId).toBe('live');
  });

  it('lets a bot shot pass through another bot and reach the player', () => {
    const other = bot('bot-2', -5);
    const result = resolveShot(worldOf(), [other, player(-10)], req(), BOT);
    expect(result.kind === 'target' && result.targetId).toBe('player');
  });

  it('never targets the player with a player shot', () => {
    expect(resolveShot(worldOf(), [player(-10)], req(), PLAYER).kind).toBe('none');
  });

  it('never targets a bot with a bot shot, itself included', () => {
    const me = new Dummy('bot-1', 'bot', v(0, 0, -3));
    expect(resolveShot(worldOf(), [me, bot('bot-2', -10)], req(), BOT).kind).toBe('none');
  });
});

describe('range (T-WC-68)', () => {
  const big = createCollisionWorld([box(-600, -1, -600, 600, 0, 600)], box(-600, -1, -600, 600, 10, 600));

  it('hits a target at 499 m and not at 501 m; a solid beyond 500 m gives none', () => {
    expect(resolveShot(big, [bot('far', -499)], req(), PLAYER).kind).toBe('target');
    expect(resolveShot(big, [bot('farther', -501)], req(), PLAYER).kind).toBe('none');
    const withWall = createCollisionWorld([box(-600, -1, -600, 600, 0, 600), box(-5, 0, -520, 5, 5, -510)], box(-600, -1, -600, 600, 10, 600));
    expect(resolveShot(withWall, [], req(), PLAYER)).toEqual({ kind: 'none', shotId: 1 });
  });
});

describe('request gate (T-WC-67, T-WC-102, T-WC-116)', () => {
  const w = worldOf();
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  const invalidRequests: ReadonlyArray<readonly [string, unknown]> = [
    ['negative shot id', req({ shotId: -1 })],
    ['fractional shot id', req({ shotId: 1.5 })],
    ['NaN shot id', req({ shotId: NaN })],
    ['string shot id', req({ shotId: '1' })],
    ['unsafe shot id', req({ shotId: 2 ** 53 })],
    ['missing shot id', req({ shotId: undefined })],
    ['NaN origin', req({ origin: v(0, NaN, 0) })],
    ['infinite origin', req({ origin: v(Infinity, 0, 0) })],
    ['oversize origin', req({ origin: v(COLLISION_LIMIT + 2 ** -36, 0, 0) })],
    ['missing origin', req({ origin: undefined })],
    ['string origin component', req({ origin: { x: '0', y: 1, z: 0 } })],
    ['zero direction', req({ dir: v(0, 0, 0) })],
    ['NaN direction', req({ dir: v(NaN, 0, -1) })],
    ['infinite direction', req({ dir: v(0, 0, -Infinity) })],
    ['tiny direction', req({ dir: v(0, 0, -1e-13) })],
    ['direction at the length floor', req({ dir: v(1e-9, 0, 0) })],
    ['zero damage', req({ bodyDamage: 0 })],
    ['negative damage', req({ bodyDamage: -22 })],
    ['NaN damage', req({ bodyDamage: NaN })],
    ['oversize damage', req({ bodyDamage: 1001 })],
    ['string damage', req({ bodyDamage: '22' })],
    ['null request', null],
    ['number request', 5],
    ['revoked proxy request', revoked.proxy],
  ];
  const invalidShooters: unknown[] = [
    { id: '', kind: 'player' },
    { id: 'x'.repeat(65), kind: 'player' },
    { id: 5, kind: 'player' },
    { id: 'p', kind: 'robot' },
    { id: 'p' },
    null,
    undefined,
    5,
  ];

  it('returns the shared invalid result without throwing for every bad request', () => {
    const first = resolveShot(w, [], req({ shotId: -1 }), PLAYER);
    expect(first).toEqual({ kind: 'invalid' });
    for (const [label, bad] of invalidRequests) {
      expect(resolveShot(w, [bot('b1', -10)], bad as ShotRequest, PLAYER), label).toBe(first);
    }
    for (const shooter of invalidShooters) {
      expect(resolveShot(w, [], req(), shooter as ShooterRef), String(shooter)).toBe(first);
    }
  });

  it('returns invalid for a roster that is not a real array of at most 256 elements', () => {
    const noRoster = revoked.proxy as unknown as readonly DamageTarget[];
    expect(resolveShot(w, noRoster, req(), PLAYER).kind).toBe('invalid');
    for (const bad of [null, undefined, 5, 'abc', { length: 1, 0: bot('b', -5) }, new Array<DamageTarget>(257)]) {
      expect(resolveShot(w, bad as unknown as DamageTarget[], req(), PLAYER).kind).toBe('invalid');
    }
    for (const n of [0, 21, 256]) {
      expect(resolveShot(w, new Array<DamageTarget>(n), req(), PLAYER).kind).toBe('none');
    }
  });

  it('accepts coordinates exactly at the limit and a direction just above the length floor', () => {
    const atLimit = req({ origin: v(COLLISION_LIMIT, COLLISION_LIMIT, COLLISION_LIMIT), dir: v(1, 0, 0) });
    expect(resolveShot(w, [], atLimit, PLAYER).kind).toBe('none');
    expect(resolveShot(w, [], req({ origin: v(0, 3, 0), dir: v(1.0000001e-9, 0, 0) }), PLAYER).kind).toBe('none');
    expect(resolveShot(w, [], req({ origin: v(-0, 3, -0), dir: v(-0, 0, -1) }), PLAYER).kind).toBe('none');
  });

  it('never throws a raycast error from the gate: the origin on a floor top is a distance-0 solid hit', () => {
    const onFloor = resolveShot(w, [bot('b1', -10)], req({ origin: v(0, 0, 0) }), PLAYER);
    expect(onFloor.kind).toBe('solid');
    expect(onFloor.kind === 'solid' && onFloor.distance).toBe(0);
  });

  it('reads each field and each coordinate of the request once (counting getters)', () => {
    const reads: Record<string, number> = {};
    const counted = (name: string, value: () => unknown): PropertyDescriptor => ({
      enumerable: true,
      get: () => {
        reads[name] = (reads[name] ?? 0) + 1;
        return value();
      },
    });
    const vec = (name: string, x: number, y: number, z: number): Vec3 =>
      Object.defineProperties({}, { x: counted(name + 'x', () => x), y: counted(name + 'y', () => y), z: counted(name + 'z', () => z) }) as Vec3;
    const request = Object.defineProperties({}, {
      shotId: counted('shotId', () => 3),
      origin: counted('origin', () => vec('o', 0, 1.6, 0)),
      dir: counted('dir', () => vec('d', 0, 0, -1)),
      bodyDamage: counted('bodyDamage', () => 22),
    }) as ShotRequest;
    expect(resolveShot(w, [], request, PLAYER).kind).toBe('none');
    for (const key of ['shotId', 'origin', 'dir', 'bodyDamage', 'ox', 'oy', 'oz', 'dx', 'dy', 'dz']) {
      expect(reads[key], key).toBe(1);
    }
  });
});

const COLLISION_LIMIT = 100000;

describe('hostile targets (T-WC-103, T-WC-108, T-WC-119, T-WC-124)', () => {
  const w = worldOf();

  function broken(id: string, volumes: () => unknown): DamageTarget {
    const t = bot(id, -5);
    t.volumes = volumes as () => HitVolumes;
    return t;
  }
  const goodBody = { pos: v(0, 0, -5), radius: 0.5, height: 2 };
  const malformed: ReadonlyArray<readonly [string, () => unknown]> = [
    ['volumes returns null', () => null],
    ['volumes returns a number', () => 5],
    ['no body', () => ({ head: null })],
    ['null body', () => ({ body: null, head: null })],
    ['NaN radius', () => ({ body: { ...goodBody, radius: NaN }, head: null })],
    ['zero radius', () => ({ body: { ...goodBody, radius: 0 }, head: null })],
    ['negative height', () => ({ body: { ...goodBody, height: -1 }, head: null })],
    ['huge radius 1e200', () => ({ body: { ...goodBody, radius: 1e200 }, head: null })],
    ['radius above the extent', () => ({ body: { ...goodBody, radius: 100.5 }, head: null })],
    ['NaN position', () => ({ body: { ...goodBody, pos: v(0, NaN, -5) }, head: null })],
    ['position beyond the limit', () => ({ body: { ...goodBody, pos: v(1e6, 0, 0) }, head: null })],
    ['missing position', () => ({ body: { radius: 0.5, height: 2 }, head: null })],
    ['head undefined', () => ({ body: goodBody })],
    ['head not an object', () => ({ body: goodBody, head: 5 })],
    ['head with a bad radius', () => ({ body: goodBody, head: { center: v(0, 1.7, -5), radius: NaN } })],
    ['head with a huge radius', () => ({ body: goodBody, head: { center: v(0, 1.7, -5), radius: 1e200 } })],
    ['head with a missing centre', () => ({ body: goodBody, head: { radius: 0.2 } })],
  ];

  it('skips a target with malformed volumes and still hits a valid target behind it', () => {
    for (const [label, volumes] of malformed) {
      const behind = bot('behind', -10);
      const result = resolveShot(w, [broken('broken', volumes), behind], req(), PLAYER);
      expect(result.kind === 'target' && result.targetId, label).toBe('behind');
    }
  });

  it('hits a valid target of each actor kind at point-blank in the body, and the head for a bot (positive-hit scenario)', () => {
    let hits = 0;
    const closeBot = bot('b1', -1.5);
    const r1 = resolveShot(w, [closeBot], req(), PLAYER);
    expect(r1.kind === 'target' && r1.zone).toBe('head');
    const r2 = resolveShot(w, [closeBot], req({ origin: v(0, 1.0, 0) }), PLAYER);
    expect(r2.kind === 'target' && r2.zone).toBe('body');
    const r3 = resolveShot(w, [player(-1.5)], req(), BOT);
    expect(r3.kind === 'target' && r3.zone).toBe('body');
    for (const r of [r1, r2, r3]) if (r.kind === 'target') hits += 1;
    expect(hits).toBe(3);
  });

  it('propagates an exception of volumes(), of a getter and of a world that is not a world (port errors)', () => {
    expect(() => resolveShot(w, [broken('x', () => { throw new RangeError('volumes failed'); })], req(), PLAYER)).toThrow('volumes failed');
    const aliveThrows = bot('b1', -5);
    Object.defineProperty(aliveThrows, 'alive', { get: () => { throw new RangeError('alive failed'); } });
    expect(() => resolveShot(w, [aliveThrows], req(), PLAYER)).toThrow('alive failed');
    expect(() => resolveShot({} as CollisionWorld, [], req(), PLAYER)).toThrow();
  });

  it('skips elements that are null, numbers, strings or holes', () => {
    const sparse = new Array<unknown>(4);
    sparse[2] = bot('b1', -10);
    for (const roster of [[null, 5, 'x', undefined, bot('b1', -10)], sparse]) {
      const result = resolveShot(w, roster as DamageTarget[], req(), PLAYER);
      expect(result.kind === 'target' && result.targetId).toBe('b1');
    }
  });

  it('propagates the TypeError of an element that is a revoked proxy (documented class B behaviour)', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(() => resolveShot(w, [revoked.proxy as unknown as DamageTarget], req(), PLAYER)).toThrow(TypeError);
  });

  it('does not follow an own Symbol.iterator: at most length elements are visited', () => {
    let visits = 0;
    const t = bot('b1', -50);
    Object.defineProperty(t, 'alive', { get: () => { visits += 1; return true; } });
    const roster = [t, t, t];
    (roster as unknown as Record<symbol, unknown>)[Symbol.iterator] = function* (): Generator<DamageTarget> {
      for (;;) yield t;
    };
    expect(resolveShot(w, roster, req(), PLAYER).kind).toBe('target');
    expect(visits).toBe(3);
  });

  it('reads alive once per target: a getter that changes on the second read uses the first value', () => {
    let reads = 0;
    const t = bot('b1', -10);
    Object.defineProperty(t, 'alive', { get: () => { reads += 1; return reads === 1; } });
    expect(resolveShot(w, [t], req(), PLAYER).kind).toBe('target');
    expect(reads).toBe(1);
  });

  it('works with a class that exposes its state through getters', () => {
    class Getters implements DamageTarget {
      get id(): string { return 'g1'; }
      get kind(): ShooterKind { return 'bot'; }
      get health(): number { return 100; }
      get armor(): number { return 0; }
      get alive(): boolean { return true; }
      volumes(): HitVolumes { return bot('x', -10).volumes(); }
      applyDamage(): void {}
    }
    expect(resolveShot(w, [new Getters()], req(), PLAYER).kind).toBe('target');
  });
});

describe('purity and sealing (T-WC-72, T-WC-120)', () => {
  it('gives equal results for equal input and changes none of its inputs', () => {
    const world = worldOf(box(-3, 0, -6, 3, 3, -5));
    const targets = [bot('b1', -10), bot('b2', -4)];
    const request = Object.freeze(req({ origin: Object.freeze(v(0, 1.6, 0)), dir: Object.freeze(v(0, 0, -1)) }));
    const before = JSON.stringify(targets);
    const a = resolveShot(world, targets, request, PLAYER);
    const b = resolveShot(world, targets, request, PLAYER);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(JSON.stringify(targets)).toBe(before);
    expect(targets.every((t) => t.applied.length === 0)).toBe(true);
  });

  it('returns frozen results with fresh frozen vectors that share nothing with the request or the world', () => {
    const origin = v(0, 1.6, 0);
    const request = req({ origin });
    for (const result of [
      resolveShot(worldOf(), [bot('b1', -10)], request, PLAYER),
      resolveShot(worldOf(box(-3, 0, -6, 3, 3, -5)), [], request, PLAYER),
      resolveShot(worldOf(), [], req({ dir: v(0, 1, 0) }), PLAYER),
    ]) {
      expect(Object.isFrozen(result)).toBe(true);
      if (result.kind === 'target') {
        expect(Object.isFrozen(result.point) && Object.isFrozen(result.shooter)).toBe(true);
        expect(result.point).not.toBe(origin);
        expect(() => { (result.point as { x: number }).x = 9; }).toThrow();
      }
      if (result.kind === 'solid') {
        expect(Object.isFrozen(result.point) && Object.isFrozen(result.normal)).toBe(true);
        expect(() => { (result.normal as { x: number }).x = 9; }).toThrow();
      }
    }
  });
});

// T-WCN-2 and T-WCN-3 (findings F-WCN-3 and F-WCN-4, residual RR-WC-6). Each boundary has a positive hit
// on the near side and a silent miss on the far side, and both sides are evaluated.
describe('silent boundaries and a hostile world (T-WCN-2, T-WCN-3)', () => {
  const w = worldOf();
  const outcome = (roster: readonly DamageTarget[]) => resolveShot(w, roster, req(), PLAYER);

  it('target id of 64 units hits, 65 units gives none (the roster entry is skipped)', () => {
    const near = outcome([bot('x'.repeat(64), -5)]);
    const far = outcome([bot('x'.repeat(65), -5)]);
    expect(near.kind).toBe('target');
    expect(far.kind).toBe('none');
  });

  it('a volume radius of 100 hits and 100.0001 is skipped', () => {
    const sized = (radius: number): DamageTarget => {
      const t = bot('big', -5);
      t.volumes = (): HitVolumes => ({ body: { pos: v(0, 0, -5), radius, height: 2 }, head: null });
      return t;
    };
    expect(outcome([sized(100)]).kind).toBe('target');
    expect(outcome([sized(100.0001)]).kind).not.toBe('target');
  });

  it('a roster of 256 resolves and 257 is invalid', () => {
    const roster = (n: number): DamageTarget[] => {
      const list: DamageTarget[] = [bot('near', -5)];
      for (let i = 1; i < n; i += 1) list.push(bot('far-' + i, -20, (i % 20) - 10));
      return list;
    };
    expect(outcome(roster(256)).kind).toBe('target');
    expect(outcome(roster(257)).kind).toBe('invalid');
  });

  it('T-WCN-3: a hand-made world with a NaN solid does not block the shot (inherited residual RR-WC-6)', () => {
    const nan = { min: v(NaN, 0, -2), max: v(NaN, 3, -1) };
    const forged: CollisionWorld = { solids: [FLOOR, nan], bounds: BOUNDS };
    const control = createCollisionWorld([FLOOR, box(-2, 0, -3, 2, 3, -2)], BOUNDS);
    const target = bot('b1', -10);
    expect(resolveShot(control, [target], req(), PLAYER).kind).not.toBe('target'); // a real wall blocks
    expect(resolveShot(forged, [target], req(), PLAYER).kind).toBe('target'); // the NaN solid does not
  });
});
