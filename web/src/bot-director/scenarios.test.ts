// Whole-unit runs on the real maps with the real bot-ai, nav graph and collision world (T-BD-60,
// T-BD-61, T-BD-114, T-BD-115; rules BR-BD-50, BR-BD-51, BR-BD-60, BR-BD-61; SEC-BD-13, F-BDN-10).
//
// The map runtime is built once per file because a graph build costs about half a second.

import { describe, expect, it } from 'vitest';
import { EventLog, createRng } from '../sim-core/index';
import type { SimEvent, Vec3 } from '../sim-core/index';
import { BOT_COUNTS, DIFFICULTIES } from '../match-setup/index';
import { MAP_CATALOG, buildMapRuntime, getMap } from '../maps/index';
import type { MapDefinition, MapRuntime } from '../maps/index';
import { QUALITY_PROFILES } from '../quality-profile/index';
import { BOT_STATES } from '../bot-ai/index';
import type { BotContext } from '../bot-ai/index';
import { BotDirector } from './bot-director';
import { spawnBots } from './spawn-bots';
import type { SpawnBotsArgs } from './spawn-bots';

// ---- fixture ----
const DEFS: readonly MapDefinition[] = MAP_CATALOG.filter((e) => e.availability.available === true).map((e) => getMap(e.id));
const RUNTIMES = new Map<string, MapRuntime>();
function runtimeOf(def: MapDefinition): MapRuntime {
  const known = RUNTIMES.get(def.id);
  if (known !== undefined) return known;
  const made = buildMapRuntime(def);
  RUNTIMES.set(def.id, made);
  return made;
}

interface Player {
  id: string;
  alive: boolean;
  pos: Vec3;
  height: number;
  radius: number;
}
const playerAt = (pos: Vec3): Player => ({ id: 'player', alive: true, pos, height: 1.8, radius: 0.35 });

interface Run {
  readonly director: BotDirector;
  readonly log: EventLog;
  readonly start: readonly Vec3[];
  /** The largest distance each bot reached from its spawn point. */
  readonly farthest: number[];
}

function play(def: MapDefinition, count: number, difficulty: string, seed: number, ticks: number, player: Player, profile = QUALITY_PROFILES.medium): Run {
  const rt = runtimeOf(def);
  const bots = spawnBots({
    config: { mapId: def.id, botCount: count, difficulty },
    map: def,
    playerSpawn: def.playerSpawns[0],
    rng: createRng(seed),
  } as unknown as SpawnBotsArgs);
  const director = new BotDirector(bots, profile);
  const log = new EventLog({ retainAll: true });
  const start = director.views().map((x) => x.pos);
  const farthest = start.map(() => 0);
  let shotIds = 0;
  for (let tick = 0; tick < ticks; tick++) {
    const ctx: BotContext = { world: rt.world, nav: rt.graph, player, noises: [], tick, log, nextShotId: () => shotIds++ };
    director.step(ctx);
    const views = director.views();
    for (let i = 0; i < views.length; i++) {
      const a = views[i]?.pos;
      const b = start[i];
      if (a !== undefined && b !== undefined) farthest[i] = Math.max(farthest[i] ?? 0, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
    }
  }
  return { director, log, start, farthest };
}

const playerSpot = (def: MapDefinition): Player => playerAt(def.playerSpawns[0]?.pos ?? { x: 0, y: 0, z: 0 });
// ---- end of fixture ----

describe('60 seconds with 20 bots on every available map (T-BD-60, T-BD-115, BR-BD-60, BR-BD-51)', () => {
  it('no exception, every state known, every position finite and inside the bounds, nobody lost, every bot moved', () => {
    expect(DEFS.length).toBeGreaterThanOrEqual(1);
    let maps = 0;
    for (const def of DEFS) {
      const run = play(def, 20, 'hard', 3, 3600, playerSpot(def));
      const views = run.director.views();
      expect(views.length).toBe(20);
      let moved = 0;
      for (let i = 0; i < views.length; i++) {
        const view = views[i];
        expect(view).toBeDefined();
        if (view === undefined) continue;
        expect(BOT_STATES as readonly string[]).toContain(view.state);
        for (const n of [view.pos.x, view.pos.y, view.pos.z]) expect(Number.isFinite(n)).toBe(true);
        expect(view.pos.x).toBeGreaterThanOrEqual(def.bounds.min.x);
        expect(view.pos.x).toBeLessThanOrEqual(def.bounds.max.x);
        expect(view.pos.z).toBeGreaterThanOrEqual(def.bounds.min.z);
        expect(view.pos.z).toBeLessThanOrEqual(def.bounds.max.z);
        expect(view.pos.y).toBeGreaterThanOrEqual(def.bounds.min.y);
        expect(view.pos.y).toBeLessThanOrEqual(def.bounds.max.y);
        // T-BD-115: a silently inert roster fails here.
        expect(run.farthest[i] ?? 0, 'bot ' + i + ' moved at least 1 m from its spawn').toBeGreaterThanOrEqual(1);
        moved += 1;
      }
      expect(moved).toBe(20);
      expect(run.director.aliveCount()).toBe(20);
      expect(run.director.counters()).toEqual({ rejectedSteps: 0, profileFallbacks: 0 });
      // No bot fires more than its 30 + 90 rounds in a 60 s round.
      const perShooter = new Map<string, number>();
      for (const e of run.log.all) {
        if (e.type === 'ShotFired') perShooter.set(e.shooterId, (perShooter.get(e.shooterId) ?? 0) + 1);
      }
      for (const n of perShooter.values()) expect(n).toBeLessThanOrEqual(120);
      const queued = run.director.drainShots();
      expect(queued.length).toBe([...perShooter.values()].reduce((a, b) => a + b, 0));
      maps += 1;
    }
    expect(maps).toBe(DEFS.length);
  }, 30000);
});

describe('every count on every available map (T-BD-61, BR-BD-61)', () => {
  it('creates that many live bots and survives 600 ticks', () => {
    let evaluated = 0;
    for (const def of DEFS) {
      for (const count of BOT_COUNTS) {
        const run = play(def, count, 'normal', count, 600, playerSpot(def));
        expect(run.director.views().length).toBe(count);
        expect(run.director.aliveCount()).toBe(count);
        expect(run.director.counters().rejectedSteps).toBe(0);
        evaluated += 1;
      }
    }
    expect(evaluated).toBe(DEFS.length * BOT_COUNTS.length);
    expect(BOT_COUNTS.length).toBe(8);
  }, 30000);

  it('every difficulty runs 600 ticks without an exception', () => {
    let evaluated = 0;
    for (const difficulty of DIFFICULTIES) {
      const run = play(getMap('desert-compound'), 10, difficulty, 4, 600, playerSpot(getMap('desert-compound')));
      expect(run.director.aliveCount()).toBe(10);
      evaluated += 1;
    }
    expect(evaluated).toBe(3);
  }, 30000);
});

describe('non-interference (T-BD-114, SEC-BD-13)', () => {
  // A player that no bot can see or hear (far beyond the 50 m sight range, silent) must not change
  // anything the bots do, wherever it stands.
  const snapshot = (run: Run): string => JSON.stringify(run.log.all as readonly SimEvent[]) + JSON.stringify(run.director.views()) + JSON.stringify(run.director.counters());

  it('two hidden positions give deep-equal logs, views and counters; a visible player differs', () => {
    const def = getMap('desert-compound');
    const a = play(def, 8, 'hard', 7, 600, playerAt({ x: 5000, y: 0, z: 5000 }));
    const b = play(def, 8, 'hard', 7, 600, playerAt({ x: -3000, y: 0, z: 4000 }));
    expect(snapshot(a)).toBe(snapshot(b));
    // Control: the player stands where a bot of the same roster starts. It sees the player at once.
    const spot = a.start[0] ?? { x: 0, y: 0, z: 0 };
    const near = play(def, 8, 'hard', 7, 600, playerAt({ x: spot.x + 0.01, y: spot.y, z: spot.z + 0.01 }));
    expect(snapshot(near)).not.toBe(snapshot(a));
  }, 30000);
});

describe('determinism on the real maps (T-BD-50, BR-BD-52)', () => {
  it('two runs with the same seed give deep-equal views, shots and events', () => {
    const def = getMap('desert-compound');
    const once = (): string => {
      const run = play(def, 10, 'normal', 11, 900, playerSpot(def));
      return JSON.stringify(run.log.all) + JSON.stringify(run.director.views()) + JSON.stringify(run.director.drainShots());
    };
    expect(once()).toBe(once());
  }, 30000);
});
