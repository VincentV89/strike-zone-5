import { describe, expect, it } from 'vitest';
import { yawTowards } from '../../src/core/math';
import { DIFFICULTY_PARAMS } from '../../src/ai/difficulty';
import type { Difficulty } from '../../src/settings/settings';
import { enterCombat, median, newSim } from '../helpers';

/** Open stretch of the Desert Compound's east lane with a clear 15 m line of sight. */
const PLAYER = { x: 25, y: 0, z: -40 };
const BOT = { x: 25, y: 0, z: -25 };

/**
 * Scripted accuracy scenario: stationary player, bot held at exactly 15 m with clear line of
 * sight. A bot carries 180 rounds, so several fresh rounds are aggregated to exceed 300 shots.
 */
function hitRateScenario(difficulty: Difficulty, seed: number, minShots = 300) {
  let fired = 0;
  let hit = 0;
  for (let run = 0; fired < minShots && run < 10; run++) {
    const sim = newSim({ difficulty, botCount: 1 }, seed + run * 101);
    sim.godMode = true; // the player must survive hundreds of incoming shots
    enterCombat(sim);
    sim.teleportPlayer(PLAYER, 0);
    sim.placeBot('bot-1', BOT, yawTowards(BOT, PLAYER));
    sim.ai.holdPosition.add('bot-1');
    const bot = sim.ai.bots[0];
    if (!bot) throw new Error('no bot');
    let guard = 0;
    while (bot.mag + bot.reserve > 0 && guard++ < 60 * 200) sim.step();
    fired += bot.shotsFired;
    hit += bot.shotsHit;
  }
  return { fired, hit, rate: hit / Math.max(1, fired) };
}

function reactionSamples(difficulty: Difficulty, trials: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < trials; i++) {
    const sim = newSim({ difficulty, botCount: 1 }, 1000 + i);
    sim.godMode = true;
    enterCombat(sim);
    sim.teleportPlayer(PLAYER, 0);
    sim.placeBot('bot-1', BOT, yawTowards(BOT, PLAYER));
    sim.advance(3);
    const s = sim.ai.bots[0]?.reactionSamples[0];
    if (s !== undefined) out.push(s);
  }
  return out;
}

describe('difficulty changes bot effectiveness (not health)', () => {
  const rates = {
    easy: hitRateScenario('easy', 11),
    normal: hitRateScenario('normal', 12),
    hard: hitRateScenario('hard', 13),
  };

  it('each scenario fires at least 200 shots', () => {
    for (const r of Object.values(rates)) expect(r.fired).toBeGreaterThanOrEqual(200);
  });

  it('hit rate at 15 m: Easy < Normal < Hard with ≥ 10 pp gaps, all below 90 %', () => {
    console.info('[difficulty] hit rates', JSON.stringify(rates));
    expect(rates.normal.rate - rates.easy.rate).toBeGreaterThanOrEqual(0.1);
    expect(rates.hard.rate - rates.normal.rate).toBeGreaterThanOrEqual(0.1);
    for (const r of Object.values(rates)) expect(r.rate).toBeLessThan(0.9);
  });

  it('median reaction time: Easy > Normal > Hard; Easy ≥ 600 ms, Hard ≥ 150 ms; never below the minimum', () => {
    const easy = reactionSamples('easy', 15);
    const normal = reactionSamples('normal', 15);
    const hard = reactionSamples('hard', 15);
    console.info('[difficulty] reaction medians (s)', median(easy), median(normal), median(hard));
    expect(easy.length).toBeGreaterThanOrEqual(10);
    expect(median(easy)).toBeGreaterThan(median(normal));
    expect(median(normal)).toBeGreaterThan(median(hard));
    expect(median(easy)).toBeGreaterThanOrEqual(0.6);
    expect(median(hard)).toBeGreaterThanOrEqual(0.15);
    for (const s of easy) expect(s).toBeGreaterThanOrEqual(DIFFICULTY_PARAMS.easy.reactionMin);
    for (const s of hard) expect(s).toBeGreaterThanOrEqual(DIFFICULTY_PARAMS.hard.reactionMin);
  });

  it('bot max health is 100 on every difficulty', () => {
    for (const d of ['easy', 'normal', 'hard'] as const) {
      const sim = newSim({ difficulty: d, botCount: 3 });
      for (const b of sim.ai.bots) expect(b.health).toBe(100);
    }
  });
});
