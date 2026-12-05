// Tests of determinism.ts (BR-SH-46 to BR-SH-49, BR-SH-90; T-SH-46, T-SH-48, T-SH-49a, T-SH-49b).
// The real engine proves the equalities; stub engines prove that each difference is detected.

import { describe, expect, it } from 'vitest';
import type { RoundArgs, RoundDiagnostics } from '../round-engine/index';
import { HARNESS_CONFIG } from './harness-config';
import { checkDeterminism, checkDeterminismWith } from './determinism';
import { DEFAULT_DEPS } from './run-scenario';
import type { EngineLike, RunDeps } from './run-scenario';

const T = 20_000;

interface Variation {
  /** Offset of the Footstep x and of the bot x for a run, from the seed, the create index and the round. */
  readonly offset: (seed: number, create: number, round: number) => number;
  /** Ends a round naturally after this many Combat steps. */
  readonly endAfter?: number;
}

function variantDeps(variation: Variation): RunDeps {
  let creates = 0;
  class Variant implements EngineLike {
    steps = 0;
    combat = 0;
    round = 0;
    phase = 'Countdown';
    pending: unknown[] = [{ type: 'RoundPhaseChanged', tick: 0, phase: 'Countdown' }];
    readonly create: number;
    readonly seed: number;
    constructor(seed: number) {
      this.seed = seed;
      creates += 1;
      this.create = creates;
    }
    x(): number { return variation.offset(this.seed, this.create, this.round); }
    view(): never {
      return {
        tick: this.steps, phase: this.phase, countdownSec: this.phase === 'Countdown' ? Math.ceil((180 - this.steps) / 60) : 0,
        bots: [{ id: 'bot-01', state: 'Patrol', pos: { x: this.x() + (this.steps % 2), y: 0, z: 0 }, alive: true, health: 100 }],
        enemiesRemaining: 1,
        stats: { kills: 0, deaths: 0, headshots: 0, shotsFired: 0, shotsHit: 0, accuracy: 0, damageDealt: 0, damageReceived: 0 },
        session: { won: 0, lost: 0 }, player: { pos: { x: 0, y: 0, z: 0 }, eye: { x: 0, y: 1.65, z: 0 }, yawDeg: 0, pitchDeg: 0 },
      } as never;
    }
    previousView(): never { return this.view(); }
    step(): void {
      if (this.phase === 'Ended') return;
      if (this.phase === 'Combat') this.combat += 1;
      this.steps += 1;
      if (this.phase === 'Countdown' && this.steps >= 180) {
        this.phase = 'Combat';
        this.pending.push({ type: 'RoundPhaseChanged', tick: this.steps, phase: 'Combat' });
      } else if (this.phase === 'Combat' && variation.endAfter !== undefined && this.combat >= variation.endAfter) {
        this.phase = 'Ended';
        this.pending.push({ type: 'RoundEnded', tick: this.steps, result: 'Victory', reason: 'Eliminated' });
        this.pending.push({ type: 'RoundPhaseChanged', tick: this.steps, phase: 'Ended' });
      }
      if (this.phase === 'Combat') this.pending.push({ type: 'Footstep', tick: this.steps, entityId: 'player', pos: { x: this.x(), y: 0, z: 0 } });
    }
    reset(): void {
      this.round += 1;
      this.steps = 0;
      this.combat = 0;
      this.phase = 'Countdown';
      this.pending = [{ type: 'RoundPhaseChanged', tick: 0, phase: 'Countdown' }];
    }
    result(): never {
      return { result: 'Victory', reason: 'Eliminated', endedAtTick: this.steps, enemiesRemaining: 1, session: { won: 0, lost: 0 } } as never;
    }
    events(): { drain(): unknown } { return { drain: (): unknown => { const out = this.pending; this.pending = []; return out; } }; }
    diagnostics(): RoundDiagnostics { return { engineRejectedSteps: 0, directorRejectedSteps: 0, directorProfileFallbacks: 0 }; }
  }
  return { ...DEFAULT_DEPS, create: (a: RoundArgs): EngineLike => new Variant(a.seed) };
}

describe('checkDeterminism on the real engine (T-SH-46, T-SH-48, T-SH-49a)', () => {
  const result = checkDeterminism();

  it('gives equal events and digests for the same seed, a different digest for another seed, and an equal replay', () => {
    expect(result.findings).toEqual([]);
    expect(result.status).toBe('passed');
    expect(result.digests.a).toBe(result.digests.b);
    expect(result.digests.c).not.toBe(result.digests.a);
    expect(result.replay.round1).toBe(result.replay.round2);
    expect(result.replay.round1).not.toBe(0);
    expect(Object.isFrozen(result)).toBe(true);
  }, T);

  it('uses the default seed and a seed given in the options', () => {
    const other = checkDeterminism({ seed: HARNESS_CONFIG.DETERMINISM_SEED + 5, bots: 5 });
    expect(other.status).toBe('passed');
    expect(other.digests.a).not.toBe(result.digests.a);
  }, T);

  it('wraps the seed at 2^32 for the control run', () => {
    const edge = checkDeterminism({ seed: HARNESS_CONFIG.MAX_SEED });
    expect(edge.status).toBe('passed');
    expect(edge.digests.c).not.toBe(edge.digests.a);
  }, T);
});

describe('checkDeterminism on stub engines (T-SH-48, T-SH-49b)', () => {
  it('an engine that ignores the seed is seed-insensitive, so inconclusive', () => {
    const result = checkDeterminismWith(undefined, variantDeps({ offset: () => 1 }));
    expect(result.status).toBe('inconclusive');
    expect(result.findings.map((f) => f.code)).toEqual(['seed-insensitive']);
    expect(result.digests.a).toBe(result.digests.c);
  }, T);

  it('an engine whose second round differs gives reset-mismatch', () => {
    const result = checkDeterminismWith(undefined, variantDeps({ offset: (seed, _c, round) => seed + round }));
    expect(result.status).toBe('failed');
    const codes = result.findings.map((f) => f.code);
    expect(codes).toContain('reset-mismatch');
    expect(codes).not.toContain('event-mismatch');
  }, T);

  it('two runs that differ give event-mismatch and digest-mismatch', () => {
    const result = checkDeterminismWith(undefined, variantDeps({ offset: (seed, create) => seed + (create > 2 ? 0 : create) }));
    const codes = result.findings.map((f) => f.code);
    expect(result.status).toBe('failed');
    expect(codes).toContain('event-mismatch');
    expect(codes).toContain('digest-mismatch');
  }, T);

  it('rounds that end before the planned step still compare equal when identical', () => {
    const result = checkDeterminismWith(undefined, variantDeps({ offset: (seed) => seed, endAfter: 40 }));
    expect(result.findings).toEqual([]);
    expect(result.status).toBe('passed');
    expect(result.replay.round1).toBe(result.replay.round2);
  }, T);

  it('a run with fewer than two rounds cannot prove the replay', () => {
    const result = checkDeterminismWith(undefined, variantDeps({ offset: (seed, create) => {
      if (create > 1) throw new Error('the engine fails after the countdown probe');
      return seed;
    } }));
    expect(result.status).toBe('failed');
    const codes = result.findings.map((f) => f.code);
    expect(codes).toContain('exception');
    expect(codes).toContain('reset-mismatch');
  }, T);

  it('reports an exception while reading the countdown, and an unavailable map', () => {
    const throwing: RunDeps = { ...DEFAULT_DEPS, create: () => { throw new Error('no engine'); } };
    const broken = checkDeterminismWith(undefined, throwing);
    expect(broken.status).toBe('failed');
    expect(broken.findings.map((f) => f.code)).toEqual(['exception']);
    expect(broken.digests).toEqual({ a: 0, b: 0, c: 0 });
    const closed: RunDeps = { ...DEFAULT_DEPS, catalog: [] };
    const none = checkDeterminismWith(undefined, closed);
    expect(none.findings.map((f) => f.code)).toContain('map-unavailable');
  });
});
