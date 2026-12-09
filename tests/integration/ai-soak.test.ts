import { describe, expect, it } from 'vitest';
import { distanceXZ } from '../../src/core/math';
import { MAP_IDS } from '../../src/maps/index';
import { fitsAt } from '../../src/physics/characterMover';
import { enterCombat, newSim } from '../helpers';

describe.each(MAP_IDS)('20-bot soak on %s', (map) => {
  it('5 minutes: no bot stuck > 5 s, no geometry penetration, AI ≤ 2 ms/frame, ≤ 2 re-plans per bot per second', () => {
    const sim = newSim({ map, botCount: 20, difficulty: 'hard', roundDuration: 600 }, 2024);
    sim.godMode = true;
    enterCombat(sim);
    const world = sim.runtime?.world;
    if (!world) throw new Error('no world');
    const seconds = 300;
    for (let i = 0; i < seconds * 60; i++) {
      sim.step();
      if (i % 30 === 0) {
        for (const b of sim.ai.bots)
          expect(fitsAt(world, b.pos, b.body.halfWidth - 0.02, b.body.height - 0.05)).toBe(true);
      }
    }
    const s = sim.snapshot();
    console.info(
      `[soak:${map}] avgMs=${s.ai.avgMs.toFixed(3)} maxMs=${s.ai.maxMs.toFixed(2)} replans=${s.ai.replans} entries=${JSON.stringify(s.ai.stateEntries)} maxStuck=${Math.max(...sim.ai.bots.map((b) => b.maxStuckSeconds)).toFixed(2)}`,
    );
    for (const b of sim.ai.bots) expect(b.maxStuckSeconds, b.id).toBeLessThan(5);
    expect(s.ai.avgMs).toBeLessThanOrEqual(2);
    expect(s.ai.replans / (20 * seconds)).toBeLessThanOrEqual(2);
  }, 240_000);
});

describe('navigation', () => {
  it('reaches a destination on the far side of a building without intersecting geometry', () => {
    const sim = newSim({ botCount: 1 }, 99);
    enterCombat(sim);
    sim.ai.perceptionEnabled = false;
    const world = sim.runtime?.world;
    if (!world) throw new Error('no world');
    const b = sim.ai.bots[0];
    if (!b) throw new Error('bot');
    // West of the Adobe House to its east side.
    sim.placeBot(b.id, { x: -41, y: 0, z: -5 }, 0);
    b.waitUntil = Infinity;
    const dest = { x: -20, y: 0, z: -5 };
    const goalNode = sim.runtime?.nav.node(sim.runtime.nav.nearest(dest)).pos ?? dest;
    sim.ai.planPath(b, dest, true);
    sim.advance(0.6);
    sim.ai.planPath(b, dest, true);
    let reached = false;
    for (let i = 0; i < 60 * 25 && !reached; i++) {
      sim.step();
      expect(fitsAt(world, b.pos, b.body.halfWidth - 0.01, b.body.height)).toBe(true);
      reached = distanceXZ(b.pos, goalNode) < 0.6;
      if (!b.hasPath() && !reached) b.waitUntil = Infinity;
    }
    expect(reached).toBe(true);
  });

  it('recovers from being blocked within 5 s', () => {
    const sim = newSim({ botCount: 1 }, 98);
    enterCombat(sim);
    sim.ai.perceptionEnabled = false;
    const b = sim.ai.bots[0];
    if (!b) throw new Error('bot');
    // Facing the solid Adobe House south wall with a bogus straight path through it.
    sim.placeBot(b.id, { x: -25, y: 0, z: -12 }, 0);
    b.path = [{ x: -25, y: 0, z: -5 }];
    b.pathIndex = 0;
    b.destination = { x: -25, y: 0, z: -5 };
    b.stuckSampleTime = sim.time;
    b.lastProgressTime = sim.time;
    const start = { ...b.pos };
    let movedAt = -1;
    const t0 = sim.time;
    for (let i = 0; i < 60 * 6 && movedAt < 0; i++) {
      sim.step();
      if (distanceXZ(b.pos, start) > 1) movedAt = sim.time - t0;
    }
    expect(b.recoveries).toBeGreaterThan(0);
    expect(movedAt).toBeGreaterThan(0);
    expect(movedAt).toBeLessThan(5);
  });
});
