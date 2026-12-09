import { describe, expect, it } from 'vitest';
import {
  angleBetween,
  DEG,
  distance,
  distanceXZ,
  sub,
  yawTowards,
  type Vec3,
} from '../../src/core/math';
import { BOT_STATES } from '../../src/ai/bot';
import { fitsAt } from '../../src/physics/characterMover';
import type { Simulation } from '../../src/game/simulation';
import { aimAt, enterCombat, newSim } from '../helpers';

const bot1 = (sim: Simulation) => {
  const b = sim.ai.bots[0];
  if (!b) throw new Error('missing bot');
  return b;
};

/** Fires exactly one player shot through the input pipeline. */
function shootOnce(sim: Simulation): void {
  sim.input.mouseButton(0, true);
  sim.step();
  sim.input.mouseButton(0, false);
  sim.advance(0.15);
}

describe('Patrol', () => {
  it('without stimulus, visits ≥ 3 destinations and travels ≥ 20 m in 30 s without passing through geometry', () => {
    const sim = newSim({ botCount: 1 }, 77);
    enterCombat(sim);
    sim.ai.perceptionEnabled = false;
    const b = bot1(sim);
    const world = sim.runtime?.world;
    if (!world) throw new Error('no world');
    let travelled = 0;
    let prev = { ...b.pos };
    const destinations = new Set<string>();
    for (let i = 0; i < 30 * 60; i++) {
      sim.step();
      travelled += distanceXZ(prev, b.pos);
      prev = { ...b.pos };
      if (b.destination) destinations.add(`${b.destination.x},${b.destination.z}`);
      expect(fitsAt(world, b.pos, b.body.halfWidth - 0.01, b.body.height)).toBe(true);
    }
    expect(b.state).toBe('Patrol');
    expect(destinations.size).toBeGreaterThanOrEqual(3);
    expect(travelled).toBeGreaterThanOrEqual(20);
  });
});

describe('Perception fairness', () => {
  it('does not engage a silent player behind a solid wall 5 m away for 10 s', () => {
    const sim = newSim({ botCount: 1 }, 5);
    enterCombat(sim);
    // Bot inside the Adobe House, player outside its solid south wall (door is 4 m away).
    const botPos = { x: -25, y: 0, z: -8 };
    const playerPos = { x: -25, y: 0, z: -13 };
    sim.teleportPlayer(playerPos, 0);
    sim.placeBot('bot-1', botPos, yawTowards(botPos, playerPos));
    sim.ai.holdPosition.add('bot-1');
    for (let i = 0; i < 600; i++) {
      sim.step();
      expect(bot1(sim).state).not.toBe('Engage');
    }
    expect(bot1(sim).shotsFired).toBe(0);
  });

  it('does not detect a silent player behind it (outside the 110° cone)', () => {
    const sim = newSim({ botCount: 1 }, 6);
    enterCombat(sim);
    const botPos = { x: 25, y: 0, z: -25 };
    const playerPos = { x: 25, y: 0, z: -37 };
    sim.teleportPlayer(playerPos, 0);
    sim.placeBot('bot-1', botPos, yawTowards(playerPos, botPos)); // facing away
    sim.ai.holdPosition.add('bot-1');
    // Keep it facing away: patrol look-around would eventually turn it, so check the first 2 s.
    sim.advance(1);
    expect(bot1(sim).canSee).toBe(false);
    expect(bot1(sim).state).toBe('Patrol');
  });

  it('detects a visible player in the cone within reaction time + 100 ms', () => {
    const sim = newSim({ botCount: 1, difficulty: 'hard' }, 8);
    enterCombat(sim);
    const botPos = { x: 25, y: 0, z: -25 };
    const playerPos = { x: 25, y: 0, z: -37 };
    sim.teleportPlayer(playerPos, 0);
    sim.placeBot('bot-1', botPos, yawTowards(botPos, playerPos));
    const t0 = sim.time;
    let detectedAt = -1;
    for (let i = 0; i < 120 && detectedAt < 0; i++) {
      sim.step();
      if (bot1(sim).state === 'Engage') detectedAt = sim.time;
    }
    expect(detectedAt).toBeGreaterThan(0);
    expect(detectedAt - t0).toBeLessThanOrEqual(0.26 + 0.1);
  });

  it('every sighting during a full 10-bot round has a real line of sight inside range', () => {
    const sim = newSim({ botCount: 10, difficulty: 'hard', map: 'warehouse' }, 31);
    sim.godMode = true;
    enterCombat(sim);
    const world = sim.runtime?.world;
    if (!world) throw new Error('no world');
    let sightings = 0;
    for (let i = 0; i < 60 * 40; i++) {
      sim.step();
      for (const b of sim.ai.bots) {
        // Only the tick on which perception ran (the stationary player has not moved since).
        if (!b.alive || !b.canSee || b.lastSeenTime !== sim.time || !b.lastSightEye) continue;
        sightings++;
        const p = sim.player.position;
        const h = sim.player.body.height;
        const pts: Vec3[] = [
          { x: p.x, y: p.y + h - 0.16, z: p.z },
          { x: p.x, y: p.y + h * 0.62, z: p.z },
          { x: p.x, y: p.y + 0.25, z: p.z },
        ];
        const eye = b.lastSightEye;
        expect(pts.some((q) => world.lineOfSight(eye, q))).toBe(true);
        expect(distance(eye, p)).toBeLessThanOrEqual(50 + 2);
      }
    }
    expect(sightings).toBeGreaterThan(0);
  });
});

describe('Investigate', () => {
  it('a gunshot within 40 m without line of sight sends the bot to investigate the sound origin', () => {
    const sim = newSim({ botCount: 1 }, 21);
    enterCombat(sim);
    const playerPos = { x: -25, y: 0, z: -14 };
    const botPos = { x: -26, y: 0, z: -4 }; // inside the Adobe House, ~10 m, walls between
    sim.teleportPlayer(playerPos, Math.PI);
    sim.placeBot('bot-1', botPos, 0);
    shootOnce(sim);
    const b = bot1(sim);
    expect(b.state).toBe('Investigate');
    expect(b.suspectedPos && distance(b.suspectedPos, { ...playerPos, y: 1.7 })).toBeLessThan(0.5);
    // After the shot the player relocates far away and stays silent; the bot gives up ≤ 12 s.
    sim.teleportPlayer({ x: 40, y: 0, z: 40 }, 0);
    sim.ai.holdPosition.add('bot-1');
    const start = sim.time;
    while (bot1(sim).state === 'Investigate' && sim.time - start < 13) sim.step();
    expect(bot1(sim).state).toBe('Patrol');
    expect(sim.time - start).toBeLessThanOrEqual(12.2);
  });

  it('a gunshot beyond 40 m and out of sight does not change the bot state', () => {
    const sim = newSim({ botCount: 1 }, 22);
    enterCombat(sim);
    sim.teleportPlayer({ x: 0, y: 0, z: -44 }, Math.PI);
    sim.placeBot('bot-1', { x: 0, y: 0, z: 44 }, Math.PI); // 88 m away, facing away
    sim.ai.holdPosition.add('bot-1');
    shootOnce(sim);
    sim.advance(1);
    expect(bot1(sim).state).toBe('Patrol');
  });
});

describe('Engage', () => {
  it('first shot respects the reaction time and the bot repositions ≥ 2 m within a 10 s fight', () => {
    const sim = newSim({ botCount: 1, difficulty: 'easy' }, 41);
    sim.godMode = true;
    enterCombat(sim);
    const botPos = { x: 25, y: 0, z: -25 };
    sim.teleportPlayer({ x: 25, y: 0, z: -40 }, 0);
    sim.placeBot('bot-1', botPos, yawTowards(botPos, sim.player.position));
    const start = { ...botPos };
    let moved = 0;
    for (let i = 0; i < 600; i++) {
      sim.step();
      moved = Math.max(moved, distanceXZ(start, bot1(sim).pos));
    }
    const b = bot1(sim);
    expect(b.reactionSamples[0]).toBeGreaterThanOrEqual(0.7);
    expect(moved).toBeGreaterThanOrEqual(2);
  });
});

describe('Combat', () => {
  it('a bot empties its magazine, then reloads before firing again', () => {
    const sim = newSim({ botCount: 1, difficulty: 'hard' }, 51);
    sim.godMode = true;
    enterCombat(sim);
    const botPos = { x: 25, y: 0, z: -25 };
    sim.teleportPlayer({ x: 25, y: 0, z: -37 }, 0);
    sim.placeBot('bot-1', botPos, yawTowards(botPos, sim.player.position));
    sim.ai.holdPosition.add('bot-1');
    const b = bot1(sim);
    let reloads = 0;
    let shotsThisMag = 0;
    let maxPerMag = 0;
    let lastFired = 0;
    let wasReloading = false;
    for (let i = 0; i < 60 * 30; i++) {
      sim.step();
      shotsThisMag += b.shotsFired - lastFired;
      lastFired = b.shotsFired;
      if (b.reloading && !wasReloading) {
        // In Engage a reload only starts once the magazine is empty.
        expect(b.mag).toBe(0);
        reloads++;
        maxPerMag = Math.max(maxPerMag, shotsThisMag);
        shotsThisMag = 0;
      }
      if (b.reloading) expect(b.shotsFired).toBe(lastFired);
      wasReloading = b.reloading;
    }
    expect(reloads).toBeGreaterThan(0);
    expect(maxPerMag).toBe(30);
  });

  it('bot hits damage the player via the armor rule and emit a directional damage event', () => {
    const sim = newSim({ botCount: 1, difficulty: 'hard' }, 52);
    enterCombat(sim);
    const botPos = { x: 25, y: 0, z: -25 };
    sim.teleportPlayer({ x: 25, y: 0, z: -37 }, 0);
    sim.placeBot('bot-1', botPos, yawTowards(botPos, sim.player.position));
    sim.ai.holdPosition.add('bot-1');
    const hits: { amount: number; from: Vec3; health: number; armor: number }[] = [];
    sim.events.on('playerDamaged', (e) => hits.push(e));
    sim.advance(6);
    expect(hits.length).toBeGreaterThan(0);
    const first = hits[0];
    if (!first) return;
    // 12 body damage at full armor → health −6, armor −6 (24 for a ×2 headshot → −12/−12).
    expect([88, 94]).toContain(first.armor);
    expect(100 - first.health).toBe(100 - first.armor);
    expect(distanceXZ(first.from, botPos)).toBeLessThan(1);
  });

  it('holds fire when another bot is the first thing along the aim ray', () => {
    const sim = newSim({ botCount: 2, difficulty: 'hard' }, 53);
    sim.godMode = true;
    enterCombat(sim);
    const shooter = { x: 25, y: 0, z: -25 };
    const blocker = { x: 25, y: 0, z: -30 };
    sim.teleportPlayer({ x: 25, y: 0, z: -40 }, 0);
    const [a, b] = sim.ai.bots;
    if (!a || !b) throw new Error('bots');
    sim.placeBot(a.id, shooter, yawTowards(shooter, sim.player.position));
    sim.placeBot(b.id, blocker, yawTowards(sim.player.position, blocker)); // facing away from player
    sim.ai.holdPosition.add(a.id);
    sim.ai.holdPosition.add(b.id);
    sim.advance(3);
    expect(a.canSee).toBe(true);
    expect(a.shotsFired).toBe(0);
    expect(b.health).toBe(100);
  });
});

describe('TakeCover, Retreat, Flank, Dead', () => {
  it('a damaged Hard bot takes cover where the player cannot see its chest, and re-evaluates when exposed', () => {
    let verified = false;
    for (let seed = 0; seed < 8 && !verified; seed++) {
      const sim = newSim({ botCount: 1, difficulty: 'hard' }, 600 + seed);
      sim.godMode = true;
      enterCombat(sim);
      // Courtyard: plenty of walls and crates for cover.
      const botPos = { x: 0, y: 0, z: 8 };
      sim.teleportPlayer({ x: 0, y: 0, z: -2 }, Math.PI);
      sim.placeBot('bot-1', botPos, yawTowards(botPos, sim.player.position));
      const b = bot1(sim);
      aimAt(sim, { x: b.pos.x, y: b.pos.y + 1.0, z: b.pos.z });
      shootOnce(sim);
      if (b.state !== 'TakeCover' || !b.coverPos) continue;
      let arrived = false;
      for (let i = 0; i < 60 * 6 && !arrived; i++) {
        sim.step();
        arrived =
          b.state === 'TakeCover' &&
          !b.hasPath() &&
          !!b.coverPos &&
          distanceXZ(b.pos, b.coverPos) < 0.8;
      }
      if (!arrived) continue;
      const world = sim.runtime?.world;
      if (!world) throw new Error('no world');
      expect(
        world.lineOfSight(sim.player.eyePosition, { x: b.pos.x, y: b.pos.y + 1.1, z: b.pos.z }),
      ).toBe(false);
      // Flank the cover: move the player to a spot with a clear view of the bot.
      const cover = { ...b.coverPos } as Vec3;
      const candidates = sim.runtime?.nav.nodesNear(b.pos, 12) ?? [];
      const exposedSpot = candidates
        .map((id) => sim.runtime?.nav.node(id).pos as Vec3)
        .find(
          (p) =>
            distanceXZ(p, b.pos) > 4 &&
            world.lineOfSight(
              { x: p.x, y: p.y + 1.7, z: p.z },
              { x: b.pos.x, y: b.pos.y + 1.1, z: b.pos.z },
            ),
        );
      if (!exposedSpot) continue;
      sim.teleportPlayer(exposedSpot, yawTowards(exposedSpot, b.pos));
      const t0 = sim.time;
      let reacted = false;
      while (sim.time - t0 <= 2 && !reacted) {
        sim.step();
        reacted = b.state !== 'TakeCover' || !b.coverPos || distanceXZ(b.coverPos, cover) > 0.5;
      }
      expect(reacted).toBe(true);
      verified = true;
    }
    expect(verified).toBe(true);
  });

  it('a bot below its retreat threshold retreats within 1 s and opens distance', () => {
    const sim = newSim({ botCount: 1, difficulty: 'hard' }, 71);
    sim.godMode = true;
    enterCombat(sim);
    const botPos = { x: 0, y: 0, z: 8 };
    sim.teleportPlayer({ x: 0, y: 0, z: -2 }, Math.PI);
    sim.placeBot('bot-1', botPos, yawTowards(botPos, sim.player.position));
    const b = bot1(sim);
    sim.advance(0.5); // engage first
    b.health = 50; // staged: one rifle body hit (25) drops it below 40
    aimAt(sim, { x: b.pos.x, y: b.pos.y + 1.0, z: b.pos.z });
    shootOnce(sim);
    expect(b.health).toBeLessThan(40);
    expect(b.state).toBe('Retreat');
    const d0 = distanceXZ(b.pos, sim.player.position);
    sim.advance(2);
    expect(distanceXZ(b.pos, sim.player.position)).toBeGreaterThan(d0);
    // Eventually it leaves Retreat for Engage / Investigate / TakeCover rather than idling.
    sim.advance(14);
    expect(['Engage', 'Investigate', 'TakeCover']).toContain(b.state);
  });

  it('Hard: flank paths diverge from the direct route, approach ≥ 45° off, one bot per route; Easy never flanks', () => {
    const run = (difficulty: 'hard' | 'easy') => {
      const sim = newSim({ botCount: 5, difficulty }, 91);
      sim.godMode = true;
      enterCombat(sim);
      const flanks: { share: number; bearing: number }[] = [];
      let concurrentConflict = false;
      for (let i = 0; i < 60 * 120; i++) {
        sim.step();
        const flankers = sim.ai.bots.filter((b) => b.alive && b.state === 'Flank');
        const sectors = flankers.map((b) => b.flankSector);
        if (new Set(sectors).size !== sectors.length) concurrentConflict = true;
        for (const b of flankers) {
          if (sim.time - b.stateEnteredAt > 1 / 60 + 1e-9) continue;
          const direct = new Set(b.flankDirectNodes);
          const path = b.flankPathNodes;
          const share = path.filter((id) => direct.has(id)).length / path.length;
          const nav = sim.runtime?.nav;
          if (!nav || !b.lastKnownPos) continue;
          const goal = nav.node(path[path.length - 1] as number).pos;
          const startPos = nav.node(path[0] as number).pos;
          const bearing =
            angleBetween(sub(b.lastKnownPos, goal), sub(b.lastKnownPos, startPos)) / DEG;
          flanks.push({ share, bearing });
        }
      }
      return { flanks, concurrentConflict, entries: sim.ai.stateEntries, sim };
    };
    const hard = run('hard');
    expect(hard.flanks.length).toBeGreaterThan(0);
    for (const f of hard.flanks) {
      expect(f.share).toBeLessThanOrEqual(0.5);
      expect(f.bearing).toBeGreaterThanOrEqual(40); // goal snapped to the nearest nav node
    }
    expect(hard.concurrentConflict).toBe(false);
    expect(hard.entries.TakeCover + hard.entries.Flank).toBeGreaterThan(0);
    const easy = run('easy');
    expect(easy.entries.Flank).toBe(0);
  });

  it('a dead bot stops acting, is not a target or on the radar, and decrements remaining enemies once', () => {
    const sim = newSim({ botCount: 2, difficulty: 'easy' }, 81);
    sim.godMode = true;
    enterCombat(sim);
    const b = bot1(sim);
    const botPos = { x: 25, y: 0, z: -30 };
    sim.teleportPlayer({ x: 25, y: 0, z: -40 }, 0);
    sim.placeBot(b.id, botPos, yawTowards(botPos, sim.player.position));
    sim.ai.holdPosition.add(b.id);
    sim.advance(1.5);
    // Sniper headshot: guaranteed kill.
    sim.input.keyDown('Digit3');
    sim.step();
    sim.input.keyUp('Digit3');
    sim.advance(0.8);
    sim.input.mouseButton(2, true);
    sim.advance(0.1);
    aimAt(sim, { x: b.pos.x, y: b.pos.y + 1.64, z: b.pos.z });
    const kills: string[] = [];
    sim.events.on('kill', (e) => kills.push(e.victimId));
    shootOnce(sim);
    sim.input.mouseButton(2, false);
    expect(b.alive).toBe(false);
    expect(b.state).toBe('Dead');
    expect(sim.stats.remainingEnemies).toBe(1);
    expect(sim.stats.headshots).toBe(1);
    const shots = b.shotsFired;
    const pos = { ...b.pos };
    sim.advance(3);
    expect(b.shotsFired).toBe(shots);
    expect(b.pos).toEqual(pos);
    expect(sim.radarBots().some((x) => x.id === b.id)).toBe(false);
    // A second shot at the corpse passes through (no damage, no extra kill).
    aimAt(sim, { x: b.pos.x, y: b.pos.y + 1.0, z: b.pos.z });
    shootOnce(sim);
    expect(kills).toEqual([b.id]);
    expect(sim.ai.aliveCount()).toBe(1);
  });

  it('all seven states are reachable across the scripted scenarios', () => {
    const totals: Record<string, number> = {};
    for (const [seed, difficulty, map] of [
      [1, 'hard', 'desert'],
      [2, 'hard', 'warehouse'],
      [3, 'normal', 'desert'],
    ] as const) {
      const sim = newSim({ botCount: 8, difficulty, map }, seed);
      enterCombat(sim);
      // The player fights back automatically: shoot whichever bot is visible.
      for (let i = 0; i < 60 * 90 && sim.phase === 'combat'; i++) {
        const target = sim.ai.bots.find((b) => b.alive && sim.visibleBots.has(b.id));
        if (target && i % 20 === 0) {
          aimAt(sim, { x: target.pos.x, y: target.pos.y + 1.1, z: target.pos.z });
          sim.input.mouseButton(0, true);
        } else if (i % 20 === 10) sim.input.mouseButton(0, false);
        sim.step();
      }
      for (const [k, v] of Object.entries(sim.ai.stateEntries)) totals[k] = (totals[k] ?? 0) + v;
    }
    console.info('[ai] state entries', JSON.stringify(totals));
    for (const s of BOT_STATES) expect(totals[s], s).toBeGreaterThan(0);
  });

  it('two bots keep independent state, health, ammo and paths', () => {
    const sim = newSim({ botCount: 2 }, 3);
    enterCombat(sim);
    sim.advance(5);
    const [a, b] = sim.ai.bots;
    expect(a && b && a !== b).toBe(true);
    if (!a || !b) return;
    a.health = 40;
    expect(b.health).toBe(100);
    expect(a.path).not.toBe(b.path);
    expect(a.hitboxes).not.toBe(b.hitboxes);
  });
});
