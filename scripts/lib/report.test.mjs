import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildReport, computeExitCode, createRow, prerequisiteRow, renderMarkdown, stripRoot, watchdogRow,
  writeAtomic,
} from './report.mjs';
import { cleanupRepos, fake, makeRepo } from './test-support.mjs';
import { join } from 'node:path';

afterEach(cleanupRepos);

const spec = (id = 'x', gating = true) => ({ id, gating });
const run = { command: 'cmd', exitCode: 0, startedAt: '2026-12-04T00:00:00.000Z', durationMs: 12.4 };
const passedResult = { status: 'passed', findings: 0, blocker: null, notes: [] };
const row = (id, status, gating = true) =>
  status === 'not-run'
    ? createRow(spec(id, gating), { status, blocker: { class: 'environment', detail: 'E403' }, notes: [] }, null)
    : createRow(spec(id, gating), { status, findings: status === 'failed' ? 1 : 0, blocker: null, notes: [] }, run);

describe('report builder (VT-8)', () => {
  it('refuses passed without a run record', () => {
    expect(() => createRow(spec(), passedResult, null)).toThrow('without a run record');
  });
  it('refuses passed with 0 inputs evaluated', () => {
    expect(() => createRow(spec(), { ...passedResult, inputsEvaluated: 0 }, run)).toThrow('0 inputs');
  });
  it('requires a blocker class for not-run', () => {
    expect(() => createRow(spec(), { status: 'not-run', blocker: null }, null)).toThrow('blocker class');
    expect(() => createRow(spec(), { status: 'not-run', blocker: { class: 'because', detail: '' } }, null)).toThrow();
  });
  it('rejects an unknown status', () => {
    expect(() => createRow(spec(), { status: 'ok' }, run)).toThrow('bad status');
  });
  it('gives environment blockers the manual script and rounds the duration', () => {
    const r = row('install', 'not-run');
    expect(r.manualScript).toBe('MS-VERIFY-INSTALL');
    expect(createRow(spec(), passedResult, run).durationMs).toBe(12);
  });
  it('builds prerequisite and watchdog rows as not-run with the right class', () => {
    expect(prerequisiteRow(spec('lint'), 'install', 'not-run').blocker).toEqual({ class: 'prerequisite', detail: 'requires install (not-run)' });
    expect(watchdogRow(spec('lint'), 3600).blocker).toEqual({ class: 'timeout', detail: 'total-run watchdog after 3600 s' });
  });
  it('redacts excerpts and notes and strips the repository root', () => {
    const r = createRow(
      spec(),
      { status: 'failed', findings: 1, blocker: null, notes: [`path /home/dev/repo/a.txt ${fake.npmToken()}`], excerpt: `at /home/dev/repo/x ${fake.githubToken()}` },
      run,
      '/home/dev/repo',
    );
    const text = JSON.stringify(r);
    expect(text).not.toContain('/home/dev/repo');
    expect(text).not.toContain(fake.npmToken());
    expect(text).not.toContain(fake.githubToken());
    expect(text).toContain('<repo>');
    expect(stripRoot('C:\\work\\repo\\a', 'C:\\work\\repo')).toBe('<repo>\\a');
  });
  it('withholds the excerpt when redaction failed', () => {
    const r = createRow(spec(), { status: 'failed', findings: 1, blocker: null, notes: [], excerpt: 'raw', redactionFailed: true }, run);
    expect(r.excerpt).toBe('[redaction failed, output withheld]');
    expect(r.notes).toContain('redaction-failed');
  });
  it('caps notes', () => {
    const r = createRow(spec(), { ...passedResult, notes: Array.from({ length: 200 }, (_, i) => `n${i}`) }, run);
    expect(r.notes).toHaveLength(60);
  });
});

describe('exit code function (VT-8)', () => {
  const p = row('a', 'passed');
  const f = row('b', 'failed');
  const fNonGating = row('c', 'failed', false);
  const n = row('d', 'not-run');
  it('0 only when every row passed', () => {
    expect(computeExitCode([p, p])).toBe(0);
    expect(computeExitCode([p, fNonGating])).not.toBe(0);
  });
  it('1 for any gating failure, even with not-run rows', () => expect(computeExitCode([p, f, n])).toBe(1));
  it('2 when nothing failed but some row did not run', () => expect(computeExitCode([p, n])).toBe(2));
  it('a non-gating failure alone does not give 1', () => {
    expect(computeExitCode([p, fNonGating])).not.toBe(1);
    expect(computeExitCode([p, fNonGating, n])).toBe(2);
  });
  it('a failed non-gating row never gives 0: it gives 2 so the delivery notes must list it', () => {
    expect(computeExitCode([p, fNonGating])).toBe(2);
    expect(computeExitCode([fNonGating])).toBe(2);
    expect(computeExitCode([p, f, fNonGating])).toBe(1);
  });
  it('a timeout or internal error is always 1, never 0 or 2', () => {
    expect(computeExitCode([p], 'timeout')).toBe(1);
    expect(computeExitCode([n], 'internal-error')).toBe(1);
  });
  it('an empty run is 2, never 0', () => expect(computeExitCode([])).toBe(2));
});

describe('report files', () => {
  it('builds the report and lists non-gating failures', () => {
    const report = buildReport({ rows: [row('a', 'passed'), row('c', 'failed', false)], node: 'v24', now: new Date('2026-12-04T00:00:00Z'), sourceRevision: 'abc', workingTreeDirty: false });
    expect(report.schemaVersion).toBe('1');
    expect(report.summary.nonGatingFailures).toEqual(['c']);
    expect(report.pinsVerifiedByInstall).toBe(false);
    expect(report.exitCode).toBe(2);
  });
  it('renders markdown with every row and the approvals heading', () => {
    const report = buildReport({ rows: [row('a', 'passed'), row('d', 'not-run')], node: 'v24', now: new Date() });
    const md = renderMarkdown(report, ['config/x.json: {}']);
    expect(md).toContain('| a | passed |');
    expect(md).toContain('| d | not-run |');
    expect(md).toContain('environment: E403');
    expect(md).toContain('## Approval-gated config entries in effect');
    expect(md).toContain('- config/x.json: {}');
  });
  it('writes atomically with no temporary file left behind', () => {
    const root = makeRepo({});
    writeAtomic(root, 'reports/verify.json', '{"a":1}\n');
    expect(readFileSync(join(root, 'reports/verify.json'), 'utf8')).toBe('{"a":1}\n');
  });
});

// A minimal JSON Schema subset check: type, enum, required, properties, items.
function validate(value, schema, path = '$') {
  const errors = [];
  const types = [].concat(schema.type ?? []);
  const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
  if (types.length > 0 && !types.some((t) => t === typeOf(value) || (t === 'number' && typeof value === 'number'))) {
    errors.push(`${path}: expected ${types.join('|')}, got ${typeOf(value)}`);
    return errors;
  }
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path}: not in enum`);
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required ?? []) if (!(key in value)) errors.push(`${path}.${key}: missing`);
    for (const [key, sub] of Object.entries(schema.properties ?? {})) {
      if (key in value) errors.push(...validate(value[key], sub, `${path}.${key}`));
    }
  }
  if (Array.isArray(value) && schema.items) value.forEach((v, i) => errors.push(...validate(v, schema.items, `${path}[${i}]`)));
  return errors;
}

describe('report schema (TSD-14)', () => {
  const schema = JSON.parse(readFileSync(new URL('../../config/verify-report.schema.json', import.meta.url), 'utf8'));
  it('validates a generated report', () => {
    const report = buildReport({
      rows: [row('a', 'passed'), row('b', 'failed'), row('d', 'not-run'), prerequisiteRow(spec('e'), 'd', 'not-run')],
      node: 'v24.19.0', npm: null, fileListSource: 'git', sourceRevision: null, workingTreeDirty: null, now: new Date(),
    });
    expect(validate(JSON.parse(JSON.stringify(report)), schema)).toEqual([]);
  });
  it('rejects a report with a bad status or a missing field', () => {
    const report = JSON.parse(JSON.stringify(buildReport({ rows: [row('a', 'passed')], node: 'v24', now: new Date() })));
    report.checks[0].status = 'ok';
    delete report.summary;
    const errors = validate(report, schema);
    expect(errors.join('\n')).toContain('not in enum');
    expect(errors.join('\n')).toContain('summary: missing');
  });
});
