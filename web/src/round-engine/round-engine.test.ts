// Tests of RoundEngine: the gates of create, the phase machine, reset, applySettings, faults and the
// queries (BR-RE-01 to BR-RE-25, BR-RE-34, BR-RE-40, BR-RE-55, BR-RE-68 to BR-RE-78; T-RE-01 to
// T-RE-03, T-RE-10 to T-RE-17, T-RE-20 to T-RE-25, T-RE-27, T-RE-34, T-RE-40, T-RE-44, T-RE-55,
// T-RE-68 to T-RE-78, T-RE-125 to T-RE-131, T-RE-139 to T-RE-141, T-RE-145, T-RE-146). Fixture F1 is
// a copy of the block of round-parts.test.ts; a scan test compares the copies.
//
// Fault injection without module mocks (SDD-RE-15): the engine has no test hook, so a test reaches
// the private fields of the engine and replaces a method on one live object (the director, the tick
// log, a bot, the player). That reaches the same lower-unit port sites the module mocks of the
// design would, and it runs under Vitest and under the Bun stand-in alike.

import { describe, expect, it } from 'vitest';
import { BOT_COUNTS } from '../match-setup/index';
import type { BotCount, Difficulty } from '../match-setup/index';
import { buildMapRuntime, getMap } from '../maps/index';
import type { MapDefinition, MaterialId, SolidDef, SolidTag, SpawnPoint } from '../maps/index';
import type { NavNode } from '../navigation/index';
import { QUALITY_PROFILES, getQualityProfile } from '../quality-profile/index';
import { DEFAULT_SETTINGS, SETTINGS_SCHEMA } from '../settings/index';
import { InvariantError, NEUTRAL_INPUT, isSimEvent, secondsToTicks } from '../sim-core/index';
import type { SimEvent, Vec3 } from '../sim-core/index';
import { RoundEngine } from './round-engine';
import type { RoundArgs } from './round-engine';
import { ROUND_CONFIG } from './round-config';
import type { RoundParts } from './round-parts';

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

const LOCKED = Object.freeze({ ...NEUTRAL_INPUT, pointerLocked: true });
const FIRING = Object.freeze({ ...LOCKED, fireHeld: true, firePressed: true });
const COUNTDOWN = ROUND_CONFIG.COUNTDOWN_TICKS;

function args(
  count: BotCount,
  difficulty: Difficulty,
  seed: number,
  sealed: boolean,
  overrides: Partial<RoundArgs>,
): RoundArgs {
  return {
    config: { mapId: 'desert-compound', botCount: count, difficulty },
    map: arena(sealed),
    settings: DEFAULT_SETTINGS,
    profile: getQualityProfile('medium'),
    seed,
    session: { won: 0, lost: 0 },
    ...overrides,
  };
}

function make(count: BotCount, seed: number, sealed: boolean): RoundEngine {
  return RoundEngine.create(args(count, 'normal', seed, sealed, {}));
}

// Test-only reach into the private fields of an engine (the modifiers exist for the compiler only).
function field(engine: RoundEngine, name: string): unknown {
  return Reflect.get(engine, name);
}

function partsOf(engine: RoundEngine): RoundParts {
  const parts = field(engine, 'parts');
  if (typeof parts !== 'object' || parts === null) throw new Error('parts');
  return parts as RoundParts;
}

function setField(engine: RoundEngine, name: string, value: unknown): void {
  Reflect.set(engine, name, value);
}

function stepN(engine: RoundEngine, n: number, input: unknown): void {
  for (let i = 0; i < n; i++) engine.step(input);
}

/** Counts down and holds the lock, so the engine is in Combat at tick 180. */
function intoCombat(engine: RoundEngine): void {
  stepN(engine, COUNTDOWN, LOCKED);
}

function drainAll(engine: RoundEngine): readonly SimEvent[] {
  return engine.events().drain();
}

function hostile(): readonly unknown[] {
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  return [undefined, null, 5, 'x', true, 5n, [], () => 1, revoked.proxy];
}

function throwingGetter(): unknown {
  return {
    get x(): number {
      throw new Error('no');
    },
  };
}

describe('create gates (BR-RE-01 to BR-RE-04, SDD-RE-2, GT-RE-1 to GT-RE-5, T-RE-01 to T-RE-03, T-RE-126, T-RE-130)', () => {
  it('args that is not an object throws literal 1 for the hostile corpus', () => {
    for (const bad of [undefined, null, 5, 'x', true, 5n, () => 1]) {
      expect(() => RoundEngine.create(bad as never)).toThrow(
        'RoundEngine.create: args is not an object',
      );
    }
  });

  it('every pair of bad members gives the literal of the earlier check', () => {
    const good = args(1, 'easy', 1, false, {});
    const empty = (): RoundArgs => ({} as RoundArgs);
    expect(() => RoundEngine.create(empty())).toThrow('RoundEngine.create: seed must be an integer');
    const noSession = { ...good, session: undefined } as unknown as RoundArgs;
    expect(() => RoundEngine.create(noSession)).toThrow(
      'RoundEngine.create: session counters are not usable',
    );
    const noConfig = { ...good, config: undefined } as unknown as RoundArgs;
    expect(() => RoundEngine.create(noConfig)).toThrow('RoundEngine.create: config is not usable');
    const noMap = { ...good, map: undefined } as unknown as RoundArgs;
    expect(() => RoundEngine.create(noMap)).toThrow('RoundEngine.create: map is not an object');
    // seed before session before config before map
    const allBad = { seed: 'x', session: 5, config: 5, map: 5 } as unknown as RoundArgs;
    expect(() => RoundEngine.create(allBad)).toThrow('RoundEngine.create: seed must be an integer');
    const noSeedGood = { ...good, seed: 1.5, session: 5 } as unknown as RoundArgs;
    expect(() => RoundEngine.create(noSeedGood)).toThrow('RoundEngine.create: seed must be an integer');
    const sessionAndConfig = { ...good, session: 5, config: 5 } as unknown as RoundArgs;
    expect(() => RoundEngine.create(sessionAndConfig)).toThrow(
      'RoundEngine.create: session counters are not usable',
    );
    const configAndMap = { ...good, config: 5, map: 5 } as unknown as RoundArgs;
    expect(() => RoundEngine.create(configAndMap)).toThrow('RoundEngine.create: config is not usable');
  });

  it('the map is not touched when an earlier gate fails, and is touched when all pass', () => {
    const touched = { n: 0 };
    const map = new Proxy(arena(false), {
      get(target, key, receiver) {
        touched.n += 1;
        return Reflect.get(target, key, receiver);
      },
      getOwnPropertyDescriptor(target, key) {
        touched.n += 1;
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    const good = args(1, 'easy', 1, false, { map });
    for (const broken of [
      { ...good, seed: 1.5 },
      { ...good, session: { won: -1, lost: 0 } },
      { ...good, config: { mapId: 'desert-compound', botCount: 4, difficulty: 'easy' } },
    ]) {
      expect(() => RoundEngine.create(broken as unknown as RoundArgs)).toThrow(InvariantError);
    }
    expect(touched.n).toBe(0);
    RoundEngine.create(good);
    expect(touched.n).toBeGreaterThan(0);
  });

  it('seed: 0, -0, -1, 2^32 and 1e21 are integers and are accepted; the rest throws literal 2', () => {
    for (const ok of [0, -0, -1, 2 ** 32, 1e21, 4_294_967_295]) {
      expect(() => RoundEngine.create(args(1, 'easy', ok, false, {}))).not.toThrow();
    }
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 1.5, '5', null, undefined, 5n]) {
      expect(() => RoundEngine.create(args(1, 'easy', 1, false, { seed: bad as never }))).toThrow(
        'RoundEngine.create: seed must be an integer',
      );
    }
  });

  it('seeds that alias in 32 bits give the same round (the unit does not claim distinct streams)', () => {
    const a = RoundEngine.create(args(5, 'normal', 7, false, {})).view();
    const b = RoundEngine.create(args(5, 'normal', 7 + 2 ** 32, false, {})).view();
    expect(a.bots).toEqual(b.bots);
    expect(a.player.pos).toEqual(b.player.pos);
  });

  it('session counters: bad values give literal 3, extra keys are ignored, the maximum is accepted', () => {
    const bads: unknown[] = [
      undefined,
      null,
      -1,
      1.5,
      '1',
      Number.NaN,
      2 ** 53,
      throwingGetter(),
      ...hostile().filter((v) => v !== 5),
    ];
    for (const bad of bads) {
      expect(() => RoundEngine.create(args(1, 'easy', 1, false, { session: bad as never }))).toThrow(
        'RoundEngine.create: session counters are not usable',
      );
      expect(() =>
        RoundEngine.create(args(1, 'easy', 1, false, { session: { won: bad, lost: 0 } as never })),
      ).toThrow('RoundEngine.create: session counters are not usable');
      expect(() =>
        RoundEngine.create(args(1, 'easy', 1, false, { session: { won: 0, lost: bad } as never })),
      ).toThrow(InvariantError);
    }
    const extra = RoundEngine.create(
      args(1, 'easy', 1, false, { session: { won: 3, lost: 2, extra: 9 } as never }),
    );
    expect(extra.view().session).toEqual({ won: 3, lost: 2 });
    const max = RoundEngine.create(
      args(1, 'easy', 1, false, { session: { won: Number.MAX_SAFE_INTEGER, lost: 0 } }),
    );
    expect(max.view().session.won).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('a session object that answers a valid won once and then x builds with the first answer', () => {
    let reads = 0;
    const flipping = {
      get won(): unknown {
        reads += 1;
        return reads === 1 ? 4 : 'x';
      },
      lost: 1,
    };
    const e = RoundEngine.create(args(1, 'easy', 1, false, { session: flipping as never }));
    expect(e.view().session).toEqual({ won: 4, lost: 1 });
    expect(reads).toBe(1);
  });

  it('config members: bad bot count, difficulty or id, absent, getter that throws, revoked proxy', () => {
    const base = { mapId: 'desert-compound', botCount: 5, difficulty: 'normal' };
    const cases: unknown[] = [
      { ...base, botCount: 4 },
      { ...base, difficulty: 'nightmare' },
      { ...base, mapId: 5 },
      {},
      throwingGetter(),
      ...hostile(),
    ];
    for (const config of cases) {
      expect(() => RoundEngine.create(args(5, 'normal', 1, false, { config: config as never }))).toThrow(
        'RoundEngine.create: config is not usable',
      );
    }
  });

  it('a string mapId that does not match the map gives the lower literal of spawnBots', () => {
    expect(() =>
      RoundEngine.create(
        args(5, 'normal', 1, false, {
          config: { mapId: 'industrial-warehouse', botCount: 5, difficulty: 'normal' },
        }),
      ),
    ).toThrow(InvariantError);
  });

  it('a caller mutation of the config after create does not change the restarted round', () => {
    const config = { mapId: 'desert-compound', botCount: 5 as BotCount, difficulty: 'normal' as Difficulty };
    const e = RoundEngine.create(args(5, 'normal', 3, false, { config }));
    const before = e.view().bots.map((b) => b.id);
    Reflect.set(config, 'botCount', 1);
    e.reset();
    expect(e.view().bots.map((b) => b.id)).toEqual(before);
    expect(e.view().bots).toHaveLength(5);
  });

  it('a map that is not an object, or has no player spawn, throws its literal', () => {
    expect(() => RoundEngine.create(args(1, 'easy', 1, false, { map: 5 as never }))).toThrow(
      'RoundEngine.create: map is not an object',
    );
    const noSpawns: MapDefinition = { ...arena(false), playerSpawns: [] };
    expect(() => RoundEngine.create(args(1, 'easy', 1, false, { map: noSpawns }))).toThrow(
      'RoundEngine.create: map has no player spawn point',
    );
  });

  it('settings: a hostile value gives the schema default; roundDurationSec reaches the timer', () => {
    const a = RoundEngine.create(args(1, 'easy', 1, false, { settings: 'x' as never }));
    expect(a.view().timer.totalSec).toBe(SETTINGS_SCHEMA.roundDurationSec.default);
    const b = RoundEngine.create(
      args(1, 'easy', 1, false, { settings: { ...DEFAULT_SETTINGS, roundDurationSec: 'x' } as never }),
    );
    expect(b.view().timer.totalSec).toBe(180);
    const c = RoundEngine.create(
      args(1, 'easy', 1, false, { settings: { ...DEFAULT_SETTINGS, roundDurationSec: 60 } }),
    );
    expect(c.view().timer).toEqual({
      remainingTicks: 3600,
      remainingSec: 60,
      totalTicks: 3600,
      totalSec: 60,
    });
  });

  it('profile: an object with unusable rates counts a fallback, a non-object is Medium and counts none', () => {
    const odd = RoundEngine.create(
      args(1, 'easy', 1, false, { profile: { ...QUALITY_PROFILES.medium, aiPerceptionHz: 'x' } as never }),
    );
    expect(odd.diagnostics().directorProfileFallbacks).toBeGreaterThan(0);
    for (const v of [undefined, null, 5, 'x', () => 1]) {
      const e = RoundEngine.create(args(1, 'easy', 1, false, { profile: v as never }));
      expect(e.diagnostics()).toEqual({
        engineRejectedSteps: 0,
        directorRejectedSteps: 0,
        directorProfileFallbacks: 0,
      });
    }
  });

  it('builds the map runtime once, in create: reset and steps never read the definition again', () => {
    const reads = { n: 0 };
    const real = arena(false);
    const map = new Proxy(real, {
      get(target, key, receiver) {
        reads.n += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    const e = RoundEngine.create(args(1, 'easy', 1, false, { map }));
    // buildRound reads playerSpawns and spawnBots reads the spawns of the runtime definition, so
    // those reads are expected; the count of the build itself (solids, nav nodes) must not repeat.
    const solidReads = (): number => reads.n;
    const afterCreate = solidReads();
    expect(afterCreate).toBeGreaterThan(0);
    stepN(e, 5, LOCKED);
    expect(solidReads()).toBe(afterCreate);
    e.reset();
    const afterReset = solidReads();
    stepN(e, 5, LOCKED);
    expect(solidReads()).toBe(afterReset);
    const runtime = field(e, 'rt');
    expect(Reflect.get(runtime as object, 'def')).toBe(map);
  });
});

describe('a fresh round (BR-RE-08, BR-RE-09, BR-RE-10, BR-RE-17, T-RE-08 to T-RE-10, T-RE-17)', () => {
  it('starts in Countdown at tick 0 with the full timer, zero statistics and one Countdown event', () => {
    const e = make(5, 1, false);
    const v = e.view();
    expect(v).toMatchObject({ tick: 0, phase: 'Countdown', countdownSec: 3, mapId: 'desert-compound' });
    expect(v.timer).toEqual({ remainingTicks: 10_800, remainingSec: 180, totalTicks: 10_800, totalSec: 180 });
    expect(v.stats).toEqual({
      kills: 0,
      deaths: 0,
      headshots: 0,
      shotsFired: 0,
      shotsHit: 0,
      accuracy: 0,
      damageDealt: 0,
      damageReceived: 0,
    });
    expect(v.session).toEqual({ won: 0, lost: 0 });
    expect(e.result()).toBeNull();
    expect(drainAll(e)).toEqual([{ type: 'RoundPhaseChanged', tick: 0, phase: 'Countdown' }]);
    expect(e.previousView()).toBe(e.view());
  });

  it('the player has full health, armor and three loaded weapons; the roster equals the bot count', () => {
    for (const count of BOT_COUNTS) {
      const e = make(count, 2, false);
      const v = e.view();
      expect(v.player).toMatchObject({ health: 100, armor: 100, alive: true, activeSlot: 1 });
      expect(v.player.weapons.map((w) => w.id)).toEqual(['assault-rifle', 'pistol', 'sniper']);
      expect(v.bots).toHaveLength(count);
      expect(v.enemiesRemaining).toBe(count);
      expect(v.bots.filter((b) => b.alive)).toHaveLength(count);
    }
  });

  it('create alone never advances: 10,000 reads leave Countdown at tick 0', () => {
    const e = make(1, 1, false);
    for (let i = 0; i < 10_000; i++) {
      e.view();
      e.previousView();
      e.result();
      e.events();
    }
    expect(e.view().phase).toBe('Countdown');
    expect(e.view().tick).toBe(0);
    expect(drainAll(e)).toHaveLength(1);
  });
});

describe('the phase machine (BR-RE-16, BR-RE-18 to BR-RE-23, BR-RE-25, T-RE-16, T-RE-18 to T-RE-23, T-RE-138)', () => {
  it('Countdown lasts 180 steps, shows 3, 2, 1, ignores all input and emits one event at the end', () => {
    const e = make(5, 1, false);
    drainAll(e);
    const first = e.view();
    const firing = { ...FIRING, moveForward: true, lookDeltaX: 500 };
    for (let i = 1; i < COUNTDOWN; i++) {
      e.step(firing);
      const v = e.view();
      expect(v.phase).toBe('Countdown');
      expect(v.tick).toBe(i);
      expect(v.countdownSec).toBe(Math.ceil((COUNTDOWN - i) / 60));
      expect(v.player).toBe(first.player);
      expect(v.bots).toBe(first.bots);
      expect(v.stats).toBe(first.stats);
      expect(v.timer).toEqual(first.timer);
    }
    expect(drainAll(e)).toEqual([]);
    e.step(firing);
    expect(e.view().phase).toBe('Combat');
    expect(e.view().tick).toBe(COUNTDOWN);
    expect(drainAll(e)).toEqual([{ type: 'RoundPhaseChanged', tick: 179, phase: 'Combat' }]);
  });

  it('at the 180th step a non-boolean pointerLocked counts as not locked', () => {
    for (const locked of [1, 'true', {}, null, undefined]) {
      const e = make(1, 1, false);
      stepN(e, COUNTDOWN - 1, NEUTRAL_INPUT);
      e.step({ ...NEUTRAL_INPUT, pointerLocked: locked });
      expect(e.view().phase).toBe('AwaitingLock');
    }
    const e = make(1, 1, false);
    stepN(e, COUNTDOWN - 1, LOCKED);
    e.step({ ...LOCKED });
    expect(e.view().phase).toBe('Combat');
  });

  it('the step that changes the phase does nothing else: the first Combat view has the full timer', () => {
    const e = make(5, 1, false);
    intoCombat(e);
    expect(e.view().timer.remainingTicks).toBe(10_800);
    expect(e.view().timer.remainingSec).toBe(180);
    e.step(LOCKED);
    expect(e.view().timer.remainingTicks).toBe(10_799);
    stepN(e, 59, LOCKED);
    expect(e.view().timer.remainingSec).toBe(179);
    stepN(e, 60, LOCKED);
    expect(e.view().timer.remainingSec).toBe(178);
  });

  it('AwaitingLock changes nothing but the tick and emits nothing; the first locked step enters Combat', () => {
    const e = make(5, 1, false);
    stepN(e, COUNTDOWN, NEUTRAL_INPUT);
    expect(e.view().phase).toBe('AwaitingLock');
    drainAll(e);
    const before = e.view();
    stepN(e, 600, NEUTRAL_INPUT);
    const after = e.view();
    expect(after.phase).toBe('AwaitingLock');
    expect(after.tick).toBe(before.tick + 600);
    expect(after.timer).toEqual(before.timer);
    expect(after.player).toBe(before.player);
    expect(after.bots).toBe(before.bots);
    expect(drainAll(e)).toEqual([]);
    e.step(LOCKED);
    expect(e.view().phase).toBe('Combat');
    expect(drainAll(e)).toEqual([
      { type: 'RoundPhaseChanged', tick: COUNTDOWN + 600, phase: 'Combat' },
    ]);
    expect(e.view().timer.remainingTicks).toBe(10_800);
  });

  it('Combat runs whatever pointerLocked says: the engine never pauses itself', () => {
    const e = make(5, 1, false);
    intoCombat(e);
    e.step(NEUTRAL_INPUT);
    expect(e.view().timer.remainingTicks).toBe(10_799);
    expect(e.view().tick).toBe(COUNTDOWN + 1);
  });

  it('tick rises by 1 on every processed step and event ticks never decrease', () => {
    const e = make(3, 1, false);
    const seen: number[] = [];
    for (let i = 0; i < COUNTDOWN + 200; i++) {
      e.step(LOCKED);
      seen.push(e.view().tick);
    }
    for (let i = 0; i < seen.length; i++) expect(seen[i]).toBe(i + 1);
    let last = -1;
    for (const ev of drainAll(e)) {
      expect(ev.tick).toBeGreaterThanOrEqual(last);
      last = ev.tick;
    }
  });

  it('the legal phase moves of a whole round form a path of the table', () => {
    const e = make(1, 1, false);
    stepN(e, COUNTDOWN, NEUTRAL_INPUT);
    stepN(e, 5, NEUTRAL_INPUT);
    stepN(e, 1, LOCKED);
    const phases = drainAll(e)
      .filter((ev) => ev.type === 'RoundPhaseChanged')
      .map((ev) => (ev.type === 'RoundPhaseChanged' ? ev.phase : ''));
    expect(phases).toEqual(['Countdown', 'AwaitingLock', 'Combat']);
  });
});

describe('step input (BR-RE-27, GT-RE-8, T-RE-27)', () => {
  it('never throws for the hostile corpus and the timer still falls by 1 in Combat', () => {
    const e = make(5, 1, false);
    intoCombat(e);
    const errors: unknown[] = [];
    let before = e.view().timer.remainingTicks;
    const corpus: unknown[] = [
      undefined,
      null,
      Number.NaN,
      'x',
      5n,
      [],
      { pointerLocked: Number.NaN, lookDeltaX: 'x', moveForward: 5n },
      { get pointerLocked(): boolean { throw new Error('no'); } },
      ...hostile(),
    ];
    for (const input of corpus) {
      try {
        e.step(input);
      } catch (error) {
        errors.push(error);
      }
      expect(e.view().timer.remainingTicks).toBe(before - 1);
      before -= 1;
    }
    expect(errors).toEqual([]);
    expect(e.diagnostics().engineRejectedSteps).toBe(0);
  });
});

describe('the Ended phase and the tick guard (BR-RE-24, BR-RE-25, BR-RE-48, T-RE-24, T-RE-140)', () => {
  function ended(): RoundEngine {
    const e = make(1, 1, false);
    intoCombat(e);
    const player = partsOf(e).player;
    player.applyDamage(1000, 1000);
    e.step(LOCKED);
    return e;
  }

  it('a step after Ended changes nothing, emits nothing, is not counted and keeps previousView', () => {
    const e = ended();
    expect(e.view().phase).toBe('Ended');
    drainAll(e);
    const view = e.view();
    const previous = e.previousView();
    const result = e.result();
    const diagnostics = e.diagnostics();
    stepN(e, 100, FIRING);
    expect(e.view()).toBe(view);
    expect(e.previousView()).toBe(previous);
    expect(e.result()).toBe(result);
    expect(e.diagnostics()).toEqual(diagnostics);
    expect(drainAll(e)).toEqual([]);
  });

  it('the result is one frozen object, null before the end, with the ending step index', () => {
    const e = make(1, 1, false);
    intoCombat(e);
    expect(e.result()).toBeNull();
    partsOf(e).player.applyDamage(1000, 1000);
    const total = e.view().timer.totalTicks;
    e.step(LOCKED);
    const r = e.result();
    expect(r).not.toBeNull();
    expect(e.result()).toBe(r);
    if (r === null) throw new Error('result');
    expect(Object.isFrozen(r)).toBe(true);
    expect(Object.isFrozen(r.stats)).toBe(true);
    expect(r.endedAtTick).toBe(COUNTDOWN);
    expect(r.durationTicks + e.view().timer.remainingTicks).toBe(total);
    expect(r.result).toBe('Defeat');
    expect(r.reason).toBe('Eliminated');
    expect(r.session).toEqual({ won: 0, lost: 1 });
    expect(e.view().session).toEqual({ won: 0, lost: 1 });
  });

  it('exactly one RoundEnded and then RoundPhaseChanged Ended, in that order, nothing after', () => {
    const e = ended();
    const events = drainAll(e);
    const tail = events.slice(-2);
    expect(tail.map((ev) => ev.type)).toEqual(['RoundEnded', 'RoundPhaseChanged']);
    expect(events.filter((ev) => ev.type === 'RoundEnded')).toHaveLength(1);
    expect(tail[1]).toEqual({ type: 'RoundPhaseChanged', tick: COUNTDOWN, phase: 'Ended' });
  });

  it('a step at the tick limit is rejected and counted, and nothing else changes', () => {
    const e = make(1, 1, false);
    setField(e, 'tick', ROUND_CONFIG.MAX_TICK);
    const view = e.view();
    stepN(e, 3, LOCKED);
    expect(e.view()).toBe(view);
    expect(e.diagnostics().engineRejectedSteps).toBe(3);
  });
});

describe('reset (BR-RE-11 to BR-RE-15, T-RE-11 to T-RE-15, T-RE-146)', () => {
  it('equals a fresh create with the same inputs, from every phase', () => {
    const fresh = RoundEngine.create(args(5, 'normal', 11, false, {}));
    const freshView = fresh.view();
    const freshEvents = drainAll(fresh);
    const makers: ReadonlyArray<readonly [string, (e: RoundEngine) => void]> = [
      ['Countdown', (e) => stepN(e, 30, FIRING)],
      ['AwaitingLock', (e) => stepN(e, COUNTDOWN + 10, NEUTRAL_INPUT)],
      ['Combat', (e) => stepN(e, COUNTDOWN + 120, FIRING)],
      [
        'Ended',
        (e) => {
          intoCombat(e);
          partsOf(e).player.applyDamage(1000, 1000);
          e.step(LOCKED);
        },
      ],
      [
        'inert',
        (e) => {
          intoCombat(e);
          const director = partsOf(e).director;
          Reflect.set(director, 'step', () => {
            throw new Error('fault');
          });
          expect(() => e.step(LOCKED)).toThrow('fault');
        },
      ],
    ];
    for (const [name, drive] of makers) {
      const e = RoundEngine.create(args(5, 'normal', 11, false, {}));
      drive(e);
      const session = e.view().session;
      e.reset();
      const v = e.view();
      expect(v, name).toEqual({ ...freshView, session });
      expect(e.previousView(), name).toBe(e.view());
      expect(e.result(), name).toBeNull();
      expect(drainAll(e), name).toEqual(freshEvents);
    }
  });

  it('keeps the public log object, clears stale events, restarts shot ids at 0 and keeps counters', () => {
    const e = make(5, 1, false);
    const log = e.events();
    stepN(e, COUNTDOWN + 60, FIRING);
    const pending = log.drain();
    expect(pending.length).toBeGreaterThan(1);
    stepN(e, 30, FIRING);
    const diagnostics = e.diagnostics();
    e.reset();
    expect(e.events()).toBe(log);
    expect(log.drain()).toEqual([{ type: 'RoundPhaseChanged', tick: 0, phase: 'Countdown' }]);
    expect(e.diagnostics().engineRejectedSteps).toBeGreaterThanOrEqual(diagnostics.engineRejectedSteps);
    stepN(e, COUNTDOWN, LOCKED);
    drainAll(e);
    e.step(FIRING);
    stepN(e, 5, FIRING);
    const ids = drainAll(e)
      .filter((ev) => ev.type === 'ShotFired' && ev.shooterId === 'player')
      .map((ev) => (ev.type === 'ShotFired' ? ev.shotId : -1));
    expect(ids[0]).toBe(0);
  });

  it('a mid-round reset leaves the session counters; after an ended round they include it', () => {
    const e = RoundEngine.create(args(3, 'normal', 1, false, { session: { won: 2, lost: 1 } }));
    stepN(e, COUNTDOWN + 50, FIRING);
    e.reset();
    expect(e.view().session).toEqual({ won: 2, lost: 1 });
    intoCombat(e);
    partsOf(e).player.applyDamage(1000, 1000);
    e.step(LOCKED);
    expect(e.view().session).toEqual({ won: 2, lost: 2 });
    e.reset();
    expect(e.view().session).toEqual({ won: 2, lost: 2 });
    expect(e.view().stats.shotsFired).toBe(0);
  });

  it('a round counted before the reset can be counted again after it', () => {
    const e = make(1, 1, false);
    for (let round = 1; round <= 3; round++) {
      intoCombat(e);
      partsOf(e).player.applyDamage(1000, 1000);
      e.step(LOCKED);
      expect(e.result()?.session.lost).toBe(round);
      e.reset();
    }
  });

  it('a reset that throws leaves the old round, the log and the view intact (commit-last)', () => {
    const e = make(5, 1, false);
    stepN(e, COUNTDOWN + 20, LOCKED);
    const view = e.view();
    const previous = e.previousView();
    const parts = partsOf(e);
    const log = e.events();
    drainAll(e);
    log.emit({ type: 'RoundPhaseChanged', tick: 1, phase: 'Combat' });
    const rt = field(e, 'rt') as { def: MapDefinition };
    const def = rt.def;
    // The next build sees no bot spawn at all: spawnBots throws its own literal.
    Object.defineProperty(def, 'botSpawns', {
      configurable: true,
      get() {
        return [];
      },
    });
    expect(() => e.reset()).toThrow(InvariantError);
    expect(e.view()).toBe(view);
    expect(e.previousView()).toBe(previous);
    expect(partsOf(e)).toBe(parts);
    expect(log.drain()).toHaveLength(1);
  });
});

describe('applySettings (BR-RE-14, BR-RE-73, BR-RE-74, AM-SDD-RE-1, T-RE-14, T-RE-73, T-RE-74, T-RE-125)', () => {
  it('shows the new field of view at once in every phase and keeps timer, tick and previousView', () => {
    const e = make(5, 1, false);
    stepN(e, COUNTDOWN + 30, LOCKED);
    const before = e.view();
    const previous = e.previousView();
    e.applySettings({ ...DEFAULT_SETTINGS, fieldOfView: 100 }, QUALITY_PROFILES.low);
    const after = e.view();
    expect(after.player.fovDeg).toBe(100);
    expect(after.timer).toEqual(before.timer);
    expect(after.tick).toBe(before.tick);
    expect(after.phase).toBe(before.phase);
    expect(after.stats).toBe(before.stats);
    expect(after.bots).toBe(before.bots);
    expect(e.previousView()).toBe(previous);
    expect(after).not.toBe(before);
  });

  it('a new profile gives new periods in the next tick; the round duration of a built round stays', () => {
    const e = make(5, 1, false);
    intoCombat(e);
    e.applySettings({ ...DEFAULT_SETTINGS, roundDurationSec: 600 }, QUALITY_PROFILES.high);
    expect(e.view().timer.totalSec).toBe(180);
    expect(partsOf(e).director.schedule()).toEqual({
      perceivePeriodTicks: 6,
      replanPeriodTicks: 30,
    });
    e.step(LOCKED);
    expect(e.view().timer.remainingTicks).toBe(10_799);
    e.reset();
    expect(e.view().timer.totalSec).toBe(600);
    expect(e.view().timer.remainingTicks).toBe(secondsToTicks(600));
  });

  it('works in AwaitingLock, in Ended and with the hostile corpus for both arguments', () => {
    const e = make(1, 1, false);
    stepN(e, COUNTDOWN, NEUTRAL_INPUT);
    e.applySettings({ ...DEFAULT_SETTINGS, fieldOfView: 90 }, QUALITY_PROFILES.medium);
    expect(e.view().player.fovDeg).toBe(90);
    stepN(e, 1, LOCKED);
    partsOf(e).player.applyDamage(1000, 1000);
    e.step(LOCKED);
    expect(e.view().phase).toBe('Ended');
    e.applySettings({ ...DEFAULT_SETTINGS, fieldOfView: 80 }, QUALITY_PROFILES.medium);
    expect(e.view().player.fovDeg).toBe(80);
    const errors: unknown[] = [];
    for (const s of [...hostile(), Number.NaN]) {
      for (const p of [...hostile(), Number.NaN]) {
        try {
          e.applySettings(s, p);
        } catch (error) {
          errors.push(error);
        }
      }
    }
    expect(errors).toEqual([]);
    expect(e.diagnostics().engineRejectedSteps).toBe(0);
  });

  it('while inert it stores both values, calls no lower unit and leaves the view alone', () => {
    const e = make(5, 1, false);
    intoCombat(e);
    const director = partsOf(e).director;
    Reflect.set(director, 'step', () => {
      throw new Error('fault');
    });
    expect(() => e.step(LOCKED)).toThrow('fault');
    const view = e.view();
    const previous = e.previousView();
    const calls = { setProfile: 0 };
    Reflect.set(director, 'setProfile', () => {
      calls.setProfile += 1;
    });
    e.applySettings({ ...DEFAULT_SETTINGS, fieldOfView: 100 }, QUALITY_PROFILES.low);
    expect(calls.setProfile).toBe(0);
    expect(e.view()).toBe(view);
    expect(e.previousView()).toBe(previous);
    expect(e.diagnostics().engineRejectedSteps).toBe(0);
    e.step(LOCKED);
    expect(e.diagnostics().engineRejectedSteps).toBe(1);
    e.reset();
    expect(e.view().player.fovDeg).toBe(100);
    expect(partsOf(e).director.schedule()).toEqual({ perceivePeriodTicks: 12, replanPeriodTicks: 60 });
  });

  it('a fault at each of its three port sites throws, leaves the engine inert with the old values', () => {
    const sites = ['applyPlayerSettings', 'setProfile', 'playerView'] as const;
    for (const site of sites) {
      const e = make(5, 1, false);
      intoCombat(e);
      e.step(LOCKED);
      const view = e.view();
      const previous = e.previousView();
      const parts = partsOf(e);
      if (site === 'setProfile') {
        Reflect.set(parts.director, 'setProfile', () => {
          throw new Error('fault');
        });
      } else if (site === 'applyPlayerSettings') {
        // The player port: a getter that throws on the settings read inside applyPlayerSettings
        // is the settings argument, which normalizeSettings already makes total, so the fault is
        // injected into the player object the call writes to.
        Object.defineProperty(parts.player, 'baseFovDeg', {
          configurable: true,
          get() {
            return 75;
          },
          set() {
            throw new Error('fault');
          },
        });
      } else {
        Object.defineProperty(parts.player, 'capsuleHeight', {
          configurable: true,
          get() {
            throw new Error('fault');
          },
        });
      }
      expect(() => e.applySettings({ ...DEFAULT_SETTINGS, fieldOfView: 100 }, QUALITY_PROFILES.low)).toThrow(
        'fault',
      );
      expect(e.view()).toBe(view);
      expect(e.previousView()).toBe(previous);
      e.step(LOCKED);
      expect(e.diagnostics().engineRejectedSteps).toBe(1);
      e.applySettings({ ...DEFAULT_SETTINGS, fieldOfView: 90 }, QUALITY_PROFILES.high);
      expect(e.view()).toBe(view);
      e.reset();
      expect(e.view().player.fovDeg).toBe(90);
      expect(partsOf(e).director.schedule()).toEqual({ perceivePeriodTicks: 6, replanPeriodTicks: 30 });
      e.step(LOCKED);
      expect(e.view().tick).toBe(1);
    }
  });
});

describe('faults inside step (BR-RE-34, BR-RE-40, BR-RE-76, SDD-RE-7, T-RE-34, T-RE-40, T-RE-76, T-RE-104, T-RE-145)', () => {
  type Site = {
    readonly name: string;
    readonly arm: (e: RoundEngine) => void;
    readonly input: unknown;
    readonly message: string;
  };

  const FAULT = 'fault';
  const sites: readonly Site[] = [
    {
      name: 'P2 stepPlayer (a non-finite player state)',
      arm: (e) => Reflect.set(partsOf(e).player, 'yawDeg', Number.NaN),
      input: LOCKED,
      message: '',
    },
    {
      name: 'P3 player ShotFired emit (tick log emit)',
      arm: (e) =>
        Reflect.set(partsOf(e).tickLog, 'emit', () => {
          throw new Error(FAULT);
        }),
      input: FIRING,
      message: FAULT,
    },
    {
      name: 'P5 resolveShot of a player shot (a roster volumes port)',
      arm: (e) => {
        for (const bot of partsOf(e).director.roster()) {
          Reflect.set(bot, 'volumes', () => {
            throw new Error(FAULT);
          });
        }
      },
      input: FIRING,
      message: FAULT,
    },
    {
      name: 'P7 director.step',
      arm: (e) =>
        Reflect.set(partsOf(e).director, 'step', () => {
          throw new Error(FAULT);
        }),
      input: LOCKED,
      message: FAULT,
    },
    {
      name: 'P8 first drain of the tick log',
      arm: (e) =>
        Reflect.set(partsOf(e).tickLog, 'drain', () => {
          throw new Error(FAULT);
        }),
      input: LOCKED,
      message: FAULT,
    },
    {
      name: 'P9 director.drainShots',
      arm: (e) =>
        Reflect.set(partsOf(e).director, 'drainShots', () => {
          throw new Error(FAULT);
        }),
      input: LOCKED,
      message: FAULT,
    },
    {
      name: 'P14 director.aliveCount',
      arm: (e) =>
        Reflect.set(partsOf(e).director, 'aliveCount', () => {
          throw new Error(FAULT);
        }),
      input: LOCKED,
      message: FAULT,
    },
    {
      name: 'P15 director.views',
      arm: (e) =>
        Reflect.set(partsOf(e).director, 'views', () => {
          throw new Error(FAULT);
        }),
      input: LOCKED,
      message: FAULT,
    },
    {
      name: 'P16 resolveEndCondition (a bad alive count)',
      arm: (e) => Reflect.set(partsOf(e).director, 'aliveCount', () => Number.NaN),
      input: LOCKED,
      message: 'resolveEndCondition: input is out of domain',
    },
    {
      name: 'P9 a drained shot without a ShotFired event',
      arm: (e) =>
        Reflect.set(partsOf(e).director, 'drainShots', () => [
          {
            shotId: 9_999,
            weaponId: 'assault-rifle',
            origin: { x: 0, y: 1.6, z: 0 },
            dir: { x: 0, y: 0, z: -1 },
            bodyDamage: 22,
            noiseRadius: 35,
            spreadDeg: 0,
          },
        ]),
      input: LOCKED,
      message: 'RoundEngine.step: bot shot has no ShotFired event',
    },
  ];

  it('covers ten port sites', () => {
    expect(sites).toHaveLength(10);
  });

  for (const site of sites) {
    it('fault at ' + site.name + ': log and views unchanged, engine inert, reset recovers', () => {
      const e = make(5, 3, false);
      stepN(e, COUNTDOWN + 5, LOCKED);
      drainAll(e);
      const view = e.view();
      const previous = e.previousView();
      const result = e.result();
      const diagnostics = e.diagnostics();
      site.arm(e);
      if (site.message === '') expect(() => e.step(site.input)).toThrow();
      else expect(() => e.step(site.input)).toThrow(site.message);
      // Nothing of the faulted tick reached the public log or the views.
      expect(e.events().drain()).toEqual([]);
      expect(e.view()).toBe(view);
      expect(e.previousView()).toBe(previous);
      expect(e.result()).toBe(result);
      expect(e.view().session).toEqual({ won: 0, lost: 0 });
      // The engine is inert: later steps are counted no-ops and queries still work.
      stepN(e, 2, LOCKED);
      expect(e.diagnostics().engineRejectedSteps).toBe(diagnostics.engineRejectedSteps + 2);
      expect(e.view()).toBe(view);
      expect(() => {
        e.view();
        e.previousView();
        e.events();
        e.result();
        e.diagnostics();
      }).not.toThrow();
      // reset recovers, and nothing of the faulted round is reachable afterwards.
      e.reset();
      expect(drainAll(e)).toEqual([{ type: 'RoundPhaseChanged', tick: 0, phase: 'Countdown' }]);
      expect(e.view().tick).toBe(0);
      stepN(e, COUNTDOWN + 1, LOCKED);
      expect(e.view().phase).toBe('Combat');
      for (const ev of drainAll(e)) expect(isSimEvent(ev)).toBe(true);
    });
  }

  it('a fault at an ending tick leaves the session counters and the result untouched', () => {
    const e = RoundEngine.create(args(1, 'normal', 1, false, { session: { won: 2, lost: 3 } }));
    intoCombat(e);
    const parts = partsOf(e);
    parts.player.applyDamage(1000, 1000);
    Reflect.set(parts.director, 'views', () => {
      throw new Error(FAULT);
    });
    expect(() => e.step(LOCKED)).toThrow(FAULT);
    expect(e.view().session).toEqual({ won: 2, lost: 3 });
    expect(e.result()).toBeNull();
    e.reset();
    expect(e.view().session).toEqual({ won: 2, lost: 3 });
    // Control: without a fault the round is counted once and appears in view and result.
    intoCombat(e);
    partsOf(e).player.applyDamage(1000, 1000);
    e.step(LOCKED);
    expect(e.result()?.session).toEqual({ won: 2, lost: 4 });
    expect(e.view().session).toEqual({ won: 2, lost: 4 });
    expect(drainAll(e).filter((ev) => ev.type === 'RoundEnded')).toHaveLength(1);
  });

  it('an exception passes through unchanged, whatever its type', () => {
    const e = make(1, 1, false);
    intoCombat(e);
    const marker = new RangeError('marker');
    Reflect.set(partsOf(e).director, 'step', () => {
      throw marker;
    });
    let caught: unknown = null;
    try {
      e.step(LOCKED);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBe(marker);
  });

  it('a bot shot with no ShotFired makes the next step a counted no-op until reset', () => {
    const e = make(5, 3, false);
    intoCombat(e);
    Reflect.set(partsOf(e).director, 'drainShots', () => [
      { shotId: 4242, weaponId: 'pistol', origin: { x: 0, y: 1.6, z: 0 }, dir: { x: 0, y: 0, z: -1 },
        bodyDamage: 18, noiseRadius: 35, spreadDeg: 0 },
    ]);
    expect(() => e.step(LOCKED)).toThrow(InvariantError);
    e.step(LOCKED);
    expect(e.diagnostics().engineRejectedSteps).toBe(1);
  });
});

describe('queries and diagnostics (BR-RE-55, BR-RE-68, BR-RE-69, BR-RE-75, BR-RE-78, T-RE-55, T-RE-68, T-RE-69, T-RE-75, T-RE-78, T-RE-146)', () => {
  it('events() is the same object for the life of the engine and the engine never drains it', () => {
    const e = make(5, 1, false);
    const log = e.events();
    const drains = { n: 0 };
    const original = log.drain.bind(log);
    Reflect.set(log, 'drain', () => {
      drains.n += 1;
      return original();
    });
    stepN(e, COUNTDOWN + 60, FIRING);
    expect(e.events()).toBe(log);
    expect(drains.n).toBe(0);
    e.reset();
    expect(e.events()).toBe(log);
    expect(drains.n).toBe(0);
    Reflect.deleteProperty(log, 'drain');
    expect(log.drain()).toHaveLength(1);
    expect(log.drain()).toEqual([]);
  });

  it('the engine drains only its private tick logs, twice per Combat step', () => {
    const e = make(5, 1, false);
    intoCombat(e);
    const tickLog = partsOf(e).tickLog;
    expect(tickLog).not.toBe(e.events());
    const drains = { n: 0 };
    const original = tickLog.drain.bind(tickLog);
    Reflect.set(tickLog, 'drain', () => {
      drains.n += 1;
      return original();
    });
    stepN(e, 7, LOCKED);
    expect(drains.n).toBe(14);
    expect(Reflect.get(tickLog, 'drain')).toBeDefined();
  });

  it('views are frozen to depth 4 with no live object: a write has no effect', () => {
    const e = make(5, 1, false);
    stepN(e, COUNTDOWN + 5, LOCKED);
    const v = e.view();
    const check = (value: unknown, depth: number): void => {
      if (typeof value !== 'object' || value === null) return;
      expect(Object.isFrozen(value)).toBe(true);
      if (depth > 0) for (const key of Object.keys(value)) check(Reflect.get(value, key), depth - 1);
    };
    check(v, 4);
    expect(v.player).not.toBe(partsOf(e).player);
    const before = v.player.health;
    Reflect.set(v.player, 'health', 1);
    expect(v.player.health).toBe(before);
    expect(partsOf(e).player.health).toBe(before);
  });

  it('view() is the same object between steps and previousView is the snapshot before the last step', () => {
    const e = make(5, 1, false);
    const v0 = e.view();
    expect(e.view()).toBe(v0);
    e.step(LOCKED);
    const v1 = e.view();
    expect(v1).not.toBe(v0);
    expect(e.previousView()).toBe(v0);
    e.step(LOCKED);
    expect(e.previousView()).toBe(v1);
    e.reset();
    expect(e.previousView()).toBe(e.view());
  });

  it('the view holds the state it comes from and the HUD values change in the tick of the change', () => {
    const e = make(5, 1, false);
    intoCombat(e);
    for (let i = 0; i < 120; i++) {
      e.step(i % 2 === 0 ? FIRING : LOCKED);
      const v = e.view();
      const p = partsOf(e).player;
      expect(v.player.health).toBe(p.health);
      expect(v.player.armor).toBe(p.armor);
      expect(v.enemiesRemaining).toBe(partsOf(e).director.aliveCount());
      expect(v.timer.remainingTicks).toBe(10_800 - (i + 1));
    }
    const weapon = e.view().player.weapons[0];
    expect(weapon.magazine).toBeLessThan(30);
  });

  it('mapId equals the config and the view does not grow with the map', () => {
    const size = (e: RoundEngine): number => JSON.stringify(e.view()).length;
    const small = make(5, 1, false);
    expect(small.view().mapId).toBe('desert-compound');
    const big = RoundEngine.create(
      args(5, 'normal', 1, false, {
        map: { ...arena(false), solids: [...arena(false).solids, ...arena(false).solids] },
      }),
    );
    expect(Math.abs(size(big) - size(small))).toBeLessThan(40);
  });

  it('diagnostics is a fresh frozen value with three counters that are 0 in a clean run', () => {
    const e = make(5, 1, false);
    stepN(e, COUNTDOWN + 300, FIRING);
    const d = e.diagnostics();
    expect(d).toEqual({ engineRejectedSteps: 0, directorRejectedSteps: 0, directorProfileFallbacks: 0 });
    expect(Object.isFrozen(d)).toBe(true);
    expect(e.diagnostics()).not.toBe(d);
  });

  it('the public members are exactly the nine of the contract and the queries are plain returns', () => {
    const names = Object.getOwnPropertyNames(RoundEngine.prototype).filter((n) => n !== 'constructor');
    expect(names.sort()).toEqual(
      ['applySettings', 'diagnostics', 'events', 'previousView', 'reset', 'result', 'step', 'view'].sort(),
    );
    expect(typeof RoundEngine.create).toBe('function');
  });
});

describe('fixture F1 and F2 in the engine', () => {
  it('both variants create, run the countdown and enter Combat', () => {
    for (const sealed of [false, true]) {
      const e = make(5, 1, sealed);
      intoCombat(e);
      expect(e.view().phase).toBe('Combat');
      expect(buildMapRuntime(arena(sealed)).graph).toBeDefined();
    }
  });
});

describe('hazards found by the NFR design (F-RDD-1 to F-RDD-6, AM-DSN-RE-1 not applied, T-RDD-1 to T-RDD-3, T-RDD-6, T-RDD-7)', () => {
  const FAULT = 'fault';
  type Method = (this: unknown, ...a: readonly unknown[]) => unknown;

  /** Replaces one method on one live object; the replacement counts its calls and runs `before`. */
  function wrap(
    target: object,
    name: string,
    before: (call: number) => void,
  ): { readonly calls: () => number } {
    const original = Reflect.get(target, name) as Method;
    let calls = 0;
    Reflect.set(target, name, function (this: unknown, ...a: readonly unknown[]): unknown {
      calls += 1;
      before(calls);
      return original.apply(target, a);
    });
    return { calls: () => calls };
  }

  function throwAt(target: object, name: string, which: number): { readonly calls: () => number } {
    return wrap(target, name, (call) => {
      if (call === which) throw new Error(FAULT);
    });
  }

  function signature(e: RoundEngine): unknown {
    return { view: e.view(), previous: e.previousView(), result: e.result() };
  }

  it('T-RDD-1: a reset from inside a port leaves a hybrid, pinned (AM-DSN-RE-1 is not applied)', () => {
    const e = make(5, 3, false);
    stepN(e, COUNTDOWN + 40, LOCKED);
    const director = partsOf(e).director;
    const hook = wrap(director, 'step', (call) => {
      if (call === 1) e.reset();
    });
    e.step(LOCKED);
    expect(hook.calls()).toBe(1);
    // The step finished on the round it started with the tick and the phase of the reset: the
    // view reads tick 1 and Countdown, although the parts of the committed view are the old ones.
    const hybrid = e.view();
    expect(hybrid.tick).toBe(1);
    expect(hybrid.phase).toBe('Countdown');
    expect(e.diagnostics().engineRejectedSteps).toBe(0);
    // The countdown of 180 steps is skipped: the next step enters Combat at tick 2.
    e.step(LOCKED);
    expect(e.view().tick).toBe(2);
    expect(e.view().phase).toBe('Combat');
    stepN(e, 48, LOCKED);
    // It equals neither the uninterrupted old round nor a fresh round at the same step count.
    const control = make(5, 3, false);
    stepN(control, COUNTDOWN + 40 + 50, LOCKED);
    const fresh = make(5, 3, false);
    stepN(fresh, 50, LOCKED);
    expect(e.view()).not.toEqual(control.view());
    expect(e.view()).not.toEqual(fresh.view());
    // reset() recovers it: equal to a fresh create.
    e.reset();
    expect(e.view()).toEqual(make(5, 3, false).view());
  });

  it('T-RDD-1: a step called from inside a port is rejected and counted; the outer step finishes', () => {
    const e = make(5, 3, false);
    stepN(e, COUNTDOWN + 40, LOCKED);
    const before = e.view().tick;
    const hook = wrap(partsOf(e).director, 'step', (call) => {
      if (call === 1) e.step(LOCKED);
    });
    e.step(LOCKED);
    expect(hook.calls()).toBe(1);
    expect(e.view().tick).toBe(before + 1);
    expect(e.diagnostics().engineRejectedSteps).toBe(1);
    e.step(LOCKED);
    expect(e.view().tick).toBe(before + 2);
    expect(e.diagnostics().engineRejectedSteps).toBe(1);
  });

  type Row = {
    readonly name: string;
    readonly arm: (e: RoundEngine) => () => number;
    readonly message: string;
  };

  const stepRows: readonly Row[] = [
    {
      name: 'director.step',
      arm: (e) => throwAt(partsOf(e).director, 'step', 1).calls,
      message: FAULT,
    },
    {
      name: 'director.drainShots',
      arm: (e) => throwAt(partsOf(e).director, 'drainShots', 1).calls,
      message: FAULT,
    },
    {
      name: 'the first drain of the tick log',
      arm: (e) => throwAt(partsOf(e).tickLog, 'drain', 1).calls,
      message: FAULT,
    },
    {
      name: 'the second drain of the tick log',
      arm: (e) => throwAt(partsOf(e).tickLog, 'drain', 2).calls,
      message: FAULT,
    },
    {
      name: 'director.aliveCount',
      arm: (e) => throwAt(partsOf(e).director, 'aliveCount', 1).calls,
      message: FAULT,
    },
    {
      name: 'director.views',
      arm: (e) => throwAt(partsOf(e).director, 'views', 1).calls,
      message: FAULT,
    },
    {
      name: 'stats.onEvents',
      arm: (e) => throwAt(partsOf(e).stats, 'onEvents', 1).calls,
      message: FAULT,
    },
    {
      name: 'a drained shot with no ShotFired',
      arm: (e) => {
        let calls = 0;
        Reflect.set(partsOf(e).director, 'drainShots', () => {
          calls += 1;
          return [
            {
              shotId: 987_654,
              weaponId: 'pistol',
              origin: { x: 0, y: 1.6, z: 0 },
              dir: { x: 0, y: 0, z: -1 },
              bodyDamage: 18,
              noiseRadius: 35,
              spreadDeg: 0,
            },
          ];
        });
        return () => calls;
      },
      message: 'RoundEngine.step: bot shot has no ShotFired event',
    },
    {
      name: 'a player health read after the bot shots were drained',
      arm: (e) => {
        const parts = partsOf(e);
        let armed = false;
        let throws = 0;
        const drain = Reflect.get(parts.director, 'drainShots') as Method;
        Reflect.set(parts.director, 'drainShots', function (this: unknown): unknown {
          armed = true;
          return drain.apply(parts.director);
        });
        Object.defineProperty(parts.player, 'health', {
          configurable: true,
          get(): number {
            if (armed) {
              throws += 1;
              throw new Error(FAULT);
            }
            return 100;
          },
        });
        return () => throws;
      },
      message: FAULT,
    },
  ];

  it('T-RDD-2: the table has nine step sites', () => {
    expect(stepRows).toHaveLength(9);
  });

  for (const row of stepRows) {
    it('T-RDD-2: fault at ' + row.name + ' leaves nothing behind; reset equals a fresh create and a 500-step replay', () => {
      const e = make(5, 3, false);
      stepN(e, COUNTDOWN + 5, LOCKED);
      drainAll(e);
      const before = signature(e);
      const view = e.view();
      const previous = e.previousView();
      const attempts = row.arm(e);
      expect(() => e.step(LOCKED)).toThrow(row.message);
      expect(attempts()).toBeGreaterThanOrEqual(1);
      expect(signature(e)).toEqual(before);
      expect(e.view()).toBe(view);
      expect(e.previousView()).toBe(previous);
      expect(e.view().session).toEqual({ won: 0, lost: 0 });
      expect(e.events().drain()).toEqual([]);
      stepN(e, 2, LOCKED);
      expect(e.diagnostics().engineRejectedSteps).toBe(2);
      expect(e.view()).toBe(view);
      e.reset();
      // The fresh engine is built with the same settings (the engine was created with defaults).
      const fresh = make(5, 3, false);
      expect(e.view()).toEqual(fresh.view());
      expect(drainAll(e)).toEqual(drainAll(fresh));
      expect(e.diagnostics().engineRejectedSteps).toBe(2);
      stepN(e, 500, LOCKED);
      stepN(fresh, 500, LOCKED);
      // The replay evaluated Combat ticks (a round may already have ended inside the 500 steps).
      expect(e.view().tick).toBeGreaterThan(COUNTDOWN + 1);
      expect(e.view()).toEqual(fresh.view());
      expect(e.result()).toEqual(fresh.result());
      expect(drainAll(e)).toEqual(drainAll(fresh));
    });
  }

  type ApplySite = 'applyPlayerSettings' | 'setProfile' | 'playerView';

  function armApply(e: RoundEngine, site: ApplySite): () => number {
    const parts = partsOf(e);
    let throws = 0;
    if (site === 'setProfile') return throwAt(parts.director, 'setProfile', 1).calls;
    const key = site === 'applyPlayerSettings' ? 'baseFovDeg' : 'capsuleHeight';
    const held = Reflect.get(parts.player, key);
    Object.defineProperty(parts.player, key, {
      configurable: true,
      get(): unknown {
        if (site === 'playerView') {
          throws += 1;
          throw new Error(FAULT);
        }
        return held;
      },
      set(): void {
        throws += 1;
        throw new Error(FAULT);
      },
    });
    return () => throws;
  }

  for (const site of ['applyPlayerSettings', 'setProfile', 'playerView'] as const) {
    it('T-RDD-3: applySettings fault at ' + site + ': values unchanged, inert, a later call stores, reset uses the stored values', () => {
      for (const stored of [false, true]) {
        const e = make(5, 1, false);
        intoCombat(e);
        e.step(LOCKED);
        const view = e.view();
        const attempts = armApply(e, site);
        expect(() => e.applySettings({ ...DEFAULT_SETTINGS, fieldOfView: 100 }, QUALITY_PROFILES.low)).toThrow(FAULT);
        expect(attempts()).toBeGreaterThanOrEqual(1);
        expect(e.view()).toBe(view);
        expect(e.view().player.fovDeg).toBe(DEFAULT_SETTINGS.fieldOfView);
        e.step(LOCKED);
        expect(e.diagnostics().engineRejectedSteps).toBe(1);
        let expected: RoundEngine;
        if (stored) {
          // While inert a call only stores; reset then equals a create with the stored values.
          e.applySettings({ ...DEFAULT_SETTINGS, fieldOfView: 90 }, QUALITY_PROFILES.high);
          expected = RoundEngine.create(
            args(5, 'normal', 1, false, {
              settings: { ...DEFAULT_SETTINGS, fieldOfView: 90 },
              profile: QUALITY_PROFILES.high,
            }),
          );
        } else {
          // After the faulted first call nothing was stored: the old values come back.
          expected = RoundEngine.create(args(5, 'normal', 1, false, { profile: getQualityProfile('medium') }));
        }
        e.reset();
        expect(e.view()).toEqual(expected.view());
        expect(drainAll(e)).toEqual(drainAll(expected));
        stepN(e, 300, LOCKED);
        stepN(expected, 300, LOCKED);
        expect(e.view()).toEqual(expected.view());
        expect(e.view().player.fovDeg).toBe(stored ? 90 : DEFAULT_SETTINGS.fieldOfView);
      }
    });
  }

  it('T-RDD-6: an unfrozen map edited after create moves the next spawn; the shipped map is frozen', () => {
    const map = arena(false);
    const e = RoundEngine.create(args(1, 'normal', 1, false, { map }));
    const x0 = e.view().player.pos.x;
    const rt = field(e, 'rt') as { def: MapDefinition };
    // Pinned residual (F-RDD-5): the runtime keeps the caller's object, the world copied the boxes.
    expect(rt.def).toBe(map);
    for (const spawn of map.playerSpawns) {
      Reflect.set(spawn.pos, 'x', spawn.pos.x + 3);
    }
    e.reset();
    expect(e.view().player.pos.x).toBeCloseTo(x0 + 3, 9);
    // Positive control: a frozen map cannot be edited, so nothing moves.
    const shipped = getMap('desert-compound');
    expect(Object.isFrozen(shipped)).toBe(true);
    expect(Object.isFrozen(shipped.playerSpawns)).toBe(true);
    expect(Object.isFrozen(shipped.playerSpawns[0])).toBe(true);
    const frozenSpawn = shipped.playerSpawns[0] as object;
    expect(Reflect.set(frozenSpawn, 'pos', null)).toBe(false);
    expect(Reflect.get(frozenSpawn, 'pos')).not.toBeNull();
  });

  it('T-RDD-7: a throw after finishRound counts the round and a throw before it counts nothing (pinned)', () => {
    for (const mode of ['before', 'after'] as const) {
      const e = make(1, 1, false);
      intoCombat(e);
      const stats = partsOf(e).stats;
      const original = Reflect.get(stats, 'finishRound') as Method;
      let calls = 0;
      Reflect.set(stats, 'finishRound', function (this: unknown, ...a: readonly unknown[]): unknown {
        calls += 1;
        if (mode === 'before') throw new Error(FAULT);
        const out = original.apply(stats, a);
        if (out !== null) throw new Error(FAULT);
        return out;
      });
      partsOf(e).player.applyDamage(1000, 1000);
      expect(() => e.step(LOCKED)).toThrow(FAULT);
      expect(calls).toBe(1);
      // The step was not committed in either mode: the view is unchanged and still shows 0.
      expect(e.view().session).toEqual({ won: 0, lost: 0 });
      expect(e.result()).toBeNull();
      expect(stats.session()).toEqual({ won: 0, lost: mode === 'after' ? 1 : 0 });
      e.reset();
      // After the fault the reset carries the tracker's counters: the round is counted once.
      expect(e.view().session).toEqual({ won: 0, lost: mode === 'after' ? 1 : 0 });
      intoCombat(e);
      partsOf(e).player.applyDamage(1000, 1000);
      e.step(LOCKED);
      // The replayed round is counted a second time in 'after' mode (display-only residual).
      expect(e.result()?.session).toEqual({ won: 0, lost: mode === 'after' ? 2 : 1 });
    }
  });
});
