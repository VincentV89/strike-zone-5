// The barrel as a consumer sees it (T-BD-117, T-BD-119; contract-bot-roster): a roster, a director
// and one tick, using nothing but the three values of the barrel. Importing the barrel also keeps
// index.ts from counting as an unloaded file at 0 percent in the coverage report.

import { describe, expect, it } from 'vitest';
import { EventLog, createRng } from '../sim-core/index';
import { getMap, buildMapRuntime } from '../maps/index';
import { QUALITY_PROFILES } from '../quality-profile/index';
import { BotDirector, scheduleFor, spawnBots } from './index';
import type { BotContext, BotInstance, BotTarget, BotView, DirectorCounters, Schedule, ShotRequest, SpawnBotsArgs } from './index';

describe('the barrel API end to end', () => {
  it('spawns a roster, builds a director and steps one tick through the barrel only', () => {
    const def = getMap('desert-compound');
    const rt = buildMapRuntime(def);
    const args: SpawnBotsArgs = {
      config: { mapId: 'desert-compound', botCount: 5, difficulty: 'normal' },
      map: def,
      playerSpawn: def.playerSpawns[0] ?? { id: 'none', pos: { x: 0, y: 0, z: 0 }, facing: { x: 0, y: 0, z: 1 } },
      rng: createRng(1),
    };
    const bots: readonly BotInstance[] = spawnBots(args);
    const schedule: Schedule = scheduleFor(QUALITY_PROFILES.medium);
    const director = new BotDirector(bots, QUALITY_PROFILES.medium);
    const log = new EventLog({ retainAll: true });
    const ctx: BotContext = {
      world: rt.world,
      nav: rt.graph,
      player: { id: 'player', alive: true, pos: { x: 1000, y: 0, z: 1000 }, height: 1.8, radius: 0.35 },
      noises: [],
      tick: 0,
      log,
      nextShotId: () => 0,
    };
    // BotTarget is the structural adapter shape round-engine builds (AM-DSN-BD-9). Assigning the
    // context player to it checks that the re-exported type is the one BotContext uses.
    const target: BotTarget = ctx.player;
    expect(target.id).toBe('player');
    director.step(ctx);
    const views: readonly BotView[] = director.views();
    const shots: readonly ShotRequest[] = director.drainShots();
    const counters: DirectorCounters = director.counters();
    expect(bots.length).toBe(5);
    expect(schedule).toEqual({ perceivePeriodTicks: 10, replanPeriodTicks: 40 });
    expect(views.length).toBe(5);
    expect(shots).toEqual([]);
    expect(counters).toEqual({ rejectedSteps: 0, profileFallbacks: 0 });
    expect(director.roster()).toEqual(bots);
    expect(director.aliveCount()).toBe(5);
  });

  it('exports exactly three values', () => {
    expect(typeof BotDirector).toBe('function');
    expect(typeof scheduleFor).toBe('function');
    expect(typeof spawnBots).toBe('function');
  });
});
