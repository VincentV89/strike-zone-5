// Determinism checks (BR-SH-46 to BR-SH-51, BR-SH-49, BR-SH-90; WF-4). Everything is compared
// inside one process: per-round event arrays by the structural comparer, the trajectory digests,
// a seed-sensitivity control and a reset replay with a deterministic round plan. A failed control
// makes the result inconclusive, never passed. No golden digest exists in this unit.

import type { MapId } from '../maps/index';
import type { BotCount } from '../match-setup/index';
import { secondsToTicks } from '../sim-core/index';
import { DEFAULT_SETTINGS } from '../settings/index';
import { isMapId } from '../maps/index';
import { getQualityProfile } from '../quality-profile/index';
import { HARNESS_CONFIG, attempt, readOwn } from './harness-config';
import type { Finding, ScenarioDef, ScenarioResult, ScenarioStatus } from './harness-config';
import { walkLoop } from './player-policy';
import { DEFAULT_DEPS, runScenarioWith } from './run-scenario';
import type { RunDeps } from './run-scenario';
import { firstEventMismatch } from './trace-digest';

export interface DeterminismOptions {
  readonly map?: MapId;
  readonly bots?: BotCount;
  readonly seed?: number;
}

export interface DeterminismResult {
  readonly status: ScenarioStatus;
  readonly findings: readonly Finding[];
  readonly digests: { readonly a: number; readonly b: number; readonly c: number };
  readonly replay: { readonly round1: number; readonly round2: number };
}

function note(code: Finding['code'], premise: boolean, round: number, detail: string): Finding {
  return Object.freeze({ code, severity: premise ? 'premise' : 'defect', round, tick: 0, detail });
}

/** The countdown length in steps, read from the first view of a fresh engine (no copied number). */
function countdownStepsOf(def: ScenarioDef, deps: RunDeps): number | null {
  const created = attempt('create', () =>
    deps.create({
      config: { mapId: def.map, botCount: def.bots, difficulty: def.difficulty },
      map: deps.getMap(def.map),
      settings: DEFAULT_SETTINGS,
      profile: getQualityProfile('medium'),
      seed: def.seed,
      session: { won: 0, lost: 0 },
    }),
  );
  if (!created.ok) return null;
  const view = attempt('view', () => created.value.view());
  return view.ok ? secondsToTicks(view.value.countdownSec) : null;
}

function compareRuns(a: ScenarioResult, b: ScenarioResult, out: Finding[]): void {
  const segA = a.segments;
  const segB = b.segments;
  if (segA === null || segB === null || segA.length !== segB.length || a.rounds.length !== b.rounds.length) {
    out.push(note('event-mismatch', false, 0, 'the two runs have different round counts'));
    return;
  }
  for (let i = 0; i < segA.length; i++) {
    const left = segA[i];
    const right = segB[i];
    if (left === undefined || right === undefined) continue;
    const at = firstEventMismatch(left, right);
    if (at >= 0) out.push(note('event-mismatch', false, i, 'first difference at event ' + at));
    if (a.rounds[i]?.digest !== b.rounds[i]?.digest) out.push(note('digest-mismatch', false, i, 'round digests differ'));
  }
  if (a.digest !== b.digest) out.push(note('digest-mismatch', false, 0, 'run digests differ'));
}

function statusOf(findings: readonly Finding[]): ScenarioStatus {
  let premise = false;
  for (let i = 0; i < findings.length; i++) {
    const f = findings[i];
    if (f?.severity === 'defect') return 'failed';
    if (f?.severity === 'premise') premise = true;
  }
  return premise ? 'inconclusive' : 'passed';
}

export function checkDeterminism(options?: DeterminismOptions): DeterminismResult {
  return checkDeterminismWith(options, DEFAULT_DEPS);
}

/** Runs A and B (equal definition and seed), C (seed plus one) and compares round 2 with round 1 of A. */
export function checkDeterminismWith(options: DeterminismOptions | undefined, deps: RunDeps): DeterminismResult {
  const seedRead = readOwn(options, 'seed');
  const seed = typeof seedRead === 'number' ? seedRead : HARNESS_CONFIG.DETERMINISM_SEED;
  const mapRead = readOwn(options, 'map');
  const botsRead = readOwn(options, 'bots');
  const map: MapId = isMapId(mapRead) ? mapRead : 'desert-compound';
  const bots: BotCount = botsRead === 5 || botsRead === 10 || botsRead === 20 ? botsRead : 1;
  const build = (runSeed: number, planned: number | undefined): ScenarioDef => ({
    id: 'determinism',
    map,
    bots,
    difficulty: 'normal',
    seed: runSeed,
    combatSeconds: HARNESS_CONFIG.DETERMINISM_COMBAT_SECONDS,
    input: walkLoop,
    continuation: 'reset',
    maxRounds: 2,
    roundInput: 'repeat',
    plannedResetStep: planned,
    keepEvents: true,
  });
  const findings: Finding[] = [];
  const countdown = countdownStepsOf(build(seed, undefined), deps);
  if (countdown === null) {
    findings.push(note('exception', false, 0, 'create or view failed while reading the countdown'));
    return freezeResult(findings, 0, 0, 0, 0, 0);
  }
  const planned = countdown + HARNESS_CONFIG.PLAN_RESET_COMBAT_TICKS;
  const a = runScenarioWith(build(seed, planned), deps);
  const b = runScenarioWith(build(seed, planned), deps);
  const c = runScenarioWith(build((seed + 1) % (HARNESS_CONFIG.MAX_SEED + 1), planned), deps);
  const all = [a, b, c];
  for (let i = 0; i < all.length; i++) {
    const run = all[i];
    if (run === undefined) continue;
    if (run.status === 'failed') findings.push(note('exception', false, i, 'a run failed'));
    for (let k = 0; k < run.findings.length; k++) {
      const f = run.findings[k];
      // A round cap only says the rounds ended early; the comparison below still stands.
      if (f !== undefined && f.severity === 'premise' && f.code !== 'round-cap') {
        findings.push(note(f.code, true, i, 'a run was inconclusive'));
      }
    }
  }
  compareRuns(a, b, findings);
  const first = a.rounds[0];
  const second = a.rounds[1];
  const segs = a.segments;
  if (first === undefined || second === undefined || segs === null) {
    findings.push(note('reset-mismatch', false, 0, 'fewer than two rounds were run'));
  } else {
    const one = segs[0];
    const two = segs[1];
    if (one !== undefined && two !== undefined && firstEventMismatch(one, two) >= 0) {
      findings.push(note('reset-mismatch', false, 1, 'round 2 events differ from round 1'));
    }
    if (first.digest !== second.digest) findings.push(note('reset-mismatch', false, 1, 'round 2 digest differs from round 1'));
  }
  if (a.digest === c.digest) findings.push(note('seed-insensitive', true, 0, 'a different seed gave the same digest'));
  return freezeResult(findings, a.digest, b.digest, c.digest, first?.digest ?? 0, second?.digest ?? 0);
}

function freezeResult(
  findings: readonly Finding[],
  a: number,
  b: number,
  c: number,
  r1: number,
  r2: number,
): DeterminismResult {
  return Object.freeze({
    status: statusOf(findings),
    findings: Object.freeze(findings.slice()),
    digests: Object.freeze({ a, b, c }),
    replay: Object.freeze({ round1: r1, round2: r2 }),
  });
}
