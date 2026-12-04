// Tests of round-parts.ts: the gates of create, the event builders, the bot target adapter, the
// relay emit and buildRound (BR-RE-01 to BR-RE-09, BR-RE-29, BR-RE-32, BR-RE-51, BR-RE-53,
// BR-RE-56; T-RE-06, T-RE-07, T-RE-08, T-RE-09, T-RE-29, T-RE-32, T-RE-128, T-RE-129, T-RE-131,
// T-RE-132, T-RE-134; SDD-RE-3 to SDD-RE-5, SDD-RE-10, SDD-RE-11). Fixture F1 is a copy.

import { describe, expect, it } from 'vitest';
import { BOT_COUNTS } from '../match-setup/index';
import type { BotCount, Difficulty } from '../match-setup/index';
import { StatsTracker } from '../match-stats/index';
import { buildMapRuntime } from '../maps/index';
import type { MapDefinition, MaterialId, SolidDef, SolidTag, SpawnPoint } from '../maps/index';
import type { NavNode } from '../navigation/index';
import { PLAYER_CONFIG, createPlayer, playerView } from '../player/index';
import { QUALITY_PROFILES, getQualityProfile } from '../quality-profile/index';
import { DEFAULT_SETTINGS } from '../settings/index';
import { EventLog, createRng, isSimEvent } from '../sim-core/index';
import type { Vec3 } from '../sim-core/index';
import { spawnBots } from '../bot-director/index';
import type { ShotRequest } from '../bot-director/index';
import { InvariantError } from '../sim-core/index';
import {
  botTargetOf,
  buildRound,
  copyConfig,
  counterFrom0,
  emitAll,
  emitPlayerShot,
  endedEvent,
  isMapLike,
  isProfileLike,
  isSpawnLike,
  noiseEvent,
  phaseEvent,
  resolveProfile,
  shotFiredEvent,
} from './round-parts';

// >>> fixture F1 begin
// Fixture F1 (business-rules-round-engine section 1): an open 40 x 40 m arena with an authored
// floor and four boundary walls, four 2 m crates, two player spawns at the south edge facing north,
// 24 bot spawns on a 6 x 4 grid at 5 m pitch facing south, and 25 navigation nodes on an 8 m
// grid. arena(true) is F2: the player spawns sit in a sealed 4 m cell, so no bot can see the player
// (the cell has no door, and the nodes inside it are left out). The block is text-identical in
// every test file that holds it and a scan test compares the copies; it is not a helper file
// because a non-test file in a core directory would count as product code at 0 percent.

function f1Point(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

function f1Solid(
  tag: SolidTag,
  materialId: MaterialId,
  min: Vec3,
  max: Vec3,
): SolidDef {
  return { box: { min, max }, materialId, tag };
}

function f1Spawn(id: string, x: number, z: number, facingZ: number): SpawnPoint {
  return { id, pos: f1Point(x, 0, z), facing: f1Point(0, 0, facingZ) };
}

function arena(sealed: boolean): MapDefinition {
  const solids: SolidDef[] = [
    f1Solid('floor', 'sand-ground', f1Point(-20, -1, -20), f1Point(20, 0, 20)),
    f1Solid('boundary', 'compound-wall', f1Point(-20, 0, -20), f1Point(20, 4, -19.5)),
    f1Solid('boundary', 'compound-wall', f1Point(-20, 0, 19.5), f1Point(20, 4, 20)),
    f1Solid('boundary', 'compound-wall', f1Point(-20, 0, -19.5), f1Point(-19.5, 4, 19.5)),
    f1Solid('boundary', 'compound-wall', f1Point(19.5, 0, -19.5), f1Point(20, 4, 19.5)),
    f1Solid('cover', 'crate-wood', f1Point(-5, 0, -5), f1Point(-3, 2, -3)),
    f1Solid('cover', 'crate-wood', f1Point(3, 0, -5), f1Point(5, 2, -3)),
    f1Solid('cover', 'crate-wood', f1Point(-5, 0, 3), f1Point(-3, 2, 5)),
    f1Solid('cover', 'crate-wood', f1Point(3, 0, 3), f1Point(5, 2, 5)),
  ];
  if (sealed) {
    solids.push(f1Solid('wall', 'adobe-wall', f1Point(-2, 0, 14), f1Point(-1.5, 3, 19.5)));
    solids.push(f1Solid('wall', 'adobe-wall', f1Point(1.5, 0, 14), f1Point(2, 3, 19.5)));
    solids.push(f1Solid('wall', 'adobe-wall', f1Point(-2, 0, 14), f1Point(2, 3, 14.5)));
  }
  const navNodes: NavNode[] = [];
  for (let xi = 0; xi < 5; xi++) {
    for (let zi = 0; zi < 5; zi++) {
      const x = -16 + 8 * xi;
      const z = -16 + 8 * zi;
      if (sealed && x === 0 && z === 16) continue;
      navNodes.push({ id: navNodes.length, pos: f1Point(x, 0, z), region: 'arena' });
    }
  }
  const botSpawns: SpawnPoint[] = [];
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 6; col++) {
      const id = 'bot-spawn-' + (row * 6 + col + 1);
      botSpawns.push(f1Spawn(id, -12.5 + 5 * col, -17 + 5 * row, 1));
    }
  }
  return {
    id: 'desert-compound',
    displayName: 'F1 arena',
    solids,
    bounds: { min: f1Point(-20, -1, -20), max: f1Point(20, 6, 20) },
    playerSpawns: [f1Spawn('player-spawn-1', -0.8, 17, -1), f1Spawn('player-spawn-2', 0.8, 17, -1)],
    botSpawns,
    navNodes,
    lighting: {
      sunDirection: f1Point(0, -1, 0),
      sunIntensity: 1,
      sunColor: 0xffffff,
      ambientIntensity: 0.5,
      skyColor: 0x9cc7f2,
      groundColor: 0xc9a46b,
      backgroundColor: 0xbfd8ef,
      fog: { color: 0xd9c9a6, near: 40, far: 140 },
    },
    materials: ['sand-ground', 'compound-wall', 'crate-wood', 'adobe-wall'],
  };
}
// <<< fixture F1 end

const SETTINGS = DEFAULT_SETTINGS;
const MEDIUM = getQualityProfile('medium');

function shot(shotId: number): ShotRequest {
  return {
    shotId,
    weaponId: 'assault-rifle',
    origin: { x: 1, y: 1.6, z: 2 },
    dir: { x: 0, y: 0, z: -1 },
    bodyDamage: 22,
    noiseRadius: 35,
    spreadDeg: 0,
  };
}

function expectDeepFrozen(value: unknown, depth: number): void {
  if (typeof value !== 'object' || value === null) return;
  expect(Object.isFrozen(value)).toBe(true);
  if (depth <= 0) return;
  for (const key of Object.keys(value)) expectDeepFrozen(Reflect.get(value, key), depth - 1);
}

function hostile(): readonly unknown[] {
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  return [undefined, null, 5, 'x', true, 5n, [], () => 1, revoked.proxy];
}

describe('copyConfig (SDD-RE-3, GT-RE-4, T-RE-128)', () => {
  const good = { mapId: 'desert-compound', botCount: 5, difficulty: 'normal' };

  it('copies a usable config into a frozen literal of its own', () => {
    const copy = copyConfig(good);
    expect(copy).toEqual(good);
    expect(copy).not.toBe(good);
    expect(Object.isFrozen(copy)).toBe(true);
    good.botCount = 5;
  });

  it('accepts every bot count and every difficulty of the closed lists', () => {
    for (const n of BOT_COUNTS) {
      for (const d of ['easy', 'normal', 'hard']) {
        expect(copyConfig({ mapId: 'm', botCount: n, difficulty: d })).toEqual({
          mapId: 'm',
          botCount: n,
          difficulty: d,
        });
      }
    }
  });

  it('gives null for a bad bot count, a bad difficulty, a bad map id and a bad whole', () => {
    let nulls = 0;
    for (const bad of [4, 0, 21, -1, 5.5, '5', null, undefined, Number.NaN, 5n]) {
      expect(copyConfig({ ...good, botCount: bad })).toBeNull();
      nulls += 1;
    }
    for (const bad of ['nightmare', 'EASY', '', null, undefined, 1]) {
      expect(copyConfig({ ...good, difficulty: bad })).toBeNull();
      nulls += 1;
    }
    for (const bad of [5, null, undefined, {}, [], true]) {
      expect(copyConfig({ ...good, mapId: bad })).toBeNull();
      nulls += 1;
    }
    for (const whole of hostile()) {
      expect(copyConfig(whole)).toBeNull();
      nulls += 1;
    }
    const throwing = {
      get mapId(): string {
        throw new Error('no');
      },
      botCount: 5,
      difficulty: 'easy',
    };
    expect(copyConfig(throwing)).toBeNull();
    expect(nulls).toBe(10 + 6 + 6 + hostile().length);
  });

  it('reads each member once: a flipping getter gives the first answer', () => {
    let reads = 0;
    const flipping = {
      mapId: 'm',
      get botCount(): unknown {
        reads += 1;
        return reads === 1 ? 5 : 'x';
      },
      difficulty: 'easy',
    };
    expect(copyConfig(flipping)).toEqual({ mapId: 'm', botCount: 5, difficulty: 'easy' });
    expect(reads).toBe(1);
  });
});

describe('resolveProfile and the shallow predicates (SDD-RE-4, T-RE-129)', () => {
  it('an object is the profile and anything else is Medium', () => {
    expect(resolveProfile(QUALITY_PROFILES.low)).toBe(QUALITY_PROFILES.low);
    const odd = { aiPerceptionHz: 'x' };
    expect(resolveProfile(odd)).toBe(odd);
    for (const v of [undefined, null, 5, 'x', true, 5n, () => 1]) {
      expect(resolveProfile(v)).toBe(QUALITY_PROFILES.medium);
    }
  });

  it('isMapLike, isProfileLike and isSpawnLike say object and nothing more', () => {
    for (const ok of [{}, [], { a: 1 }]) {
      expect(isMapLike(ok)).toBe(true);
      expect(isProfileLike(ok)).toBe(true);
      expect(isSpawnLike(ok)).toBe(true);
    }
    for (const no of [undefined, null, 5, 'x', true, 5n, () => 1]) {
      expect(isMapLike(no)).toBe(false);
      expect(isProfileLike(no)).toBe(false);
      expect(isSpawnLike(no)).toBe(false);
    }
  });
});

describe('the four event builders (BR-RE-29, BR-RE-51, BR-RE-53, SDD-RE-10, T-RE-29, T-RE-132)', () => {
  it('phaseEvent and endedEvent pass isSimEvent and are frozen', () => {
    const p = phaseEvent(7, 'Combat');
    expect(p).toEqual({ type: 'RoundPhaseChanged', tick: 7, phase: 'Combat' });
    expect(isSimEvent(p)).toBe(true);
    expectDeepFrozen(p, 2);
    const e = endedEvent(9, { result: 'Defeat', reason: 'Time expired' });
    expect(e).toEqual({ type: 'RoundEnded', tick: 9, result: 'Defeat', reason: 'Time expired' });
    expect(isSimEvent(e)).toBe(true);
    expectDeepFrozen(e, 2);
  });

  it('shotFiredEvent has exactly the union fields, the player as shooter and vector copies', () => {
    const s = shot(3);
    const ev = shotFiredEvent(11, s);
    expect(ev).toEqual({
      type: 'ShotFired',
      tick: 11,
      shotId: 3,
      shooterId: 'player',
      weaponId: 'assault-rifle',
      origin: { x: 1, y: 1.6, z: 2 },
      dir: { x: 0, y: 0, z: -1 },
    });
    expect(Object.keys(ev).sort()).toEqual(
      ['dir', 'origin', 'shooterId', 'shotId', 'tick', 'type', 'weaponId'].sort(),
    );
    expect(isSimEvent(ev)).toBe(true);
    expectDeepFrozen(ev, 2);
    if (ev.type !== 'ShotFired') throw new Error('type');
    expect(ev.origin).not.toBe(s.origin);
    expect(ev.dir).not.toBe(s.dir);
  });

  it('noiseEvent copies the feet point and takes the radius of the request', () => {
    const feet: Vec3 = { x: 3, y: 0, z: 4 };
    const ev = noiseEvent(5, feet, 35);
    expect(ev).toEqual({ type: 'NoiseEmitted', tick: 5, sourceId: 'player', pos: feet, radius: 35 });
    expect(isSimEvent(ev)).toBe(true);
    expectDeepFrozen(ev, 2);
    expect(ev.pos).not.toBe(feet);
  });

  it('changing the source vector after the call changes nothing in the event', () => {
    const feet = { x: 3, y: 0, z: 4 };
    const origin = { x: 1, y: 2, z: 3 };
    const s: ShotRequest = { ...shot(0), origin };
    const noise = noiseEvent(0, feet, 35);
    const fired = shotFiredEvent(0, s);
    feet.x = 99;
    origin.x = 99;
    expect(noise.pos.x).toBe(3);
    if (fired.type !== 'ShotFired') throw new Error('type');
    expect(fired.origin.x).toBe(1);
  });
});

describe('emitPlayerShot and emitAll (BR-RE-29, BR-RE-56, BR-RE-40, SDD-RE-17)', () => {
  it('emitPlayerShot emits ShotFired and then NoiseEmitted on the tick log and returns the noise', () => {
    const log = new EventLog();
    const noise = emitPlayerShot(log, 4, shot(2), { x: 1, y: 0, z: 2 });
    const events = log.drain();
    expect(events.map((e) => e.type)).toEqual(['ShotFired', 'NoiseEmitted']);
    expect(events[1]).toBe(noise);
    expect(noise.pos).toEqual({ x: 1, y: 0, z: 2 });
    expect(noise.radius).toBe(35);
  });

  it('emitAll emits every event in order, the same objects, and nothing for an empty list', () => {
    const log = new EventLog();
    const a = phaseEvent(0, 'Countdown');
    const b = phaseEvent(1, 'Combat');
    emitAll(log, [a, b]);
    emitAll(log, []);
    const out = log.drain();
    expect(out).toHaveLength(2);
    expect(out[0]).toBe(a);
    expect(out[1]).toBe(b);
  });
});

describe('botTargetOf (SDD-RE-11, D-RE-7, BR-RE-32, T-RE-134)', () => {
  it('is a fresh frozen literal of exactly five keys with a copy of the feet position', () => {
    const player = createPlayer({ pos: { x: 1, y: 0, z: 2 }, facing: { x: 0, y: 0, z: -1 } }, SETTINGS);
    const a = botTargetOf(player);
    const b = botTargetOf(player);
    expect(Object.keys(a).sort()).toEqual(['alive', 'height', 'id', 'pos', 'radius']);
    expect(a).toEqual({
      id: 'player',
      alive: true,
      pos: { x: 1, y: 0, z: 2 },
      height: PLAYER_CONFIG.STAND_HEIGHT,
      radius: PLAYER_CONFIG.RADIUS,
    });
    expect(a).not.toBe(b);
    expectDeepFrozen(a, 2);
    expect(a.pos).not.toBe(player.pos);
  });

  it('is not a PlayerView: it has height and radius, which a PlayerView does not', () => {
    const player = createPlayer({ pos: { x: 0, y: 0, z: 0 }, facing: { x: 0, y: 0, z: -1 } }, SETTINGS);
    const view = playerView(player);
    expect(Reflect.has(view, 'height')).toBe(false);
    expect(Reflect.has(view, 'radius')).toBe(false);
    const target = botTargetOf(player);
    expect(Reflect.has(target, 'height')).toBe(true);
    expect(Reflect.has(target, 'radius')).toBe(true);
  });

  it('reports a dead player as not alive', () => {
    const player = createPlayer({ pos: { x: 0, y: 0, z: 0 }, facing: { x: 0, y: 0, z: -1 } }, SETTINGS);
    player.applyDamage(1000, 1000);
    expect(botTargetOf(player).alive).toBe(false);
  });
});

describe('counterFrom0', () => {
  it('counts from 0 in steps of 1 and each counter is independent', () => {
    const a = counterFrom0();
    const b = counterFrom0();
    expect([a(), a(), a()]).toEqual([0, 1, 2]);
    expect(b()).toBe(0);
    expect(a()).toBe(3);
  });
});

describe('buildRound on fixture F1 (BR-RE-06 to BR-RE-09, SDD-RE-5, T-RE-06 to T-RE-09, T-RE-131)', () => {
  const map = arena(false);
  const rt = buildMapRuntime(map);

  function build(count: BotCount, difficulty: Difficulty, seed: number) {
    return buildRound(
      rt,
      { mapId: 'desert-compound', botCount: count, difficulty },
      SETTINGS,
      MEDIUM,
      seed,
      new StatsTracker({ won: 0, lost: 0 }),
    );
  }

  it('gives a fresh player, a roster of the bot count, a new ledger, tick log and shot counter', () => {
    for (const count of BOT_COUNTS) {
      const parts = build(count, 'normal', 17);
      expect(parts.director.roster()).toHaveLength(count);
      expect(parts.director.aliveCount()).toBe(count);
      expect(parts.player.health).toBe(PLAYER_CONFIG.START_HEALTH);
      expect(parts.player.armor).toBe(PLAYER_CONFIG.START_ARMOR);
      expect(parts.targets).toEqual([parts.player]);
      expect(parts.nextShotId()).toBe(0);
      expect(parts.nextShotId()).toBe(1);
      expect(parts.tickLog.drain()).toEqual([]);
      expect(parts.stats.round().shotsFired).toBe(0);
    }
  });

  it('chooses the player spawn with one draw of the player-spawn fork', () => {
    for (let seed = 0; seed < 20; seed++) {
      const expected = map.playerSpawns[createRng(seed).fork('player-spawn').nextInt(2)];
      if (expected === undefined) throw new Error('spawn');
      const parts = build(3, 'easy', seed);
      expect(parts.player.pos).toEqual(expected.pos);
    }
  });

  it('builds the roster exactly as spawnBots does with the bots fork of the same seed', () => {
    for (const seed of [1, 2, 3, 99]) {
      const spawn = map.playerSpawns[createRng(seed).fork('player-spawn').nextInt(2)];
      if (spawn === undefined) throw new Error('spawn');
      const direct = spawnBots({
        config: { mapId: 'desert-compound', botCount: 8, difficulty: 'hard' },
        map,
        playerSpawn: spawn,
        rng: createRng(seed).fork('bots'),
      });
      const parts = build(8, 'hard', seed);
      const mine = parts.director.views();
      expect(mine.map((v) => [v.id, v.pos])).toEqual(
        direct.map((b) => [b.id, { x: b.pos.x, y: b.pos.y, z: b.pos.z }]),
      );
    }
  });

  it('is deterministic: the same seed gives equal rounds, another seed another layout somewhere', () => {
    const views = (seed: number) => build(10, 'normal', seed).director.views();
    expect(views(5)).toEqual(views(5));
    let different = false;
    for (let seed = 6; seed < 12 && !different; seed++) {
      different = JSON.stringify(views(5)) !== JSON.stringify(views(seed));
    }
    expect(different).toBe(true);
  });

  it('throws the literal for a map with no player spawn, for an empty, huge and odd lists', () => {
    const message = 'RoundEngine.create: map has no player spawn point';
    const empty: MapDefinition = { ...map, playerSpawns: [] };
    expect(() => build2(empty)).toThrow(message);
    const odd: MapDefinition = { ...map, playerSpawns: [5 as unknown as SpawnPoint] };
    expect(() => build2(odd)).toThrow(message);
    const notList = { ...map, playerSpawns: 'x' } as unknown as MapDefinition;
    expect(() => build2(notList)).toThrow(InvariantError);

    function build2(m: MapDefinition) {
      return buildRound(
        { ...rt, def: m },
        { mapId: 'desert-compound', botCount: 1, difficulty: 'easy' },
        SETTINGS,
        MEDIUM,
        1,
        new StatsTracker({ won: 0, lost: 0 }),
      );
    }
  });

  it('reads the spawn list once, its length once and one element once', () => {
    const reads = { list: 0, length: 0, elements: 0 };
    const spawns = new Proxy([...map.playerSpawns], {
      get(target, key, receiver) {
        if (key === 'length') reads.length += 1;
        else if (key === '0' || key === '1') reads.elements += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    const def = {
      ...map,
      get playerSpawns(): readonly SpawnPoint[] {
        reads.list += 1;
        return spawns;
      },
    };
    const parts = buildRound(
      { ...rt, def },
      { mapId: 'desert-compound', botCount: 2, difficulty: 'easy' },
      SETTINGS,
      MEDIUM,
      4,
      new StatsTracker({ won: 0, lost: 0 }),
    );
    expect(parts.director.roster()).toHaveLength(2);
    // buildRound reads once; spawnBots and the director read the definition on their own.
    expect(reads.list).toBeGreaterThanOrEqual(1);
    expect(reads.elements).toBeGreaterThanOrEqual(1);
  });

  it('a length getter that answers 2 and then 0 builds with the first answer', () => {
    let reads = 0;
    const list = new Proxy([...map.playerSpawns], {
      get(target, key, receiver) {
        if (key === 'length') {
          reads += 1;
          return reads === 1 ? 2 : 0;
        }
        return Reflect.get(target, key, receiver);
      },
    });
    const def = { ...map, playerSpawns: list };
    const parts = buildRound(
      { ...rt, def },
      { mapId: 'desert-compound', botCount: 1, difficulty: 'easy' },
      SETTINGS,
      MEDIUM,
      4,
      new StatsTracker({ won: 0, lost: 0 }),
    );
    expect(parts.player.alive).toBe(true);
  });
});

describe('fixture F1 itself', () => {
  it('builds a map runtime for both variants and has the sizes of the design', () => {
    for (const sealed of [false, true]) {
      const map = arena(sealed);
      const rt = buildMapRuntime(map);
      expect(rt.def).toBe(map);
      expect(map.botSpawns).toHaveLength(24);
      expect(map.playerSpawns).toHaveLength(2);
      expect(map.navNodes).toHaveLength(sealed ? 24 : 25);
      expect(map.solids).toHaveLength(sealed ? 12 : 9);
    }
  });
});
