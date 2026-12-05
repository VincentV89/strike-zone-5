// The truthful test report (BR-SH-55 to BR-SH-70, BR-SH-92 to BR-SH-94; gates GT-SH-5 to GT-SH-7).
// buildTestReport is pure and total: it reads parsed values only, never moves a record towards
// success, turns every input problem into a closed defect, and returns a report even when it is
// incomplete. It reads no clock, no environment and no file; the entry supplies run facts.

import type { MatrixResult } from './headless-round';
import type { DeterminismResult } from './determinism';
import {
  HARNESS_CONFIG,
  escapeMarkdown,
  isList,
  isRecordId,
  isScriptId,
  numText,
  readOwn,
  singleLine,
} from './harness-config';
import type { ManualScript, ManualScriptRef, ScenarioResult } from './harness-config';
import { validateManualScripts } from './manual-scripts';

export type Runner = 'verify' | 'vitest' | 'bun-standin' | 'node-script' | 'scenario' | 'browser-manual';
export type BlockerClass =
  | 'environment'
  | 'timeout'
  | 'not-yet-delivered'
  | 'prerequisite'
  | 'premise-not-met'
  | 'no-run-record';

export interface RunFacts {
  readonly command: string;
  /** null for an in-process run. */
  readonly exitCode: number | null;
  /** ISO 8601, supplied by the caller's clock. */
  readonly startedAt: string;
  readonly durationMs: number;
}

export interface TestRunRecord {
  readonly id: string;
  readonly title: string;
  readonly outcome: 'passed' | 'failed';
  readonly runner: Runner;
  readonly evidence: 'recorded' | 'attested';
  readonly command: string;
  readonly exitCode: number | null;
  readonly startedAt: string | null;
  readonly durationMs: number | null;
  /** Required for recorded and attested evidence; at most 400 characters. */
  readonly output: string;
  /** Required for attested evidence: the executed manual script. */
  readonly manualScriptId: string | null;
  readonly gating: boolean;
  readonly stories: readonly string[];
}

export interface NotRunRecord {
  readonly id: string;
  readonly title: string;
  readonly blocker: BlockerClass;
  readonly detail: string;
  /** Required. Must resolve in the supplied library, or the report has the defect missing-manual-script. */
  readonly manualScriptId: string;
  /** Optional extra text. Never satisfies the manual-script rule. */
  readonly disclosure: string | null;
  readonly stories: readonly string[];
}

export type ReportDefectCode =
  | 'passed-without-record'
  | 'failed-without-detail'
  | 'duplicate-id'
  | 'conflicting-results'
  | 'missing-manual-script'
  | 'invalid-manual-script'
  | 'unreadable-row'
  | 'unreadable-record'
  | 'unknown-schema'
  | 'unreadable-schema'
  | 'empty-report'
  | 'list-truncated'
  | 'verify-report-missing'
  | 'verify-stale';

export const REPORT_DEFECT_CODES: readonly ReportDefectCode[] = Object.freeze([
  'passed-without-record',
  'failed-without-detail',
  'duplicate-id',
  'conflicting-results',
  'missing-manual-script',
  'invalid-manual-script',
  'unreadable-row',
  'unreadable-record',
  'unknown-schema',
  'unreadable-schema',
  'empty-report',
  'list-truncated',
  'verify-report-missing',
  'verify-stale',
] as const);

export interface ReportDefect {
  readonly code: ReportDefectCode;
  readonly id: string;
}

type Tri = 'yes' | 'no' | 'not stated';
export interface EnvironmentFacts {
  readonly registry: Tri;
  readonly awsCredentials: Tri;
  readonly browser: Tri;
  readonly gpu: Tri;
  readonly verifyGeneratedAt: string;
  readonly verifySourceRevision: string;
  /** Whether reports/verify.json describes the current tree (AM-NFR-SH-7). */
  readonly verifyFreshness: 'fresh' | 'stale' | 'unknown' | 'not stated';
}

export interface TestReportOptions {
  readonly environment?: Partial<EnvironmentFacts>;
  readonly verifyReport?: 'read' | 'missing' | 'not-requested';
  readonly disclosures?: readonly string[];
  /** Defects found by the adapters (for example unknown-schema); each is checked against the closed list. */
  readonly defects?: readonly ReportDefect[];
  /** A string from the caller's clock. The builder never reads time. */
  readonly generatedAt?: string;
}

export interface TestReportInput {
  readonly runs: readonly TestRunRecord[];
  readonly notRun: readonly NotRunRecord[];
  readonly manualScripts: readonly (ManualScript | ManualScriptRef)[];
  readonly options?: TestReportOptions;
}

export interface ManualEntry {
  readonly script: ManualScript | ManualScriptRef;
  readonly usedBy: readonly string[];
}

export interface TestReport {
  readonly schemaVersion: '1';
  readonly generatedAt: string;
  readonly environment: EnvironmentFacts;
  /** Ids of executed records: passed, then standin, then failed. */
  readonly run: readonly string[];
  readonly passed: readonly TestRunRecord[];
  readonly standin: readonly TestRunRecord[];
  readonly failed: readonly TestRunRecord[];
  readonly notRun: readonly NotRunRecord[];
  /** All valid supplied scripts and references, each with the ids of the records that use it. */
  readonly manual: readonly ManualEntry[];
  readonly disclosures: readonly string[];
  readonly defects: readonly ReportDefect[];
  readonly counts: {
    readonly run: number;
    readonly passed: number;
    readonly passedAttested: number;
    readonly standin: number;
    readonly failed: number;
    readonly notRun: number;
    readonly manual: number;
  };
  readonly verdict: 'complete' | 'incomplete';
}

export type PerfRule = 'perf-60fps-5-bots' | 'perf-30fps-20-bots-low';
export interface PerfAttestation {
  readonly source: 'operator-entered' | 'telemetry';
  readonly resolution: { readonly width: number; readonly height: number } | null;
  readonly realGpu: boolean;
}

export interface RecordSet {
  readonly runs: readonly TestRunRecord[];
  readonly notRun: readonly NotRunRecord[];
}
export interface VerifyRecordSet extends RecordSet {
  readonly defects: readonly ReportDefect[];
  readonly verifyGeneratedAt: string;
  readonly verifySourceRevision: string;
}

function isRunner(value: unknown): value is Runner {
  return (
    value === 'verify' ||
    value === 'vitest' ||
    value === 'bun-standin' ||
    value === 'node-script' ||
    value === 'scenario' ||
    value === 'browser-manual'
  );
}

function isBlocker(value: unknown): value is BlockerClass {
  return (
    value === 'environment' ||
    value === 'timeout' ||
    value === 'not-yet-delivered' ||
    value === 'prerequisite' ||
    value === 'premise-not-met' ||
    value === 'no-run-record'
  );
}

function isDefectCode(value: unknown): value is ReportDefectCode {
  for (let i = 0; i < REPORT_DEFECT_CODES.length; i++) if (REPORT_DEFECT_CODES[i] === value) return true;
  return false;
}

/** BR-SH-92: the script of a class. Environment takes the script the verify row names. */
export function scriptForClass(blocker: BlockerClass, rowScript: string): string {
  if (blocker === 'environment') return rowScript;
  switch (blocker) {
    case 'timeout':
      return 'MS-SH-6';
    case 'not-yet-delivered':
      return 'MS-SH-7';
    case 'prerequisite':
      return 'MS-SH-8';
    case 'no-run-record':
      return 'MS-SH-9';
    default:
      return 'MS-SH-5';
  }
}

// ---------------------------------------------------------------------------------------------
// Total readers (GT-SH-5): data descriptors only, lists by capped length, no echo of any value.

function textOf(value: unknown, cap: number): string {
  return typeof value === 'string' ? singleLine(value, cap) : '';
}

interface ReadList {
  readonly items: readonly unknown[];
  readonly truncated: boolean;
  readonly usable: boolean;
}

function readList(value: unknown): ReadList {
  if (!isList(value)) return { items: [], truncated: false, usable: false };
  const declared = readOwn(value, 'length');
  const length = typeof declared === 'number' && Number.isInteger(declared) && declared >= 0 ? declared : 0;
  const n = length > HARNESS_CONFIG.LIST_CAP ? HARNESS_CONFIG.LIST_CAP : length;
  const items: unknown[] = [];
  for (let i = 0; i < n; i++) items.push(readOwn(value, String(i)));
  return { items, truncated: length > HARNESS_CONFIG.LIST_CAP, usable: true };
}

function stringsOf(value: unknown): readonly string[] {
  const list = readList(value);
  const out: string[] = [];
  for (let i = 0; i < list.items.length && out.length < 20; i++) {
    const text = textOf(list.items[i], HARNESS_CONFIG.TEXT_CAP);
    if (text !== '') out.push(text);
  }
  return Object.freeze(out);
}

function isoStart(value: string | null): boolean {
  if (value === null || value.length < 19) return false;
  const digitAt = (i: number): boolean => {
    const c = value.charCodeAt(i);
    return c >= 48 && c <= 57;
  };
  const digits = [0, 1, 2, 3, 5, 6, 8, 9, 11, 12, 14, 15, 17, 18];
  for (let i = 0; i < digits.length; i++) {
    const at = digits[i];
    if (at === undefined || !digitAt(at)) return false;
  }
  if (value.charAt(4) !== '-' || value.charAt(7) !== '-' || value.charAt(10) !== 'T') return false;
  if (value.charAt(13) !== ':' || value.charAt(16) !== ':') return false;
  let i = 19;
  if (value.charAt(i) === '.') {
    i += 1;
    const from = i;
    while (i < value.length && digitAt(i)) i += 1;
    if (i === from) return false;
  }
  if (value.charAt(i) === 'Z') i += 1;
  return i === value.length;
}

function readRun(raw: unknown): TestRunRecord | null {
  const id = readOwn(raw, 'id');
  if (!isRecordId(id)) return null;
  const outcome = readOwn(raw, 'outcome');
  const runner = readOwn(raw, 'runner');
  const evidence = readOwn(raw, 'evidence');
  if (outcome !== 'passed' && outcome !== 'failed') return null;
  if (!isRunner(runner)) return null;
  if (evidence !== 'recorded' && evidence !== 'attested') return null;
  const exit = readOwn(raw, 'exitCode');
  const started = readOwn(raw, 'startedAt');
  const duration = readOwn(raw, 'durationMs');
  const script = readOwn(raw, 'manualScriptId');
  return Object.freeze({
    id,
    title: textOf(readOwn(raw, 'title'), HARNESS_CONFIG.TITLE_CAP),
    outcome,
    runner,
    evidence,
    command: textOf(readOwn(raw, 'command'), HARNESS_CONFIG.TEXT_CAP),
    exitCode: typeof exit === 'number' && Number.isFinite(exit) ? exit : exit === null ? null : Number.NaN,
    startedAt: typeof started === 'string' ? singleLine(started, 40) : null,
    durationMs: typeof duration === 'number' && Number.isFinite(duration) && duration >= 0 ? duration : null,
    output: textOf(readOwn(raw, 'output'), HARNESS_CONFIG.OUTPUT_CAP),
    manualScriptId: typeof script === 'string' ? singleLine(script, HARNESS_CONFIG.ID_MAX) : null,
    gating: readOwn(raw, 'gating') === true,
    stories: stringsOf(readOwn(raw, 'stories')),
  });
}

function readNotRun(raw: unknown): NotRunRecord | null {
  const id = readOwn(raw, 'id');
  if (!isRecordId(id)) return null;
  const blocker = readOwn(raw, 'blocker');
  if (!isBlocker(blocker)) return null;
  const disclosure = readOwn(raw, 'disclosure');
  return Object.freeze({
    id,
    title: textOf(readOwn(raw, 'title'), HARNESS_CONFIG.TITLE_CAP),
    blocker,
    detail: textOf(readOwn(raw, 'detail'), HARNESS_CONFIG.TEXT_CAP),
    manualScriptId: textOf(readOwn(raw, 'manualScriptId'), HARNESS_CONFIG.ID_MAX),
    disclosure: typeof disclosure === 'string' ? singleLine(disclosure, HARNESS_CONFIG.TEXT_CAP) : null,
    stories: stringsOf(readOwn(raw, 'stories')),
  });
}

/** BR-SH-55: does a passed record carry the evidence its level needs? */
export function hasEvidence(r: TestRunRecord): boolean {
  if (r.evidence === 'attested') {
    return r.runner === 'browser-manual' && isScriptId(r.manualScriptId) && r.output !== '';
  }
  return (
    r.runner !== 'browser-manual' &&
    r.command !== '' &&
    r.output !== '' &&
    isoStart(r.startedAt) &&
    r.durationMs !== null &&
    (r.exitCode === 0 || r.exitCode === null)
  );
}

class Defects {
  readonly items: ReportDefect[] = [];

  add(code: ReportDefectCode, id: string): void {
    const label = isRecordId(id) || isScriptId(id) ? id : id === '' ? '' : singleLine(id, HARNESS_CONFIG.ID_MAX);
    for (let i = 0; i < this.items.length; i++) {
      const d = this.items[i];
      if (d !== undefined && d.code === code && d.id === label) return;
    }
    this.items.push(Object.freeze({ code, id: label }));
  }
}

interface Library {
  readonly entries: Map<string, ManualScript | ManualScriptRef>;
  readonly order: string[];
}

function readLibrary(raw: unknown, defects: Defects): Library {
  const entries = new Map<string, ManualScript | ManualScriptRef>();
  const order: string[] = [];
  const list = readList(raw);
  if (list.truncated) defects.add('list-truncated', 'manualScripts');
  for (let i = 0; i < list.items.length; i++) {
    const item = list.items[i];
    const id = readOwn(item, 'id');
    const label = typeof id === 'string' ? singleLine(id, HARNESS_CONFIG.ID_MAX) : '';
    const isScript = isList(readOwn(item, 'steps'));
    let valid = false;
    if (isScript) valid = validateManualScripts([item]).length === 0;
    else {
      valid = isScriptId(id) && textOf(readOwn(item, 'title'), 1) !== '' && textOf(readOwn(item, 'path'), 1) !== '';
    }
    if (!valid || typeof id !== 'string') {
      defects.add('invalid-manual-script', label);
      continue;
    }
    if (entries.has(id)) {
      defects.add('duplicate-id', id);
      continue;
    }
    entries.set(id, scriptCopy(item, id, isScript));
    order.push(id);
  }
  return { entries, order };
}

function scriptCopy(item: unknown, id: string, isScript: boolean): ManualScript | ManualScriptRef {
  if (!isScript) {
    return Object.freeze({
      id,
      title: textOf(readOwn(item, 'title'), HARNESS_CONFIG.TITLE_CAP),
      path: textOf(readOwn(item, 'path'), HARNESS_CONFIG.TEXT_CAP),
    });
  }
  return Object.freeze({
    id,
    title: textOf(readOwn(item, 'title'), HARNESS_CONFIG.TITLE_CAP),
    covers: stringsOf(readOwn(item, 'covers')),
    stories: stringsOf(readOwn(item, 'stories')),
    preconditions: stringsOf(readOwn(item, 'preconditions')),
    steps: stringsOf(readOwn(item, 'steps')),
    expected: stringsOf(readOwn(item, 'expected')),
    record: stringsOf(readOwn(item, 'record')),
  });
}

function triOf(value: unknown): Tri {
  return value === 'yes' || value === 'no' ? value : 'not stated';
}

function freshOf(value: unknown): EnvironmentFacts['verifyFreshness'] {
  return value === 'fresh' || value === 'stale' || value === 'unknown' ? value : 'not stated';
}

function envText(value: unknown): string {
  const text = textOf(value, HARNESS_CONFIG.ID_MAX);
  return text === '' ? 'not stated' : text;
}

function readEnvironment(options: unknown): EnvironmentFacts {
  const env = readOwn(options, 'environment');
  return Object.freeze({
    registry: triOf(readOwn(env, 'registry')),
    awsCredentials: triOf(readOwn(env, 'awsCredentials')),
    browser: triOf(readOwn(env, 'browser')),
    gpu: triOf(readOwn(env, 'gpu')),
    verifyGeneratedAt: envText(readOwn(env, 'verifyGeneratedAt')),
    verifySourceRevision: envText(readOwn(env, 'verifySourceRevision')),
    verifyFreshness: freshOf(readOwn(env, 'verifyFreshness')),
  });
}

function demoted(r: TestRunRecord): NotRunRecord {
  return Object.freeze({
    id: r.id,
    title: r.title,
    blocker: 'no-run-record',
    detail: 'a pass without a run record',
    manualScriptId: scriptForClass('no-run-record', ''),
    disclosure: null,
    stories: r.stories,
  });
}

function pickFirst<T extends { readonly id: string }>(
  list: readonly T[],
  defects: Defects,
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (item === undefined) continue;
    if (seen.has(item.id)) {
      defects.add('duplicate-id', item.id);
      continue;
    }
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function withoutIds<T extends { readonly id: string }>(list: readonly T[], drop: ReadonlySet<string>): T[] {
  const out: T[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (item !== undefined && !drop.has(item.id)) out.push(item);
  }
  return out;
}

/** BR-SH-57: the worse result wins: failed, then not-run, then standin, then passed. */
function resolveConflicts(
  passed: TestRunRecord[],
  standin: TestRunRecord[],
  failed: TestRunRecord[],
  notRun: NotRunRecord[],
  defects: Defects,
): { passed: TestRunRecord[]; standin: TestRunRecord[]; notRun: NotRunRecord[] } {
  const failedIds = new Set(failed.map((r) => r.id));
  const notRunIds = new Set(notRun.map((r) => r.id));
  const standinIds = new Set(standin.map((r) => r.id));
  const dropFromPassed = new Set<string>();
  const dropFromStandin = new Set<string>();
  const dropFromNotRun = new Set<string>();
  for (const r of passed) {
    if (failedIds.has(r.id) || notRunIds.has(r.id) || standinIds.has(r.id)) {
      dropFromPassed.add(r.id);
      defects.add('conflicting-results', r.id);
    }
  }
  for (const r of standin) {
    if (failedIds.has(r.id) || notRunIds.has(r.id)) {
      dropFromStandin.add(r.id);
      defects.add('conflicting-results', r.id);
    }
  }
  for (const r of notRun) {
    if (failedIds.has(r.id)) {
      dropFromNotRun.add(r.id);
      defects.add('conflicting-results', r.id);
    }
  }
  return {
    passed: withoutIds(passed, dropFromPassed),
    standin: withoutIds(standin, dropFromStandin),
    notRun: withoutIds(notRun, dropFromNotRun),
  };
}

/** WF-8. Total: never throws, whatever the input. */
export function buildTestReport(input: unknown): TestReport {
  const defects = new Defects();
  const options = readOwn(input, 'options');
  const lists = {
    runs: readList(readOwn(input, 'runs')),
    notRun: readList(readOwn(input, 'notRun')),
  };
  if (lists.runs.truncated) defects.add('list-truncated', 'runs');
  if (lists.notRun.truncated) defects.add('list-truncated', 'notRun');
  const library = readLibrary(readOwn(input, 'manualScripts'), defects);

  const passedIn: TestRunRecord[] = [];
  const standinIn: TestRunRecord[] = [];
  const failedIn: TestRunRecord[] = [];
  const notRunIn: NotRunRecord[] = [];
  for (let i = 0; i < lists.runs.items.length; i++) {
    const r = readRun(lists.runs.items[i]);
    if (r === null) {
      defects.add('unreadable-record', 'runs');
    } else if (r.outcome === 'failed') {
      if (r.command === '' && r.output === '') defects.add('failed-without-detail', r.id);
      failedIn.push(r);
    } else if (!hasEvidence(r)) {
      defects.add('passed-without-record', r.id);
      notRunIn.push(demoted(r));
    } else if (r.runner === 'bun-standin') {
      standinIn.push(r);
    } else {
      passedIn.push(r);
    }
  }
  for (let i = 0; i < lists.notRun.items.length; i++) {
    const r = readNotRun(lists.notRun.items[i]);
    if (r === null) defects.add('unreadable-record', 'notRun');
    else notRunIn.push(r);
  }
  const failed = pickFirst(failedIn, defects);
  const resolved = resolveConflicts(
    pickFirst(passedIn, defects),
    pickFirst(standinIn, defects),
    failed,
    pickFirst(notRunIn, defects),
    defects,
  );
  const passed = resolved.passed;
  const standin = resolved.standin;
  const notRun = resolved.notRun;
  for (let i = 0; i < notRun.length; i++) {
    const r = notRun[i];
    if (r !== undefined && !library.entries.has(r.manualScriptId)) defects.add('missing-manual-script', r.id);
  }
  if (passed.length + standin.length + failed.length + notRun.length === 0) defects.add('empty-report', 'report');
  const verifyState = readOwn(options, 'verifyReport');
  if (verifyState === 'missing') defects.add('verify-report-missing', 'verify');
  const extra = readList(readOwn(options, 'defects'));
  for (let i = 0; i < extra.items.length; i++) {
    const code = readOwn(extra.items[i], 'code');
    if (isDefectCode(code)) defects.add(code, textOf(readOwn(extra.items[i], 'id'), HARNESS_CONFIG.ID_MAX));
  }
  return assemble(options, library, passed, standin, failed, notRun, defects);
}

function assemble(
  options: unknown,
  library: Library,
  passed: readonly TestRunRecord[],
  standin: readonly TestRunRecord[],
  failed: readonly TestRunRecord[],
  notRun: readonly NotRunRecord[],
  defects: Defects,
): TestReport {
  const manual: ManualEntry[] = [];
  for (let i = 0; i < library.order.length; i++) {
    const id = library.order[i];
    const script = id === undefined ? undefined : library.entries.get(id);
    if (id === undefined || script === undefined) continue;
    const usedBy: string[] = [];
    for (const r of notRun) if (r.manualScriptId === id) usedBy.push(r.id);
    for (const r of passed) if (r.manualScriptId === id) usedBy.push(r.id);
    manual.push(Object.freeze({ script, usedBy: Object.freeze(usedBy) }));
  }
  const run: string[] = [];
  for (const r of passed) run.push(r.id);
  for (const r of standin) run.push(r.id);
  for (const r of failed) run.push(r.id);
  const generated = readOwn(options, 'generatedAt');
  const disclosures = stringsOf(readOwn(options, 'disclosures'));
  let attested = 0;
  for (const r of passed) if (r.evidence === 'attested') attested += 1;
  return Object.freeze({
    schemaVersion: '1',
    generatedAt: typeof generated === 'string' && generated !== '' ? singleLine(generated, 40) : 'not stated',
    environment: readEnvironment(options),
    run: Object.freeze(run),
    passed: Object.freeze(passed.slice()),
    standin: Object.freeze(standin.slice()),
    failed: Object.freeze(failed.slice()),
    notRun: Object.freeze(notRun.slice()),
    manual: Object.freeze(manual),
    disclosures,
    defects: Object.freeze(defects.items.slice()),
    counts: Object.freeze({
      run: passed.length + standin.length + failed.length,
      passed: passed.length,
      passedAttested: attested,
      standin: standin.length,
      failed: failed.length,
      notRun: notRun.length,
      manual: manual.length,
    }),
    verdict: defects.items.length === 0 ? 'complete' : 'incomplete',
  });
}

// ---------------------------------------------------------------------------------------------
// The markdown renderer (BR-SH-62, BR-SH-63).

function esc(text: string, cap: number): string {
  return escapeMarkdown(singleLine(text, cap));
}

function runLine(r: TestRunRecord): string {
  const exit = r.exitCode === null ? 'in-process' : numText(r.exitCode);
  return (
    '- ' + esc(r.id, HARNESS_CONFIG.ID_MAX) + ' [runner ' + esc(r.runner, 20) + ', ' + esc(r.evidence, 10) + '] ' +
    esc(r.title, HARNESS_CONFIG.TITLE_CAP) + ' | exit ' + esc(exit, 12) + ' | ' + esc(r.output, HARNESS_CONFIG.OUTPUT_CAP) + '\n'
  );
}

function section(title: string, body: string): string {
  return '## ' + title + '\n\n' + (body === '' ? 'none\n' : body) + '\n';
}

export function renderTestReport(report: TestReport): string {
  const e = report.environment;
  let head = '# Test report\n\n';
  head += 'Generated: ' + esc(report.generatedAt, 40) + '\n';
  head += 'Verdict: ' + report.verdict + '\n';
  const c = report.counts;
  head +=
    'Counts: run ' + c.run + ', passed ' + c.passed + ' (attested ' + c.passedAttested + '), passed under a stand-in runner ' +
    c.standin + ', failed ' + c.failed + ', not run ' + c.notRun + ', manual ' + c.manual + '\n';
  head +=
    'Environment: registry ' + e.registry + ', AWS credentials ' + e.awsCredentials + ', browser ' + e.browser + ', GPU ' + e.gpu +
    ', verify generated ' + esc(e.verifyGeneratedAt, 40) + ', verify revision ' + esc(e.verifySourceRevision, 64) +
    ', verify freshness ' + e.verifyFreshness + '\n';
  for (const d of report.defects) head += 'Defect: ' + d.code + ' ' + esc(d.id, 64) + '\n';
  for (const text of report.disclosures) head += 'Disclosure: ' + esc(text, HARNESS_CONFIG.TEXT_CAP) + '\n';
  head += '\n';
  let runBody = '';
  for (const id of report.run) runBody += '- ' + esc(id, HARNESS_CONFIG.ID_MAX) + '\n';
  let passedBody = '';
  for (const r of report.passed) passedBody += runLine(r);
  let standinBody = '';
  for (const r of report.standin) standinBody += runLine(r);
  let failedBody = '';
  for (const r of report.failed) failedBody += runLine(r);
  let notRunBody = '';
  for (const r of report.notRun) {
    notRunBody +=
      '- ' + esc(r.id, HARNESS_CONFIG.ID_MAX) + ' [class ' + esc(r.blocker, 20) + ', script ' + esc(r.manualScriptId, HARNESS_CONFIG.ID_MAX) + '] ' +
      esc(r.title, HARNESS_CONFIG.TITLE_CAP) + ' | ' + esc(r.detail, HARNESS_CONFIG.TEXT_CAP) + '\n';
  }
  let manualBody = '';
  for (const m of report.manual) {
    const used = m.usedBy.length === 0 ? 'none' : m.usedBy.map((id) => esc(id, HARNESS_CONFIG.ID_MAX)).join(', ');
    manualBody += '- ' + esc(m.script.id, HARNESS_CONFIG.ID_MAX) + ' ' + esc(m.script.title, HARNESS_CONFIG.TITLE_CAP) + ' | used by ' + used + '\n';
  }
  return (
    head +
    section('Run', runBody) +
    section('Passed', passedBody) +
    section('Passed under a stand-in runner', standinBody) +
    section('Failed', failedBody) +
    section('Not run', notRunBody) +
    section('Manual', manualBody)
  );
}

// ---------------------------------------------------------------------------------------------
// Adapters (WF-9). All are total and pure; run facts come from the caller.

function runRecord(
  id: string,
  title: string,
  outcome: 'passed' | 'failed',
  output: string,
  facts: RunFacts | null,
  stories: readonly string[],
): TestRunRecord {
  return Object.freeze({
    id,
    title,
    outcome,
    runner: 'scenario',
    evidence: 'recorded',
    command: facts === null ? '' : singleLine(facts.command, HARNESS_CONFIG.TEXT_CAP),
    exitCode: facts === null ? null : facts.exitCode,
    startedAt: facts === null ? null : facts.startedAt,
    durationMs: facts === null ? null : facts.durationMs,
    output: singleLine(output, HARNESS_CONFIG.OUTPUT_CAP),
    manualScriptId: null,
    gating: true,
    stories: Object.freeze(stories.slice()),
  });
}

function notRunRecord(
  id: string,
  title: string,
  blocker: BlockerClass,
  detail: string,
  script: string,
  stories: readonly string[],
): NotRunRecord {
  return Object.freeze({
    id,
    title,
    blocker,
    detail: singleLine(detail, HARNESS_CONFIG.TEXT_CAP),
    manualScriptId: script,
    disclosure: null,
    stories: Object.freeze(stories.slice()),
  });
}

function hasCode(findings: readonly { readonly code: string }[], code: string): boolean {
  for (let i = 0; i < findings.length; i++) if (findings[i]?.code === code) return true;
  return false;
}

function fromStatus(
  id: string,
  title: string,
  status: string,
  findings: readonly { readonly code: string }[],
  output: string,
  facts: RunFacts | null,
  stories: readonly string[],
): RecordSet {
  if (status === 'passed' || status === 'failed') {
    return { runs: [runRecord(id, title, status, output, facts, stories)], notRun: [] };
  }
  const missing = hasCode(findings, 'map-unavailable');
  return {
    runs: [],
    notRun: [
      notRunRecord(
        id,
        title,
        missing ? 'not-yet-delivered' : 'premise-not-met',
        missing ? 'the map is not in this build' : 'a premise of the check was not met',
        missing ? 'MS-SH-7' : 'MS-SH-5',
        stories,
      ),
    ],
  };
}

export function recordsFromScenario(result: ScenarioResult, facts: RunFacts | null): RecordSet {
  const line =
    'status ' + result.status + '; rounds ' + result.rounds.length + '; combat ticks ' + result.totals.combatTicks +
    '; findings ' + result.findings.length + '; digest ' + String(result.digest);
  return fromStatus(
    singleLine(result.id, HARNESS_CONFIG.ID_MAX),
    'Scenario ' + result.id,
    result.status,
    result.findings,
    line,
    facts,
    ['story-bot-count-test-runs'],
  );
}

export function recordsFromMatrix(matrix: MatrixResult, facts: RunFacts | null): RecordSet {
  let rounds = 0;
  let ticks = 0;
  let findings = matrix.findings.length;
  for (const run of matrix.runs) {
    rounds += run.rounds;
    ticks += run.combatTicks;
    findings += run.findings;
  }
  const line =
    'status ' + matrix.status + '; runs ' + matrix.runs.length + '; rounds ' + rounds + '; combat ticks ' + ticks +
    '; findings ' + findings + '; ' + matrix.limitation;
  return fromStatus('bot-count-matrix', 'Headless bot-count matrix', matrix.status, matrix.findings, line, facts, [
    'story-bot-count-test-runs',
    'story-bot-spawn-exact-count',
  ]);
}

export function recordsFromDeterminism(result: DeterminismResult, facts: RunFacts | null): RecordSet {
  const line =
    'status ' + result.status + '; digests ' + result.digests.a + ', ' + result.digests.b + ', ' + result.digests.c +
    '; replay ' + result.replay.round1 + ', ' + result.replay.round2 + '; findings ' + result.findings.length;
  return fromStatus('determinism', 'Determinism check', result.status, result.findings, line, facts, [
    'story-deterministic-simulation',
  ]);
}

/** BR-SH-60 over the parsed `reports/verify.json` (the keys schemaVersion and checks of buildReport). */
export function recordsFromVerifyReport(json: unknown): VerifyRecordSet {
  const runs: TestRunRecord[] = [];
  const notRun: NotRunRecord[] = [];
  const defects = new Defects();
  const generated = envText(readOwn(json, 'generatedAt'));
  const revision = envText(readOwn(json, 'sourceRevision'));
  const done = (): VerifyRecordSet =>
    Object.freeze({
      runs: Object.freeze(runs),
      notRun: Object.freeze(notRun),
      defects: Object.freeze(defects.items.slice()),
      verifyGeneratedAt: generated,
      verifySourceRevision: revision,
    });
  if (readOwn(json, 'schemaVersion') !== '1') {
    defects.add('unknown-schema', 'verify');
    return done();
  }
  const checks = readList(readOwn(json, 'checks'));
  if (!checks.usable || checks.items.length === 0) {
    defects.add('unreadable-schema', 'verify');
    return done();
  }
  if (checks.truncated) defects.add('list-truncated', 'verify');
  for (let i = 0; i < checks.items.length; i++) readVerifyRow(checks.items[i], runs, notRun, defects);
  return done();
}

function readVerifyRow(row: unknown, runs: TestRunRecord[], notRun: NotRunRecord[], defects: Defects): void {
  const rawId = readOwn(row, 'id');
  const status = readOwn(row, 'status');
  const id = typeof rawId === 'string' ? 'verify:' + rawId : '';
  if (!isRecordId(id) || (status !== 'passed' && status !== 'failed' && status !== 'not-run')) {
    defects.add('unreadable-row', 'verify');
    return;
  }
  const title = 'Verify row ' + rawId;
  if (status === 'not-run') {
    const blocker = readOwn(row, 'blocker');
    const cls = readOwn(blocker, 'class');
    const detail = textOf(readOwn(blocker, 'detail'), HARNESS_CONFIG.TEXT_CAP);
    if (cls !== 'environment' && cls !== 'timeout' && cls !== 'not-yet-delivered' && cls !== 'prerequisite') {
      defects.add('unreadable-row', id);
      return;
    }
    const rowScript = textOf(readOwn(row, 'manualScript'), HARNESS_CONFIG.ID_MAX);
    notRun.push(notRunRecord(id, title, cls, detail, scriptForClass(cls, rowScript), []));
    return;
  }
  const exit = readOwn(row, 'exitCode');
  const excerpt = readOwn(row, 'excerpt');
  const findings = readOwn(row, 'findings');
  const duration = readOwn(row, 'durationMs');
  const started = readOwn(row, 'startedAt');
  const facts =
    'exit ' + (typeof exit === 'number' ? numText(exit) : 'in-process') + '; findings ' +
    (typeof findings === 'number' ? numText(findings) : 'none') + '; ' +
    (typeof duration === 'number' ? numText(duration) : 'unknown') + ' ms';
  runs.push(
    Object.freeze({
      id,
      title,
      outcome: status,
      runner: 'verify',
      evidence: 'recorded',
      command: textOf(readOwn(row, 'command'), HARNESS_CONFIG.TEXT_CAP),
      exitCode: typeof exit === 'number' && Number.isFinite(exit) ? exit : null,
      startedAt: typeof started === 'string' ? started : null,
      durationMs: typeof duration === 'number' && Number.isFinite(duration) && duration >= 0 ? duration : null,
      output: typeof excerpt === 'string' && excerpt !== '' ? singleLine(excerpt, HARNESS_CONFIG.OUTPUT_CAP) : facts,
      manualScriptId: null,
      gating: readOwn(row, 'gating') === true,
      stories: Object.freeze([]),
    }),
  );
}

// ---------------------------------------------------------------------------------------------
// Performance records (BR-SH-71 to BR-SH-75).

interface PerfRuleDef {
  readonly bots: number;
  readonly presets: readonly string[];
  readonly target: number;
  readonly script: string;
  readonly story: string;
  readonly needs1080: boolean;
}

function ruleDef(rule: PerfRule): PerfRuleDef {
  if (rule === 'perf-60fps-5-bots') {
    return {
      bots: 5,
      presets: ['high', 'medium'],
      target: HARNESS_CONFIG.PERF_TARGET_5,
      script: 'MS-SH-1',
      story: 'story-perf-60fps-5-bots',
      needs1080: true,
    };
  }
  return {
    bots: 20,
    presets: ['low'],
    target: HARNESS_CONFIG.PERF_TARGET_20,
    script: 'MS-SH-2',
    story: 'story-performance-tiers-20-bots',
    needs1080: false,
  };
}

function finiteOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function recordFromPerfRow(row: unknown, attestation: unknown, rule: PerfRule): RecordSet {
  const def = ruleDef(rule);
  const stories = [def.story];
  const title = 'Performance check ' + rule;
  const gone = (class_: BlockerClass, detail: string): RecordSet => ({
    runs: [],
    notRun: [notRunRecord(rule, title, class_, detail, def.script, stories)],
  });
  const status = readOwn(row, 'status');
  if (status === 'not-run') {
    const reason = readOwn(row, 'notRunReason');
    return gone('environment', 'the row is not run: ' + (typeof reason === 'string' ? singleLine(reason, 40) : 'no reason'));
  }
  const avg = finiteOf(readOwn(row, 'avgFps'));
  const seconds = finiteOf(readOwn(row, 'durationS'));
  if (status !== 'measured' || avg === null || seconds === null) return gone('premise-not-met', 'row-unreadable');
  const bots = readOwn(row, 'bots');
  const preset = readOwn(row, 'preset');
  const res = readOwn(attestation, 'resolution');
  if (bots !== def.bots) return gone('premise-not-met', 'the bot count is not ' + def.bots);
  if (typeof preset !== 'string' || !def.presets.includes(preset)) return gone('premise-not-met', 'the preset is not offered');
  if (seconds < HARNESS_CONFIG.PERF_MIN_DURATION_S - HARNESS_CONFIG.PERF_DURATION_TOLERANCE_S) {
    return gone('premise-not-met', 'the run is shorter than 60 s');
  }
  if (readOwn(attestation, 'realGpu') !== true) return gone('premise-not-met', 'no real GPU was attested');
  if (def.needs1080 && !(readOwn(res, 'width') === 1920 && readOwn(res, 'height') === 1080)) {
    return gone('premise-not-met', 'the resolution is not 1920 by 1080');
  }
  const machine = textOf(readOwn(row, 'machine'), 80);
  const output =
    'machine ' + machine + '; preset ' + preset + '; bots ' + def.bots + '; resolution ' +
    numText(finiteOf(readOwn(res, 'width')) ?? 0) + 'x' + numText(finiteOf(readOwn(res, 'height')) ?? 0) +
    '; duration ' + numText(seconds) + ' s; frames ' + numText(finiteOf(readOwn(row, 'frames')) ?? 0) +
    '; average FPS ' + numText(avg) + '; p95 ' + numText(finiteOf(readOwn(row, 'p95FrameMs')) ?? 0) + ' ms';
  return {
    runs: [
      Object.freeze({
        id: rule,
        title,
        outcome: avg >= def.target ? 'passed' : 'failed',
        runner: 'browser-manual',
        evidence: 'attested',
        command: def.script,
        exitCode: null,
        startedAt: null,
        durationMs: null,
        output: singleLine(output, HARNESS_CONFIG.OUTPUT_CAP),
        manualScriptId: def.script,
        gating: true,
        stories: Object.freeze(stories.slice()),
      }),
    ],
    notRun: [],
  };
}

/** WF-12: four browser-only checks that are always listed unless a record exists for them. */
export function standingNotRun(): readonly NotRunRecord[] {
  return Object.freeze([
    notRunRecord('perf-60fps-5-bots', 'Frame rate with 5 bots at 1920 by 1080', 'environment', 'needs a desktop browser with a real GPU', 'MS-SH-1', ['story-perf-60fps-5-bots']),
    notRunRecord('perf-30fps-20-bots-low', 'Frame rate with 20 bots on Low', 'environment', 'needs a desktop browser with a real GPU', 'MS-SH-2', ['story-performance-tiers-20-bots']),
    notRunRecord('browser-console', 'No console errors in a full walkthrough', 'environment', 'needs a desktop browser', 'MS-SH-3', ['story-no-console-errors']),
    notRunRecord('browser-bot-count', 'Live bot count in the browser', 'environment', 'needs a desktop browser', 'MS-SH-4', ['story-bot-count-test-runs']),
  ]);
}
