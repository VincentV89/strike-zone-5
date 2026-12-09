import { describe, expect, it } from 'vitest';
import { distanceXZ, yawTowards } from '../../src/core/math';
import { BOT_COUNTS } from '../../src/settings/settings';
import { MAP_IDS } from '../../src/maps/index';
import { fitsAt } from '../../src/physics/characterMover';
import { aimAt, enterCombat, newSim } from '../helpers';
import type { Simulation } from '../../src/game/simulation';

function shootOnce(sim: Simulation): void {
  sim.input.mouseButton(0, true);
  sim.step();
  sim.input.mouseButton(0, false);
  sim.advance(0.2);
}

/** Lines a bot up 10 m in front of the player on open ground and freezes it. */
function stageTarget(sim: Simulation, id = 'bot-1') {
  const botPos = { x: 25, y: 0, z: -30 };
  sim.teleportPlayer({ x: 25, y: 0, z: -40 }, 0);
  sim.placeBot(id, botPos, yawTowards({ x: 25, y: 0, z: -40 }, botPos)); // facing away
  sim.ai.holdPosition.add(id);
  const bot = sim.ai.bots.find((b) => b.id === id);
  if (!bot) throw new Error('bot');
  return bot;
}

describe('bot count', () => {
  it.each(MAP_IDS)(
    'spawns exactly N separated, non-colliding bots for every allowed N on %s',
    (map) => {
      for (const n of BOT_COUNTS) {
        const sim = newSim({ map, botCount: n }, n);
        expect(sim.ai.bots).toHaveLength(n);
        expect(sim.ai.aliveCount()).toBe(n);
        expect(sim.stats.remainingEnemies).toBe(n);
        const world = sim.runtime?.world;
        if (!world) throw new Error('no world');
        for (const a of sim.ai.bots) {
          expect(fitsAt(world, a.pos, 0.35, 1.8)).toBe(true);
          for (const b of sim.ai.bots)
            if (a !== b) expect(distanceXZ(a.pos, b.pos)).toBeGreaterThanOrEqual(2);
        }
      }
    },
  );

  it('rejects counts outside 1–20', () => {
    expect(() => newSim({ botCount: 0 })).toThrow();
    expect(() => newSim({ botCount: 21 })).toThrow();
  });
});

describe('countdown and timer', () => {
  it('freezes bots, blocks player movement and fire, and holds the timer for 3 s', () => {
    const sim = newSim({ botCount: 5, roundDuration: 60 }, 9);
    const before = sim.ai.bots.map((b) => ({ ...b.pos }));
    const p0 = { ...sim.player.position };
    sim.input.keyDown('KeyW');
    sim.input.mouseButton(0, true);
    sim.input.mouseMove(50, 0);
    sim.advance(2.9);
    expect(sim.phase).toBe('countdown');
    expect(sim.clock.timeRemaining).toBe(60);
    expect(sim.ai.bots.map((b) => b.pos)).toEqual(before);
    expect(sim.player.position).toEqual(p0);
    expect(sim.stats.shotsFired).toBe(0);
    expect(sim.player.yaw).not.toBe(Math.PI); // looking is allowed
    sim.advance(0.2);
    expect(sim.phase).toBe('combat');
    expect(sim.clock.timeRemaining).toBeGreaterThan(59.7);
    expect(sim.clock.timeRemaining).toBeLessThanOrEqual(60);
  });
});

describe('player combat', () => {
  it('rifle headshot removes 75 health and counts a headshot; body shots do not', () => {
    const sim = newSim({ botCount: 1, difficulty: 'easy' }, 2);
    sim.godMode = true;
    enterCombat(sim);
    const bot = stageTarget(sim);
    aimAt(sim, { x: bot.pos.x, y: bot.pos.y + 1.64, z: bot.pos.z });
    shootOnce(sim);
    expect(bot.health).toBe(25);
    expect(sim.stats.headshots).toBe(1);
    expect(sim.stats.damageDealt).toBe(75);
    aimAt(sim, { x: bot.pos.x, y: bot.pos.y + 1.0, z: bot.pos.z });
    sim.advance(1);
    shootOnce(sim);
    expect(sim.stats.headshots).toBe(1);
    // Overkill excluded: 25 dmg into 25 health.
    expect(sim.stats.damageDealt).toBe(100);
    expect(bot.alive).toBe(false);
    expect(sim.stats.kills).toBe(1);
    expect(sim.stats.shotsFired).toBe(2);
    expect(sim.stats.shotsHit).toBe(2);
  });

  it('a scoped sniper headshot kills a full-health bot', () => {
    const sim = newSim({ botCount: 1, difficulty: 'easy' }, 3);
    sim.godMode = true;
    enterCombat(sim);
    const bot = stageTarget(sim);
    sim.input.keyDown('Digit3');
    sim.step();
    sim.input.keyUp('Digit3');
    sim.advance(0.8);
    sim.input.mouseButton(2, true);
    sim.advance(0.1);
    aimAt(sim, { x: bot.pos.x, y: bot.pos.y + 1.64, z: bot.pos.z });
    shootOnce(sim);
    expect(bot.alive).toBe(false);
    expect(sim.stats.headshots).toBe(1);
  });

  it('a bot fully behind a wall takes no damage; the shot impacts the wall', () => {
    const sim = newSim({ botCount: 1 }, 4);
    sim.godMode = true;
    enterCombat(sim);
    // Courtyard south wall (z ≈ -5.75): player south of it, bot north of it, both on x = -5.
    sim.teleportPlayer({ x: -5, y: 0, z: -10 }, Math.PI);
    sim.placeBot('bot-1', { x: -5, y: 0, z: -3 }, 0);
    sim.ai.holdPosition.add('bot-1');
    const bot = sim.ai.bots[0];
    if (!bot) throw new Error('bot');
    const results: string[] = [];
    sim.events.on('playerShot', (e) => results.push(e.result.kind));
    aimAt(sim, { x: -5, y: 1.0, z: -3 });
    shootOnce(sim);
    expect(results).toEqual(['world']);
    expect(bot.health).toBe(100);
  });

  it('a player fully behind a wall takes no damage when a bot is forced to fire along the occluded line', () => {
    const sim = newSim({ botCount: 1 }, 5);
    enterCombat(sim);
    sim.teleportPlayer({ x: -5, y: 0, z: -10 }, Math.PI);
    sim.placeBot('bot-1', { x: -5, y: 0, z: -3 }, Math.PI);
    sim.ai.holdPosition.add('bot-1');
    const r = sim.forceBotFire('bot-1', { x: -5, y: 1.1, z: -10 });
    expect(r?.kind).toBe('world');
    expect(sim.vitals.health).toBe(100);
    expect(sim.vitals.armor).toBe(100);
    // Control: with a clear line the same forced shot does hit.
    sim.teleportPlayer({ x: 25, y: 0, z: -40 }, 0);
    sim.placeBot('bot-1', { x: 25, y: 0, z: -30 }, Math.PI);
    sim.step();
    const hit = sim.forceBotFire('bot-1', { x: 25, y: 1.1, z: -40 });
    expect(hit?.kind).toBe('target');
    expect(sim.vitals.health).toBeLessThan(100);
  });
});

describe('round outcomes', () => {
  it('eliminating every bot is a Victory and increments rounds won', () => {
    const sim = newSim({ botCount: 1, difficulty: 'easy' }, 6);
    sim.godMode = true;
    enterCombat(sim);
    const bot = stageTarget(sim);
    let guard = 0;
    while (bot.alive && guard++ < 20) {
      aimAt(sim, { x: bot.pos.x, y: bot.pos.y + 1.64, z: bot.pos.z });
      shootOnce(sim);
    }
    sim.step();
    expect(sim.phase).toBe('ended');
    expect(sim.outcome?.result).toBe('victory');
    expect(sim.session.roundsWon).toBe(1);
  });

  it('player death is a Defeat and increments deaths and rounds lost', () => {
    const sim = newSim({ botCount: 3, difficulty: 'hard' }, 7);
    enterCombat(sim);
    sim.advance(170);
    expect(sim.phase).toBe('ended');
    expect(sim.outcome).toEqual({ result: 'defeat', reason: 'You were eliminated' });
    expect(sim.stats.deaths).toBe(1);
    expect(sim.session.roundsLost).toBe(1);
    expect(sim.stats.damageReceived).toBeGreaterThanOrEqual(200);
  });

  it('timer expiry with player and bots alive is a Defeat (Time Expired)', () => {
    const sim = newSim({ botCount: 2, roundDuration: 60 }, 8);
    enterCombat(sim);
    sim.ai.perceptionEnabled = false;
    sim.advance(61);
    expect(sim.outcome).toEqual({ result: 'defeat', reason: 'Time Expired' });
    expect(sim.stats.durationSeconds).toBeCloseTo(60, 0);
  });

  it('pause freezes the timer and all bots', () => {
    const sim = newSim({ botCount: 5 }, 10);
    enterCombat(sim);
    sim.advance(2);
    const t = sim.clock.timeRemaining;
    const pos = sim.ai.bots.map((b) => ({ ...b.pos }));
    sim.paused = true;
    sim.advance(10);
    expect(sim.clock.timeRemaining).toBe(t);
    expect(sim.ai.bots.map((b) => b.pos)).toEqual(pos);
    sim.paused = false;
    sim.advance(1);
    expect(sim.clock.timeRemaining).toBeLessThan(t);
  });

  it('restart resets player, bots, timer and round stats but keeps session stats', () => {
    const sim = newSim({ botCount: 3, difficulty: 'easy' }, 11);
    sim.godMode = true;
    enterCombat(sim);
    const bot = stageTarget(sim);
    aimAt(sim, { x: bot.pos.x, y: bot.pos.y + 1.64, z: bot.pos.z });
    shootOnce(sim);
    sim.input.mouseButton(0, true);
    sim.advance(1);
    sim.input.mouseButton(0, false);
    sim.vitals.health = 40; // staged damage
    sim.session.roundsWon = 2;
    sim.startRound(sim.config, 12);
    expect(sim.ai.bots).toHaveLength(3);
    expect(sim.ai.bots.every((b) => b.alive && b.health === 100)).toBe(true);
    expect(sim.vitals).toEqual({ health: 100, armor: 100, alive: true });
    expect(sim.weapons.ammo.rifle).toEqual({ mag: 30, reserve: 90 });
    expect(sim.stats.kills + sim.stats.shotsFired + sim.stats.damageDealt).toBe(0);
    expect(sim.clock.timeRemaining).toBe(180);
    expect(sim.phase).toBe('countdown');
    expect(sim.session.roundsWon).toBe(2);
    const spawn = sim.runtime?.def.playerSpawn.pos;
    expect(sim.player.position).toEqual(spawn);
  });

  it('accuracy and stats stay consistent with events over a fought round', () => {
    const sim = newSim({ botCount: 5, difficulty: 'normal', map: 'warehouse' }, 13);
    enterCombat(sim);
    let shots = 0;
    let hits = 0;
    sim.events.on('playerShot', () => shots++);
    sim.events.on('hitMarker', () => hits++);
    for (let i = 0; i < 60 * 60 && sim.phase === 'combat'; i++) {
      const target = sim.ai.bots.find((b) => b.alive && sim.visibleBots.has(b.id));
      if (target && i % 15 === 0) {
        aimAt(sim, { x: target.pos.x, y: target.pos.y + 1.2, z: target.pos.z });
        sim.input.mouseButton(0, true);
      } else if (i % 15 === 8) sim.input.mouseButton(0, false);
      if (sim.weapons.ammo.rifle.mag === 0) sim.input.keyDown('KeyR');
      else sim.input.keyUp('KeyR');
      sim.step();
    }
    expect(sim.stats.shotsFired).toBe(shots);
    expect(sim.stats.shotsHit).toBe(hits);
    expect(sim.stats.shotsHit).toBeLessThanOrEqual(sim.stats.shotsFired);
    expect(sim.stats.damageDealt).toBeLessThanOrEqual(sim.stats.shotsHit * 75);
    expect(sim.stats.remainingEnemies).toBe(sim.ai.aliveCount());
  });
});
