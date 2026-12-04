// Tests of run-scenario.ts (BR-SH-01 to BR-SH-24, BR-SH-81, BR-SH-84, BR-SH-85, BR-SH-90).
// Engine tests use the real RoundEngine on Map 1 (one test each, explicit timeouts) and a stub
// engine for the faults and limits a real engine cannot be made to show.

import { describe, expect, it } from 'vitest';
import type { MapDefinition } from '../maps/index';
import { MAP_CATALOG, getMap } from '../maps/index';
import type { RoundArgs, RoundDiagnostics, SimEvent } from '../round-engine/index';
import { InvariantError, NEUTRAL_INPUT, createRng } from '../sim-core/index';
import type { SimInput } from '../sim-core/index';
import { HARNESS_CONFIG, MESSAGES } from './harness-config';
import type { PolicyContext, ScenarioDef } from './harness-config';
import { hunter, idleLocked, walkLoop } from './player-policy';
import { DEFAULT_DEPS, availableMapIds, planFrom, runScenario, runScenarioWith, takeEvents } from './run-scenario';
import type { EngineLike, RunDeps } from './run-scenario';
import { ScriptedInput } from './scripted-input';

const COUNTDOWN = 180;
const V = { x: 0, y: 1, z: 0 };

const base = (over: Record<string, unknown> = {}): ScenarioDef =>
  ({
    id: 'test-run', map: 'desert-compound', bots: 1, difficulty: 'normal', seed: 7,
    combatSeconds: 1, input: idleLocked, continuation: 'stop', ...over,
  }) as ScenarioDef;

function throwsLiteral(fn: () => unknown, message: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(InvariantError);
  expect((caught as Error).message).toBe(message);
}

// ---------------------------------------------------------------------------------------------
// A stub engine. Phases follow a script; every call can be made to throw.

interface StubOptions {
  readonly bots?: number;
  readonly countdownSec?: number;
  /** Ends the round after this many Combat steps. */
  readonly endAfterCombat?: number;
  readonly throwOn?: 'create' | 'step' | 'reset' | 'drain' | 'view' | 'result' | 'diagnostics' | 'previous';
  readonly diagnostics?: RoundDiagnostics;
  readonly extraEvents?: (step: number) => unknown;
  readonly phaseAfter?: (step: number, locked: boolean) => string;
  readonly stats?: Record<string, number>;
  readonly yawStep?: number;
}

class Stub implements EngineLike {
  steps = 0;
  creates = 0;
  resets = 0;
  stepCalls = 0;
  combat = 0;
  phase = 'Countdown';
  pending: unknown[] = [{ type: 'RoundPhaseChanged', tick: 0, phase: 'Countdown' }];
  yaw = 0;
  readonly o: StubOptions;
  constructor(o: StubOptions = {}) {
    this.o = o;
  }

  #boom(where: StubOptions['throwOn']): void {
    if (this.o.throwOn === where) throw new InvariantError('stub ' + where);
  }

  #bots(): unknown[] {
    const n = this.o.bots ?? 1;
    const out: unknown[] = [];
    for (let i = 0; i < n; i++) {
      out.push({ id: 'bot-0' + (i + 1), state: 'Patrol', pos: { x: i * 3 - 9, y: 0, z: 0 }, alive: true, health: 100, facing: V });
    }
    return out;
  }

  view(): never {
    this.#boom('view');
    const n = this.o.bots ?? 1;
    const countdownSec = this.o.countdownSec ?? Math.ceil((COUNTDOWN - this.steps) / 60);
    return {
      tick: this.steps,
      phase: this.phase,
      countdownSec: this.phase === 'Countdown' ? countdownSec : 0,
      bots: this.#bots(),
      enemiesRemaining: n,
      stats: { kills: 0, deaths: 0, headshots: 0, shotsFired: 0, shotsHit: 0, accuracy: 0, damageDealt: 0, damageReceived: 0, ...this.o.stats },
      session: { won: 0, lost: 0 },
      player: { pos: { x: 0, y: 0, z: 0 }, eye: { x: 0, y: 1.65, z: 0 }, yawDeg: this.yaw, pitchDeg: 0 },
    } as never;
  }

  previousView(): never {
    this.#boom('previous');
    return this.view();
  }

  step(input: unknown): void {
    this.#boom('step');
    this.stepCalls += 1;
    const locked = typeof input === 'object' && input !== null && Reflect.get(input, 'pointerLocked') === true;
    const lookX = typeof input === 'object' && input !== null ? Number(Reflect.get(input, 'lookDeltaX')) : 0;
    this.yaw -= lookX * (this.o.yawStep ?? 0.1);
    if (this.phase === 'Ended') return;
    if (this.phase === 'Combat') this.combat += 1;
    this.steps += 1;
    const custom = this.o.phaseAfter?.(this.steps, locked);
    let next = custom ?? (this.steps < COUNTDOWN ? 'Countdown' : locked ? 'Combat' : 'AwaitingLock');
    if (custom === undefined && this.o.endAfterCombat !== undefined && this.combat >= this.o.endAfterCombat) next = 'Ended';
    if (next !== this.phase) {
      if (next === 'Ended') {
        this.pending.push({ type: 'RoundEnded', tick: this.steps, result: 'Victory', reason: 'Eliminated' });
      }
      this.pending.push({ type: 'RoundPhaseChanged', tick: this.steps, phase: next });
    }
    this.phase = next;
    const extra = this.o.extraEvents?.(this.steps);
    if (extra !== undefined) this.pending.push(extra);
  }

  reset(): void {
    this.#boom('reset');
    this.resets += 1;
    this.steps = 0;
    this.combat = 0;
    this.phase = 'Countdown';
    this.pending = [{ type: 'RoundPhaseChanged', tick: 0, phase: 'Countdown' }];
  }

  result(): never {
    this.#boom('result');
    return { result: 'Victory', reason: 'Eliminated', endedAtTick: this.steps, enemiesRemaining: this.o.bots ?? 1, session: { won: 0, lost: 0 } } as never;
  }

  events(): { drain(): unknown } {
    return {
      drain: (): unknown => {
        this.#boom('drain');
        const out = this.pending;
        this.pending = [];
        return out;
      },
    };
  }

  diagnostics(): RoundDiagnostics {
    this.#boom('diagnostics');
    return this.o.diagnostics ?? { engineRejectedSteps: 0, directorRejectedSteps: 0, directorProfileFallbacks: 0 };
  }
}

function stubDeps(options: StubOptions = {}): { deps: RunDeps; engine: () => Stub } {
  let made: Stub | null = null;
  const deps: RunDeps = {
    catalog: MAP_CATALOG,
    getMap,
    create: (_args: RoundArgs): EngineLike => {
      if (options.throwOn === 'create') throw new InvariantError('stub create');
      made = new Stub(options);
      made.creates += 1;
      return made;
    },
  };
  return { deps, engine: (): Stub => {
    if (made === null) throw new Error('no engine');
    return made;
  } };
}

// ---------------------------------------------------------------------------------------------

describe('planFrom (T-SH-01a to T-SH-01j)', () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ['not an object', {}, MESSAGES[0]],
    ['id empty', { id: '' }, MESSAGES[1]],
    ['id upper case', { id: 'Run' }, MESSAGES[1]],
    ['id too long', { id: 'a'.repeat(65) }, MESSAGES[1]],
    ['id not a string', { id: 5 }, MESSAGES[1]],
    ['bots 4', { bots: 4 }, MESSAGES[2]],
    ['bots string', { bots: '5' }, MESSAGES[2]],
    ['difficulty', { difficulty: 'insane' }, MESSAGES[3]],
    ['difficulty inherited name', { difficulty: 'constructor' }, MESSAGES[3]],
    ['seed negative', { seed: -1 }, MESSAGES[4]],
    ['seed fraction', { seed: 1.5 }, MESSAGES[4]],
    ['seed above 32 bits', { seed: 4_294_967_296 }, MESSAGES[4]],
    ['seconds zero', { combatSeconds: 0 }, MESSAGES[5]],
    ['seconds 601', { combatSeconds: 601 }, MESSAGES[5]],
    ['continuation', { continuation: 'loop' }, MESSAGES[6]],
    ['maxRounds 0', { maxRounds: 0 }, MESSAGES[6]],
    ['maxRounds 101', { maxRounds: 101 }, MESSAGES[6]],
    ['roundInput', { roundInput: 'twice' }, MESSAGES[6]],
    ['plannedResetStep fraction', { plannedResetStep: 2.5 }, MESSAGES[6]],
    ['engagementControl', { engagementControl: 'never' }, MESSAGES[6]],
    ['profile', { profile: 'ultra' }, MESSAGES[6]],
    ['input', { input: 'idle' }, MESSAGES[7]],
    ['input missing', { input: undefined }, MESSAGES[7]],
    ['map not a string', { map: 7 }, MESSAGES[8]],
  ];
  for (const [name, over, message] of cases) {
    it('rejects ' + name + ' with its literal and never echoes the value', () => {
      const def = name === 'not an object' ? 5 : base(over);
      let caught: unknown;
      try {
        planFrom(def);
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(InvariantError);
      expect((caught as Error).message).toBe(message);
      for (const value of Object.values(over)) {
        if (typeof value === 'string' && value.length > 2) expect((caught as Error).message).not.toContain(value);
      }
    });
  }

  it('accepts null, an array and other non-objects only as literal 1', () => {
    for (const bad of [null, undefined, 'x', 3, true]) throwsLiteral(() => planFrom(bad), MESSAGES[0]);
  });

  it('reads accessors and inherited values as absent (hostile definitions)', () => {
    const accessor = { get id(): string { throw new Error('getter'); } };
    throwsLiteral(() => planFrom(accessor), MESSAGES[1]);
    const inherited = Object.create(base());
    throwsLiteral(() => planFrom(inherited), MESSAGES[1]);
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    throwsLiteral(() => planFrom(revoked.proxy), MESSAGES[1]);
  });

  it('builds a frozen plan with defaults', () => {
    const plan = planFrom(base());
    expect(Object.isFrozen(plan)).toBe(true);
    expect(plan).toMatchObject({
      maxRounds: HARNESS_CONFIG.MAX_ROUNDS_DEFAULT, roundInput: 'continue', plannedResetStep: null,
      keepEvents: false, requireEngagement: false, engagementControl: 'defect', stuckMonitor: false, profile: 'medium',
    });
    const full = planFrom(base({ maxRounds: 3, roundInput: 'repeat', plannedResetStep: 300, keepEvents: true, requireEngagement: true, engagementControl: 'premise', stuckMonitor: true, profile: 'low', input: [] }));
    expect(full).toMatchObject({ maxRounds: 3, roundInput: 'repeat', plannedResetStep: 300, keepEvents: true, requireEngagement: true, engagementControl: 'premise', stuckMonitor: true, profile: 'low' });
    expect(planFrom(base({ profile: 'high' })).profile).toBe('high');
  });
});

describe('availableMapIds (T-SH-39)', () => {
  it('lists the available entries in catalog order and skips malformed ones', () => {
    expect(availableMapIds(MAP_CATALOG)).toEqual(['desert-compound']);
    const messy = [
      { id: 'a', availability: { available: true } },
      { id: 'b', availability: { available: false } },
      null,
      { id: 7, availability: { available: true } },
      { id: 'c' },
      { id: 'd', availability: { available: 'yes' } },
      { id: 'e', availability: { available: true } },
    ];
    expect(availableMapIds(messy)).toEqual(['a', 'e']);
    expect(availableMapIds('x')).toEqual([]);
    expect(availableMapIds(undefined)).toEqual([]);
  });
});

describe('takeEvents (GT-SH-3)', () => {
  const ok = { type: 'RoundPhaseChanged', tick: 0, phase: 'Countdown' };

  it('accepts valid events and rejects the rest one by one', () => {
    const out = takeEvents([ok, { type: 'Nope', tick: 0 }, null, 5, { ...ok, tick: -1 }], 100);
    expect(out.accepted).toEqual([ok]);
    expect(out.bad).toBe(4);
    expect(out.overCap).toBe(false);
  });

  it('rejects a non-list and a hostile list without reading elements', () => {
    expect(takeEvents('text', 10)).toEqual({ accepted: [], bad: 1, overCap: false });
    expect(takeEvents({ length: 1, 0: ok }, 10).bad).toBe(1);
    const huge = new Array(5000);
    expect(takeEvents(huge, 10)).toEqual({ accepted: [], bad: 0, overCap: true });
  });

  it('rejects an event with an accessor or a symbol key or too many keys', () => {
    const accessor = { type: 'RoundPhaseChanged', tick: 0, get phase(): string { return 'Countdown'; } };
    const symbolic = { ...ok, [Symbol('s')]: 1 };
    expect(takeEvents([accessor, symbolic], 10).accepted).toEqual([]);
    const proxy = new Proxy({}, { ownKeys() { throw new Error('trap'); } });
    let threw = false;
    try {
      takeEvents([proxy], 10);
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });

  it('rejects an event whose numbers are out of range', () => {
    const hit = { type: 'ShotHit', tick: 1, shotId: 0, targetId: 'bot-01', zone: 'body', damage: 5, absorbed: 9 };
    expect(takeEvents([hit], 10).accepted).toEqual([]);
  });
});

describe('definition problems that are not exceptions', () => {
  it('returns inconclusive with map-unavailable and creates no engine (T-SH-02)', () => {
    let creates = 0;
    const deps: RunDeps = { ...DEFAULT_DEPS, create: (a) => { creates += 1; return DEFAULT_DEPS.create(a); } };
    const result = runScenarioWith(base({ map: 'industrial-warehouse' }), deps);
    expect(creates).toBe(0);
    expect(result.status).toBe('inconclusive');
    expect(result.findings.map((f) => f.code)).toEqual(['map-unavailable']);
    expect(result.rounds).toEqual([]);
    const unknown = runScenario(base({ map: 'nowhere' }));
    expect(unknown.status).toBe('inconclusive');
  });

  it('treats a map that cannot be loaded as unavailable', () => {
    const deps: RunDeps = { ...DEFAULT_DEPS, getMap: () => { throw new InvariantError('gone'); } };
    expect(runScenarioWith(base(), deps).findings.map((f) => f.code)).toEqual(['map-unavailable']);
  });

  it('reports an exception at create as a finding', () => {
    const { deps } = stubDeps({ throwOn: 'create' });
    const result = runScenarioWith(base(), deps);
    expect(result.status).toBe('failed');
    expect(result.findings[0]).toMatchObject({ code: 'exception', detail: 'create threw InvariantError: stub create' });
  });
});

describe('exceptions become findings and stop the run (T-SH-16a to T-SH-16d)', () => {
  const labels: [NonNullable<StubOptions['throwOn']>, string][] = [
    ['step', 'step'], ['drain', 'drain'], ['view', 'view'], ['previous', 'view'], ['reset', 'reset'], ['diagnostics', 'diagnostics'], ['result', 'result'],
  ];
  for (const [where, label] of labels) {
    it('a throw from ' + where + ' gives exception at ' + label, () => {
      const needsEnd = where === 'reset' || where === 'result' || where === 'diagnostics';
      const { deps, engine } = stubDeps({ throwOn: where, endAfterCombat: needsEnd ? 5 : undefined });
      let result;
      let error: unknown;
      try {
        result = runScenarioWith(base({ continuation: 'reset', maxRounds: 3 }), deps);
      } catch (e) {
        error = e;
      }
      expect(error).toBeUndefined();
      expect(result?.status).toBe('failed');
      const found = result?.findings.find((f) => f.code === 'exception');
      expect(found?.detail.startsWith(label + ' threw')).toBe(true);
      if (where === 'step') expect(engine().steps).toBe(0);
    });
  }

  it('does not step the engine again after the first exception', () => {
    let calls = 0;
    const { deps } = stubDeps({ throwOn: 'drain' });
    const wrapped: RunDeps = { ...deps, create: (a) => { const e = deps.create(a); const step = e.step.bind(e); e.step = (i) => { calls += 1; step(i); }; return e; } };
    runScenarioWith(base(), wrapped);
    expect(calls).toBeLessThanOrEqual(1);
  });

  it('a policy that throws or returns no frame ends the run with policy-threw (T-SH-09a)', () => {
    const { deps } = stubDeps();
    const throwing = runScenarioWith(base({ input: () => () => { throw new InvariantError('policy boom'); } }), deps);
    expect(throwing.findings[0]).toMatchObject({ code: 'policy-threw' });
    expect(throwing.findings[0]?.detail).toContain('policy boom');
    const nothing = runScenarioWith(base({ input: () => () => null }), deps);
    expect(nothing.findings[0]).toMatchObject({ code: 'policy-threw', detail: 'the policy returned no frame' });
    const notFunction = runScenarioWith(base({ input: () => 5 }), deps);
    expect(notFunction.findings[0]).toMatchObject({ code: 'policy-threw', detail: 'the factory did not return a function' });
    const factoryThrows = runScenarioWith(base({ input: () => { throw new InvariantError('factory boom'); } }), deps);
    expect(factoryThrows.findings[0]).toMatchObject({ code: 'policy-threw' });
  });
});

describe('events (T-SH-17, T-SH-18)', () => {
  it('a malformed event gives bad-event and is not appended', () => {
    const { deps } = stubDeps({ endAfterCombat: 3, extraEvents: (n) => (n === 181 ? { type: 'Bogus', tick: n } : undefined) });
    const result = runScenarioWith(base({ keepEvents: true }), deps);
    expect(result.findings.map((f) => f.code)).toContain('bad-event');
    expect((result.events ?? []).every((e) => e.type !== ('Bogus' as SimEvent['type']))).toBe(true);
  });

  it('more than 200,000 events give event-cap before any element is read', () => {
    const { deps } = stubDeps({ extraEvents: (n) => (n === 190 ? new Array(HARNESS_CONFIG.MAX_EVENTS + 1000) : undefined) });
    const stubWithList: RunDeps = { ...deps, create: (a) => {
      const e = deps.create(a);
      const drain = e.events().drain;
      e.events = () => ({ drain: (): unknown => {
        const got = drain();
        return Array.isArray(got) && got.length > 0 && Array.isArray(got[got.length - 1]) ? got[got.length - 1] : got;
      } });
      return e;
    } };
    const result = runScenarioWith(base({ combatSeconds: 10 }), stubWithList);
    expect(result.findings.map((f) => f.code)).toContain('event-cap');
    expect(result.status).toBe('failed');
  });
});

describe('phases and caps (T-SH-13, T-SH-14, T-SH-20, T-SH-49c)', () => {
  it('a policy that never locks the pointer ends by phase-stall on the real engine', () => {
    const result = runScenario(base({ input: () => () => ({ ...NEUTRAL_INPUT, pointerLocked: false }) }));
    expect(result.status).toBe('failed');
    expect(result.findings.map((f) => f.code)).toEqual(['phase-stall']);
    expect(result.totals.steps).toBeLessThan(COUNTDOWN + HARNESS_CONFIG.AWAIT_CAP_STEPS + 5);
    expect(result.totals.combatTicks).toBe(0);
  }, 20_000);

  it('derives the countdown from the first view: Countdown before the last countdown step, Combat after', () => {
    const phases: string[] = [];
    const result = runScenario(base({ input: () => (ctx: PolicyContext) => {
      phases[ctx.roundStep] = ctx.view.phase;
      return { ...NEUTRAL_INPUT, pointerLocked: true };
    } }));
    expect(result.status).toBe('passed');
    expect(phases[COUNTDOWN - 1]).toBe('Countdown');
    expect(phases[COUNTDOWN]).toBe('Combat');
    expect(phases[0]).toBe('Countdown');
  }, 20_000);

  it('a first view with countdownSec 0 or 11 stops the run with phase-stall', () => {
    for (const countdownSec of [0, 11, 1.5]) {
      const { deps } = stubDeps({ countdownSec });
      const result = runScenarioWith(base(), deps);
      expect(result.findings.map((f) => f.code)).toEqual(['phase-stall']);
      expect(result.totals.steps).toBe(0);
    }
  });

  it('a run that never leaves Countdown stalls', () => {
    const { deps } = stubDeps({ phaseAfter: () => 'Countdown' });
    const result = runScenarioWith(base({ input: [] }), deps);
    expect(result.findings.map((f) => f.code)).toContain('phase-stall');
  });

  it('reaching the step cap without the target gives step-cap', () => {
    const { deps } = stubDeps({ phaseAfter: (n) => (n < COUNTDOWN ? 'Countdown' : n % 20 === 0 ? 'Combat' : 'AwaitingLock') });
    const result = runScenarioWith(base({ combatSeconds: 60, maxRounds: 1 }), deps);
    expect(result.findings.map((f) => f.code)).toContain('step-cap');
    expect(result.totals.steps).toBe(60 * 60 + (COUNTDOWN + HARNESS_CONFIG.AWAIT_CAP_STEPS + 2));
  }, 20_000);

  it('rejects a planned reset at or below the countdown and above the cap with literal 7', () => {
    const { deps } = stubDeps();
    throwsLiteral(() => runScenarioWith(base({ plannedResetStep: COUNTDOWN }), deps), MESSAGES[6]);
    throwsLiteral(() => runScenarioWith(base({ plannedResetStep: 1 }), deps), MESSAGES[6]);
    throwsLiteral(() => runScenarioWith(base({ plannedResetStep: 60 + 1 * (COUNTDOWN + HARNESS_CONFIG.AWAIT_CAP_STEPS + 2) + 1, maxRounds: 1 }), deps), MESSAGES[6]);
  });

  it('abandons a round at the planned step and resets (stub)', () => {
    const { deps, engine } = stubDeps();
    const result = runScenarioWith(base({ continuation: 'reset', plannedResetStep: COUNTDOWN + 10, combatSeconds: 1, maxRounds: 10 }), deps);
    expect(result.status).toBe('passed');
    expect(result.rounds.map((r) => r.outcome)).toEqual(['abandoned', 'abandoned', 'abandoned', 'abandoned', 'abandoned', 'target']);
    expect(engine().resets).toBe(5);
    expect(result.rounds[0]).toMatchObject({ steps: COUNTDOWN + 10, combatTicks: 10, reason: 'planned-reset' });
    const capped = runScenarioWith(base({ continuation: 'reset', plannedResetStep: COUNTDOWN + 10, combatSeconds: 1, maxRounds: 2 }), stubDeps().deps);
    expect(capped.status).toBe('inconclusive');
    expect(capped.findings.map((f) => f.code)).toEqual(['round-cap']);
  });

  it('abandons a round at the planned step and resets (real engine)', () => {
    const result = runScenario(base({ continuation: 'reset', combatSeconds: 4, roundInput: 'repeat', plannedResetStep: COUNTDOWN + 60, maxRounds: 5, keepEvents: true, input: walkLoop }));
    expect(result.status).toBe('passed');
    expect(result.rounds.map((r) => r.outcome)).toEqual(['abandoned', 'abandoned', 'abandoned', 'target']);
    expect(result.rounds.every((r) => r.steps === COUNTDOWN + 60)).toBe(true);
    expect(result.rounds.map((r) => r.reason)).toEqual(['planned-reset', 'planned-reset', 'planned-reset', 'target']);
  }, 20_000);
});

describe('rounds, continuation and the cap (T-SH-15, T-SH-19, T-SH-22)', () => {
  it('calls the policy once per step and continues a short script with idle frames', () => {
    const calls: number[] = [];
    const frames: SimInput[] = new ScriptedInput().idle(10).build() as SimInput[];
    const { deps, engine } = stubDeps({ endAfterCombat: 3 });
    const result = runScenarioWith(base({ input: frames, combatSeconds: 1 }), deps);
    expect(result.status).toBe('passed');
    const policyCalls = runScenarioWith(base({ input: () => (ctx: PolicyContext) => { calls.push(ctx.step); return { ...NEUTRAL_INPUT, pointerLocked: true }; } }), stubDeps().deps);
    expect(calls).toHaveLength(policyCalls.totals.steps);
    expect(calls[0]).toBe(0);
    expect(engine().stepCalls).toBeGreaterThan(10);
  });

  it('indexes a scripted list by the global step, or by roundStep under repeat', () => {
    const marker: SimInput = { ...NEUTRAL_INPUT, pointerLocked: true, lookDeltaX: 123 };
    const frames: SimInput[] = [];
    for (let i = 0; i < COUNTDOWN + 5; i++) frames.push(i === COUNTDOWN + 2 ? marker : { ...NEUTRAL_INPUT, pointerLocked: true });
    for (const roundInput of ['continue', 'repeat'] as const) {
      const seen: number[] = [];
      const stub = stubDeps();
      const deps: RunDeps = { ...stub.deps, create: (a) => { const e = stub.deps.create(a); const step = e.step.bind(e); e.step = (i) => { seen.push(Number(Reflect.get(i as object, 'lookDeltaX'))); step(i); }; return e; } };
      runScenarioWith(base({ input: frames, roundInput, combatSeconds: 1 }), deps);
      expect(seen[COUNTDOWN + 2]).toBe(123);
    }
  });

  it('reset continuation on the real engine reaches 3,600 ticks over several rounds (T-SH-19)', () => {
    const result = runScenario(base({ bots: 20, difficulty: 'hard', combatSeconds: 60, continuation: 'reset', input: walkLoop, keepEvents: true }));
    expect(result.findings).toEqual([]);
    expect(result.status).toBe('passed');
    expect(result.totals.combatTicks).toBe(3600);
    expect(result.rounds.length).toBeGreaterThanOrEqual(2);
    const segments = result.segments ?? [];
    expect(segments).toHaveLength(result.rounds.length);
    for (const segment of segments) {
      expect(segment[0]).toEqual({ type: 'RoundPhaseChanged', tick: 0, phase: 'Countdown' });
    }
    expect(result.rounds.reduce((sum, r) => sum + r.combatTicks, 0)).toBe(3600);
    expect(result.diagnostics).toEqual({ engineRejectedSteps: 0, directorRejectedSteps: 0, directorProfileFallbacks: 0 });
  }, 20_000);

  it('summaries and results are frozen at depth two, rounds at most maxRounds (T-SH-22, T-SH-84)', () => {
    const result = runScenario(base({ bots: 10, combatSeconds: 60, continuation: 'reset', maxRounds: 2, input: walkLoop, keepEvents: true }));
    expect(result.rounds.length).toBeLessThanOrEqual(2);
    const frozen: unknown[] = [result, result.findings, result.rounds, result.totals, result.start, result.counters, result.evaluation, result.diagnostics, result.events, result.segments];
    for (const value of frozen) expect(Object.isFrozen(value)).toBe(true);
    for (const round of result.rounds) {
      expect(Object.isFrozen(round)).toBe(true);
      expect(typeof round.digest).toBe('number');
      expect(round.steps).toBeGreaterThan(0);
    }
    expect(result.status === 'passed' || result.status === 'inconclusive').toBe(true);
  }, 20_000);

  it('a round cap reached before the target is a premise, not a failure', () => {
    const { deps } = stubDeps({ endAfterCombat: 5 });
    const result = runScenarioWith(base({ continuation: 'reset', maxRounds: 2, combatSeconds: 60 }), deps);
    expect(result.status).toBe('inconclusive');
    expect(result.findings.map((f) => f.code)).toEqual(['round-cap']);
    expect(result.rounds).toHaveLength(2);
    expect(result.rounds[0]).toMatchObject({ outcome: 'Victory', reason: 'Eliminated' });
  });

  it('continuation stop ends after the first ended round', () => {
    const { deps, engine } = stubDeps({ endAfterCombat: 5 });
    const result = runScenarioWith(base({ continuation: 'stop', combatSeconds: 60 }), deps);
    expect(result.rounds).toHaveLength(1);
    expect(result.status).toBe('passed');
    expect(engine().resets).toBe(0);
  });

  it('keeps events only on request', () => {
    const { deps } = stubDeps({ endAfterCombat: 3 });
    const without = runScenarioWith(base(), deps);
    expect(without.events).toBeNull();
    expect(without.segments).toBeNull();
    expect(without.totals.events).toBeGreaterThan(0);
  });
});

describe('diagnostics and statuses (T-SH-23, T-SH-24)', () => {
  const nonzero: [string, RoundDiagnostics][] = [
    ['engine', { engineRejectedSteps: 1, directorRejectedSteps: 0, directorProfileFallbacks: 0 }],
    ['director', { engineRejectedSteps: 0, directorRejectedSteps: 2, directorProfileFallbacks: 0 }],
    ['fallbacks', { engineRejectedSteps: 0, directorRejectedSteps: 0, directorProfileFallbacks: 3 }],
  ];
  for (const [name, diagnostics] of nonzero) {
    it('a non-zero ' + name + ' counter gives diagnostics-nonzero with the three numbers', () => {
      const { deps } = stubDeps({ endAfterCombat: 3, diagnostics });
      const result = runScenarioWith(base(), deps);
      expect(result.status).toBe('failed');
      const found = result.findings.find((f) => f.code === 'diagnostics-nonzero');
      expect(found?.detail).toBe(
        diagnostics.engineRejectedSteps + ', ' + diagnostics.directorRejectedSteps + ', ' + diagnostics.directorProfileFallbacks,
      );
      expect(result.diagnostics).toEqual(diagnostics);
    });
  }

  it('the clean real run reports 0, 0, 0', () => {
    const result = runScenario(base({ bots: 5, combatSeconds: 5, input: walkLoop }));
    expect(result.diagnostics).toEqual({ engineRejectedSteps: 0, directorRejectedSteps: 0, directorProfileFallbacks: 0 });
    expect(result.status).toBe('passed');
    expect(result.start).toEqual({ bots: 5, alive: 5, enemies: 5 });
    expect(result.evaluation.startChecks).toBeGreaterThanOrEqual(1);
    expect(result.evaluation.combatTicksMonitored).toBe(300);
  }, 20_000);

  it('keeps the first 50 findings and counts the rest; a dropped defect still fails', () => {
    const { deps } = stubDeps({ extraEvents: (n) => (n > COUNTDOWN ? { type: 'Bogus', tick: n } : undefined) });
    const result = runScenarioWith(base({ combatSeconds: 2 }), deps);
    expect(result.findings).toHaveLength(HARNESS_CONFIG.MAX_FINDINGS);
    expect(result.droppedFindings).toBeGreaterThan(0);
    expect(result.status).toBe('failed');
  });
});

describe('engagement, stuck monitor and calibration premises (T-SH-33, T-SH-95)', () => {
  it('requireEngagement with no bot activity is a blind-roster defect, or a premise on request', () => {
    const { deps } = stubDeps();
    const defect = runScenarioWith(base({ requireEngagement: true }), deps);
    expect(defect.status).toBe('failed');
    expect(defect.findings.map((f) => f.code)).toEqual(['blind-roster']);
    const premise = runScenarioWith(base({ requireEngagement: true, engagementControl: 'premise' }), deps);
    expect(premise.status).toBe('inconclusive');
    expect(premise.findings.map((f) => f.code)).toEqual(['no-engagement']);
    expect(runScenarioWith(base(), deps).findings).toEqual([]);
  });

  it('stuckMonitor with no evaluated bot raises window-not-reached', () => {
    const { deps } = stubDeps();
    const result = runScenarioWith(base({ stuckMonitor: true }), deps);
    expect(result.status).toBe('inconclusive');
    expect(result.findings.map((f) => f.code)).toEqual(['window-not-reached']);
    expect(result.evaluation.botsEvaluatedForStuck).toBe(0);
  });

  it('a hunter whose view never turns ends with calibration-failed', () => {
    const { deps } = stubDeps({ yawStep: 0 });
    const result = runScenarioWith(base({ input: hunter, combatSeconds: 2 }), deps);
    expect(result.status).toBe('inconclusive');
    expect(result.findings.map((f) => f.code)).toEqual(['calibration-failed']);
  });

  it('a hunter on a stub that turns calibrates and goes on', () => {
    const { deps } = stubDeps({ yawStep: 0.1 });
    const result = runScenarioWith(base({ input: hunter, combatSeconds: 2 }), deps);
    expect(result.findings).toEqual([]);
  });
});

describe('information flow and policy streams (T-SH-09b)', () => {
  function contexts(roundInput: 'continue' | 'repeat'): PolicyContext[] {
    const seen: PolicyContext[] = [];
    const { deps } = stubDeps({ endAfterCombat: 3 });
    runScenarioWith(base({ input: () => (ctx: PolicyContext) => { seen.push(ctx); return { ...NEUTRAL_INPUT, pointerLocked: true }; }, continuation: 'reset', maxRounds: 2, combatSeconds: 1, roundInput }), deps);
    return seen;
  }

  it('under continue the Rng of round r is createRng(seed).fork(policy:r), draw by draw', () => {
    const seen = contexts('continue');
    const round0 = seen.find((c) => c.round === 0);
    const round1 = seen.find((c) => c.round === 1);
    for (const [ctx, label] of [[round0, 'policy:0'], [round1, 'policy:1']] as const) {
      const expected = createRng(7).fork(label);
      for (let i = 0; i < 5; i++) expect(ctx?.rng.next()).toBe(expected.next());
    }
    expect(round0?.rng).not.toBe(round1?.rng);
  });

  it('under repeat every round has equal step, round and Rng draws', () => {
    const { deps } = stubDeps({ endAfterCombat: 2 });
    const rounds: PolicyContext[][] = [[], []];
    runScenarioWith(base({ input: () => { return (ctx: PolicyContext) => { rounds[Math.min(1, rounds[0]?.length === 0 ? 0 : (ctx.roundStep === 0 && (rounds[0]?.length ?? 0) > 0 ? 1 : 1))]?.push(ctx); return { ...NEUTRAL_INPUT, pointerLocked: true }; }; }, continuation: 'reset', maxRounds: 2, combatSeconds: 1, roundInput: 'repeat' }), deps);
    const all = [...(rounds[0] ?? []), ...(rounds[1] ?? [])];
    const starts = all.filter((c) => c.roundStep === 0);
    expect(starts.length).toBeGreaterThanOrEqual(1);
    for (const c of all) expect(c.round).toBe(0);
    expect(all.every((c) => c.step === c.roundStep)).toBe(true);
    const a = starts[0]?.rng.next();
    expect(a).toBe(createRng(7).fork('policy:repeat').next());
  });

  it('the policy context is frozen and carries the engine views only', () => {
    const seen = contexts('continue');
    const first = seen[0];
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.keys(first ?? {}).sort()).toEqual(['combatTick', 'previous', 'rng', 'round', 'roundStep', 'step', 'view']);
  });
});
