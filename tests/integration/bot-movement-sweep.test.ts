import { describe, expect, it } from 'vitest';
import { distanceXZ } from '../../src/core/math';
import { Rng } from '../../src/core/rng';
import { MAP_IDS } from '../../src/maps/index';
import { newSim } from '../helpers';

/**
 * Browser-free counterpart of the movement check in tests/e2e/bots.spec.ts. The e2e rounds use
 * random seeds; this sweeps seeded rounds through the same sequence (skip countdown, god mode,
 * 20 s sampled once per second) and adds a few extra steps between samples, standing in for the
 * frames the browser's rAF loop runs between test-hook round trips.
 */

/** Seed that reproduced the e2e flake: the only bot patrols out and back to its spawn. */
const OUT_AND_BACK_SEED = 34 * 7919;

function runMovementWindow(sim: ReturnType<typeof newSim>, jitter: Rng | null) {
  const spawn = new Map(sim.ai.bots.map((b) => [b.id, { ...b.pos }]));
  sim.skipCountdown();
  sim.advance(1 / 30);
  sim.godMode = true;
  const furthest = new Map<string, number>();
  for (let t = 0; t < 20; t++) {
    sim.advance(1);
    if (jitter) for (let k = jitter.int(0, 6); k > 0; k--) sim.step();
    for (const b of sim.ai.bots) {
      const p0 = spawn.get(b.id);
      if (!p0) continue;
      furthest.set(b.id, Math.max(furthest.get(b.id) ?? 0, distanceXZ(b.pos, p0)));
    }
  }
  const net = sim.ai.bots.map((b) => distanceXZ(b.pos, spawn.get(b.id) ?? b.pos));
  return { furthest: [...furthest.values()], net };
}

describe('bot movement over the first 20 s of combat', () => {
  it('root cause: a patrolling bot can end the window near its spawn although it moved', () => {
    const sim = newSim({ map: 'desert', botCount: 1 }, OUT_AND_BACK_SEED);
    const { furthest, net } = runMovementWindow(sim, null);
    expect(net[0]).toBeLessThan(3);
    expect(furthest[0]).toBeGreaterThan(3);
  });

  describe.each(MAP_IDS)('%s', (map) => {
    it.each([1, 5, 10, 20] as const)(
      '%i bot(s): every bot moves more than 3 m from spawn, across seeds (e2e needs half)',
      (bots) => {
        const jitter = new Rng(bots * 31 + map.length);
        for (const seed of [OUT_AND_BACK_SEED, 1, 2, 3, 4, 5, 6, 7]) {
          const sim = newSim({ map, botCount: bots }, seed);
          const { furthest } = runMovementWindow(sim, jitter);
          const moved = furthest.filter((d) => d > 3).length;
          expect(moved, `seed ${seed}: ${furthest.map((d) => d.toFixed(1)).join(', ')}`).toBe(bots);
        }
      },
    );
  });
});
