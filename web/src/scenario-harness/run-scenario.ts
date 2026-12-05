// runScenario: validate a definition, drive the real RoundEngine headlessly, and turn what
// happened into findings, counters and a status (business-rules-scenario-harness sections 2.1 to
// 2.5; security-design-scenario-harness sections 5 and 6.2). The unit has no clock: it counts
// steps and ticks. Every call into the engine, a policy, a view or a result goes through the
// attempt funnel, so an exception becomes a finding and the engine is not called again.

import { MAP_CATALOG, getMap, isMapId } from '../maps/index';
import type { MapDefinition } from '../maps/index';
import { isBotCount, isDifficulty, resolveSessionConfig } from '../match-setup/index';
import { getQualityProfile } from '../quality-profile/index';
import { RoundEngine } from '../round-engine/index';
import type {
  GameView,
  RoundArgs,
  RoundDiagnostics,
  RoundResultView,
  SimEvent,
} from '../round-engine/index';
import { DEFAULT_SETTINGS } from '../settings/index';
import { createRng, isSimEvent, secondsToTicks } from '../sim-core/index';
import type { Rng } from '../sim-core/index';
import {
  HARNESS_CONFIG,
  attempt,
  fail,
  isCount,
  isDataOnly,
  isList,
  readOwn,
} from './harness-config';
import type {
  Attempt,
  DefectCode,
  Finding,
  PolicyContext,
  PremiseCode,
  QualityId,
  RoundSummary,
  ScenarioDef,
  ScenarioResult,
  ScenarioStatus,
} from './harness-config';
import { idleLocked } from './player-policy';
import { RosterMonitor } from './roster-monitor';
import { checkResult, checkStats, checkStream, fieldProblem } from './stream-checks';
import type { StreamFinding } from './stream-checks';
import { TraceDigest } from './trace-digest';

/** What the harness needs from an engine. RoundEngine satisfies it; tests may supply a stub. */
export interface EngineLike {
  step(input: unknown): void;
  reset(): void;
  view(): GameView;
  previousView(): GameView;
  result(): RoundResultView | null;
  events(): { drain(): unknown };
  diagnostics(): RoundDiagnostics;
}

export interface CatalogEntryLike {
  readonly id: string;
  readonly availability: { readonly available: boolean };
}

export interface RunDeps {
  readonly catalog: readonly CatalogEntryLike[];
  readonly getMap: (id: string) => MapDefinition;
  readonly create: (args: RoundArgs) => EngineLike;
}

export const DEFAULT_DEPS: RunDeps = Object.freeze({
  catalog: MAP_CATALOG,
  getMap: (id: string): MapDefinition => {
    if (!isMapId(id)) fail('scenario: map is not usable');
    return getMap(id);
  },
  create: (args: RoundArgs): EngineLike => RoundEngine.create(args),
});

export interface Plan {
  readonly id: string;
  readonly map: string;
  readonly bots: ScenarioDef['bots'];
  readonly difficulty: ScenarioDef['difficulty'];
  readonly seed: number;
  readonly combatSeconds: number;
  /** A list of frames, or a policy factory. Judged where it is used (GT-SH-4). */
  readonly input: readonly unknown[] | (() => unknown);
  readonly continuation: 'stop' | 'reset';
  readonly maxRounds: number;
  readonly roundInput: 'continue' | 'repeat';
  readonly plannedResetStep: number | null;
  readonly keepEvents: boolean;
  readonly requireEngagement: boolean;
  readonly engagementControl: 'defect' | 'premise';
  readonly stuckMonitor: boolean;
  readonly profile: QualityId;
}

function isIdText(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 1 || value.length > HARNESS_CONFIG.ID_MAX) return false;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (!((c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 45)) return false;
  }
  return true;
}

/** GT-SH-1: each field is read once into a frozen plan; a bad field throws the literal of that field. */
export function planFrom(def: unknown): Plan {
  if (typeof def !== 'object' || def === null) fail('scenario: definition is not an object');
  const id = readOwn(def, 'id');
  const map = readOwn(def, 'map');
  const bots = readOwn(def, 'bots');
  const difficulty = readOwn(def, 'difficulty');
  const seed = readOwn(def, 'seed');
  const seconds = readOwn(def, 'combatSeconds');
  const input = readOwn(def, 'input');
  const continuation = readOwn(def, 'continuation');
  const maxRounds = readOwn(def, 'maxRounds');
  const roundInput = readOwn(def, 'roundInput');
  const planned = readOwn(def, 'plannedResetStep');
  const control = readOwn(def, 'engagementControl');
  const profile = readOwn(def, 'profile');
  if (!isIdText(id)) fail('scenario: id is not usable');
  if (!isBotCount(bots)) fail('scenario: bot count is not offered');
  if (!isDifficulty(difficulty)) fail('scenario: difficulty is not offered');
  if (!isCount(seed, 0, HARNESS_CONFIG.MAX_SEED)) fail('scenario: seed is not an integer in range');
  if (!isCount(seconds, 1, HARNESS_CONFIG.MAX_COMBAT_SECONDS)) {
    fail('scenario: combat seconds is not an integer in range');
  }
  if (continuation !== 'stop' && continuation !== 'reset') {
    fail('scenario: continuation or round cap is not usable');
  }
  if (maxRounds !== undefined && !isCount(maxRounds, 1, HARNESS_CONFIG.MAX_ROUNDS_CAP)) {
    fail('scenario: continuation or round cap is not usable');
  }
  if (roundInput !== undefined && roundInput !== 'continue' && roundInput !== 'repeat') {
    fail('scenario: continuation or round cap is not usable');
  }
  if (planned !== undefined && !isCount(planned, 1, HARNESS_CONFIG.PLANNED_RESET_MAX)) {
    fail('scenario: continuation or round cap is not usable');
  }
  if (control !== undefined && control !== 'defect' && control !== 'premise') {
    fail('scenario: continuation or round cap is not usable');
  }
  if (profile !== undefined && profile !== 'low' && profile !== 'medium' && profile !== 'high') {
    fail('scenario: continuation or round cap is not usable');
  }
  if (typeof map !== 'string') fail('scenario: map is not usable');
  let source: Plan['input'];
  if (isList(input)) source = input;
  else if (typeof input === 'function') source = () => input();
  else fail('scenario: input source is not usable');
  return Object.freeze({
    id,
    map,
    bots,
    difficulty,
    seed,
    combatSeconds: seconds,
    input: source,
    continuation,
    maxRounds: maxRounds === undefined ? HARNESS_CONFIG.MAX_ROUNDS_DEFAULT : maxRounds,
    roundInput: roundInput === 'repeat' ? 'repeat' : 'continue',
    plannedResetStep: planned === undefined ? null : planned,
    keepEvents: readOwn(def, 'keepEvents') === true,
    requireEngagement: readOwn(def, 'requireEngagement') === true,
    engagementControl: control === 'premise' ? 'premise' : 'defect',
    stuckMonitor: readOwn(def, 'stuckMonitor') === true,
    profile: profile === 'low' || profile === 'high' ? profile : 'medium',
  });
}

/** Ids of the entries whose availability says `available === true`, in catalog order (BR-SH-39). */
export function availableMapIds(catalog: unknown): readonly string[] {
  const out: string[] = [];
  if (!isList(catalog)) return Object.freeze(out);
  const n = Math.min(catalog.length, HARNESS_CONFIG.LIST_CAP);
  for (let i = 0; i < n; i++) {
    const entry: unknown = catalog[i];
    const id = readOwn(entry, 'id');
    if (typeof id === 'string' && readOwn(readOwn(entry, 'availability'), 'available') === true) {
      out.push(id);
    }
  }
  return Object.freeze(out);
}

class Findings {
  readonly kept: Finding[] = [];
  dropped = 0;
  defects = 0;
  premises = 0;
  halted = false;

  add(code: DefectCode | PremiseCode, premise: boolean, round: number, tick: number, detail: string): void {
    if (premise) this.premises += 1;
    else this.defects += 1;
    if (this.kept.length >= HARNESS_CONFIG.MAX_FINDINGS) {
      this.dropped += 1;
      return;
    }
    this.kept.push(
      Object.freeze({
        code,
        severity: premise ? 'premise' : 'defect',
        round,
        tick,
        detail: detail.length > HARNESS_CONFIG.DETAIL_CUT ? detail.slice(0, HARNESS_CONFIG.DETAIL_CUT) : detail,
      }),
    );
  }

  defect(code: DefectCode, round: number, tick: number, detail: string): void {
    this.add(code, false, round, tick, detail);
  }

  premise(code: PremiseCode, round: number, tick: number, detail: string): void {
    this.add(code, true, round, tick, detail);
  }

  fromStream(round: number, list: readonly StreamFinding[]): void {
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (f !== undefined) this.defect(f.code, round, f.tick, f.detail);
    }
  }

  fromList(list: readonly Finding[]): void {
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (f !== undefined) this.add(f.code, f.severity === 'premise', f.round, f.tick, f.detail);
    }
  }
}

function describe(failed: Extract<Attempt<unknown>, { ok: false }>): string {
  return failed.label + ' threw ' + failed.name + (failed.message === '' ? '' : ': ' + failed.message);
}

interface TakenEvents {
  readonly accepted: readonly SimEvent[];
  readonly bad: number;
  readonly overCap: boolean;
}

/** GT-SH-3, run inside attempt('drain'): list test, length once, cap before any element read. */
export function takeEvents(raw: unknown, remaining: number): TakenEvents {
  if (!isList(raw)) return { accepted: [], bad: 1, overCap: false };
  const length = raw.length;
  if (typeof length !== 'number' || !Number.isInteger(length) || length < 0) {
    return { accepted: [], bad: 1, overCap: false };
  }
  if (length > remaining) return { accepted: [], bad: 0, overCap: true };
  const accepted: SimEvent[] = [];
  let bad = 0;
  for (let i = 0; i < length; i++) {
    const event: unknown = raw[i];
    if (isDataOnly(event, 1) && isSimEvent(event) && fieldProblem(event) === null) accepted.push(event);
    else bad += 1;
  }
  return { accepted, bad, overCap: false };
}

function frozen<T extends object>(value: T): T {
  return Object.freeze(value);
}

function statusOf(findings: Findings): ScenarioStatus {
  if (findings.defects > 0) return 'failed';
  return findings.premises > 0 ? 'inconclusive' : 'passed';
}

const NO_COUNTERS = Object.freeze({
  botsSeenEngaged: 0,
  botShots: 0,
  botHitsOnPlayer: 0,
  playerHitsOnBot: 0,
});
const NO_EVALUATION = Object.freeze({
  startChecks: 0,
  combatTicksMonitored: 0,
  longestCombatSpan: 0,
  botsEvaluatedForStuck: 0,
  stuckChecks: 0,
  solidChecks: 0,
});

function emptyResult(plan: Plan, findings: Findings): ScenarioResult {
  return frozen({
    id: plan.id,
    status: statusOf(findings),
    findings: frozen(findings.kept.slice()),
    droppedFindings: findings.dropped,
    rounds: frozen([]),
    totals: frozen({ steps: 0, combatTicks: 0, events: 0 }),
    start: frozen({ bots: 0, alive: 0, enemies: 0 }),
    counters: NO_COUNTERS,
    evaluation: NO_EVALUATION,
    diagnostics: null,
    digest: 0,
    events: null,
    segments: null,
    regionsVisited: null,
  });
}

function rosterOf(view: GameView): readonly string[] {
  const ids: string[] = [];
  for (let i = 0; i < view.bots.length; i++) {
    const bot = view.bots[i];
    if (bot !== undefined) ids.push(bot.id);
  }
  return ids;
}

function aliveOf(view: GameView): number {
  let alive = 0;
  for (let i = 0; i < view.bots.length; i++) if (view.bots[i]?.alive === true) alive += 1;
  return alive;
}

function countShots(events: readonly SimEvent[], roster: readonly string[]): { bot: number; player: number } {
  let bot = 0;
  let player = 0;
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (event === undefined || event.type !== 'ShotFired') continue;
    if (event.shooterId === 'player') player += 1;
    else if (roster.includes(event.shooterId)) bot += 1;
  }
  return { bot, player };
}

function flatten(segments: readonly (readonly SimEvent[])[]): SimEvent[] {
  const all: SimEvent[] = [];
  for (let s = 0; s < segments.length; s++) {
    const segment = segments[s];
    if (segment === undefined) continue;
    for (let i = 0; i < segment.length; i++) {
      const event = segment[i];
      if (event !== undefined) all.push(event);
    }
  }
  return all;
}

type PolicyFn = (ctx: PolicyContext) => unknown;

function isPolicyFn(value: unknown): value is PolicyFn {
  return typeof value === 'function';
}

/** The policy of one round or run: a factory result, or a function over the scripted list. */
function policyFrom(plan: Plan, findings: Findings, round: number): PolicyFn | null {
  const source = plan.input;
  if (typeof source === 'function') {
    const made = attempt('policy', () => source());
    if (!made.ok) {
      findings.defect('policy-threw', round, 0, describe(made));
      return null;
    }
    if (!isPolicyFn(made.value)) {
      findings.defect('policy-threw', round, 0, 'the factory did not return a function');
      return null;
    }
    return made.value;
  }
  const idle = idleLocked();
  return (ctx) => {
    const index = plan.roundInput === 'repeat' ? ctx.roundStep : ctx.step;
    return index < source.length ? source[index] : idle(ctx);
  };
}

/** The calibration state a stateful policy exposes, read inside the funnel. */
function calibrationOf(factoryResult: unknown): 'pending' | 'ok' | 'failed' | 'none' {
  const read = attempt('policy', () => {
    const d = Object.getOwnPropertyDescriptor(factoryResult, 'calibration');
    const fn: unknown = d === undefined ? undefined : d.value;
    return typeof fn === 'function' ? fn() : 'none';
  });
  const value: unknown = read.ok ? read.value : 'none';
  return value === 'pending' || value === 'ok' || value === 'failed' ? value : 'none';
}

/** The definition under test, with injectable dependencies (runScenario binds the real ones). */
export function runScenarioWith(def: unknown, deps: RunDeps): ScenarioResult {
  const plan = planFrom(def);
  const findings = new Findings();
  const mapId = plan.map;
  if (!availableMapIds(deps.catalog).includes(mapId) || !isMapId(mapId)) {
    findings.premise('map-unavailable', 0, 0, 'the map is not available in this build');
    return emptyResult(plan, findings);
  }
  const resolved = resolveSessionConfig(
    { mapId, botCount: plan.bots, difficulty: plan.difficulty },
    deps.catalog,
  );
  if (resolved.rejected.length > 0) fail('scenario: map is not usable');
  const loaded = attempt('create', () => deps.getMap(mapId));
  if (!loaded.ok) {
    findings.premise('map-unavailable', 0, 0, 'the map could not be loaded');
    return emptyResult(plan, findings);
  }
  const mapDef = loaded.value;
  const created = attempt('create', () =>
    deps.create({
      config: { mapId, botCount: plan.bots, difficulty: plan.difficulty },
      map: mapDef,
      settings: DEFAULT_SETTINGS,
      profile: getQualityProfile(plan.profile),
      seed: plan.seed,
      session: { won: 0, lost: 0 },
    }),
  );
  if (!created.ok) {
    findings.defect('exception', 0, 0, describe(created));
    return emptyResult(plan, findings);
  }
  return new Run(plan, findings, created.value, mapDef).execute();
}

export function runScenario(def: ScenarioDef): ScenarioResult {
  return runScenarioWith(def, DEFAULT_DEPS);
}

type Exit = 'target' | 'stop' | 'cap';

class Run {
  readonly #plan: Plan;
  readonly #f: Findings;
  readonly #engine: EngineLike;
  readonly #monitor: RosterMonitor;
  readonly #trace = new TraceDigest();
  readonly #target: number;
  readonly #summaries: RoundSummary[] = [];
  readonly #segments: (readonly SimEvent[])[] = [];
  #segment: SimEvent[] = [];
  #roster: readonly string[] = [];
  #round = 0;
  #roundStep = 0;
  #roundCombat = 0;
  #steps = 0;
  #combat = 0;
  #events = 0;
  #keptTotal = 0;
  #awaiting = 0;
  #countdownSteps = 0;
  #opened = false;
  #closed = false;
  #view: GameView | null = null;
  #diagnostics: RoundDiagnostics | null = null;
  #start = { bots: 0, alive: 0, enemies: 0 };

  constructor(plan: Plan, findings: Findings, engine: EngineLike, mapDef: MapDefinition) {
    this.#plan = plan;
    this.#f = findings;
    this.#engine = engine;
    this.#target = plan.combatSeconds * 60;
    this.#monitor = new RosterMonitor({
      bounds: mapDef.bounds,
      solids: mapDef.solids,
      navNodes: mapDef.navNodes,
    });
  }

  /** Drains the engine's log through the event gate into the current segment. */
  #drain(tick: number): readonly SimEvent[] {
    const taken = attempt('drain', () =>
      takeEvents(this.#engine.events().drain(), HARNESS_CONFIG.MAX_EVENTS - this.#keptTotal - this.#segment.length),
    );
    if (!taken.ok) {
      this.#f.defect('exception', this.#round, tick, describe(taken));
      this.#f.halted = true;
      return [];
    }
    if (taken.value.overCap) {
      this.#f.defect('event-cap', this.#round, tick, 'more than ' + HARNESS_CONFIG.MAX_EVENTS + ' events');
      this.#f.halted = true;
      return [];
    }
    if (taken.value.bad > 0) {
      this.#f.defect('bad-event', this.#round, tick, taken.value.bad + ' events rejected');
    }
    const accepted = taken.value.accepted;
    for (let i = 0; i < accepted.length; i++) {
      const event = accepted[i];
      if (event !== undefined) this.#segment.push(event);
    }
    this.#events += accepted.length;
    this.#monitor.countEvents(accepted, this.#roster);
    return accepted;
  }

  /** Reads the first view of a round, derives the countdown and runs the start check. */
  #openRound(): boolean {
    const read = attempt('view', () => this.#engine.view());
    if (!read.ok) {
      this.#f.defect('exception', this.#round, 0, describe(read));
      return false;
    }
    const view = read.value;
    this.#view = view;
    this.#opened = true;
    this.#closed = false;
    this.#roster = rosterOf(view);
    this.#monitor.startRound(this.#round);
    this.#segment = [];
    this.#roundStep = 0;
    this.#roundCombat = 0;
    this.#awaiting = 0;
    if (!isCount(view.countdownSec, 1, 10)) {
      this.#f.defect('phase-stall', this.#round, 0, 'countdown seconds are not usable');
      return false;
    }
    this.#countdownSteps = secondsToTicks(view.countdownSec);
    const checked = attempt('view', () => this.#monitor.startCheck(view, this.#plan.bots));
    if (!checked.ok) {
      this.#f.defect('exception', this.#round, 0, describe(checked));
      return false;
    }
    this.#f.fromList(checked.value);
    if (this.#round === 0) {
      this.#start = { bots: view.bots.length, alive: aliveOf(view), enemies: view.enemiesRemaining };
    }
    this.#drain(0);
    return !this.#f.halted;
  }

  #rngFor(): Rng {
    const label = this.#plan.roundInput === 'repeat' ? 'policy:repeat' : 'policy:' + this.#round;
    return createRng(this.#plan.seed).fork(label);
  }

  execute(): ScenarioResult {
    const plan = this.#plan;
    if (!this.#openRound()) return this.#finish(false);
    const planned = plan.plannedResetStep;
    const cap = this.#target + plan.maxRounds * (this.#countdownSteps + HARNESS_CONFIG.AWAIT_CAP_STEPS + 2);
    if (planned !== null && (planned <= this.#countdownSteps || planned > cap)) {
      fail('scenario: continuation or round cap is not usable');
    }
    const policy = policyFrom(plan, this.#f, 0);
    const exit: Exit = policy === null ? 'stop' : this.#loop(policy, cap);
    if (exit === 'cap' && !this.#f.halted && this.#view !== null) {
      this.#f.defect('step-cap', this.#round, this.#view.tick, 'step cap ' + cap + ' reached');
    }
    return this.#finish(exit === 'target');
  }

  #loop(first: PolicyFn, cap: number): Exit {
    const plan = this.#plan;
    let policy = first;
    let rng = this.#rngFor();
    for (let guard = 0; guard < cap; guard++) {
      if (this.#f.halted) return 'stop';
      if (this.#combat >= this.#target) return 'target';
      const view = this.#view;
      if (view === null) return 'stop';
      const prev = attempt('view', () => this.#engine.previousView());
      if (!prev.ok) {
        this.#f.defect('exception', this.#round, view.tick, describe(prev));
        return 'stop';
      }
      const ctx: PolicyContext = frozen({
        view,
        previous: prev.value,
        step: plan.roundInput === 'repeat' ? this.#roundStep : this.#steps,
        round: plan.roundInput === 'repeat' ? 0 : this.#round,
        roundStep: this.#roundStep,
        combatTick: this.#roundCombat,
        rng,
      });
      const input = attempt('policy', () => policy(ctx));
      if (!input.ok || typeof input.value !== 'object' || input.value === null) {
        this.#f.defect('policy-threw', this.#round, view.tick, input.ok ? 'the policy returned no frame' : describe(input));
        return 'stop';
      }
      const frame = input.value;
      const wasCombat = view.phase === 'Combat';
      const stepped = attempt('step', () => this.#engine.step(frame));
      if (!stepped.ok) {
        this.#f.defect('exception', this.#round, view.tick, describe(stepped));
        return 'stop';
      }
      this.#steps += 1;
      this.#roundStep += 1;
      if (wasCombat) {
        this.#combat += 1;
        this.#roundCombat += 1;
      }
      const events = this.#drain(view.tick);
      if (this.#f.halted) return 'stop';
      const observed = attempt('view', () => this.#observe(wasCombat, events));
      if (!observed.ok) {
        this.#f.defect('exception', this.#round, view.tick, describe(observed));
        return 'stop';
      }
      const after = observed.value;
      this.#view = after;
      if (calibrationOf(policy) === 'failed') {
        this.#f.premise('calibration-failed', this.#round, after.tick, 'the look factor could not be measured');
        return 'stop';
      }
      if (this.#stalled(after)) return 'stop';
      const planHit = plan.plannedResetStep !== null && this.#roundStep >= plan.plannedResetStep;
      const ended = after.phase === 'Ended';
      if (!ended && !planHit) continue;
      const stopAfter = this.#closeRound(after, !ended);
      if (this.#combat >= this.#target) return 'target';
      if (stopAfter) return 'stop';
      if (this.#round + 1 >= plan.maxRounds) {
        this.#f.premise('round-cap', this.#round, after.tick, 'the round cap was reached before the target');
        return 'stop';
      }
      if (!this.#nextRound()) return 'stop';
      if (plan.roundInput === 'repeat') {
        const again = policyFrom(plan, this.#f, this.#round);
        if (again === null) return 'stop';
        policy = again;
      }
      rng = this.#rngFor();
    }
    return 'cap';
  }

  /** Reads the view after a step and runs every per-step monitor. Runs inside the funnel. */
  #observe(wasCombat: boolean, events: readonly SimEvent[]): GameView {
    const view = this.#engine.view();
    this.#f.fromList(this.#monitor.observe(view, wasCombat));
    this.#trace.addStep(view, events);
    return view;
  }

  #stalled(view: GameView): boolean {
    if (view.phase === 'AwaitingLock') {
      this.#awaiting += 1;
      if (this.#awaiting > HARNESS_CONFIG.AWAIT_CAP_STEPS) {
        this.#f.defect('phase-stall', this.#round, view.tick, 'too long in AwaitingLock');
        return true;
      }
    } else {
      this.#awaiting = 0;
    }
    if (view.phase === 'Countdown' && this.#roundStep >= this.#countdownSteps) {
      this.#f.defect('phase-stall', this.#round, view.tick, 'still in Countdown after the countdown');
      return true;
    }
    return false;
  }

  #noteDiagnostics(tick: number): void {
    const diag = attempt('diagnostics', () => this.#engine.diagnostics());
    if (!diag.ok) {
      this.#f.defect('exception', this.#round, tick, describe(diag));
      return;
    }
    const d = diag.value;
    this.#diagnostics = frozen({
      engineRejectedSteps: d.engineRejectedSteps,
      directorRejectedSteps: d.directorRejectedSteps,
      directorProfileFallbacks: d.directorProfileFallbacks,
    });
    if (d.engineRejectedSteps > 0 || d.directorRejectedSteps > 0 || d.directorProfileFallbacks > 0) {
      this.#f.defect(
        'diagnostics-nonzero',
        this.#round,
        tick,
        d.engineRejectedSteps + ', ' + d.directorRejectedSteps + ', ' + d.directorProfileFallbacks,
      );
    }
  }

  /** S5b: the checks and the summary of one round segment. True when the run must stop (continuation 'stop'). */
  #closeRound(view: GameView, abandoned: boolean): boolean {
    const ended = view.phase === 'Ended';
    let done: RoundResultView | null = null;
    if (ended) {
      const result = attempt('result', () => this.#engine.result());
      if (result.ok) done = result.value;
      else this.#f.defect('exception', this.#round, view.tick, describe(result));
    }
    this.#noteDiagnostics(view.tick);
    this.#checkSegment(view, done, ended);
    const planned = abandoned && this.#combat < this.#target;
    const outcome = done !== null ? done.result : planned ? 'abandoned' : 'target';
    this.#summarise(view, done, outcome, done !== null ? done.reason : planned ? 'planned-reset' : 'target');
    return this.#plan.continuation === 'stop' && ended;
  }

  #checkSegment(view: GameView, done: RoundResultView | null, ended: boolean): void {
    this.#f.fromStream(this.#round, checkStream(this.#segment, this.#roster));
    if (ended) this.#f.fromStream(this.#round, checkResult(this.#segment, done, view.enemiesRemaining));
    this.#f.fromStream(this.#round, checkStats(this.#segment, view.stats));
  }

  #summarise(view: GameView, done: RoundResultView | null, outcome: RoundSummary['outcome'], reason: string): void {
    const shots = countShots(this.#segment, this.#roster);
    this.#summaries.push(
      frozen({
        index: this.#round,
        steps: this.#roundStep,
        combatTicks: this.#roundCombat,
        outcome,
        reason,
        kills: view.stats.kills,
        deaths: view.stats.deaths,
        headshots: view.stats.headshots,
        shotsFired: view.stats.shotsFired,
        shotsHit: view.stats.shotsHit,
        botShots: shots.bot,
        playerShots: shots.player,
        session: done !== null ? done.session : view.session,
        digest: this.#trace.endRound(),
      }),
    );
    if (this.#plan.keepEvents) {
      this.#segments.push(frozen(this.#segment.slice()));
      this.#keptTotal += this.#segment.length;
    }
    this.#closed = true;
  }

  /** WF-3: reset the engine and open a new segment. False when the reset or the opening failed. */
  #nextRound(): boolean {
    const reset = attempt('reset', () => this.#engine.reset());
    if (!reset.ok) {
      this.#f.defect('exception', this.#round, 0, describe(reset));
      return false;
    }
    this.#round += 1;
    return this.#openRound();
  }

  #finish(reachedTarget: boolean): ScenarioResult {
    const plan = this.#plan;
    const view = this.#view;
    if (view !== null && this.#opened && !this.#closed) {
      if (reachedTarget) {
        this.#noteDiagnostics(view.tick);
        this.#checkSegment(view, null, false);
        this.#summarise(view, null, 'target', 'target');
      } else {
        this.#checkSegment(view, null, false);
        this.#summarise(view, null, 'abandoned', 'stopped');
      }
    } else if (view !== null) {
      this.#noteDiagnostics(view.tick);
    }
    const evaluation = this.#monitor.evaluation();
    const counters = this.#monitor.counters();
    if (plan.stuckMonitor && evaluation.botsEvaluatedForStuck === 0) {
      this.#f.premise('window-not-reached', this.#round, 0, 'no bot spent 600 continuous ticks in an eligible state');
    }
    if (plan.requireEngagement && counters.botShots + counters.botsSeenEngaged === 0) {
      if (plan.engagementControl === 'premise') this.#f.premise('no-engagement', this.#round, 0, 'no bot engaged or fired');
      else this.#f.defect('blind-roster', this.#round, 0, 'no bot engaged or fired');
    }
    if (this.#combat === 0 && this.#f.defects === 0) {
      this.#f.defect('phase-stall', this.#round, 0, 'no Combat tick was simulated');
    }
    return frozen({
      id: plan.id,
      status: statusOf(this.#f),
      findings: frozen(this.#f.kept.slice()),
      droppedFindings: this.#f.dropped,
      rounds: frozen(this.#summaries.slice()),
      totals: frozen({ steps: this.#steps, combatTicks: this.#combat, events: this.#events }),
      start: frozen({ bots: this.#start.bots, alive: this.#start.alive, enemies: this.#start.enemies }),
      counters,
      evaluation,
      diagnostics: this.#diagnostics,
      digest: this.#trace.runValue(),
      events: plan.keepEvents ? frozen(flatten(this.#segments)) : null,
      segments: plan.keepEvents ? frozen(this.#segments.slice()) : null,
      regionsVisited: this.#monitor.regionsVisited(),
    });
  }
}
