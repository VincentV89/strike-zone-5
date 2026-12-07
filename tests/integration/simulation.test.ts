import { describe, expect, it } from 'vitest';
import { BOT_COUNT_OPTIONS, MAP_IDS } from '../../src/config/gameConfig';
import { GameSimulation } from '../../src/game/simulation';
import { getMapDefinition } from '../../src/maps';
import { emptyInputFrame, type PlayerInputFrame } from '../../src/player/inputFrame';
import { pitchTowards, yawTowards } from '../../src/core/math';

const DT = 1 / 60;

function createSim(options: Partial<{ map: (typeof MAP_IDS)[number]; bots: number; duration: number; seed: number }> = {}) {
  return new GameSimulation({
    map: getMapDefinition(options.map ?? 'desert'),
    difficulty: 'normal',
    botCount: options.bots ?? 1,
    roundDuration: options.duration ?? 180,
    seed: options.seed ?? 11,
    countdown: 0.05,
  });
}

function goLive(sim: GameSimulation): void {
  for (let i = 0; i < 10 && sim.round.phase !== 'live'; i++) sim.step(DT, emptyInputFrame());
}

/** Puts the single bot at a known spot with AI frozen and aims the player at it. */
function lineUp(sim: GameSimulation, botX: number, botZ: number, part: 'head' | 'body' = 'body') {
  const bot = sim.bots[0]!;
  sim.botsFrozen = true;
  bot.body.position.x = botX;
  bot.body.position.z = botZ;
  bot.updateHitboxes();
  const eye = sim.player.eyePosition({ x: 0, y: 0, z: 0 });
  const box = part === 'head' ? bot.headBox : bot.bodyBox;
  const target = { x: botX, y: (box.minY + box.maxY) / 2, z: botZ };
  sim.player.yaw = yawTowards(eye, target);
  sim.player.pitch = pitchTowards(eye, target);
  return bot;
}

function fire(sim: GameSimulation, frames = 1): void {
  const input: PlayerInputFrame = { ...emptyInputFrame(), fire: true };
  for (let i = 0; i < frames; i++) sim.step(DT, input);
}

describe('simulation setup', () => {
  it.each(MAP_IDS.flatMap((m) => BOT_COUNT_OPTIONS.map((n) => [m, n] as const)))('%s spawns exactly %i bots', (map, n) => {
    const sim = createSim({ map, bots: n, seed: n });
    expect(sim.bots.length).toBe(n);
    expect(sim.botsRemaining).toBe(n);
    expect(new Set(sim.bots.map((b) => b.id)).size).toBe(n);
  });

  it('rejects invalid bot counts', () => {
    expect(() => createSim({ bots: 0 })).toThrow();
    expect(() => createSim({ bots: 21 })).toThrow();
  });

  it('player starts with 100 health, 100 armor and all three weapons', () => {
    const sim = createSim();
    expect(sim.player.health).toBe(100);
    expect(sim.player.armor).toBe(100);
    expect(sim.player.inventory.weapons.length).toBe(3);
  });

  it('neither player movement nor bot AI runs during the countdown', () => {
    const sim = new GameSimulation({ map: getMapDefinition('desert'), difficulty: 'hard', botCount: 3, roundDuration: 120, seed: 3, countdown: 3 });
    const start = { ...sim.player.position };
    const botStart = sim.bots.map((b) => ({ ...b.position }));
    for (let i = 0; i < 60 * 2; i++) sim.step(DT, { ...emptyInputFrame(), moveZ: 1, fire: true });
    expect(sim.round.phase).toBe('countdown');
    expect(sim.player.position).toEqual(start);
    expect(sim.stats.shotsFired).toBe(0);
    sim.bots.forEach((b, i) => expect(b.position).toEqual(botStart[i]));
  });
});

describe('player combat', () => {
  it('a body shot damages the bot, counts a hit and consumes one round', () => {
    const sim = createSim();
    goLive(sim);
    const bot = lineUp(sim, sim.player.position.x, sim.player.position.z - 8);
    fire(sim);
    expect(sim.player.inventory.current.magazine).toBe(29);
    expect(bot.health).toBeLessThan(100);
    expect(sim.stats.shotsHit).toBe(1);
    expect(sim.stats.headshots).toBe(0);
  });

  it('a headshot registers and deals at least double damage', () => {
    const body = createSim();
    goLive(body);
    const b1 = lineUp(body, body.player.position.x, body.player.position.z - 8, 'body');
    fire(body);
    const head = createSim();
    goLive(head);
    const b2 = lineUp(head, head.player.position.x, head.player.position.z - 8, 'head');
    fire(head);
    expect(head.stats.headshots).toBe(1);
    expect(100 - b2.health).toBeGreaterThanOrEqual(2 * (100 - b1.health));
  });

  it('shots cannot pass through walls', () => {
    const sim = createSim();
    goLive(sim);
    // Player south of the central platform, bot directly behind it.
    sim.player.body.position.x = 0;
    sim.player.body.position.z = 12;
    const bot = lineUp(sim, 0, -6);
    sim.player.pitch = 0;
    fire(sim, 20);
    expect(sim.stats.shotsFired).toBeGreaterThan(0);
    expect(bot.health).toBe(100);
    expect(sim.stats.shotsHit).toBe(0);
  });

  it('killing the last bot ends the round in victory and decrements the counter once', () => {
    const sim = createSim();
    goLive(sim);
    const kills: number[] = [];
    sim.events.on('botKilled', (e) => kills.push(e.botId));
    lineUp(sim, sim.player.position.x, sim.player.position.z - 6, 'head');
    for (let i = 0; i < 120 && sim.round.phase === 'live'; i++) {
      lineUp(sim, sim.player.position.x, sim.player.position.z - 6, 'head');
      fire(sim);
    }
    expect(kills.length).toBe(1);
    expect(sim.botsRemaining).toBe(0);
    expect(sim.round.outcome).toBe('victory');
    expect(sim.stats.kills).toBe(1);
    // Dead bots stop shooting and moving.
    const bot = sim.bots[0]!;
    const shots = bot.shotsFired;
    const pos = { ...bot.position };
    for (let i = 0; i < 120; i++) sim.step(DT, emptyInputFrame());
    expect(bot.shotsFired).toBe(shots);
    expect(bot.position.x).toBeCloseTo(pos.x, 3);
    expect(bot.position.z).toBeCloseTo(pos.z, 3);
  });

  it('reload restores the magazine from reserve', () => {
    const sim = createSim();
    goLive(sim);
    sim.botsFrozen = true;
    sim.player.pitch = -1.2; // shoot the floor
    fire(sim, 40);
    const inv = sim.player.inventory;
    const before = inv.current.magazine;
    expect(before).toBeLessThan(30);
    sim.step(DT, { ...emptyInputFrame(), reload: true });
    for (let i = 0; i < 60 * 3; i++) sim.step(DT, emptyInputFrame());
    expect(inv.current.magazine).toBe(30);
    expect(inv.current.reserve).toBe(90 - (30 - before));
  });

  it('weapon switching via slot keys and wheel works and scope only applies to the sniper', () => {
    const sim = createSim();
    goLive(sim);
    sim.botsFrozen = true;
    sim.step(DT, { ...emptyInputFrame(), selectWeapon: 2 });
    expect(sim.player.inventory.currentId).toBe('sniper');
    for (let i = 0; i < 60; i++) sim.step(DT, { ...emptyInputFrame(), scope: true });
    expect(sim.player.scoped).toBe(true);
    sim.step(DT, { ...emptyInputFrame(), cycleWeapon: 1, scope: true });
    expect(sim.player.inventory.currentId).toBe('rifle');
    expect(sim.player.scoped).toBe(false);
  });
});

describe('round outcomes', () => {
  it('player death ends the round in defeat', () => {
    const sim = createSim({ bots: 5 });
    goLive(sim);
    sim.player.armor = 0;
    sim.player.health = 1;
    for (let i = 0; i < 60 * 120 && sim.round.phase === 'live'; i++) sim.step(DT, emptyInputFrame());
    expect(sim.round.outcome).toBe('defeat');
    expect(sim.round.reason).toBe('playerKilled');
    expect(sim.stats.deaths).toBe(1);
    expect(sim.stats.damageReceived).toBeGreaterThan(0);
  });

  it('timer expiry with bots alive is a defeat (Time Expired)', () => {
    const sim = createSim({ bots: 3, duration: 60 });
    goLive(sim);
    sim.botsFrozen = true;
    for (let i = 0; i < 60 * 61; i++) sim.step(DT, emptyInputFrame());
    expect(sim.round.outcome).toBe('defeat');
    expect(sim.round.reason).toBe('timeExpired');
  });

  it('a new simulation (Play Again) starts from a clean state', () => {
    const a = createSim({ bots: 2 });
    goLive(a);
    lineUp(a, a.player.position.x, a.player.position.z - 6);
    fire(a, 10);
    const b = createSim({ bots: 2 });
    expect(b.stats.shotsFired).toBe(0);
    expect(b.player.inventory.current.magazine).toBe(30);
    expect(b.botsRemaining).toBe(2);
    expect(b.round.timeRemaining).toBe(180);
  });
});
