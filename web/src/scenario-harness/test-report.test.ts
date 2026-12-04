// Tests of test-report.ts (BR-SH-55 to BR-SH-70, BR-SH-71 to BR-SH-75, BR-SH-92 to BR-SH-94).
// The verify fixture built from the real writer lives in scripts/test-report.test.mjs (T-SH-60a).

import { describe, expect, it } from 'vitest';
import { createRng } from '../sim-core/index';
import type { DeterminismResult } from './determinism';
import { HARNESS_CONFIG } from './harness-config';
import type { ManualScriptRef, ScenarioResult } from './harness-config';
import type { MatrixResult } from './headless-round';
import { MANUAL_SCRIPTS } from './manual-scripts';
import {
  REPORT_DEFECT_CODES,
  buildTestReport,
  hasEvidence,
  recordFromPerfRow,
  recordsFromDeterminism,
  recordsFromMatrix,
  recordsFromScenario,
  recordsFromVerifyReport,
  renderTestReport,
  scriptForClass,
  standingNotRun,
} from './test-report';
import type { NotRunRecord, ReportDefectCode, RunFacts, TestRunRecord } from './test-report';

const FACTS: RunFacts = { command: 'node scripts/test-report.mjs (in-process matrix)', exitCode: null, startedAt: '2026-12-04T20:00:00.000Z', durationMs: 1234 };

function run(over: Record<string, unknown> = {}): TestRunRecord {
  return {
    id: 'check-a', title: 'Check A', outcome: 'passed', runner: 'vitest', evidence: 'recorded',
    command: 'npx vitest run', exitCode: 0, startedAt: '2026-12-04T20:00:00Z', durationMs: 10,
    output: '5 passed', manualScriptId: null, gating: true, stories: [], ...over,
  } as TestRunRecord;
}

function notRun(over: Record<string, unknown> = {}): NotRunRecord {
  return { id: 'check-n', title: 'Check N', blocker: 'environment', detail: 'no browser', manualScriptId: 'MS-SH-3', disclosure: null, stories: [], ...over } as NotRunRecord;
}

function report(runs: unknown[], notRuns: unknown[] = [], extra: Record<string, unknown> = {}): ReturnType<typeof buildTestReport> {
  return buildTestReport({ runs, notRun: notRuns, manualScripts: MANUAL_SCRIPTS, ...extra });
}

function codes(r: ReturnType<typeof buildTestReport>): string[] {
  return r.defects.map((d) => d.code);
}

describe('passed needs evidence (T-SH-55a to T-SH-55i, T-SH-93)', () => {
  it('keeps a recorded pass with every field', () => {
    const r = report([run()]);
    expect(r.passed.map((x) => x.id)).toEqual(['check-a']);
    expect(r.defects).toEqual([]);
    expect(r.verdict).toBe('complete');
  });

  const demotions: [string, Record<string, unknown>][] = [
    ['an empty command', { command: '' }],
    ['an empty output', { output: '' }],
    ['no startedAt', { startedAt: null }],
    ['a malformed startedAt', { startedAt: '04/12/2026 20:00' }],
    ['a startedAt with a trailing word', { startedAt: '2026-12-04T20:00:00 UTC' }],
    ['no duration', { durationMs: null }],
    ['a negative duration', { durationMs: -1 }],
    ['exit code 1', { exitCode: 1 }],
    ['a NaN exit code', { exitCode: Number.NaN }],
    ['a browser runner with recorded evidence', { runner: 'browser-manual' }],
    ['attested evidence without a script id', { evidence: 'attested', runner: 'browser-manual', manualScriptId: null }],
    ['attested evidence with another runner', { evidence: 'attested', manualScriptId: 'MS-SH-1' }],
    ['attested evidence without output', { evidence: 'attested', runner: 'browser-manual', manualScriptId: 'MS-SH-1', output: '' }],
  ];
  for (const [name, over] of demotions) {
    it('demotes a pass with ' + name + ' to no-run-record with MS-SH-9', () => {
      const r = report([run(over)]);
      expect(r.passed).toEqual([]);
      expect(r.notRun).toHaveLength(1);
      expect(r.notRun[0]).toMatchObject({ id: 'check-a', blocker: 'no-run-record', manualScriptId: 'MS-SH-9' });
      expect(codes(r)).toEqual(['passed-without-record']);
      expect(r.verdict).toBe('incomplete');
    });
  }

  it('accepts exitCode null (an in-process run) and a start time with a fraction and no Z', () => {
    expect(report([run({ exitCode: null })]).passed).toHaveLength(1);
    expect(report([run({ startedAt: '2026-12-04T20:00:00.123' })]).passed).toHaveLength(1);
    expect(report([run({ startedAt: '2026-12-04T20:00:00.Z' })]).passed).toHaveLength(0);
    expect(hasEvidence(run())).toBe(true);
  });

  it('keeps an attested pass with its script and operator facts', () => {
    const r = report([run({ evidence: 'attested', runner: 'browser-manual', manualScriptId: 'MS-SH-1', command: 'MS-SH-1', output: 'GPU typed by the operator', startedAt: null, durationMs: null })]);
    expect(r.passed).toHaveLength(1);
    expect(r.counts.passedAttested).toBe(1);
    expect(r.manual.find((m) => m.script.id === 'MS-SH-1')?.usedBy).toEqual(['check-a']);
  });
});

describe('failed records (T-SH-56)', () => {
  it('stay failed, and a failure without detail adds a defect', () => {
    const r = report([run({ outcome: 'failed', command: '', output: '' })]);
    expect(r.failed).toHaveLength(1);
    expect(codes(r)).toEqual(['failed-without-detail']);
    const detailed = report([run({ outcome: 'failed', output: 'boom' })]);
    expect(detailed.defects).toEqual([]);
    expect(detailed.run).toEqual(['check-a']);
  });
});

describe('id conflicts (T-SH-57a to T-SH-57d)', () => {
  it('keeps the first of a duplicate id in the same list', () => {
    const r = report([run({ output: 'first' }), run({ output: 'second' })]);
    expect(r.passed).toHaveLength(1);
    expect(r.passed[0]?.output).toBe('first');
    expect(codes(r)).toEqual(['duplicate-id']);
  });

  it('keeps the worse result when an id is passed and failed, passed and not-run, standin and failed', () => {
    const a = report([run(), run({ outcome: 'failed', output: 'bad' })]);
    expect(a.failed).toHaveLength(1);
    expect(a.passed).toHaveLength(0);
    expect(codes(a)).toEqual(['conflicting-results']);
    const b = report([run()], [notRun({ id: 'check-a' })]);
    expect(b.passed).toHaveLength(0);
    expect(b.notRun).toHaveLength(1);
    expect(codes(b)).toEqual(['conflicting-results']);
    const c = report([run({ runner: 'bun-standin' }), run({ outcome: 'failed', output: 'bad' })]);
    expect(c.standin).toHaveLength(0);
    expect(c.failed).toHaveLength(1);
    const d = report([run({ runner: 'bun-standin' })], [notRun({ id: 'check-a' })]);
    expect(d.standin).toHaveLength(0);
    expect(d.notRun).toHaveLength(1);
    const e = report([run({ runner: 'bun-standin' }), run({ id: 'other' })]);
    expect(e.standin).toHaveLength(1);
    expect(e.passed).toHaveLength(1);
    const f = report([run({ outcome: 'failed', output: 'bad' })], [notRun({ id: 'check-a' })]);
    expect(f.failed).toHaveLength(1);
    expect(f.notRun).toHaveLength(0);
    const g = report([run(), run({ runner: 'bun-standin' })]);
    expect(g.passed).toHaveLength(0);
    expect(g.standin).toHaveLength(1);
  });
});

describe('every not-run record needs a resolving script (T-SH-58a to T-SH-58e)', () => {
  it('resolves a library script', () => {
    const r = report([], [notRun()]);
    expect(r.defects).toEqual([]);
    expect(r.manual.find((m) => m.script.id === 'MS-SH-3')?.usedBy).toEqual(['check-n']);
  });

  it('an unknown script id gives missing-manual-script and the record stays not-run', () => {
    const r = report([], [notRun({ manualScriptId: 'MS-NOPE-1' })]);
    expect(codes(r)).toEqual(['missing-manual-script']);
    expect(r.notRun).toHaveLength(1);
  });

  it('a disclosure never satisfies the rule, and nothing is created to satisfy it', () => {
    const r = report([], [notRun({ manualScriptId: '', disclosure: 'the map is not in this build' })]);
    expect(codes(r)).toEqual(['missing-manual-script']);
    expect(r.notRun[0]?.disclosure).toBe('the map is not in this build');
    expect(r.notRun[0]?.manualScriptId).toBe('');
  });

  it('an external reference resolves, an invalid script does not', () => {
    const ref: ManualScriptRef = { id: 'MS-VERIFY-INSTALL', title: 'Install once', path: 'docs/manual-tests/MS-VERIFY-INSTALL.md' };
    const withRef = buildTestReport({ runs: [], notRun: [notRun({ manualScriptId: 'MS-VERIFY-INSTALL' })], manualScripts: [ref] });
    expect(withRef.defects).toEqual([]);
    expect(withRef.manual).toHaveLength(1);
    const broken = { ...MANUAL_SCRIPTS[0], steps: [] };
    const invalid = buildTestReport({ runs: [], notRun: [notRun({ manualScriptId: 'MS-SH-1' })], manualScripts: [broken] });
    expect(codes(invalid)).toEqual(['invalid-manual-script', 'missing-manual-script']);
    const badRef = buildTestReport({ runs: [], notRun: [], manualScripts: [{ id: 'nope', title: 't', path: 'p' }, { id: 'MS-A', title: '', path: 'p' }, 5] });
    expect(badRef.defects.filter((d) => d.code === 'invalid-manual-script')).toHaveLength(3);
  });

  it('a duplicate library id keeps the first and reports duplicate-id', () => {
    const first = MANUAL_SCRIPTS[0];
    const r = buildTestReport({ runs: [], notRun: [notRun({ manualScriptId: 'MS-SH-1' })], manualScripts: [first, first] });
    expect(codes(r)).toEqual(['duplicate-id']);
    expect(r.manual).toHaveLength(1);
  });
});

describe('counts and lists (T-SH-59)', () => {
  it('hold for 500 random inputs', () => {
    const rng = createRng(2026);
    const runners = ['verify', 'vitest', 'bun-standin', 'node-script', 'scenario', 'browser-manual'];
    for (let n = 0; n < 500; n++) {
      const runs: unknown[] = [];
      const missing: unknown[] = [];
      const total = rng.nextInt(8);
      for (let i = 0; i < total; i++) {
        const pick = rng.nextInt(4);
        const id = 'r' + rng.nextInt(6);
        if (pick === 0) runs.push(run({ id, runner: runners[rng.nextInt(runners.length)], evidence: rng.nextInt(2) === 0 ? 'recorded' : 'attested', manualScriptId: 'MS-SH-1' }));
        else if (pick === 1) runs.push(run({ id, outcome: 'failed', output: rng.nextInt(2) === 0 ? '' : 'x' }));
        else if (pick === 2) missing.push(notRun({ id, manualScriptId: rng.nextInt(3) === 0 ? 'MS-NOPE' : 'MS-SH-4' }));
        else runs.push(rng.nextInt(2) === 0 ? null : { id: 5 });
      }
      const r = report(runs, missing);
      expect(r.counts.passed).toBe(r.passed.length);
      expect(r.counts.standin).toBe(r.standin.length);
      expect(r.counts.failed).toBe(r.failed.length);
      expect(r.counts.notRun).toBe(r.notRun.length);
      expect(r.counts.manual).toBe(r.manual.length);
      expect(r.counts.run).toBe(r.passed.length + r.standin.length + r.failed.length);
      expect(r.run).toEqual([...r.passed, ...r.standin, ...r.failed].map((x) => x.id));
      expect(r.verdict).toBe(r.defects.length === 0 ? 'complete' : 'incomplete');
    }
  });
});

describe('the verify adapter (T-SH-60b, T-SH-60c)', () => {
  const row = (over: Record<string, unknown>): unknown => ({
    id: 'node-engine', status: 'passed', gating: true, command: 'in-process:node-engine', exitCode: null,
    startedAt: '2026-12-04T20:00:00.000Z', durationMs: 4, findings: 0, blocker: null, manualScript: null, notes: [], excerpt: null, ...over,
  });
  const file = (rows: unknown[]): unknown => ({ schemaVersion: '1', generatedAt: '2026-12-04T20:00:01Z', sourceRevision: 'abc123', checks: rows });

  it('reads passed, failed and not-run rows with the facts of the row only', () => {
    const out = recordsFromVerifyReport(file([
      row({}), row({ id: 'lint', status: 'failed', exitCode: 1, excerpt: 'error: x' }),
      row({ id: 'install', status: 'not-run', blocker: { class: 'environment', detail: 'blocked' }, manualScript: 'MS-VERIFY-INSTALL' }),
    ]));
    expect(out.defects).toEqual([]);
    expect(out.runs.map((r) => [r.id, r.outcome, r.runner])).toEqual([['verify:node-engine', 'passed', 'verify'], ['verify:lint', 'failed', 'verify']]);
    expect(out.runs[0]?.output).toBe('exit in-process; findings 0; 4 ms');
    expect(out.runs[1]?.output).toBe('error: x');
    expect(out.notRun[0]).toMatchObject({ id: 'verify:install', blocker: 'environment', manualScriptId: 'MS-VERIFY-INSTALL' });
    expect(out.verifyGeneratedAt).toBe('2026-12-04T20:00:01Z');
    expect(out.verifySourceRevision).toBe('abc123');
  });

  it('reads rows with unusual fields and flags unreadable ones', () => {
    const out = recordsFromVerifyReport(file([
      row({ exitCode: 0, findings: null, durationMs: null, startedAt: null }),
      row({ id: undefined }), row({ status: 'maybe' }), row({ id: 'x', status: 'not-run', blocker: { class: 'weird', detail: '' } }), 3,
    ]));
    expect(out.runs).toHaveLength(1);
    expect(out.runs[0]?.output).toBe('exit 0; findings none; unknown ms');
    expect(out.defects.filter((d) => d.code === 'unreadable-row')).toHaveLength(2);
    expect(out.defects.length).toBeGreaterThan(0);
  });

  it('reports a schema it cannot read and never reads a rows key', () => {
    expect(recordsFromVerifyReport({ schemaVersion: '1', rows: [row({})] }).defects).toEqual([{ code: 'unreadable-schema', id: 'verify' }]);
    expect(recordsFromVerifyReport({ schemaVersion: '1' }).defects[0]?.code).toBe('unreadable-schema');
    expect(recordsFromVerifyReport({ schemaVersion: '1', checks: 'x' }).defects[0]?.code).toBe('unreadable-schema');
    expect(recordsFromVerifyReport({ schemaVersion: '1', checks: [] }).defects[0]?.code).toBe('unreadable-schema');
    expect(recordsFromVerifyReport({ schemaVersion: '2', checks: [row({})] })).toMatchObject({ runs: [], defects: [{ code: 'unknown-schema', id: 'verify' }] });
    expect(recordsFromVerifyReport(null).defects[0]?.code).toBe('unknown-schema');
  });

  it('gives each blocker class the script of the table (BR-SH-92)', () => {
    const rows = ['timeout', 'not-yet-delivered', 'prerequisite', 'environment'].map((cls) =>
      row({ id: cls, status: 'not-run', blocker: { class: cls, detail: 'd' }, manualScript: cls === 'environment' ? 'MS-VERIFY-INSTALL' : null }),
    );
    const out = recordsFromVerifyReport(file(rows));
    expect(out.notRun.map((r) => r.manualScriptId)).toEqual(['MS-SH-6', 'MS-SH-7', 'MS-SH-8', 'MS-VERIFY-INSTALL']);
    expect(out.notRun.find((r) => r.blocker === 'timeout')?.manualScriptId).not.toContain('INSTALL');
    expect(scriptForClass('no-run-record', '')).toBe('MS-SH-9');
    expect(scriptForClass('premise-not-met', '')).toBe('MS-SH-5');
    expect(scriptForClass('environment', 'MS-X')).toBe('MS-X');
    const noScript = recordsFromVerifyReport(file([row({ id: 'e', status: 'not-run', blocker: { class: 'environment', detail: 'd' } })]));
    expect(noScript.notRun[0]?.manualScriptId).toBe('');
  });

  it('every script id of the table resolves in MANUAL_SCRIPTS (T-SH-92)', () => {
    const ids = MANUAL_SCRIPTS.map((s) => s.id);
    for (const cls of ['timeout', 'not-yet-delivered', 'prerequisite', 'no-run-record', 'premise-not-met'] as const) {
      expect(ids).toContain(scriptForClass(cls, ''));
    }
  });
});

describe('scenario, matrix and determinism adapters (T-SH-61, T-SH-93)', () => {
  const scenario = (over: Record<string, unknown>): ScenarioResult => ({
    id: 'matrix-x', status: 'passed', findings: [], droppedFindings: 0, rounds: [{}, {}], totals: { steps: 1, combatTicks: 3600, events: 1 },
    digest: 42, ...over,
  }) as unknown as ScenarioResult;

  it('a passed result becomes a recorded pass whose output holds status, rounds, ticks, findings, digest', () => {
    const out = recordsFromScenario(scenario({}), FACTS);
    expect(out.notRun).toEqual([]);
    expect(out.runs[0]).toMatchObject({ runner: 'scenario', evidence: 'recorded', outcome: 'passed', exitCode: null, startedAt: FACTS.startedAt, durationMs: 1234 });
    expect(out.runs[0]?.output).toBe('status passed; rounds 2; combat ticks 3600; findings 0; digest 42');
    expect(buildTestReport({ runs: out.runs, notRun: [], manualScripts: MANUAL_SCRIPTS }).passed).toHaveLength(1);
    expect(recordsFromScenario(scenario({ status: 'failed' }), FACTS).runs[0]?.outcome).toBe('failed');
  });

  it('without run facts the record is demoted by the builder', () => {
    const out = recordsFromScenario(scenario({}), null);
    const r = buildTestReport({ runs: out.runs, notRun: [], manualScripts: MANUAL_SCRIPTS });
    expect(r.passed).toEqual([]);
    expect(r.notRun[0]).toMatchObject({ blocker: 'no-run-record', manualScriptId: 'MS-SH-9' });
  });

  it('an inconclusive result maps to the class and script of its premise', () => {
    const premise = recordsFromScenario(scenario({ status: 'inconclusive', findings: [{ code: 'no-engagement' }] }), FACTS);
    expect(premise.notRun[0]).toMatchObject({ blocker: 'premise-not-met', manualScriptId: 'MS-SH-5' });
    const missing = recordsFromScenario(scenario({ status: 'inconclusive', findings: [{ code: 'map-unavailable' }] }), FACTS);
    expect(missing.notRun[0]).toMatchObject({ blocker: 'not-yet-delivered', manualScriptId: 'MS-SH-7' });
  });

  it('matrix and determinism adapters follow the same rules', () => {
    const matrix = { status: 'passed', runs: [{ rounds: 2, combatTicks: 3600, findings: 0 }, { rounds: 1, combatTicks: 1200, findings: 1 }], findings: [], limitation: 'LIM', disclosures: [] } as unknown as MatrixResult;
    const m = recordsFromMatrix(matrix, FACTS);
    expect(m.runs[0]).toMatchObject({ id: 'bot-count-matrix' });
    expect(m.runs[0]?.output).toBe('status passed; runs 2; rounds 3; combat ticks 4800; findings 1; LIM');
    expect(recordsFromMatrix({ ...matrix, status: 'inconclusive' } as MatrixResult, FACTS).notRun).toHaveLength(1);
    const det = { status: 'passed', findings: [], digests: { a: 1, b: 1, c: 2 }, replay: { round1: 5, round2: 5 } } as unknown as DeterminismResult;
    expect(recordsFromDeterminism(det, FACTS).runs[0]?.output).toBe('status passed; digests 1, 1, 2; replay 5, 5; findings 0');
    expect(recordsFromDeterminism({ ...det, status: 'inconclusive', findings: [{ code: 'seed-insensitive', severity: 'premise', round: 0, tick: 0, detail: '' }] }, FACTS).notRun[0]?.blocker).toBe('premise-not-met');
  });
});

describe('the markdown (T-SH-62a, T-SH-62b, T-SH-63)', () => {
  it('has the six sections in order, none for an empty one, a runner on every line, class and script on every Not run line', () => {
    const r = report([run(), run({ id: 'standin', runner: 'bun-standin' }), run({ id: 'bad', outcome: 'failed', output: 'boom' })], [notRun()]);
    const text = renderTestReport(r);
    const headings = text.split('\n').filter((l) => l.startsWith('## '));
    expect(headings).toEqual(['## Run', '## Passed', '## Passed under a stand-in runner', '## Failed', '## Not run', '## Manual']);
    expect(text).toContain('[runner vitest, recorded]');
    expect(text).toContain('[runner bun\\-standin, recorded]'.replace('\\-', '-'));
    expect(text).toContain('[class environment, script MS\\-SH\\-3]'.replace(/\\-/g, '-'));
    const empty = renderTestReport(report([], [notRun()]));
    expect(empty.split('## Passed\n\n')[1]?.startsWith('none')).toBe(true);
    expect(text).toContain('Counts: run 3, passed 1 (attested 0)');
  });

  it('a stand-in pass is in standin and run, not in passed and not in counts.passed (T-SH-62b)', () => {
    const r = report([run({ runner: 'bun-standin' })]);
    expect(r.passed).toEqual([]);
    expect(r.standin).toHaveLength(1);
    expect(r.run).toEqual(['check-a']);
    expect(r.counts).toMatchObject({ passed: 0, standin: 1, run: 1 });
  });

  it('cuts, strips and escapes free text', () => {
    const r = report([run({ title: 'T'.repeat(10_000), output: 'a|b`c<d>e [f]\u0000\u202E' + 'x'.repeat(2000) })]);
    const rec = r.passed[0];
    expect(rec?.title).toHaveLength(HARNESS_CONFIG.TITLE_CAP);
    expect(rec?.output.length).toBeLessThanOrEqual(HARNESS_CONFIG.OUTPUT_CAP);
    expect(rec?.output).not.toContain('\u0000');
    const text = renderTestReport(r);
    expect(text).toContain('a\\|b\\`c\\<d\\>e \\[f\\]');
    expect(text.split('\n').every((l) => l.length < 1200)).toBe(true);
  });
});

describe('totality (T-SH-64, T-SH-66 to T-SH-70)', () => {
  it('returns a report for every hostile input', () => {
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    const huge = new Proxy([], { get: (t, k) => (k === 'length' ? 1e9 : Reflect.get(t, k)) });
    const getter = { get runs(): unknown { throw new Error('getter'); } };
    const hostile = [undefined, null, 5, 'x', [], getter, revoked.proxy, { runs: revoked.proxy }, { runs: huge }, { runs: [5, null, undefined, { id: 1 }] }, { notRun: huge }, { manualScripts: huge }, { options: getter }];
    for (const input of hostile) {
      const r = buildTestReport(input);
      expect(r.schemaVersion).toBe('1');
      expect(r.verdict).toBe('incomplete');
    }
    expect(buildTestReport({ runs: huge, notRun: [], manualScripts: [] }).verdict).toBe('incomplete');
    expect(buildTestReport({ runs: new Array(501).fill(run()), notRun: [], manualScripts: [] }).defects.map((d) => d.code)).toContain('list-truncated');
  });

  it('is a pure function of its input (the no-clock scan is in unit-boundary.test.ts)', () => {
    const input = { runs: [run()], notRun: [notRun()], manualScripts: MANUAL_SCRIPTS, options: { generatedAt: '2026-12-04T20:00:00Z' } };
    const a = buildTestReport(input);
    expect(buildTestReport(input)).toEqual(a);
    expect(renderTestReport(a)).toBe(renderTestReport(buildTestReport(input)));
    expect(a.generatedAt).toBe('2026-12-04T20:00:00Z');
    expect(buildTestReport({ runs: [run()], notRun: [], manualScripts: [] }).generatedAt).toBe('not stated');
  });

  it('an empty input is empty-report and incomplete; only resolving not-run records are complete', () => {
    const empty = buildTestReport({ runs: [], notRun: [], manualScripts: [] });
    expect(codes(empty)).toEqual(['empty-report']);
    expect(empty.verdict).toBe('incomplete');
    const complete = report([], [notRun()]);
    expect(complete.verdict).toBe('complete');
    expect(report([run()], [notRun({ manualScriptId: 'MS-X' })]).verdict).toBe('incomplete');
  });

  it('keeps the defect vocabulary closed at 14 codes and produces each at least once', () => {
    expect(REPORT_DEFECT_CODES).toHaveLength(14);
    const seen = new Set<ReportDefectCode>();
    const collect = (r: ReturnType<typeof buildTestReport>): void => r.defects.forEach((d) => seen.add(d.code));
    collect(report([run({ command: '' })]));
    collect(report([run({ outcome: 'failed', command: '', output: '' })]));
    collect(report([run(), run()]));
    collect(report([run(), run({ outcome: 'failed', output: 'x' })]));
    collect(report([], [notRun({ manualScriptId: 'MS-X' })]));
    collect(buildTestReport({ runs: [], notRun: [], manualScripts: [5] }));
    collect(report([5]));
    collect(buildTestReport({ runs: [], notRun: [], manualScripts: [], options: { verifyReport: 'missing', defects: [{ code: 'unreadable-row', id: 'verify' }, { code: 'unknown-schema', id: 'verify' }, { code: 'unreadable-schema', id: 'verify' }, { code: 'verify-stale', id: 'verify' }, { code: 'bogus', id: 'x' }] } }));
    collect(buildTestReport({ runs: new Array(501).fill(null), notRun: [], manualScripts: [] }));
    expect([...seen].sort()).toEqual([...REPORT_DEFECT_CODES].sort());
    const extra = buildTestReport({ runs: [], notRun: [], manualScripts: [], options: { defects: [{ code: 'bogus', id: 'x' }] } });
    expect(extra.defects.map((d) => d.code)).toEqual(['empty-report']);
  });

  it('the environment header has closed keys and cuts long values (T-SH-69)', () => {
    const r = buildTestReport({ runs: [run()], notRun: [], manualScripts: [], options: { environment: { registry: 'no', awsCredentials: 'maybe', gpu: 'yes', verifySourceRevision: 'r'.repeat(200), invented: 'x' } } });
    expect(r.environment).toEqual({ registry: 'no', awsCredentials: 'not stated', browser: 'not stated', gpu: 'yes', verifyGeneratedAt: 'not stated', verifySourceRevision: 'r'.repeat(HARNESS_CONFIG.ID_MAX), verifyFreshness: 'not stated' });
    expect(Object.keys(r.environment)).toHaveLength(7);
    const fresh = buildTestReport({ runs: [run()], notRun: [], manualScripts: [], options: { environment: { verifyFreshness: 'stale' } } });
    expect(fresh.environment.verifyFreshness).toBe('stale');
    expect(renderTestReport(fresh)).toContain('verify freshness stale');
  });

  it('keeps disclosures as extra text and cuts them', () => {
    const r = buildTestReport({ runs: [run()], notRun: [], manualScripts: [], options: { disclosures: ['map-fallback', 5, 'x'.repeat(1000)] } });
    expect(r.disclosures[0]).toBe('map-fallback');
    expect(r.disclosures).toHaveLength(2);
    expect(r.disclosures[1]).toHaveLength(HARNESS_CONFIG.TEXT_CAP);
  });
});

describe('performance records (T-SH-71 to T-SH-75)', () => {
  const row = (over: Record<string, unknown> = {}): unknown => ({
    status: 'measured', notRunReason: null, machine: 'Test box', preset: 'high', bots: 5, frames: 3700, durationS: 60, avgFps: 61.5, p95FrameMs: 18, ignoredSamples: 0, ...over,
  });
  const att = (over: Record<string, unknown> = {}): unknown => ({ source: 'operator-entered', resolution: { width: 1920, height: 1080 }, realGpu: true, ...over });

  it('a measured row that meets every premise and the target is an attested pass naming its script', () => {
    const out = recordFromPerfRow(row(), att(), 'perf-60fps-5-bots');
    expect(out.notRun).toEqual([]);
    expect(out.runs[0]).toMatchObject({ id: 'perf-60fps-5-bots', outcome: 'passed', runner: 'browser-manual', evidence: 'attested', manualScriptId: 'MS-SH-1' });
    expect(out.runs[0]?.output).toBe('machine Test box; preset high; bots 5; resolution 1920x1080; duration 60 s; frames 3700; average FPS 61.5; p95 18 ms');
    expect(buildTestReport({ runs: out.runs, notRun: [], manualScripts: MANUAL_SCRIPTS }).passed).toHaveLength(1);
  });

  it('missing the target is a failed record with the same output', () => {
    const out = recordFromPerfRow(row({ avgFps: 59.9 }), att(), 'perf-60fps-5-bots');
    expect(out.runs[0]?.outcome).toBe('failed');
    const low = recordFromPerfRow(row({ bots: 20, preset: 'low', avgFps: 30 }), att({ resolution: null }), 'perf-30fps-20-bots-low');
    expect(low.runs[0]).toMatchObject({ outcome: 'passed', manualScriptId: 'MS-SH-2' });
  });

  const premises: [string, unknown, unknown, string][] = [
    ['bots', row({ bots: 6 }), att(), 'the bot count is not 5'],
    ['preset', row({ preset: 'low' }), att(), 'the preset is not offered'],
    ['duration 59.4', row({ durationS: 59.4 }), att(), 'the run is shorter than 60 s'],
    ['gpu', row(), att({ realGpu: false }), 'no real GPU was attested'],
    ['gpu as a string', row(), att({ realGpu: 'yes' }), 'no real GPU was attested'],
    ['resolution', row(), att({ resolution: { width: 1280, height: 720 } }), 'the resolution is not 1920 by 1080'],
    ['missing resolution', row(), att({ resolution: null }), 'the resolution is not 1920 by 1080'],
  ];
  for (const [name, r, a, detail] of premises) {
    it('a measured row with ' + name + ' that fails its premise is not run, never a pass', () => {
      const out = recordFromPerfRow(r, a, 'perf-60fps-5-bots');
      expect(out.runs).toEqual([]);
      expect(out.notRun[0]).toMatchObject({ blocker: 'premise-not-met', manualScriptId: 'MS-SH-1', detail });
    });
  }

  it('accepts a duration of 59.5 s and rejects NaN fields (T-SH-75)', () => {
    expect(recordFromPerfRow(row({ durationS: 59.5 }), att(), 'perf-60fps-5-bots').runs).toHaveLength(1);
    for (const bad of [{ avgFps: Number.NaN }, { durationS: Number.NaN }, { avgFps: '61' }, { status: 'weird' }]) {
      const out = recordFromPerfRow(row(bad), att(), 'perf-60fps-5-bots');
      expect(out.notRun[0]).toMatchObject({ blocker: 'premise-not-met', detail: 'row-unreadable' });
    }
    expect(recordFromPerfRow(null, null, 'perf-30fps-20-bots-low').notRun[0]).toMatchObject({ detail: 'row-unreadable', manualScriptId: 'MS-SH-2' });
  });

  it('a not-run row becomes an environment record with the reason (T-SH-72)', () => {
    for (const reason of ['no-frames', 'machine-unnamed', 'preset-invalid', 'bots-invalid']) {
      const out = recordFromPerfRow(row({ status: 'not-run', notRunReason: reason }), att(), 'perf-30fps-20-bots-low');
      expect(out.notRun[0]).toMatchObject({ blocker: 'environment', manualScriptId: 'MS-SH-2', detail: 'the row is not run: ' + reason });
    }
    expect(recordFromPerfRow({ status: 'not-run' }, att(), 'perf-60fps-5-bots').notRun[0]?.detail).toBe('the row is not run: no reason');
  });
});

describe('standing records (T-SH-94)', () => {
  it('lists the four browser-only checks with their scripts', () => {
    const list = standingNotRun();
    expect(list.map((r) => [r.id, r.manualScriptId, r.blocker])).toEqual([
      ['perf-60fps-5-bots', 'MS-SH-1', 'environment'],
      ['perf-30fps-20-bots-low', 'MS-SH-2', 'environment'],
      ['browser-console', 'MS-SH-3', 'environment'],
      ['browser-bot-count', 'MS-SH-4', 'environment'],
    ]);
    expect(buildTestReport({ runs: [], notRun: list, manualScripts: MANUAL_SCRIPTS }).verdict).toBe('complete');
  });

  it('the builder keeps the worse result when a record and a standing record share an id (the entry adds standing records only for missing ids)', () => {
    const real = recordFromPerfRow({ status: 'measured', bots: 5, preset: 'high', durationS: 60, avgFps: 70, machine: 'm', frames: 1, p95FrameMs: 1 }, { realGpu: true, resolution: { width: 1920, height: 1080 } }, 'perf-60fps-5-bots');
    const r = buildTestReport({ runs: real.runs, notRun: standingNotRun(), manualScripts: MANUAL_SCRIPTS });
    expect(r.passed).toHaveLength(0);
    expect(r.notRun.map((x) => x.id)).toContain('perf-60fps-5-bots');
    expect(codes(r)).toEqual(['conflicting-results']);
  });
});
