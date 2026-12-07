import { describe, expect, it } from 'vitest';
import { BOT_STATES, type BotStateName } from '../../src/ai/brain';
import type { Difficulty, MapId } from '../../src/config/gameConfig';
import { GameSimulation } from '../../src/game/simulation';
import { getMapDefinition } from '../../src/maps';
import { emptyInputFrame } from '../../src/player/inputFrame';
import { ScriptedPlayer } from '../helpers/scriptedPlayer';

const DT = 1 / 60;

function createSim(map: MapId, bots: number, difficulty: Difficulty, seed: number): GameSimulation {
  return new GameSimulation({ map: getMapDefinition(map), difficulty, botCount: bots, roundDuration: 300, seed, countdown: 0.05 });
}

interface RunSummary {
  visited: Set<BotStateName>;
  maxStuck: number;
  maxSearchesPerFrame: number;
  damageToPlayer: number;
  outcome: string | null;
  botDistance: number;
}

function runRound(sim: GameSimulation, seconds: number, scripted = true): RunSummary {
  const player = new ScriptedPlayer(sim);
  player.strafe = true;
  const visited = new Set<BotStateName>(['patrol']);
  sim.events.on('botStateChanged', (e) => visited.add(e.to));
  let damage = 0;
  sim.events.on('playerDamaged', (e) => (damage += e.amount));
  const start = sim.bots.map((b) => ({ ...b.position }));
  let maxSearches = 0;
  for (let t = 0; t < seconds && sim.round.phase !== 'ended'; t += DT) {
    sim.step(DT, scripted ? player.frame(DT) : emptyInputFrame());
    maxSearches = Math.max(maxSearches, sim.scheduler.searchesLastFrame);
  }
  const botDistance = Math.max(...sim.bots.map((b, i) => Math.hypot(b.position.x - start[i]!.x, b.position.z - start[i]!.z)));
  return {
    visited,
    maxStuck: Math.max(...sim.bots.map((b) => b.maxStuckDuration)),
    maxSearchesPerFrame: maxSearches,
    damageToPlayer: damage,
    outcome: sim.round.outcome,
    botDistance,
  };
}

describe('bot AI in full headless rounds', () => {
  it.each([
    ['desert', 1],
    ['desert', 5],
    ['warehouse', 10],
    ['desert', 20],
    ['warehouse', 20],
  ] as const)('%s with %i bots: bots navigate, fight, never stay stuck and searches are time-sliced', (map, bots) => {
    const sim = createSim(map, bots, 'normal', 100 + bots);
    const summary = runRound(sim, 120);
    expect(summary.botDistance).toBeGreaterThan(5);
    expect(summary.maxStuck).toBeLessThan(5);
    expect(summary.maxSearchesPerFrame).toBeLessThanOrEqual(3);
    expect(summary.visited.has('engage')).toBe(true);
  });

  it('every one of the seven states is exercised across a set of rounds', () => {
    const visited = new Set<BotStateName>();
    let seed = 1;
    for (const map of ['desert', 'warehouse'] as const) {
      for (const difficulty of ['normal', 'hard'] as const) {
        const summary = runRound(createSim(map, 8, difficulty, seed++), 150);
        summary.visited.forEach((s) => visited.add(s));
      }
    }
    for (const state of BOT_STATES) expect(visited.has(state), `state ${state}`).toBe(true);
  });

  it('bots find, engage, damage and can kill an idle player', () => {
    const sim = createSim('warehouse', 5, 'normal', 77);
    const summary = runRound(sim, 180, false);
    expect(summary.damageToPlayer).toBeGreaterThan(0);
    expect(summary.outcome).toBe('defeat');
  });

  it('bots never fire at a player hidden behind solid geometry', () => {
    const sim = createSim('desert', 1, 'hard', 5);
    for (let i = 0; i < 10 && sim.round.phase !== 'live'; i++) sim.step(DT, emptyInputFrame());
    const bot = sim.bots[0]!;
    // Player hidden north of the platform; bot south of it on the stairs axis, facing north.
    sim.player.body.position.x = 0;
    sim.player.body.position.z = -5;
    sim.player.body.height = 1.15; // crouched behind the 3 m platform
    sim.player.crouching = true;
    bot.body.position.x = 0;
    bot.body.position.z = 14;
    bot.yaw = 0;
    bot.aimYaw = 0;
    let shotsAtPlayer = 0;
    sim.events.on('shot', (e) => {
      if (e.shooterId !== sim.player.id) shotsAtPlayer++;
    });
    let sawPlayer = false;
    for (let i = 0; i < 60 * 3; i++) {
      // Hold both in place so the line of sight stays blocked.
      sim.player.body.position.x = 0;
      sim.player.body.position.z = -5;
      bot.body.position.x = 0;
      bot.body.position.z = 14;
      sim.step(DT, { ...emptyInputFrame(), crouch: true });
      sawPlayer ||= bot.seesTarget;
    }
    expect(sawPlayer).toBe(false);
    expect(shotsAtPlayer).toBe(0);
    expect(sim.player.health).toBe(100);
  });

  it('bots investigate the position of gunfire they hear', () => {
    const sim = createSim('desert', 3, 'normal', 8);
    for (let i = 0; i < 10 && sim.round.phase !== 'live'; i++) sim.step(DT, emptyInputFrame());
    for (const bot of sim.bots) {
      bot.body.position.x = -21;
      bot.body.position.z = -2;
    }
    sim.player.body.position.x = -21;
    sim.player.body.position.z = 13;
    sim.player.yaw = Math.PI; // facing away (south)
    sim.player.pitch = -0.6;
    sim.step(DT, { ...emptyInputFrame(), fire: true });
    sim.step(DT, emptyInputFrame());
    expect(sim.bots.some((b) => b.state === 'investigate' || b.state === 'engage')).toBe(true);
  });
});

describe('difficulty changes real behaviour', () => {
  /** Lets a lone bot shoot at a stationary, invulnerable player in the open and measures hits. */
  function accuracy(difficulty: Difficulty): { hitRate: number; firstShotDelay: number } {
    const sim = createSim('desert', 1, difficulty, 42);
    for (let i = 0; i < 10 && sim.round.phase !== 'live'; i++) sim.step(DT, emptyInputFrame());
    const bot = sim.bots[0]!;
    let hits = 0;
    let shots = 0;
    let firstShot = -1;
    const start = sim.time;
    sim.events.on('shot', (e) => {
      if (e.shooterId === sim.player.id) return;
      shots++;
      if (firstShot < 0) firstShot = sim.time - start;
      if (e.hitTargetId === sim.player.id) hits++;
    });
    for (let i = 0; i < 60 * 25; i++) {
      sim.player.health = 100;
      sim.player.armor = 100;
      sim.player.body.position.x = 30;
      sim.player.body.position.z = 30;
      if (i === 0) {
        bot.body.position.x = 30;
        bot.body.position.z = 12;
        bot.yaw = Math.PI;
        bot.aimYaw = Math.PI;
      }
      sim.step(DT, emptyInputFrame());
    }
    return { hitRate: shots > 0 ? hits / shots : 0, firstShotDelay: firstShot };
  }

  it('hard bots react faster and hit more often than easy bots; nobody is perfect', () => {
    const easy = accuracy('easy');
    const hard = accuracy('hard');
    expect(hard.firstShotDelay).toBeGreaterThan(0);
    expect(hard.firstShotDelay).toBeLessThan(easy.firstShotDelay);
    expect(hard.hitRate).toBeGreaterThan(easy.hitRate);
    expect(hard.hitRate).toBeLessThan(1);
  });
});
