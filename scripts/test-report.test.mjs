// Tests of scripts/test-report-lib.mjs (BR-SH-60, BR-SH-80, BR-SH-88, BR-SH-89, BR-SH-94;
// T-SH-05b, T-SH-60a, T-SH-88a, T-SH-88b, T-SH-89, T-SH-91; gates GT-SH-8 to GT-SH-11). This is
// the only test that imports the real scripts/lib/report.mjs writer: the verify fixture comes
// from it, not from design prose. The real resolve hook runs only in a child process.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { layerRanks } from './lib/config.mjs';
import { createRow, buildReport } from './lib/report.mjs';
import {
  FACT_KEYS,
  LIMITS,
  classifyFreshness,
  ensureRealDir,
  exitCodeFor,
  featureGate,
  parseArgs,
  publish,
  readBounded,
  removeStale,
  run,
  scopedResolve,
  selectRunMode,
} from './test-report-lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const loadHarness = () => import('../web/src/scenario-harness/index.ts');
const HEAD = 'a'.repeat(40);
const made = [];

function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sz-report-'));
  made.push(dir);
  return dir;
}

afterEach(() => {
  while (made.length > 0) fs.rmSync(made.pop(), { recursive: true, force: true });
});

function io() {
  const lines = [];
  const errors = [];
  return { lines, errors, out: { log: (t) => lines.push(t), err: (t) => errors.push(t) } };
}

function clock(iso = '2026-12-04T20:00:00.000Z') {
  let n = 0;
  return { isoNow: () => iso, perfNow: () => (n += 5) };
}

/** The verify report of the baseline, written by the real createRow and buildReport. */
function verifyFixture(over = {}) {
  const spec = (id) => ({ id, gating: true });
  const run1 = { command: 'in-process:x', exitCode: null, startedAt: '2026-12-04T19:00:00.000Z', durationMs: 7 };
  const rows = [];
  for (let i = 0; i < 10; i++) rows.push(createRow(spec('pass-' + i), { status: 'passed', findings: 0, inputsEvaluated: 3 }, run1));
  const classes = ['environment', 'timeout', 'not-yet-delivered', 'prerequisite'];
  for (let i = 0; i < 13; i++) {
    rows.push(createRow(spec(i === 0 ? 'install' : 'blocked-' + i), { status: 'not-run', blocker: { class: classes[i % 4], detail: 'blocked ' + i } }, null));
  }
  return buildReport({
    rows, node: 'v24.19.0', now: new Date('2026-12-04T19:00:01.000Z'), sourceRevision: HEAD, workingTreeDirty: false, ...over,
  });
}

function root() {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'reports'));
  return dir;
}

function deps(dir, extra = {}) {
  const c = io();
  return { c, d: { root: dir, mode: 'V', loadHarness, out: c.out, clock: clock(), git: { head: HEAD, dirty: false }, pid: 4242, ...extra } };
}

describe('parseArgs (O1)', () => {
  it('reads every flag and fact', () => {
    expect(parseArgs([])).toEqual({ ok: true, list: false, noScenarios: false, writeDocs: false, perf: null, facts: {} });
    expect(parseArgs(['--list', '--no-scenarios', '--write-docs', '--perf', 'p.json', '--fact', 'gpu=yes', '--fact', 'browser=no'])).toEqual({
      ok: true, list: true, noScenarios: true, writeDocs: true, perf: 'p.json', facts: { gpu: 'yes', browser: 'no' },
    });
    expect(FACT_KEYS).toEqual(['awsCredentials', 'browser', 'gpu']);
  });

  it('treats everything else as a parse error', () => {
    for (const bad of [['--nope'], ['--perf'], ['--perf', '--list'], ['--fact'], ['--fact', 'gpu'], ['--fact', 'gpu=maybe'], ['--fact', 'registry=yes'], 'x', null]) {
      expect(parseArgs(bad)).toEqual({ ok: false });
    }
  });
});

describe('pure decisions (GT-SH-10, T-SH-88b)', () => {
  it('the feature gate asserts both branches on every Node', () => {
    expect(featureGate({ typescript: 'strip', registerHooks: () => {} })).toEqual({ ok: true, reason: '' });
    expect(featureGate({ typescript: false, registerHooks: () => {} }).ok).toBe(false);
    expect(featureGate({ typescript: 'strip', registerHooks: undefined }).ok).toBe(false);
    expect(featureGate({ typescript: 'strip', registerHooks: undefined }).reason).toContain('registerHooks');
    const here = featureGate({ typescript: process.features.typescript, registerHooks: undefined });
    expect(here.ok).toBe(false);
  });

  it('selects the real branch only for a variable equal to a 40-character revision', () => {
    expect(selectRunMode(HEAD, HEAD)).toBe('real');
    for (const [v, h] of [[undefined, HEAD], ['1', HEAD], [HEAD, 'b'.repeat(40)], ['short', 'short'], [HEAD, null], [HEAD, 'A'.repeat(40)], [5, HEAD]]) {
      expect(selectRunMode(v, h)).toBe('dry');
    }
  });

  it('classifies freshness from the report and the tree', () => {
    const base = { reportRevision: HEAD, reportDirty: false, headRevision: HEAD, headDirty: false };
    expect(classifyFreshness(base)).toBe('fresh');
    expect(classifyFreshness({ ...base, headRevision: 'b'.repeat(40) })).toBe('stale');
    expect(classifyFreshness({ ...base, headDirty: true })).toBe('stale');
    expect(classifyFreshness({ ...base, reportDirty: true })).toBe('stale');
    expect(classifyFreshness({ ...base, reportRevision: 'abc' })).toBe('unknown');
    expect(classifyFreshness({ ...base, headRevision: null })).toBe('unknown');
    expect(classifyFreshness({ ...base, reportDirty: null })).toBe('unknown');
    expect(classifyFreshness({ ...base, headDirty: null })).toBe('unknown');
  });

  it('maps a report to the exit code of SEC-SHN-20', () => {
    const ok = { failed: [], defects: [], notRun: [] };
    expect(exitCodeFor(ok)).toBe(0);
    expect(exitCodeFor({ ...ok, notRun: [1] })).toBe(2);
    expect(exitCodeFor({ ...ok, failed: [1], notRun: [1] })).toBe(1);
    expect(exitCodeFor({ ...ok, defects: [1] })).toBe(1);
  });
});

describe('the file system gates (GT-SH-8, GT-SH-9)', () => {
  it('ensureRealDir accepts a directory or nothing, and rejects a file or a link', () => {
    const dir = tmp();
    expect(ensureRealDir(fs, path.join(dir, 'none'))).toBe('absent');
    fs.mkdirSync(path.join(dir, 'real'));
    expect(ensureRealDir(fs, path.join(dir, 'real'))).toBe('ok');
    fs.writeFileSync(path.join(dir, 'file'), 'x');
    expect(ensureRealDir(fs, path.join(dir, 'file'))).toBe('unsafe');
    fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'link'));
    expect(ensureRealDir(fs, path.join(dir, 'link'))).toBe('unsafe');
    const broken = { lstatSync: () => { throw Object.assign(new Error('x'), { code: 'EACCES' }); } };
    expect(ensureRealDir(broken, dir)).toBe('unsafe');
  });

  it('removeStale unlinks a file and a link without following it', () => {
    const dir = tmp();
    const target = path.join(dir, 'target.txt');
    fs.writeFileSync(target, 'keep');
    fs.symlinkSync(target, path.join(dir, 'a'));
    fs.writeFileSync(path.join(dir, 'b'), 'x');
    removeStale(fs, path.join(dir, 'a'));
    removeStale(fs, path.join(dir, 'b'));
    removeStale(fs, path.join(dir, 'missing'));
    expect(fs.readFileSync(target, 'utf8')).toBe('keep');
    expect(fs.readdirSync(dir)).toEqual(['target.txt']);
    const stuck = { lstatSync: () => ({}), unlinkSync: () => { throw new Error('busy'); } };
    expect(() => removeStale(stuck, 'x')).not.toThrow();
  });

  it('readBounded refuses a missing file, a link, a large file and bad JSON, and never returns content on failure', () => {
    const dir = tmp();
    const file = path.join(dir, 'v.json');
    expect(readBounded(fs, file, 100)).toEqual({ ok: false, reason: 'missing' });
    fs.writeFileSync(file, '{"a":1}');
    expect(readBounded(fs, file, 100)).toEqual({ ok: true, value: { a: 1 } });
    expect(readBounded(fs, file, 100, false)).toEqual({ ok: true, value: '{"a":1}' });
    expect(readBounded(fs, file, 3)).toEqual({ ok: false, reason: 'too-large' });
    fs.writeFileSync(path.join(dir, 'bad.json'), '{secret');
    expect(readBounded(fs, path.join(dir, 'bad.json'), 100)).toEqual({ ok: false, reason: 'unparsable' });
    fs.symlinkSync(file, path.join(dir, 'link.json'));
    expect(readBounded(fs, path.join(dir, 'link.json'), 100)).toEqual({ ok: false, reason: 'not-a-file' });
    expect(readBounded(fs, dir, 100)).toEqual({ ok: false, reason: 'not-a-file' });
    const odd = { lstatSync: () => ({ isFile: () => true, isSymbolicLink: () => false, size: 1 }), readFileSync: () => { throw new Error('io'); } };
    expect(readBounded(odd, 'x', 10)).toEqual({ ok: false, reason: 'unreadable' });
    const lying = { lstatSync: () => ({ isFile: () => true, isSymbolicLink: () => false, size: 1 }), readFileSync: () => 'x'.repeat(50) };
    expect(readBounded(lying, 'x', 10)).toEqual({ ok: false, reason: 'too-large' });
    const denied = { lstatSync: () => { throw Object.assign(new Error('x'), { code: 'EACCES' }); } };
    expect(readBounded(denied, 'x', 10)).toEqual({ ok: false, reason: 'unreadable' });
    expect(LIMITS.verify).toBe(8 * 1024 * 1024);
  });

  it('publish leaves a fresh pair, or neither after any single injected failure', () => {
    const files = [{ name: 'one.md', content: '1' }, { name: 'two.json', content: '2' }];
    const dir = tmp();
    expect(publish(fs, dir, files, 7)).toBe(true);
    expect(fs.readdirSync(dir).sort()).toEqual(['one.md', 'two.json']);
    for (const failAt of ['write-1', 'write-2', 'rename-1', 'rename-2']) {
      const target = tmp();
      let writes = 0;
      let renames = 0;
      const flaky = {
        ...fs,
        writeFileSync: (...a) => { writes += 1; if (failAt === 'write-' + writes) throw new Error('inject'); return fs.writeFileSync(...a); },
        renameSync: (...a) => { renames += 1; if (failAt === 'rename-' + renames) throw new Error('inject'); return fs.renameSync(...a); },
      };
      expect(publish(flaky, target, files, 7)).toBe(false);
      expect(fs.readdirSync(target)).toEqual([]);
    }
  });

  it('a second publish with the same temporary name fails instead of overwriting (wx)', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'one.md.tmp-7-0'), 'squatter');
    expect(publish(fs, dir, [{ name: 'one.md', content: '1' }], 7)).toBe(false);
    expect(fs.readFileSync(path.join(dir, 'one.md.tmp-7-0'), 'utf8')).toBe('squatter');
  });
});

describe('scopedResolve (GT-SH-11)', () => {
  it('maps an extensionless relative specifier to .ts or /index.ts inside web/src only', () => {
    const dir = tmp();
    const src = path.join(dir, 'web', 'src');
    fs.mkdirSync(path.join(src, 'unit'), { recursive: true });
    fs.mkdirSync(path.join(src, 'other'), { recursive: true });
    fs.writeFileSync(path.join(src, 'unit', 'a.ts'), '');
    fs.writeFileSync(path.join(src, 'other', 'index.ts'), '');
    fs.writeFileSync(path.join(src, 'unit', 'b.dom.ts'), '');
    const hook = scopedResolve(dir);
    const parent = pathToFileURL(path.join(src, 'unit', 'main.ts')).href;
    const next = (spec) => ({ passed: spec });
    expect(hook('./a', { parentURL: parent }, next).url).toBe(pathToFileURL(path.join(src, 'unit', 'a.ts')).href);
    expect(hook('./a', { parentURL: parent }, next).shortCircuit).toBe(true);
    expect(hook('../other/index', { parentURL: parent }, next).url).toBe(pathToFileURL(path.join(src, 'other', 'index.ts')).href);
    expect(hook('../other', { parentURL: parent }, next).url).toBe(pathToFileURL(path.join(src, 'other', 'index.ts')).href);
    expect(hook('./b.dom', { parentURL: parent }, next).url).toBe(pathToFileURL(path.join(src, 'unit', 'b.dom.ts')).href);
    expect(hook('./a.ts', { parentURL: parent }, next)).toEqual({ passed: './a.ts' });
    expect(hook('./missing', { parentURL: parent }, next)).toEqual({ passed: './missing' });
    expect(hook('node:fs', { parentURL: parent }, next)).toEqual({ passed: 'node:fs' });
    expect(hook('./a', {}, next)).toEqual({ passed: './a' });
    expect(hook('./a', { parentURL: 'data:text/javascript,1' }, next)).toEqual({ passed: './a' });
    const outside = pathToFileURL(path.join(dir, 'elsewhere', 'main.ts')).href;
    expect(hook('./a', { parentURL: outside }, next)).toEqual({ passed: './a' });
    expect(hook(5, { parentURL: parent }, next)).toEqual({ passed: 5 });
    expect(hook('./a', { parentURL: 'file://%zz' }, next)).toEqual({ passed: './a' });
  });

  it('does not follow a link that leaves web/src', () => {
    const dir = tmp();
    const src = path.join(dir, 'web', 'src', 'unit');
    fs.mkdirSync(src, { recursive: true });
    const outside = path.join(dir, 'outside.ts');
    fs.writeFileSync(outside, '');
    fs.symlinkSync(outside, path.join(src, 'leak.ts'));
    const hook = scopedResolve(dir);
    const parent = pathToFileURL(path.join(src, 'main.ts')).href;
    expect(hook('./leak', { parentURL: parent }, (s) => ({ passed: s }))).toEqual({ passed: './leak' });
  });
});

describe('verify fixture from the real writer (T-SH-60a)', () => {
  it('has the keys the adapter reads', () => {
    const report = verifyFixture();
    expect(Object.keys(report)).toEqual(expect.arrayContaining(['schemaVersion', 'checks', 'summary', 'sourceRevision', 'generatedAt']));
    expect(report.checks).toHaveLength(23);
    expect(report.summary).toMatchObject({ passed: 10, notRun: 13 });
  });

  it('gives 23 records, the right classes and scripts and no defect', async () => {
    const harness = await loadHarness();
    const out = harness.recordsFromVerifyReport(verifyFixture());
    expect(out.defects).toEqual([]);
    expect(out.runs).toHaveLength(10);
    expect(out.notRun).toHaveLength(13);
    expect(new Set(out.notRun.map((r) => r.blocker))).toEqual(new Set(['environment', 'timeout', 'not-yet-delivered', 'prerequisite']));
    const byClass = (c) => out.notRun.filter((r) => r.blocker === c).map((r) => r.manualScriptId);
    expect(new Set(byClass('environment'))).toEqual(new Set(['MS-VERIFY-INSTALL']));
    expect(new Set(byClass('timeout'))).toEqual(new Set(['MS-SH-6']));
    expect(new Set(byClass('not-yet-delivered'))).toEqual(new Set(['MS-SH-7']));
    expect(new Set(byClass('prerequisite'))).toEqual(new Set(['MS-SH-8']));
    for (const record of out.notRun) if (record.blocker !== 'environment') expect(record.manualScriptId).not.toContain('INSTALL');
    expect(out.verifySourceRevision).toBe(HEAD);
    const report = harness.buildTestReport({ runs: out.runs, notRun: out.notRun, manualScripts: harness.MANUAL_SCRIPTS });
    // The four environment rows name MS-VERIFY-INSTALL, which resolves only as an external reference.
    expect(report.defects.map((d) => d.code)).toEqual(['missing-manual-script', 'missing-manual-script', 'missing-manual-script', 'missing-manual-script']);
    for (const d of report.defects) expect(d.id).toMatch(/^verify:/);
    const resolved = harness.buildTestReport({ runs: out.runs, notRun: out.notRun, manualScripts: [...harness.MANUAL_SCRIPTS, { id: 'MS-VERIFY-INSTALL', title: 'Install', path: 'docs/manual-tests/MS-VERIFY-INSTALL.md' }] });
    expect(resolved.defects).toEqual([]);
    expect(resolved.verdict).toBe('complete');
  });
});

describe('the entry run, order O1 to O12 (T-SH-88a, T-SH-89)', () => {
  it('--list prints the 22 names, reads and writes nothing, and ignores unsafe directories', async () => {
    const dir = tmp();
    fs.symlinkSync(dir, path.join(dir, 'reports'));
    const { c, d } = deps(dir);
    expect(await run(['--list'], d)).toBe(0);
    expect(c.lines).toHaveLength(22);
    expect(fs.readdirSync(dir)).toEqual(['reports']);
  });

  it('a parse error removes stale outputs and exits 1', async () => {
    const dir = root();
    for (const name of ['test-report.json', 'test-report.md']) fs.writeFileSync(path.join(dir, 'reports', name), 'stale');
    fs.writeFileSync(path.join(dir, 'reports', 'verify.json'), '{}');
    const { c, d } = deps(dir);
    expect(await run(['--bogus'], d)).toBe(1);
    expect(c.errors).toEqual(['test-report: entry error bad-argument']);
    expect(fs.readdirSync(path.join(dir, 'reports'))).toEqual(['verify.json']);
  });

  it('an unsafe reports directory exits 1 and removes and writes nothing', async () => {
    const dir = tmp();
    const target = path.join(dir, 'elsewhere');
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, 'test-report.md'), 'precious');
    fs.symlinkSync(target, path.join(dir, 'reports'));
    const { c, d } = deps(dir);
    expect(await run(['--no-scenarios'], d)).toBe(1);
    expect(c.errors).toEqual(['test-report: entry error unsafe-directory']);
    expect(fs.readFileSync(path.join(target, 'test-report.md'), 'utf8')).toBe('precious');
    expect(fs.readdirSync(target)).toEqual(['test-report.md']);
  });

  it('with --write-docs an unsafe docs link is refused too', async () => {
    const dir = root();
    fs.symlinkSync(dir, path.join(dir, 'docs'));
    const { c, d } = deps(dir);
    expect(await run(['--no-scenarios', '--write-docs'], d)).toBe(1);
    expect(c.errors).toEqual(['test-report: entry error unsafe-directory']);
  });

  it('Mode N without the features prints the reason, exits 2 and writes nothing (T-SH-88b)', async () => {
    const dir = root();
    fs.writeFileSync(path.join(dir, 'reports', 'test-report.md'), 'stale');
    const { c, d } = deps(dir, { mode: 'N', features: { typescript: false, registerHooks: undefined }, nodeVersion: 'v20.0.0' });
    expect(await run(['--no-scenarios'], d)).toBe(2);
    expect(c.errors[0]).toContain('does not strip TypeScript');
    expect(c.errors[0]).toContain('v20.0.0');
    expect(fs.readdirSync(path.join(dir, 'reports'))).toEqual([]);
  });

  it('an import failure is an entry error', async () => {
    const dir = root();
    const { c, d } = deps(dir, { loadHarness: async () => { throw new Error('boom'); } });
    expect(await run(['--no-scenarios'], d)).toBe(1);
    expect(c.errors).toEqual(['test-report: entry error import-failed']);
  });

  it('reads the real verify report, writes both files, adds the standing records and exits 2', async () => {
    const dir = root();
    fs.writeFileSync(path.join(dir, 'reports', 'verify.json'), JSON.stringify(verifyFixture()));
    const { c, d } = deps(dir);
    const code = await run(['--no-scenarios', '--fact', 'gpu=no'], d);
    expect(c.errors).toEqual([]);
    const files = fs.readdirSync(path.join(dir, 'reports')).sort();
    expect(files).toEqual(['test-report.json', 'test-report.md', 'verify.json']);
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'reports', 'test-report.json'), 'utf8'));
    expect(report.schemaVersion).toBe('1');
    expect(report.counts).toMatchObject({ passed: 10, notRun: 17 });
    expect(report.environment).toMatchObject({ verifyFreshness: 'fresh', verifySourceRevision: HEAD, gpu: 'no', registry: 'no' });
    expect(report.notRun.map((r) => r.id)).toEqual(expect.arrayContaining(['perf-60fps-5-bots', 'browser-console', 'browser-bot-count', 'perf-30fps-20-bots-low']));
    const md = fs.readFileSync(path.join(dir, 'reports', 'test-report.md'), 'utf8');
    expect(md.split('\n').filter((l) => l.startsWith('## '))).toEqual(['## Run', '## Passed', '## Passed under a stand-in runner', '## Failed', '## Not run', '## Manual']);
    expect(code).toBe(1);
    expect(report.defects.map((x) => x.code)).toContain('missing-manual-script');
    expect(c.lines[0]).toContain('test-report: incomplete');
  });

  it('a missing verify report is a defect, a stale one is a defect, and exit 1 follows', async () => {
    const dir = root();
    const { c, d } = deps(dir);
    expect(await run(['--no-scenarios'], d)).toBe(1);
    const missing = JSON.parse(fs.readFileSync(path.join(dir, 'reports', 'test-report.json'), 'utf8'));
    expect(missing.defects.map((x) => x.code)).toContain('verify-report-missing');
    expect(c.errors).toEqual([]);
    fs.writeFileSync(path.join(dir, 'reports', 'verify.json'), JSON.stringify(verifyFixture()));
    const stale = deps(dir, { git: { head: 'b'.repeat(40), dirty: false } });
    expect(await run(['--no-scenarios'], stale.d)).toBe(1);
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'reports', 'test-report.json'), 'utf8'));
    expect(report.environment.verifyFreshness).toBe('stale');
    expect(report.defects.map((x) => x.code)).toContain('verify-stale');
  });

  it('resolves an external script only for a non-empty existing file, and --write-docs writes the nine scripts only', async () => {
    const dir = root();
    fs.mkdirSync(path.join(dir, 'docs', 'manual-tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'manual-tests', 'MS-VERIFY-INSTALL.md'), '# install\n');
    fs.writeFileSync(path.join(dir, 'docs', 'manual-tests', 'MS-EMPTY-1.md'), '');
    fs.writeFileSync(path.join(dir, 'reports', 'verify.json'), JSON.stringify(verifyFixture()));
    const { c, d } = deps(dir);
    await run(['--no-scenarios', '--write-docs'], d);
    expect(c.errors).toEqual([]);
    const docs = fs.readdirSync(path.join(dir, 'docs', 'manual-tests')).sort();
    expect(docs).toEqual(['MS-EMPTY-1.md', 'MS-SH-1.md', 'MS-SH-2.md', 'MS-SH-3.md', 'MS-SH-4.md', 'MS-SH-5.md', 'MS-SH-6.md', 'MS-SH-7.md', 'MS-SH-8.md', 'MS-SH-9.md', 'MS-VERIFY-INSTALL.md']);
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'reports', 'test-report.json'), 'utf8'));
    expect(report.defects).toEqual([]);
    expect(report.manual.map((m) => m.script.id)).toContain('MS-VERIFY-INSTALL');
    expect(fs.readFileSync(path.join(dir, 'docs', 'manual-tests', 'MS-SH-1.md'), 'utf8')).toContain('## Steps');
  });

  it('a perf file adds an attested record that replaces the standing one', async () => {
    const dir = root();
    fs.writeFileSync(path.join(dir, 'perf.json'), JSON.stringify([{
      rule: 'perf-60fps-5-bots',
      row: { status: 'measured', bots: 5, preset: 'high', durationS: 60, avgFps: 75, machine: 'Test box', frames: 4500, p95FrameMs: 15 },
      attestation: { source: 'operator-entered', resolution: { width: 1920, height: 1080 }, realGpu: true },
    }]));
    const { d } = deps(dir);
    await run(['--no-scenarios', '--perf', 'perf.json'], d);
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'reports', 'test-report.json'), 'utf8'));
    const perf = report.passed.find((r) => r.id === 'perf-60fps-5-bots');
    expect(perf).toMatchObject({ runner: 'browser-manual', evidence: 'attested', manualScriptId: 'MS-SH-1' });
    expect(report.notRun.map((r) => r.id)).not.toContain('perf-60fps-5-bots');
    const bad = root();
    fs.writeFileSync(path.join(bad, 'perf.json'), '{not json');
    await run(['--no-scenarios', '--perf', 'perf.json'], deps(bad).d);
    expect(JSON.parse(fs.readFileSync(path.join(bad, 'reports', 'test-report.json'), 'utf8')).counts.passed).toBe(0);
  });

  it('fails with write-failed when a report file cannot be written', async () => {
    const dir = root();
    const { c, d } = deps(dir, { fs: { ...fs, writeFileSync: () => { throw new Error('disk'); } } });
    expect(await run(['--no-scenarios'], d)).toBe(1);
    expect(c.errors).toEqual(['test-report: entry error write-failed']);
    expect(fs.readdirSync(path.join(dir, 'reports'))).toEqual([]);
  });

  it('redacts secret-shaped text before it reaches either file', async () => {
    const dir = root();
    const fixture = verifyFixture();
    const token = 'gh' + 'p_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
    fixture.checks[0].excerpt = 'token ' + token;
    fs.writeFileSync(path.join(dir, 'reports', 'verify.json'), JSON.stringify(fixture));
    await run(['--no-scenarios'], deps(dir).d);
    for (const name of ['test-report.json', 'test-report.md']) {
      expect(fs.readFileSync(path.join(dir, 'reports', name), 'utf8')).not.toContain(token);
    }
  });

  it('runs the scenario groups with run facts from the entry clock (T-SH-89)', async () => {
    const dir = root();
    const { c, d } = deps(dir, { label: 'node scripts/test-report.mjs' });
    const code = await run([], d);
    expect(c.errors).toEqual([]);
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'reports', 'test-report.json'), 'utf8'));
    const scenarios = report.passed.filter((r) => r.runner === 'scenario');
    expect(scenarios.map((r) => r.id)).toEqual(['bot-count-matrix', 'determinism', 'patrol-and-engage-desert-compound']);
    for (const r of scenarios) {
      expect(r.command).toMatch(/^node scripts\/test-report\.mjs \(in-process /);
      expect(r).toMatchObject({ exitCode: null, startedAt: '2026-12-04T20:00:00.000Z', evidence: 'recorded' });
      expect(r.durationMs).toBeGreaterThan(0);
      expect(r.output.length).toBeGreaterThan(10);
    }
    const map2 = report.notRun.find((r) => r.id === 'patrol-and-engage-industrial-warehouse');
    expect(map2).toMatchObject({ blocker: 'not-yet-delivered', manualScriptId: 'MS-SH-7' });
    expect(report.disclosures).toEqual(['map-fallback']);
    expect(code).toBe(1);
  }, 120_000);
});

describe('what the entry file may import and say (T-SH-88b, T-SH-152)', () => {
  const text = fs.readFileSync(path.join(here, 'test-report-lib.mjs'), 'utf8');

  it('imports only the allowed Node built-ins and relative modules', () => {
    const allowed = new Set(['node:fs', 'node:path', 'node:url', 'node:child_process', 'node:os', 'node:process']);
    const specs = [...text.matchAll(/^import\s[^;]*?\sfrom\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    expect(specs.length).toBeGreaterThan(3);
    for (const spec of specs) expect(spec.startsWith('.') || allowed.has(spec)).toBe(true);
    expect(specs).not.toContain('node:module');
  });

  it('contains no call that the repository bans for scripts and no network word', () => {
    expect(text.includes('fetch' + '(')).toBe(false);
    for (const word of ['node:http', 'node:https', 'node:net', 'node:dns', 'XMLHttpRequest', 'WebSocket']) {
      expect(text.includes(word)).toBe(false);
    }
  });
});

describe('the layer table accepts the unit (T-SH-05b)', () => {
  it('ranks scenario-harness above every directory it imports and reports every dir once', () => {
    const layers = JSON.parse(fs.readFileSync(path.join(repo, 'config', 'layers.json'), 'utf8'));
    const ranks = layerRanks(layers);
    const own = ranks.get('scenario-harness');
    expect(own).toBeDefined();
    for (const dir of ['sim-core', 'maps', 'match-setup', 'settings', 'quality-profile', 'round-engine']) {
      expect(ranks.get(dir)).toBeLessThan(own);
    }
    const dirs = layers.layers.flatMap((l) => l.dirs);
    expect(dirs.filter((d) => d === 'scenario-harness')).toHaveLength(1);
    const scope = JSON.parse(fs.readFileSync(path.join(repo, 'config', 'coverage-scope.json'), 'utf8'));
    expect(scope.entries.find((e) => e.dir === 'scenario-harness')).toEqual({ dir: 'scenario-harness', kind: 'core', status: 'active', owner: 'scenario-harness' });
  });
});

describe('the real hook in a child process (T-SH-91)', () => {
  it('loads the TypeScript barrel under Node type stripping and lists the 22 value names', () => {
    const script = `
      import * as nodeModule from 'node:module';
      import { run, scopedResolve } from ${JSON.stringify(pathToFileURL(path.join(here, 'test-report-lib.mjs')).href)};
      const root = ${JSON.stringify(repo)};
      const lines = [];
      const errors = [];
      const code = await run(['--list'], {
        root, mode: 'N', features: { typescript: process.features.typescript, registerHooks: nodeModule.registerHooks },
        out: { log: (t) => lines.push(t), err: (t) => errors.push(t) },
        clock: { isoNow: () => '', perfNow: () => 0 },
        loadHarness: async () => {
          const handle = nodeModule.registerHooks({ resolve: scopedResolve(root) });
          try { return await import(${JSON.stringify(pathToFileURL(path.join(repo, 'web/src/scenario-harness/index.ts')).href)}); }
          finally { handle.deregister(); }
        },
      });
      console.log(JSON.stringify({ code, lines, errors }));
    `;
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: repo, encoding: 'utf8', timeout: 15_000, env: { ...process.env, NODE_NO_WARNINGS: '1' },
    });
    const gate = featureGate({ typescript: process.features.typescript, registerHooks: undefined });
    if (process.features.typescript === 'strip' && !gate.ok) {
      // This Node can strip types. The child must have loaded the barrel.
      const out = JSON.parse(res.stdout.trim().split('\n').pop());
      expect(res.status).toBe(0);
      expect(out.errors).toEqual([]);
      expect(out.code).toBe(0);
      expect(out.lines).toHaveLength(22);
      expect(out.lines).toContain('runScenario');
      expect(res.stderr).not.toMatch(/Error/);
    } else {
      expect(featureGate({ typescript: process.features.typescript, registerHooks: () => {} }).ok).toBe(false);
    }
  }, 30_000);
});
