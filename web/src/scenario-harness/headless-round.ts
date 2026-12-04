// Headless rounds, the bot-count matrix, patrolAndEngage and the available-map list (BR-SH-33,
// BR-SH-39 to BR-SH-45, BR-SH-52 to BR-SH-54, BR-SH-91). The matrix creates few engines and
// continues with reset(): one run per (map, count), a difficulty sweep, per-map controls.

import { isMapId } from '../maps/index';
import type { MapId } from '../maps/index';
import { isBotCount } from '../match-setup/index';
import type { BotCount, Difficulty } from '../match-setup/index';
import { HARNESS_CONFIG, fail, isList, readOwn } from './harness-config';
import type {
  Finding,
  PlayerPolicyFactory,
  ScenarioDef,
  ScenarioResult,
  ScenarioStatus,
} from './harness-config';
import { hunter, walkLoop } from './player-policy';
import { DEFAULT_DEPS, availableMapIds, runScenarioWith } from './run-scenario';
import type { RunDeps } from './run-scenario';

export interface HeadlessRoundOptions {
  readonly map: MapId;
  readonly bots: BotCount;
  readonly difficulty: Difficulty;
  readonly seed: number;
  readonly seconds: number;
  readonly policy?: PlayerPolicyFactory;
  readonly continuation?: 'stop' | 'reset';
  readonly roundInput?: 'continue' | 'repeat';
  readonly plannedResetStep?: number;
}
export type HeadlessRoundResult = ScenarioResult;

export interface MatrixOptions {
  /** Default: every available map. */
  readonly maps?: readonly MapId[];
  /** Default 1, 5, 10, 20; at most 40 engines in total. */
  readonly counts?: readonly BotCount[];
  readonly seed?: number;
  readonly engagementControl?: 'defect' | 'premise';
  readonly keepEvents?: boolean;
  /** Should (BR-SH-45): add the hit controls with the hunter policy, two engines per map. */
  readonly hitControls?: boolean;
}

export interface MatrixRun {
  readonly id: string;
  readonly map: MapId;
  readonly bots: BotCount;
  readonly difficulty: Difficulty;
  readonly status: ScenarioStatus;
  readonly rounds: number;
  readonly combatTicks: number;
  readonly findings: number;
}

export interface MatrixControl {
  readonly map: MapId;
  readonly engaged: boolean;
  readonly stuckWindowReached: boolean;
}

export interface MatrixResult {
  readonly status: ScenarioStatus;
  readonly runs: readonly MatrixRun[];
  readonly controls: readonly MatrixControl[];
  readonly findings: readonly Finding[];
  /** For example 'map-fallback'. */
  readonly disclosures: readonly string[];
  /** LIM-SH-1: what the continuation evidence does not show. Always present. */
  readonly limitation: string;
}

export const LIMITATION_TEXT =
  'Rounds with a lethal player end before 60 s; the 60 s is the sum over rounds. No single bot is shown alive for 60 s by this run.';

/** Ids of the available catalog entries, in catalog order (BR-SH-39). */
export function availableMaps(catalog: unknown): readonly string[] {
  return availableMapIds(catalog);
}

function makeId(parts: readonly (string | number)[]): string {
  return parts.join('-').slice(0, HARNESS_CONFIG.ID_MAX);
}

export function runHeadlessRound(o: HeadlessRoundOptions): HeadlessRoundResult {
  return runHeadlessRoundWith(o, DEFAULT_DEPS);
}

export function runHeadlessRoundWith(o: HeadlessRoundOptions, deps: RunDeps): HeadlessRoundResult {
  const def: ScenarioDef = {
    id: makeId(['headless', o.map, o.bots, o.difficulty]),
    map: o.map,
    bots: o.bots,
    difficulty: o.difficulty,
    seed: o.seed,
    combatSeconds: o.seconds,
    input: o.policy ?? walkLoop,
    continuation: o.continuation ?? 'reset',
    roundInput: o.roundInput,
    plannedResetStep: o.plannedResetStep,
  };
  return runScenarioWith(def, deps);
}

function toRun(map: MapId, difficulty: Difficulty, result: ScenarioResult, bots: BotCount): MatrixRun {
  return Object.freeze({
    id: result.id,
    map,
    bots,
    difficulty,
    status: result.status,
    rounds: result.rounds.length,
    combatTicks: result.totals.combatTicks,
    findings: result.findings.length + result.droppedFindings,
  });
}

function controlFinding(code: Finding['code'], premise: boolean, detail: string): Finding {
  return Object.freeze({ code, severity: premise ? 'premise' : 'defect', round: 0, tick: 0, detail });
}

function readCounts(opts: unknown): readonly BotCount[] {
  const raw = readOwn(opts, 'counts');
  if (raw === undefined) return HARNESS_CONFIG.MATRIX_COUNTS;
  if (!isList(raw) || raw.length > HARNESS_CONFIG.LIST_CAP) fail('scenario: bot count is not offered');
  const out: BotCount[] = [];
  for (let i = 0; i < raw.length; i++) {
    const count: unknown = raw[i];
    if (!isBotCount(count)) fail('scenario: bot count is not offered');
    out.push(count);
  }
  return out;
}

function readMaps(opts: unknown, deps: RunDeps): readonly MapId[] {
  const raw = readOwn(opts, 'maps');
  const source = raw === undefined ? availableMapIds(deps.catalog) : raw;
  if (!isList(source) || source.length > HARNESS_CONFIG.LIST_CAP) fail('scenario: map is not usable');
  const out: MapId[] = [];
  for (let i = 0; i < source.length; i++) {
    const id: unknown = source[i];
    if (!isMapId(id)) fail('scenario: map is not usable');
    out.push(id);
  }
  return out;
}

export function runBotCountMatrix(opts?: MatrixOptions): MatrixResult {
  return runBotCountMatrixWith(opts, DEFAULT_DEPS);
}

/** WF-2. Rejects, before the first create, a request that would build more than 40 engines. */
export function runBotCountMatrixWith(opts: MatrixOptions | undefined, deps: RunDeps): MatrixResult {
  const maps = readMaps(opts, deps);
  const counts = readCounts(opts);
  const seedRead = readOwn(opts, 'seed');
  const seed = typeof seedRead === 'number' ? seedRead : HARNESS_CONFIG.DEFAULT_SEED;
  const control = readOwn(opts, 'engagementControl') === 'premise' ? 'premise' : 'defect';
  const keepEvents = readOwn(opts, 'keepEvents') === true;
  const hitControls = readOwn(opts, 'hitControls') === true;
  const perMap = counts.length + 2 + (hitControls ? 2 : 0);
  if (maps.length * perMap > HARNESS_CONFIG.MAX_ENGINES) fail('scenario: continuation or round cap is not usable');

  const findings: Finding[] = [];
  const runs: MatrixRun[] = [];
  const controls: MatrixControl[] = [];
  const results: ScenarioResult[] = [];
  const disclosures: string[] = [];
  if (availableMapIds(deps.catalog).length < (isList(deps.catalog) ? deps.catalog.length : 0)) {
    disclosures.push('map-fallback');
  }
  if (maps.length === 0) {
    findings.push(controlFinding('map-unavailable', true, 'no map is available'));
  }
  for (let m = 0; m < maps.length; m++) {
    const map = maps[m];
    if (map === undefined) continue;
    let engaged = 0;
    let evaluated = 0;
    for (let c = 0; c < counts.length; c++) {
      const bots = counts[c];
      if (bots === undefined) continue;
      const result = runScenarioWith(
        {
          id: makeId(['matrix', map, bots]),
          map,
          bots,
          difficulty: 'normal',
          seed,
          combatSeconds: HARNESS_CONFIG.TARGET_SECONDS,
          input: walkLoop,
          continuation: 'reset',
          keepEvents,
        },
        deps,
      );
      results.push(result);
      runs.push(toRun(map, 'normal', result, bots));
      evaluated += result.evaluation.botsEvaluatedForStuck;
      if (bots >= HARNESS_CONFIG.MIN_ENGAGE_BOTS) {
        engaged += result.counters.botShots + result.counters.botsSeenEngaged;
      }
    }
    const sweep: readonly Difficulty[] = ['easy', 'hard'];
    for (let d = 0; d < sweep.length; d++) {
      const difficulty = sweep[d];
      if (difficulty === undefined) continue;
      const result = runScenarioWith(
        {
          id: makeId(['sweep', map, difficulty]),
          map,
          bots: 20,
          difficulty,
          seed,
          combatSeconds: HARNESS_CONFIG.SWEEP_SECONDS,
          input: walkLoop,
          continuation: 'reset',
        },
        deps,
      );
      results.push(result);
      runs.push(toRun(map, difficulty, result, 20));
    }
    const hasLargeRun = counts.some((n) => n >= HARNESS_CONFIG.MIN_ENGAGE_BOTS);
    if (hasLargeRun && engaged === 0) {
      findings.push(
        control === 'premise'
          ? controlFinding('no-engagement', true, 'no bot engaged or fired on ' + map)
          : controlFinding('blind-roster', false, 'no bot engaged or fired on ' + map),
      );
    }
    const stuckReached = evaluated >= 1;
    if (counts.length > 0 && !stuckReached) {
      findings.push(controlFinding('window-not-reached', true, 'no bot reached the stuck window on ' + map));
    }
    if (hitControls) hitControlFindings(map, seed, deps, findings, results, runs);
    controls.push(Object.freeze({ map, engaged: engaged > 0, stuckWindowReached: stuckReached }));
  }
  return Object.freeze({
    status: matrixStatus(results, findings),
    runs: Object.freeze(runs),
    controls: Object.freeze(controls),
    findings: Object.freeze(findings),
    disclosures: Object.freeze(disclosures),
    limitation: LIMITATION_TEXT,
  });
}

function matrixStatus(results: readonly ScenarioResult[], findings: readonly Finding[]): ScenarioStatus {
  let inconclusive = false;
  for (let i = 0; i < results.length; i++) {
    const status = results[i]?.status;
    if (status === 'failed') return 'failed';
    if (status === 'inconclusive') inconclusive = true;
  }
  for (let i = 0; i < findings.length; i++) {
    const f = findings[i];
    if (f?.severity === 'defect') return 'failed';
    if (f?.severity === 'premise') inconclusive = true;
  }
  return inconclusive ? 'inconclusive' : 'passed';
}

/** BR-SH-45: a 1-bot Easy hunter run must hit the bot, and a matrix run must hit the player. */
function hitControlFindings(
  map: MapId,
  seed: number,
  deps: RunDeps,
  findings: Finding[],
  results: ScenarioResult[],
  runs: MatrixRun[],
): void {
  const hunt = runScenarioWith(
    {
      id: makeId(['hit-control', map, 'hunter']),
      map,
      bots: 1,
      difficulty: 'easy',
      seed,
      combatSeconds: HARNESS_CONFIG.SWEEP_SECONDS,
      input: hunter,
      continuation: 'reset',
    },
    deps,
  );
  results.push(hunt);
  runs.push(toRun(map, 'easy', hunt, 1));
  const walk = runScenarioWith(
    {
      id: makeId(['hit-control', map, 'player']),
      map,
      bots: 20,
      difficulty: 'hard',
      seed,
      combatSeconds: HARNESS_CONFIG.SWEEP_SECONDS,
      input: walkLoop,
      continuation: 'reset',
    },
    deps,
  );
  results.push(walk);
  runs.push(toRun(map, 'hard', walk, 20));
  const hitBot = hunt.counters.playerHitsOnBot > 0;
  const hitPlayer = walk.counters.botHitsOnPlayer > 0;
  if (!hitBot && !hitPlayer) {
    findings.push(controlFinding('blind-roster', false, 'no hit was recorded on ' + map));
  } else if (!hitBot || !hitPlayer) {
    findings.push(controlFinding('no-engagement', true, 'only one hit control hit on ' + map));
  }
}

/** WF-7: five Normal bots for 60 s with engagement and the stuck monitor required. */
export function patrolAndEngage(map: MapId): ScenarioResult {
  return patrolAndEngageWith(map, DEFAULT_DEPS);
}

export function patrolAndEngageWith(map: MapId, deps: RunDeps): ScenarioResult {
  return runScenarioWith(
    {
      id: makeId(['patrol-and-engage', map]),
      map,
      bots: 5,
      difficulty: 'normal',
      seed: HARNESS_CONFIG.DEFAULT_SEED,
      combatSeconds: HARNESS_CONFIG.TARGET_SECONDS,
      input: walkLoop,
      continuation: 'reset',
      requireEngagement: true,
      engagementControl: 'premise',
      stuckMonitor: true,
    },
    deps,
  );
}
