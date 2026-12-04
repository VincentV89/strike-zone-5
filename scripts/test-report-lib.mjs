// The report entry logic (BR-SH-88, BR-SH-89, BR-SH-94; gates GT-SH-8 to GT-SH-11; run order O1
// to O12 of security-design-scenario-harness section 6.1). Node built-ins and the repository's
// own redactor only. This file holds the clock use, the file reads and the file writes that the
// harness library must not have; the scenario and report logic stays in web/src/scenario-harness.
//
// Everything with a side effect takes its dependency as an argument (deps), so the tests inject a
// fake file system, a fake clock and a fake harness. The node:module part of the type-stripping
// path (registerHooks) is reached through deps.nodeModule and is NOT imported here: the
// catalogue's VT-10 allow-list does not contain it (gating decision GD-SHN-1). The six-line shell
// scripts/test-report.mjs that would import it is not part of this change.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { redactLine, redactText } from './lib/redactor.mjs';

export const REPORT_FILES = Object.freeze(['test-report.json', 'test-report.md']);
export const LIMITS = Object.freeze({ verify: 8 * 1024 * 1024, perf: 1024 * 1024, script: 256 * 1024 });
export const FACT_KEYS = Object.freeze(['awsCredentials', 'browser', 'gpu']);
const SCRIPT_ID = /^MS-[A-Z0-9][A-Z0-9-]{0,60}$/;
const HEAD = /^[0-9a-f]{40}$/;
const COMMAND_LABEL = 'node scripts/test-report.mjs';
const REAL_EXTENSIONS = Object.freeze(['.ts', '.mts', '.js', '.mjs', '.cjs', '.json']);

/** O1: a pure parse. A parse error is { ok: false }. */
export function parseArgs(argv) {
  const out = { ok: true, list: false, noScenarios: false, writeDocs: false, perf: null, facts: {} };
  if (!Array.isArray(argv)) return { ok: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--list') out.list = true;
    else if (arg === '--no-scenarios') out.noScenarios = true;
    else if (arg === '--write-docs') out.writeDocs = true;
    else if (arg === '--perf') {
      const next = argv[i + 1];
      if (typeof next !== 'string' || next.startsWith('--')) return { ok: false };
      out.perf = next;
      i += 1;
    } else if (arg === '--fact') {
      const next = argv[i + 1];
      if (typeof next !== 'string') return { ok: false };
      const at = next.indexOf('=');
      const key = at < 0 ? '' : next.slice(0, at);
      const value = at < 0 ? '' : next.slice(at + 1);
      if (!FACT_KEYS.includes(key) || (value !== 'yes' && value !== 'no')) return { ok: false };
      out.facts[key] = value;
      i += 1;
    } else {
      return { ok: false };
    }
  }
  return out;
}

/** GT-SH-10: Node must strip types by default and offer registerHooks. */
export function featureGate({ typescript, registerHooks }) {
  if (typescript !== 'strip') return { ok: false, reason: 'node does not strip TypeScript types by default' };
  if (typeof registerHooks !== 'function') return { ok: false, reason: 'node:module has no registerHooks' };
  return { ok: true, reason: '' };
}

/** AM-SDD-SH-7: the real branch needs the variable to equal the current 40-character revision. */
export function selectRunMode(value, head) {
  return typeof value === 'string' && typeof head === 'string' && HEAD.test(head) && value === head ? 'real' : 'dry';
}

/** SD-SHN-16: does reports/verify.json describe the tree now? */
export function classifyFreshness({ reportRevision, reportDirty, headRevision, headDirty }) {
  if (typeof reportRevision !== 'string' || !HEAD.test(reportRevision)) return 'unknown';
  if (typeof headRevision !== 'string' || !HEAD.test(headRevision)) return 'unknown';
  if (typeof reportDirty !== 'boolean' || typeof headDirty !== 'boolean') return 'unknown';
  return reportRevision === headRevision && !reportDirty && !headDirty ? 'fresh' : 'stale';
}

/** The exit code of SEC-SHN-20 over a built report. */
export function exitCodeFor(report) {
  if (report.failed.length > 0 || report.defects.length > 0) return 1;
  return report.notRun.length > 0 ? 2 : 0;
}

/**
 * GT-SH-11: a resolve hook that maps an extensionless relative specifier to <path>.ts or
 * <path>/index.ts, only for a parent under <root>/web/src and a regular file that is also under
 * web/src after its real path is resolved. Everything else passes through unchanged.
 */
export function scopedResolve(root, fsApi = fs) {
  const base = path.resolve(root, 'web', 'src') + path.sep;
  const inside = (file) => file.startsWith(base);
  const isFile = (file) => {
    try {
      return fsApi.statSync(file).isFile() && inside(fsApi.realpathSync(file));
    } catch {
      return false;
    }
  };
  return (specifier, context, nextResolve) => {
    const parentURL = context && context.parentURL;
    if (typeof specifier !== 'string' || !specifier.startsWith('.') || typeof parentURL !== 'string') {
      return nextResolve(specifier, context);
    }
    if (REAL_EXTENSIONS.includes(path.extname(specifier)) || !parentURL.startsWith('file:')) {
      return nextResolve(specifier, context);
    }
    let parent;
    try {
      parent = decodeURIComponent(new URL(parentURL).pathname);
    } catch {
      return nextResolve(specifier, context);
    }
    if (!inside(parent)) return nextResolve(specifier, context);
    const target = path.resolve(path.dirname(parent), specifier);
    for (const candidate of [target + '.ts', path.join(target, 'index.ts')]) {
      if (inside(candidate) && isFile(candidate)) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  };
}

/** GT-SH-8: a real directory or absent. A link, a file or anything else is unsafe. */
export function ensureRealDir(fsApi, dir) {
  let stat;
  try {
    stat = fsApi.lstatSync(dir);
  } catch (error) {
    return error && error.code === 'ENOENT' ? 'absent' : 'unsafe';
  }
  return stat.isDirectory() && !stat.isSymbolicLink() ? 'ok' : 'unsafe';
}

/** O3: remove a stale output. A regular file or a link at the name is unlinked, never followed. */
export function removeStale(fsApi, file) {
  try {
    fsApi.lstatSync(file);
  } catch {
    return;
  }
  try {
    fsApi.unlinkSync(file);
  } catch {
    // A file that cannot be removed stays; the freshness line of the new report says what is current.
  }
}

/** GT-SH-9: lstat first (a regular file, not a link), size checked twice, parse inside a try. */
export function readBounded(fsApi, file, limit, parse = true) {
  let stat;
  try {
    stat = fsApi.lstatSync(file);
  } catch (error) {
    return { ok: false, reason: error && error.code === 'ENOENT' ? 'missing' : 'unreadable' };
  }
  if (!stat.isFile() || stat.isSymbolicLink()) return { ok: false, reason: 'not-a-file' };
  if (stat.size > limit) return { ok: false, reason: 'too-large' };
  let text;
  try {
    text = fsApi.readFileSync(file, 'utf8');
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  if (Buffer.byteLength(text, 'utf8') > limit) return { ok: false, reason: 'too-large' };
  if (!parse) return { ok: true, value: text };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, reason: 'unparsable' };
  }
}

/** O11: open each output with wx under a temporary name; the caller renames afterwards. */
export function writeNew(fsApi, dir, name, content, pid, n) {
  const tmp = path.join(dir, name + '.tmp-' + pid + '-' + n);
  fsApi.writeFileSync(tmp, content, { flag: 'wx', encoding: 'utf8' });
  return tmp;
}

/** Writes a set of files so that a fresh set or none is visible: temporaries first, then renames. */
export function publish(fsApi, dir, files, pid) {
  const temps = [];
  const done = [];
  try {
    for (let i = 0; i < files.length; i++) temps.push(writeNew(fsApi, dir, files[i].name, files[i].content, pid, i));
    for (let i = 0; i < files.length; i++) {
      fsApi.renameSync(temps[i], path.join(dir, files[i].name));
      done.push(path.join(dir, files[i].name));
      temps[i] = null;
    }
    return true;
  } catch {
    for (const t of temps) if (t !== null) tryUnlink(fsApi, t);
    for (const f of done) tryUnlink(fsApi, f);
    return false;
  }
}

function tryUnlink(fsApi, file) {
  try {
    fsApi.unlinkSync(file);
  } catch {
    // Nothing more can be done; the first line of a lone markdown names its companion.
  }
}

function makeDir(fsApi, dir) {
  if (ensureRealDir(fsApi, dir) === 'absent') fsApi.mkdirSync(dir);
}

/** The git calls the verify report uses (orchestrator.mjs gitOutput). */
export function gitFacts(root) {
  const git = (args) => {
    const res = spawnSync('git', args, { cwd: root, encoding: 'utf8', shell: false, stdio: ['ignore', 'pipe', 'ignore'] });
    return res.status === 0 ? res.stdout.trim() : null;
  };
  const head = git(['rev-parse', 'HEAD']);
  const status = git(['status', '--porcelain']);
  return { head, dirty: status === null ? null : status !== '' };
}

function redactVerify(json) {
  if (typeof json !== 'object' || json === null || !Array.isArray(json.checks)) return json;
  const checks = json.checks.map((row) => {
    if (typeof row !== 'object' || row === null) return row;
    const copy = { ...row };
    if (typeof copy.excerpt === 'string') copy.excerpt = redactText(copy.excerpt);
    if (copy.blocker && typeof copy.blocker.detail === 'string') {
      copy.blocker = { ...copy.blocker, detail: redactLine(copy.blocker.detail) };
    }
    return copy;
  });
  return { ...json, checks };
}

function registryFact(runs, notRun) {
  const install = [...runs, ...notRun].find((r) => r.id === 'verify:install');
  if (install === undefined) return 'not stated';
  return install.outcome === 'passed' ? 'yes' : install.blocker === 'environment' ? 'no' : 'not stated';
}

/** BR-SH-80: an external reference only for a non-empty regular file docs/manual-tests/<id>.md. */
function externalRefs(fsApi, root, notRun, library) {
  const refs = [];
  const seen = new Set(library.map((s) => s.id));
  for (const record of notRun) {
    const id = record.manualScriptId;
    if (typeof id !== 'string' || !SCRIPT_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    const file = path.join(root, 'docs', 'manual-tests', id + '.md');
    let stat;
    try {
      stat = fsApi.lstatSync(file);
    } catch {
      continue;
    }
    if (stat.isFile() && !stat.isSymbolicLink() && stat.size > 0) {
      refs.push({ id, title: id, path: 'docs/manual-tests/' + id + '.md' });
    }
  }
  return refs;
}

/** Runs the groups with the clock; every group is a record set with its own run facts (BR-SH-89). */
export function runGroups(harness, clock, label) {
  const groups = [];
  const facts = (group, started, t0) => ({
    command: label + ' (in-process ' + group + ')',
    exitCode: null,
    startedAt: started,
    durationMs: clock.perfNow() - t0,
  });
  const timed = (group, fn, adapt) => {
    const startedAt = clock.isoNow();
    const t0 = clock.perfNow();
    const result = fn();
    groups.push(adapt(result, facts(group, startedAt, t0)));
    return result;
  };
  const matrix = timed('matrix', () => harness.runBotCountMatrix(), (r, f) => ({ ...harness.recordsFromMatrix(r, f), disclosures: r.disclosures }));
  timed('determinism', () => harness.checkDeterminism(), (r, f) => harness.recordsFromDeterminism(r, f));
  const maps = ['desert-compound', 'industrial-warehouse'];
  for (const map of maps) {
    timed('patrol-and-engage ' + map, () => harness.patrolAndEngage(map), (r, f) => harness.recordsFromScenario(r, f));
  }
  return { groups, matrix };
}

function mergeRecords(sets) {
  const runs = [];
  const notRun = [];
  const disclosures = [];
  for (const set of sets) {
    runs.push(...set.runs);
    notRun.push(...set.notRun);
    if (Array.isArray(set.disclosures)) disclosures.push(...set.disclosures);
  }
  return { runs, notRun, disclosures };
}

function perfRecords(harness, parsed) {
  const out = { runs: [], notRun: [] };
  if (!Array.isArray(parsed)) return out;
  for (const item of parsed.slice(0, 20)) {
    const set = harness.recordFromPerfRow(item && item.row, item && item.attestation, item && item.rule);
    out.runs.push(...set.runs);
    out.notRun.push(...set.notRun);
  }
  return out;
}

/**
 * The whole entry (O1 to O12). Returns the exit code instead of exiting. deps:
 *   root, fs, clock { isoNow, perfNow }, git { head, dirty }, env, pid, out { log, err },
 *   mode ('N' or 'V'), features { typescript, registerHooks }, nodeModule (Mode N),
 *   loadHarness: async () => barrel, label (the command text), runMode ('real' | 'dry').
 */
export async function run(argv, deps) {
  const { root, out } = deps;
  const fsApi = deps.fs ?? fs;
  const label = deps.label ?? COMMAND_LABEL;
  const reportsDir = path.join(root, 'reports');
  const docsDir = path.join(root, 'docs');
  const manualDir = path.join(docsDir, 'manual-tests');
  const args = parseArgs(argv);

  // O2 and O3.
  const listOnly = args.ok && args.list;
  if (!listOnly) {
    const dirs = [reportsDir];
    if (args.ok && args.writeDocs) dirs.push(docsDir, manualDir);
    for (const dir of dirs) {
      if (ensureRealDir(fsApi, dir) === 'unsafe') {
        out.err('test-report: entry error unsafe-directory');
        return 1;
      }
    }
    for (const name of REPORT_FILES) removeStale(fsApi, path.join(reportsDir, name));
  }
  // O4.
  if (!args.ok) {
    out.err('test-report: entry error bad-argument');
    return 1;
  }
  // O5 (Mode N).
  if (deps.mode === 'N') {
    const gate = featureGate(deps.features);
    if (!gate.ok) {
      out.err('test-report: ' + gate.reason + ' (node ' + (deps.nodeVersion ?? 'unknown') + ')');
      return 2;
    }
  }
  // O6.
  let harness;
  try {
    harness = await deps.loadHarness();
  } catch {
    out.err('test-report: entry error import-failed');
    return 1;
  }
  // O7.
  if (args.list) {
    for (const name of Object.keys(harness).sort()) out.log(name);
    return 0;
  }
  return finish(args, harness, deps, { fsApi, label, reportsDir, docsDir, manualDir, root, out });
}

async function finish(args, harness, deps, ctx) {
  const { fsApi, label, reportsDir, docsDir, manualDir, root, out } = ctx;
  // O8.
  const sets = [];
  const defects = [];
  const environment = { ...args.facts };
  let verifyReport = 'not-requested';
  const read = readBounded(fsApi, path.join(root, 'reports', 'verify.json'), LIMITS.verify);
  if (!read.ok) {
    verifyReport = 'missing';
  } else {
    verifyReport = 'read';
    const records = harness.recordsFromVerifyReport(redactVerify(read.value));
    sets.push(records);
    defects.push(...records.defects);
    environment.verifyGeneratedAt = records.verifyGeneratedAt;
    environment.verifySourceRevision = records.verifySourceRevision;
    environment.registry = registryFact(records.runs, records.notRun);
    const git = deps.git ?? gitFacts(root);
    const fresh = classifyFreshness({
      reportRevision: read.value && read.value.sourceRevision,
      reportDirty: read.value && read.value.workingTreeDirty,
      headRevision: git.head,
      headDirty: git.dirty,
    });
    environment.verifyFreshness = fresh;
    if (fresh !== 'fresh') defects.push({ code: 'verify-stale', id: 'verify' });
  }
  // O9.
  const disclosures = [];
  if (!args.noScenarios) {
    const groups = runGroups(harness, deps.clock, ctx.label);
    sets.push(...groups.groups);
  }
  if (typeof args.perf === 'string') {
    const perf = readBounded(fsApi, path.resolve(root, args.perf), LIMITS.perf);
    if (perf.ok) sets.push(perfRecords(harness, perf.value));
  }
  const merged = mergeRecords(sets);
  disclosures.push(...merged.disclosures);
  // O10.
  const have = new Set([...merged.runs, ...merged.notRun].map((r) => r.id));
  for (const standing of harness.standingNotRun()) if (!have.has(standing.id)) merged.notRun.push(standing);
  const library = harness.MANUAL_SCRIPTS;
  const refs = externalRefs(fsApi, root, merged.notRun, library);
  const report = harness.buildTestReport({
    runs: merged.runs,
    notRun: merged.notRun,
    manualScripts: [...library, ...refs],
    options: {
      environment,
      verifyReport,
      disclosures,
      defects,
      generatedAt: deps.clock.isoNow(),
    },
  });
  // O11.
  const markdown = redactText(harness.renderTestReport(report));
  const json = redactText(JSON.stringify(report, null, 2) + '\n');
  const named = [
    { name: 'test-report.md', content: markdown },
    { name: 'test-report.json', content: json },
  ];
  try {
    makeDir(fsApi, reportsDir);
    if (!publish(fsApi, reportsDir, named, deps.pid ?? 0)) {
      out.err('test-report: entry error write-failed');
      return 1;
    }
    if (args.writeDocs) {
      makeDir(fsApi, docsDir);
      makeDir(fsApi, manualDir);
      const docs = library.map((script) => ({ name: script.id + '.md', content: redactText(harness.renderManualScript(script)) }));
      for (const doc of docs) removeStale(fsApi, path.join(manualDir, doc.name));
      if (!publish(fsApi, manualDir, docs, deps.pid ?? 0)) {
        out.err('test-report: entry error write-failed');
        return 1;
      }
    }
  } catch {
    out.err('test-report: entry error write-failed');
    return 1;
  }
  // O12.
  const c = report.counts;
  out.log(
    'test-report: ' + report.verdict + '; run ' + c.run + ', passed ' + c.passed + ', standin ' + c.standin +
      ', failed ' + c.failed + ', not run ' + c.notRun + ', defects ' + report.defects.length,
  );
  return exitCodeFor(report);
}
