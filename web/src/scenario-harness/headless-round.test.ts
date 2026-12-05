// Tests of headless-round.ts (BR-SH-33, BR-SH-39 to BR-SH-45, BR-SH-52 to BR-SH-54, BR-SH-91;
// T-SH-33 to T-SH-45, T-SH-52 to T-SH-54, T-SH-95). Every engine test is its own test with an
// explicit timeout; no file computes more than a handful of real-map runs.

import { describe, expect, it } from 'vitest';
import { MAP_CATALOG } from '../maps/index';
import type { BotCount } from '../match-setup/index';
import type { RoundArgs, RoundDiagnostics } from '../round-engine/index';
import { InvariantError } from '../sim-core/index';
import { HARNESS_CONFIG, MESSAGES } from './harness-config';
import {
  LIMITATION_TEXT,
  availableMaps,
  patrolAndEngage,
  patrolAndEngageWith,
  runBotCountMatrix,
  runBotCountMatrixWith,
  runHeadlessRound,
} from './headless-round';
import { hunter, walkLoop } from './player-policy';
import { DEFAULT_DEPS } from './run-scenario';
import type { EngineLike, RunDeps } from './run-scenario';

const T = 20_000;

/** An engine whose bots wander and never see, hear or shoot: nothing but the Countdown event. */
function quietDeps(state = 'Patrol'): RunDeps {
  class Quiet implements EngineLike {
    steps = 0;
    phase = 'Countdown';
    pending: unknown[] = [{ type: 'RoundPhaseChanged', tick: 0, phase: 'Countdown' }];
    readonly count: number;
    constructor(count: number) {
      this.count = count;
    }
    view(): never {
      const bots = [];
      for (let i = 0; i < this.count; i++) {
        bots.push({ id: 'bot-' + String(i + 1).padStart(2, '0'), state, pos: { x: -30 + (i % 10) * 6 + (this.steps % 2), y: 0, z: -30 + Math.floor(i / 10) * 6 }, alive: true, health: 100 });
      }
      return {
        tick: this.steps, phase: this.phase, countdownSec: this.phase === 'Countdown' ? Math.ceil((180 - this.steps) / 60) : 0, bots,
        enemiesRemaining: this.count,
        stats: { kills: 0, deaths: 0, headshots: 0, shotsFired: 0, shotsHit: 0, accuracy: 0, damageDealt: 0, damageReceived: 0 },
        session: { won: 0, lost: 0 }, player: { pos: { x: 0, y: 0, z: 0 }, eye: { x: 0, y: 1.65, z: 0 }, yawDeg: 0, pitchDeg: 0 },
      } as never;
    }
    previousView(): never { return this.view(); }
    step(): void {
      this.steps += 1;
      if (this.phase === 'Countdown' && this.steps >= 180) {
        this.phase = 'Combat';
        this.pending.push({ type: 'RoundPhaseChanged', tick: this.steps, phase: 'Combat' });
      }
    }
    reset(): void { this.steps = 0; this.phase = 'Countdown'; }
    result(): null { return null; }
    events(): { drain(): unknown } { return { drain: (): unknown => { const out = this.pending; this.pending = []; return out; } }; }
    diagnostics(): RoundDiagnostics { return { engineRejectedSteps: 0, directorRejectedSteps: 0, directorProfileFallbacks: 0 }; }
  }
  return { ...DEFAULT_DEPS, create: (a: RoundArgs): EngineLike => new Quiet(a.config.botCount) };
}

describe('availableMaps (T-SH-39)', () => {
  it('lists the real catalog, skips malformed entries, and an empty list is inconclusive', () => {
    expect(availableMaps(MAP_CATALOG)).toEqual(['desert-compound']);
    expect(availableMaps([{ id: 'x', availability: { available: true } }, 3, { id: 'y' }])).toEqual(['x']);
    const none = runBotCountMatrixWith(undefined, { ...DEFAULT_DEPS, catalog: [] });
    expect(none.status).toBe('inconclusive');
    expect(none.findings.map((f) => f.code)).toEqual(['map-unavailable']);
    expect(none.runs).toEqual([]);
  });
});

describe('runHeadlessRound', () => {
  it('runs one scenario with the walking policy and returns its result', () => {
    const result = runHeadlessRound({ map: 'desert-compound', bots: 5, difficulty: 'normal', seed: 7, seconds: 5 });
    expect(result.status).toBe('passed');
    expect(result.totals.combatTicks).toBe(300);
    expect(result.id).toBe('headless-desert-compound-5-normal');
  }, T);

  it('stops after one round when asked and passes the round plan through', () => {
    const result = runHeadlessRound({
      map: 'desert-compound', bots: 1, difficulty: 'easy', seed: 7, seconds: 2, policy: walkLoop,
      continuation: 'reset', roundInput: 'repeat', plannedResetStep: 190,
    });
    expect(result.rounds.map((r) => r.steps)).toEqual([190, 190, 190, 190, 190, 190, 190, 190, 190, 190, 190, 190]);
  }, T);
});

describe('one headless run per count, one test per count (T-SH-40a to T-SH-40d)', () => {
  for (const count of HARNESS_CONFIG.MATRIX_COUNTS) {
    it('reaches 3,600 Combat ticks with ' + count + ' bots on Map 1 without a finding', () => {
      const result = runHeadlessRound({ map: 'desert-compound', bots: count, difficulty: 'normal', seed: HARNESS_CONFIG.DEFAULT_SEED, seconds: HARNESS_CONFIG.TARGET_SECONDS });
      expect(result.findings).toEqual([]);
      expect(result.status).toBe('passed');
      expect(result.totals.combatTicks).toBe(3600);
      expect(result.start).toEqual({ bots: count, alive: count, enemies: count });
      expect(result.rounds.length).toBeGreaterThanOrEqual(1);
    }, T);
  }
});

describe('the whole matrix (T-SH-41 to T-SH-43)', () => {
  const matrix = runBotCountMatrix();

  it('reports the rounds and ticks of each run, 20 Hard bots over at least two rounds', () => {
    expect(matrix.runs.map((r) => r.id)).toEqual([
      'matrix-desert-compound-1', 'matrix-desert-compound-5', 'matrix-desert-compound-10', 'matrix-desert-compound-20',
      'sweep-desert-compound-easy', 'sweep-desert-compound-hard',
    ]);
    expect(matrix.runs.map((r) => r.bots)).toEqual([1, 5, 10, 20, 20, 20]);
    expect(matrix.runs.every((r) => r.status === 'passed' && r.findings === 0)).toBe(true);
    for (const run of matrix.runs.slice(0, 4)) expect(run.combatTicks).toBe(3600);
    const sweepHard = matrix.runs.find((r) => r.id === 'sweep-desert-compound-hard');
    expect(sweepHard?.combatTicks).toBe(HARNESS_CONFIG.SWEEP_SECONDS * 60);
    const twenty = matrix.runs.find((r) => r.id === 'matrix-desert-compound-20');
    expect(twenty?.rounds).toBeGreaterThanOrEqual(2);
  });

  it('has the limitation text and the map-fallback disclosure, and the controls hold', () => {
    expect(matrix.limitation).toBe(LIMITATION_TEXT);
    expect(matrix.disclosures).toEqual(['map-fallback']);
    expect(matrix.controls).toEqual([{ map: 'desert-compound', engaged: true, stuckWindowReached: true }]);
    expect(matrix.status).toBe('passed');
    expect(matrix.findings).toEqual([]);
    expect(Object.isFrozen(matrix)).toBe(true);
    expect(Object.isFrozen(matrix.runs)).toBe(true);
  });
});

describe('matrix limits and controls (T-SH-33a to T-SH-33c, T-SH-44, T-SH-95)', () => {
  it('rejects a request for more than 40 engines before the first create', () => {
    let creates = 0;
    const deps: RunDeps = { ...DEFAULT_DEPS, create: (a: RoundArgs): EngineLike => { creates += 1; return DEFAULT_DEPS.create(a); } };
    let caught: unknown;
    try {
      runBotCountMatrixWith({ maps: Array.from({ length: 7 }, () => 'desert-compound' as const) }, deps);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(InvariantError);
    expect((caught as Error).message).toBe(MESSAGES[6]);
    expect(creates).toBe(0);
  });

  it('rejects a count outside BOT_COUNTS and an unknown map with their literals', () => {
    const message = (fn: () => unknown): string => {
      try {
        fn();
      } catch (e) {
        return (e as Error).message;
      }
      return '';
    };
    expect(message(() => runBotCountMatrix({ counts: [4 as BotCount] }))).toBe(MESSAGES[2]);
    expect(message(() => runBotCountMatrix({ counts: 'x' as unknown as BotCount[] }))).toBe(MESSAGES[2]);
    expect(message(() => runBotCountMatrix({ maps: ['nowhere' as 'desert-compound'] }))).toBe(MESSAGES[8]);
    expect(message(() => runBotCountMatrix({ maps: 'x' as unknown as 'desert-compound'[] }))).toBe(MESSAGES[8]);
  });

  it('a roster that never engages is blind-roster, or no-engagement on request (T-SH-33a, T-SH-33b)', () => {
    const defect = runBotCountMatrixWith({ counts: [5, 10] }, quietDeps());
    expect(defect.status).toBe('failed');
    expect(defect.findings.map((f) => f.code)).toEqual(['blind-roster']);
    expect(defect.controls).toEqual([{ map: 'desert-compound', engaged: false, stuckWindowReached: true }]);
    const premise = runBotCountMatrixWith({ counts: [5, 10], engagementControl: 'premise' }, quietDeps());
    expect(premise.status).toBe('inconclusive');
    expect(premise.findings.map((f) => f.code)).toEqual(['no-engagement']);
  }, T);

  it('a map on which no bot reaches the stuck window gets window-not-reached (T-SH-95)', () => {
    const matrix = runBotCountMatrixWith({ counts: [1] }, quietDeps('Investigate'));
    expect(matrix.status).toBe('inconclusive');
    expect(matrix.findings.map((f) => f.code)).toEqual(['window-not-reached']);
    expect(matrix.controls).toEqual([{ map: 'desert-compound', engaged: false, stuckWindowReached: false }]);
  }, T);

  it('a matrix with a count below 5 needs no engagement control; the stuck window is still a control', () => {
    const matrix = runBotCountMatrix({ counts: [] });
    expect(matrix.controls).toEqual([{ map: 'desert-compound', engaged: false, stuckWindowReached: false }]);
    expect(matrix.findings).toEqual([]);
    expect(matrix.runs.map((r) => r.id)).toEqual(['sweep-desert-compound-easy', 'sweep-desert-compound-hard']);
  }, T);
});

describe('hit controls with the hunter (T-SH-45)', () => {
  it('adds two runs per map and reports a missing hit as a premise or a defect, never a pass', () => {
    const matrix = runBotCountMatrix({ counts: [], hitControls: true, seed: 7 });
    const ids = matrix.runs.map((r) => r.id);
    expect(ids).toContain('hit-control-desert-compound-hunter');
    expect(ids).toContain('hit-control-desert-compound-player');
    const codes = matrix.findings.map((f) => f.code);
    for (const c of codes) expect(['no-engagement', 'blind-roster', 'window-not-reached']).toContain(c);
  }, 40_000);

  it('the hunter hits a bot on a seed where the bot walks into view', () => {
    const result = runHeadlessRound({ map: 'desert-compound', bots: 1, difficulty: 'easy', seed: 2, seconds: 60, policy: hunter });
    expect(result.status).toBe('passed');
    expect(result.counters.playerHitsOnBot).toBeGreaterThan(0);
  }, T);
});

describe('patrolAndEngage (T-SH-52, T-SH-53, T-SH-54)', () => {
  it('on Map 1 passes only with an engaged bot and an evaluated bot, and reports regions for information', () => {
    const result = patrolAndEngage('desert-compound');
    expect(result.status).toBe('passed');
    expect(result.counters.botsSeenEngaged).toBeGreaterThanOrEqual(1);
    expect(result.evaluation.botsEvaluatedForStuck).toBeGreaterThanOrEqual(1);
    expect(result.findings).toEqual([]);
    expect(result.regionsVisited?.length).toBeGreaterThan(0);
  }, T);

  it('on an unavailable map is inconclusive with map-unavailable and creates no engine', () => {
    let creates = 0;
    const deps: RunDeps = { ...DEFAULT_DEPS, create: (a) => { creates += 1; return DEFAULT_DEPS.create(a); } };
    const result = patrolAndEngageWith('industrial-warehouse', deps);
    expect(result.status).toBe('inconclusive');
    expect(result.findings.map((f) => f.code)).toEqual(['map-unavailable']);
    expect(creates).toBe(0);
    expect(patrolAndEngage('industrial-warehouse').status).toBe('inconclusive');
  });

  it('is inconclusive with no-engagement when no bot ever engages', () => {
    const result = patrolAndEngageWith('desert-compound', quietDeps());
    expect(result.status).toBe('inconclusive');
    expect(result.findings.map((f) => f.code)).toEqual(['no-engagement']);
    expect(result.counters.botsSeenEngaged).toBe(0);
  }, T);
});
