// Tests of roster-monitor.ts (BR-SH-25 to BR-SH-31, BR-SH-54, BR-SH-91; T-SH-25 to T-SH-31).

import { describe, expect, it } from 'vitest';
import type { SolidDef } from '../maps/index';
import type { GameView, SimEvent } from '../round-engine/index';
import { HARNESS_CONFIG } from './harness-config';
import type { Finding } from './harness-config';
import { BOT_STATE_NAMES, BOT_STATE_RECORD, RosterMonitor, isBotState } from './roster-monitor';
import type { MonitorMap } from './roster-monitor';

interface TestBot {
  id: string;
  state: string;
  pos: { x: number; y: number; z: number };
  alive: boolean;
  health: number;
}

const bot = (n: number, x: number, z: number, state = 'Patrol', alive = true): TestBot => ({
  id: 'bot-0' + n, state, pos: { x, y: 0, z }, alive, health: alive ? 100 : 0,
});

function view(bots: readonly TestBot[], tick = 0, enemies?: number): GameView {
  const living = bots.filter((b) => b.alive).length;
  return { tick, phase: 'Combat', bots, enemiesRemaining: enemies ?? living } as unknown as GameView;
}

const solid = (tag: string, min: [number, number, number], max: [number, number, number]): SolidDef =>
  ({ tag, materialId: 'adobe-wall', box: { min: { x: min[0], y: min[1], z: min[2] }, max: { x: max[0], y: max[1], z: max[2] } } }) as unknown as SolidDef;

const map: MonitorMap = {
  bounds: { min: { x: -20, y: -1, z: -20 }, max: { x: 20, y: 5, z: 20 } },
  solids: [solid('floor', [-20, -1, -20], [20, 0, 20]), solid('wall', [4, 0, 4], [6, 3, 6])],
  navNodes: [
    { pos: { x: 0, z: 0 }, region: 'west' },
    { pos: { x: 10, z: 0 }, region: 'east' },
  ],
};

function codes(list: readonly Finding[]): string[] {
  return list.map((f) => f.code);
}

describe('start check (T-SH-25, T-SH-26)', () => {
  it('passes for a roster of the right size, spaced and inside the bounds', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    expect(m.startCheck(view([bot(1, 0, 0), bot(2, 2, 0), bot(3, -8, 3)]), 3)).toEqual([]);
    expect(m.evaluation().startChecks).toBe(1);
  });

  it('flags a count mismatch with the numbers', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    const found = m.startCheck(view([bot(1, 0, 0), bot(2, 8, 0), bot(3, 12, 0), bot(4, 16, 0)]), 5);
    expect(codes(found)).toEqual(['roster-count']);
    expect(found[0]?.detail).toBe('bots 4 alive 4 enemies 4 expected 5');
  });

  it('flags living bots that differ from enemiesRemaining and repeated ids', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    expect(codes(m.startCheck(view([bot(1, 0, 0), bot(2, 8, 0)], 0, 5), 2))).toEqual(['roster-count']);
    const twin = { ...bot(1, 8, 0), id: 'bot-01' };
    expect(codes(m.startCheck(view([bot(1, 0, 0), twin]), 2))).toEqual(['roster-count']);
  });

  it('flags two bots closer than 2 m but accepts exactly 2 m', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    expect(codes(m.startCheck(view([bot(1, 0, 0), bot(2, 1.9, 0)]), 2))).toEqual(['roster-spacing']);
    expect(m.startCheck(view([bot(1, 0, 0), bot(2, 2, 0)]), 2)).toEqual([]);
  });

  it('flags a start position outside the bounds, not finite, or inside a solid', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    expect(codes(m.startCheck(view([bot(1, 30, 0)]), 1))).toEqual(['bot-invalid']);
    expect(codes(m.startCheck(view([bot(1, Number.NaN, 0)]), 1))).toEqual(['bot-invalid']);
    expect(codes(m.startCheck(view([bot(1, 5, 5)]), 1))).toEqual(['bot-in-solid']);
  });
});

describe('per-step validity (T-SH-27a to T-SH-28d)', () => {
  const step = (m: RosterMonitor, bots: readonly TestBot[], tick: number, enemies?: number): Finding[] => [
    ...m.observe(view(bots, tick, enemies), true),
  ];

  it('flags an unknown state once per bot and round', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    expect(codes(step(m, [bot(1, 0, 0, 'Sleeping')], 1))).toEqual(['bot-invalid']);
    expect(step(m, [bot(1, 0, 0, 'Sleeping')], 2)).toEqual([]);
    m.startRound(1);
    expect(codes(step(m, [bot(1, 0, 0, 'Sleeping')], 1))).toEqual(['bot-invalid']);
  });

  it('flags NaN, outside bounds and negative health', () => {
    const cases: TestBot[] = [bot(1, Number.NaN, 0), bot(1, 99, 0), { ...bot(1, 0, 0), health: -1 }];
    for (const c of cases) {
      const m = new RosterMonitor(map);
      m.startRound(0);
      expect(codes(step(m, [c], 1))).toEqual(['bot-invalid']);
    }
  });

  it('accepts a position within the 1 mm tolerance of the bounds', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    expect(step(m, [bot(1, 20.0005, 0)], 1)).toEqual([]);
  });

  it('flags a bot that comes back from Dead and alive that disagrees with Dead', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    expect(step(m, [bot(1, 0, 0, 'Dead', false)], 1)).toEqual([]);
    const back = step(m, [bot(1, 0, 0, 'Patrol', true)], 2);
    expect(codes(back)).toEqual(['bot-invalid', 'roster-count']);
    expect(back[0]?.detail).toContain('came back');
    const m2 = new RosterMonitor(map);
    m2.startRound(0);
    expect(codes(step(m2, [bot(1, 0, 0, 'Dead', true)], 1))).toEqual(['bot-invalid']);
    const m3 = new RosterMonitor(map);
    m3.startRound(0);
    expect(codes(step(m3, [bot(1, 0, 0, 'Patrol', false)], 1))).toEqual(['bot-invalid']);
  });

  it('flags a changing bot count and an enemies figure that differs or rises', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    step(m, [bot(1, 0, 0), bot(2, 8, 0)], 1);
    expect(codes(step(m, [bot(1, 0, 0)], 2))).toEqual(['roster-count']);
    const m2 = new RosterMonitor(map);
    m2.startRound(0);
    step(m2, [bot(1, 0, 0), bot(2, 8, 0, 'Dead', false)], 1);
    expect(codes(step(m2, [bot(1, 0, 0), bot(2, 8, 0, 'Dead', false)], 2, 2))).toEqual(['roster-count']);
  });

  it('keeps the state list equal to the seven states of the union', () => {
    expect(BOT_STATE_NAMES).toHaveLength(7);
    expect([...BOT_STATE_NAMES].sort()).toEqual(Object.keys(BOT_STATE_RECORD).sort());
    expect(isBotState('Dead')).toBe(true);
    expect(isBotState('dead')).toBe(false);
    expect(isBotState(5)).toBe(false);
  });
});

describe('solid containment (T-SH-29)', () => {
  it('is checked on the 15th Combat step, not before', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    const inside = [bot(1, 5, 5)];
    for (let t = 1; t < HARNESS_CONFIG.SOLID_SAMPLE_EVERY; t++) {
      expect(m.observe(view(inside, t), true)).toEqual([]);
    }
    expect(codes(m.observe(view(inside, 15), true))).toEqual(['bot-in-solid']);
    expect(m.evaluation().solidChecks).toBe(1);
  });

  it('reports a bot once per round, ignores floor solids and a point on a face', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    const bots = [bot(1, 5, 5), bot(2, 4, 0), bot(3, 0, 0)];
    let total = 0;
    for (let t = 1; t <= 45; t++) total += m.observe(view(bots, t), true).filter((f) => f.code === 'bot-in-solid').length;
    expect(total).toBe(1);
  });

  it('does not count non-Combat steps', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    for (let t = 1; t <= 30; t++) m.observe(view([bot(1, 5, 5)], t), false);
    expect(m.evaluation().solidChecks).toBe(0);
    expect(m.evaluation().combatTicksMonitored).toBe(0);
  });
});

describe('stuck monitor and evaluation counters (T-SH-30a to T-SH-30f)', () => {
  function run(states: (t: number) => string, moving: (t: number) => number, ticks: number): { found: Finding[]; m: RosterMonitor } {
    const m = new RosterMonitor(map);
    m.startRound(0);
    const found: Finding[] = [];
    for (let t = 1; t <= ticks; t++) found.push(...m.observe(view([bot(1, moving(t), 0, states(t))], t), true));
    return { found, m };
  }

  it('does not flag 599 stationary ticks and flags the 600th', () => {
    expect(run(() => 'Patrol', () => 0, 600).found.filter((f) => f.code === 'bot-stuck')).toHaveLength(0);
    const out = run(() => 'Patrol', () => 0, 601).found.filter((f) => f.code === 'bot-stuck');
    expect(out).toHaveLength(1);
  });

  it('moves the anchor when the bot travels 0.5 m', () => {
    const { found } = run(() => 'Patrol', (t) => (t % 300 === 0 ? 0.5 * (t / 300) : 0.5 * Math.floor(t / 300)), 1500);
    expect(found.filter((f) => f.code === 'bot-stuck')).toHaveLength(0);
  });

  it('never flags Engage and resets on a state change', () => {
    expect(run(() => 'Engage', () => 0, 2000).found).toEqual([]);
    const flip = run((t) => (t % 300 < 150 ? 'Patrol' : 'Flank'), () => 0, 2000);
    expect(flip.found.filter((f) => f.code === 'bot-stuck')).toHaveLength(0);
    expect(flip.m.evaluation().botsEvaluatedForStuck).toBe(0);
  });

  it('flags once per bot and round and counts a bot evaluated after 600 continuous ticks', () => {
    const { found, m } = run(() => 'Patrol', () => 0, 3000);
    expect(found.filter((f) => f.code === 'bot-stuck')).toHaveLength(1);
    expect(m.evaluation().botsEvaluatedForStuck).toBe(1);
    expect(m.evaluation().stuckChecks).toBe(3000);
    expect(m.evaluation().longestCombatSpan).toBe(3000);
  });

  it('a moving bot is evaluated without a finding', () => {
    const { found, m } = run(() => 'Patrol', (t) => t % 2, 700);
    expect(found).toEqual([]);
    expect(m.evaluation().botsEvaluatedForStuck).toBe(1);
  });

  it('a dead bot is not eligible', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    for (let t = 1; t <= 800; t++) m.observe(view([bot(1, 0, 0, 'Dead', false)], t), true);
    expect(m.evaluation().stuckChecks).toBe(0);
  });

  it('measures the longest span of consecutive Combat steps', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    for (let t = 1; t <= 10; t++) m.observe(view([bot(1, 0, 0)], t), true);
    m.observe(view([bot(1, 0, 0)], 11), false);
    for (let t = 12; t <= 15; t++) m.observe(view([bot(1, 0, 0)], t), true);
    expect(m.evaluation().longestCombatSpan).toBe(10);
    expect(m.evaluation().combatTicksMonitored).toBe(14);
  });
});

describe('engagement counters and regions (T-SH-31, T-SH-54)', () => {
  it('counts bot shots, hits on the player and hits on bots from events', () => {
    const m = new RosterMonitor(map);
    const roster = ['bot-01', 'bot-02'];
    const V = { x: 0, y: 1, z: 0 };
    const events: SimEvent[] = [
      { type: 'ShotFired', tick: 1, shotId: 0, shooterId: 'bot-01', weaponId: 'pistol', origin: V, dir: V },
      { type: 'ShotFired', tick: 1, shotId: 1, shooterId: 'player', weaponId: 'pistol', origin: V, dir: V },
      { type: 'ShotHit', tick: 1, shotId: 0, targetId: 'player', zone: 'body', damage: 5, absorbed: 0 },
      { type: 'ShotHit', tick: 1, shotId: 1, targetId: 'bot-02', zone: 'head', damage: 5, absorbed: 0 },
    ];
    m.countEvents(events, roster);
    expect(m.counters()).toEqual({ botsSeenEngaged: 0, botShots: 1, botHitsOnPlayer: 1, playerHitsOnBot: 1 });
  });

  it('counts a bot seen in Engage once per round', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    for (let t = 1; t <= 5; t++) m.observe(view([bot(1, 0, 0, 'Engage')], t), true);
    expect(m.counters().botsSeenEngaged).toBe(1);
    m.startRound(1);
    m.observe(view([bot(1, 0, 0, 'Engage')], 1), true);
    expect(m.counters().botsSeenEngaged).toBe(2);
  });

  it('reports the distinct regions per bot, informational only', () => {
    const m = new RosterMonitor(map);
    m.startRound(0);
    for (let t = 1; t <= 30; t++) m.observe(view([bot(1, t < 16 ? 0 : 10, 0)], t), true);
    expect(m.regionsVisited()).toEqual([2]);
    const bare = new RosterMonitor({ bounds: map.bounds, solids: map.solids });
    expect(bare.regionsVisited()).toBeNull();
  });
});
