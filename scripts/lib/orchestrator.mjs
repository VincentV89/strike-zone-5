// Orchestration for `npm run verify`: runs the closed catalogue in order, continues past a failed
// check, never marks a check passed without a run record, and always writes a report.
// Exit codes: 0 every row passed, 1 a gating row failed (or watchdog / internal error),
// 2 nothing gating failed but some row did not pass (not run, or a non-gating row failed).

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundleScanDist, bundleScanSource } from './bundle-scan.mjs';
import { CATALOGUE, commandText, timeoutFor } from './catalogue.mjs';
import { evaluateAudit } from './audit.mjs';
import { APPROVER_OWNED_CONFIGS, filterApproved, loadConfig, loadJson, parseTimeoutEnv } from './config.mjs';
import { evaluateCoverage } from './coverage.mjs';
import { buildFileList } from './filelist.mjs';
import { importGraph } from './import-graph.mjs';
import { buildLicences, checkLockfile } from './lockfile.mjs';
import {
  buildReport, computeExitCode, createRow, prerequisiteRow, renderMarkdown, sha256, summarise,
  watchdogRow, writeAtomic,
} from './report.mjs';
import { runCommand } from './runner.mjs';
import { configFailure } from './scan-result.mjs';
import { secretScan } from './secret-scan.mjs';
import {
  configScan, forbiddenTerms, ignoreRules, manifestPins, manifestSpecifiers, nodeEngine,
  scopeConsistency,
} from './static-scans.mjs';

const CONFIG_NAMES = [
  'version-floors', 'audit-waivers', 'url-allowlist', 'registry-hosts', 'forbidden-terms',
  'forbidden-terms-exclude', 'scan-limits', 'coverage-scope', 'layers',
];
const NETWORK_ENV_CODES = new Set([
  'E401', 'E403', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT',
  'ENETUNREACH', 'ECONNABORTED', 'EPROXY', 'ERR_SOCKET_TIMEOUT', 'FETCH_ERROR',
]);
// The cdk-synth test seam (security design 5.5): these three variables never reach a child
// except the one synth command, whatever the parent environment holds.
const SEAM_VARIABLES = ['SZ_SKIP_WEB_BUILD', 'SZ_SITE_ASSET_PATH', 'SZ_SEAM_NONCE'];
const NONCE_FILE_NAME = /^\.seam-nonce-[0-9a-f]{32}$/;
/** The largest SZ_VERIFY_TIMEOUT_TOTAL_S: a nonce file older than this belongs to no live run. */
const NONCE_MAX_AGE_MS = 14_400 * 1000;
const SCAN_LIMIT_ROWS = new Set(['secret-scan', 'forbidden-terms', 'config-scan', 'bundle-scan-source', 'bundle-scan-dist']);
const MAX_SIZE_ENTRIES = 2_000_000;

class DeadlineError extends Error {
  constructor(kind) {
    super(`deadline: ${kind}`);
    this.code = 'DEADLINE';
    this.kind = kind;
  }
}

function dirSizeMb(abs) {
  let bytes = 0;
  let seen = 0;
  const stack = [abs];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      seen += 1;
      if (seen > MAX_SIZE_ENTRIES) return null;
      const p = join(dir, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) bytes += statSync(p).size;
    }
  }
  return Math.round((bytes / (1024 * 1024)) * 10) / 10;
}

/** Remove nonce files older than the longest possible run. Other runs' fresh files stay. */
export function sweepNonceFiles(root, nowMs = Date.now()) {
  const dir = join(root, 'reports');
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const removed = [];
  for (const name of names) {
    if (!NONCE_FILE_NAME.test(name)) continue;
    const abs = join(dir, name);
    try {
      const stat = lstatSync(abs);
      if (stat.isFile() && nowMs - stat.mtimeMs > NONCE_MAX_AGE_MS) {
        rmSync(abs, { force: true });
        removed.push(name);
      }
    } catch {
      // The file went away while we looked: nothing to remove.
    }
  }
  return removed;
}

function gitOutput(root, args) {
  const res = spawnSync('git', args, { cwd: root, encoding: 'utf8', shell: false, stdio: ['ignore', 'pipe', 'ignore'] });
  return res.status === 0 && typeof res.stdout === 'string' ? res.stdout.trim() : null;
}

function npmErrorCode(text) {
  const m = /\b(?:npm\s+error|npm\s+ERR!)\s+code\s+([A-Z][A-Z0-9_]+)/.exec(text);
  return m ? m[1] : null;
}

function approvalSummary(root, now) {
  const fields = {
    'audit-waivers': ['advisoryId', 'package', 'workspace'],
    'url-allowlist': ['file', 'context', 'url', 'reason'],
    'forbidden-terms-exclude': ['path', 'reason'],
    'registry-hosts': ['host', 'reason'],
  };
  const approvalConfig = {};
  const lines = [];
  for (const name of APPROVER_OWNED_CONFIGS) {
    const rel = `config/${name}.json`;
    let raw = null;
    try {
      raw = readFileSync(join(root, rel), 'utf8');
    } catch {
      approvalConfig[name] = { sha256: null, validEntries: 0 };
      continue;
    }
    let entries = [];
    try {
      const value = JSON.parse(raw);
      entries = name === 'scan-limits' ? (value.skipList ?? []) : value;
    } catch {
      entries = [];
    }
    const { valid } = Array.isArray(entries) ? filterApproved(entries, fields[name] ?? ['path', 'reason'], now) : { valid: [] };
    approvalConfig[name] = { sha256: sha256(raw), validEntries: valid.length };
    for (const e of valid) lines.push(`${rel}: ${JSON.stringify(e)}`);
  }
  return { approvalConfig, lines };
}

/**
 * Run the whole catalogue.
 * @param {{ root: string, env?: object, now?: () => Date, print?: (t: string) => void,
 *   run?: typeof runCommand, totalSeconds?: number, signals?: import('node:events').EventEmitter }} options
 *   `signals` is where SIGINT and SIGTERM are heard (default: the process); tests inject an emitter.
 */
export async function runVerify(options) {
  const { root, env = process.env, now = () => new Date(), print = (t) => process.stdout.write(t), run = runCommand, totalSeconds, signals = process } = options;
  const runStarted = Date.now();
  const rows = [];
  const state = { aborted: false, kill: null, current: null, licences: null, lastExit: null, nonceFile: null };
  // `totalSeconds` is a test seam; real runs use the environment variable (120 to 14400 s).
  const total = totalSeconds ? { seconds: totalSeconds } : parseTimeoutEnv(env, 'SZ_VERIFY_TIMEOUT_TOTAL_S', 3600, 120, 14400);

  // A nonce file older than the longest possible run belongs to a run that was killed hard.
  mkdirSync(join(root, 'reports'), { recursive: true });
  sweepNonceFiles(root);

  const configs = Object.fromEntries(CONFIG_NAMES.map((n) => [n, loadConfig(root, n)]));
  const fileList = buildFileList(root);
  const nowDate = now();
  const scanLimits = configs['scan-limits'];
  let rowDeadline = Infinity;
  const ctx = {
    root,
    files: fileList.files,
    skippedFromList: fileList.skipped,
    configs,
    now: nowDate,
    skipList: scanLimits.ok ? scanLimits.value.skipList : [],
    tick: () => {
      if (state.aborted) throw new DeadlineError('total');
      if (Date.now() > rowDeadline) throw new DeadlineError('row');
    },
  };
  // AM-WFD-5: strip the seam variables from the base environment of every row; only the synth
  // row adds them back, with this run's nonce.
  const baseEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !SEAM_VARIABLES.includes(key)));
  const childEnv = (extra = {}) => ({ ...baseEnv, ...extra });
  const removeNonceFile = () => {
    const file = state.nonceFile;
    state.nonceFile = null;
    if (!file) return;
    try {
      rmSync(file, { force: true });
    } catch {
      // Best effort: a file that stays is harmless without the matching exported nonce, and the
      // next run sweeps it by age.
    }
  };
  const quietNpm = { npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false' };

  async function runCommands(row, seconds, { cwdOverride, extraEnv = {}, withQuiet = true, extraArgs = {} } = {}) {
    const results = [];
    for (const c of row.commands) {
      const res = await run({
        file: c.file,
        args: [...c.args, ...(extraArgs[c.file] ?? [])],
        cwd: join(root, cwdOverride ?? c.cwd),
        env: childEnv({ ...(withQuiet ? quietNpm : {}), ...extraEnv }),
        timeoutMs: seconds * 1000,
        print,
        register: (kill) => {
          state.kill = kill;
        },
      });
      results.push(res);
      state.lastExit = res.exitCode;
      if (res.timedOut || res.spawnError) break;
    }
    return results;
  }

  const timeoutResult = (row, seconds, elapsedMs) => {
    const detail = `limit ${seconds} s, elapsed ${Math.round(elapsedMs / 1000)} s`;
    if (row.timeout.onExpiry === 'not-run') {
      return { status: 'not-run', findings: null, blocker: { class: 'timeout', detail }, notes: [] };
    }
    return { status: 'failed', findings: 1, blocker: null, notes: [`timeout after ${Math.round(elapsedMs / 1000)} s (limit ${seconds} s)`] };
  };

  // Merge a verdict with the captured output, keeping the notes of both.
  const withMeta = (verdict, meta) => ({ ...meta, ...verdict, notes: [...(verdict.notes ?? []), ...meta.notes] });

  const toResult = (results, extraNotes = []) => {
    const excerpt = results.map((r) => r.stdout.excerpt + (r.stderr.excerpt ? `\n${r.stderr.excerpt}` : '')).join('\n');
    const redactionFailed = results.some((r) => r.redactionFailed);
    const truncated = results.some((r) => r.stdout.truncated || r.stderr.truncated);
    return { excerpt, redactionFailed, notes: [...extraNotes, ...(truncated ? ['output-truncated'] : [])] };
  };

  async function commandRow(row, seconds) {
    if (row.id === 'install') return installRow(row, seconds);
    if (row.id === 'cdk-synth') return synthRow(row, seconds);
    // The audit command is the one command that must not get the quiet variables.
    const results = await runCommands(row, seconds, { withQuiet: !row.audit });
    const last = results[results.length - 1];
    const meta = toResult(results);
    if (last.spawnError) {
      return { status: 'not-run', findings: null, blocker: { class: 'environment', detail: `spawn ${last.spawnError}` }, ...meta };
    }
    if (last.timedOut) return withMeta(timeoutResult(row, seconds, last.elapsedMs), meta);
    if (row.audit) {
      const waiversCfg = configs['audit-waivers'];
      const verdict = evaluateAudit({
        stdout: last.stdout.text,
        stderr: last.stderr.text,
        waivers: waiversCfg.ok ? waiversCfg.value : [],
        waiverFileError: waiversCfg.ok ? null : waiversCfg.error,
        workspace: row.audit,
        now: ctx.now,
      });
      return { ...verdict, ...meta, notes: [...verdict.notes, ...meta.notes], excerpt: verdict.status === 'failed' ? meta.excerpt : null };
    }
    const failed = results.some((r) => r.exitCode !== 0);
    return { status: failed ? 'failed' : 'passed', findings: failed ? 1 : 0, blocker: null, ...meta, exitCode: last.exitCode };
  }

  async function installRow(row, seconds) {
    const nm = join(root, 'node_modules');
    try {
      if (lstatSync(nm).isSymbolicLink()) {
        return { status: 'not-run', findings: null, blocker: { class: 'environment', detail: 'node-modules-is-engine-symlink' }, notes: ['npm ci was not run: it would replace the engine-owned node_modules link'] };
      }
    } catch {
      // No node_modules yet: nothing to protect.
    }
    if (!existsSync(join(root, 'package-lock.json'))) {
      return { status: 'not-run', findings: null, blocker: { class: 'not-yet-delivered', detail: 'package-lock.json is absent: run `npm install` once with registry access and commit the lockfile' }, notes: [] };
    }
    const results = await runCommands(row, seconds);
    const last = results[0];
    const meta = toResult(results);
    if (last.spawnError) return { status: 'not-run', findings: null, blocker: { class: 'environment', detail: `spawn ${last.spawnError}` }, ...meta };
    if (last.timedOut) return withMeta(timeoutResult(row, seconds, last.elapsedMs), meta);
    if (last.exitCode === 0) {
      const sizes = ['node_modules', 'web/dist', 'coverage', 'reports', 'infra/cdk.out']
        .filter((p) => existsSync(join(root, p)))
        .map((p) => `${p}=${dirSizeMb(join(root, p)) ?? 'unknown'}MB`);
      return { status: 'passed', findings: 0, blocker: null, ...meta, notes: [...meta.notes, `sizes: ${sizes.join(' ')}`] };
    }
    const code = npmErrorCode(`${last.stderr.text}\n${last.stdout.text}`);
    if (code && NETWORK_ENV_CODES.has(code)) {
      return { status: 'not-run', findings: null, blocker: { class: 'environment', detail: code }, ...meta };
    }
    return { status: 'failed', findings: 1, blocker: null, ...meta, notes: [...meta.notes, `npm-error-code: ${code ?? 'unknown'}`] };
  }

  async function synthRow(row, seconds) {
    const fixture = join(root, 'infra', 'test', 'fixtures', 'site-asset');
    if (!existsSync(join(fixture, 'index.html'))) {
      return { status: 'failed', findings: 1, blocker: null, notes: ['fixture-missing: infra/test/fixtures/site-asset/index.html'] };
    }
    if (!existsSync(join(root, 'infra', 'bin', 'app.ts'))) {
      return { status: 'not-run', findings: null, blocker: { class: 'not-yet-delivered', detail: 'no stack synthesized: infra/bin/app.ts is absent' }, notes: [] };
    }
    const out = mkdtempSync(join(tmpdir(), 'sz-synth-'));
    // One file per run: reports/.seam-nonce-<nonce>, content the nonce, written for the length of
    // this row only. The nonce goes to this one child and into no report.
    const nonce = randomBytes(16).toString('hex');
    try {
      mkdirSync(join(root, 'reports'), { recursive: true });
      const file = join(root, 'reports', `.seam-nonce-${nonce}`);
      writeFileSync(file, nonce, { flag: 'wx', mode: 0o600 });
      state.nonceFile = file;
      const results = await runCommands(row, seconds, {
        extraEnv: { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: fixture, SZ_SEAM_NONCE: nonce },
        extraArgs: { npx: ['--output', out] },
      });
      const last = results[0];
      const meta = toResult(results);
      if (last.spawnError) return { status: 'not-run', findings: null, blocker: { class: 'environment', detail: `spawn ${last.spawnError}` }, ...meta };
      if (last.timedOut) return withMeta(timeoutResult(row, seconds, last.elapsedMs), meta);
      if (last.exitCode !== 0) return { status: 'failed', findings: 1, blocker: null, ...meta };
      let stacks = 0;
      try {
        const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
        stacks = Object.values(manifest.artifacts ?? {}).filter((a) => a?.type === 'aws:cloudformation:stack').length;
      } catch {
        stacks = 0;
      }
      if (stacks === 0) {
        return { status: 'not-run', findings: null, blocker: { class: 'not-yet-delivered', detail: 'no stack synthesized' }, ...meta };
      }
      return { status: 'passed', findings: 0, blocker: null, ...meta, notes: [...meta.notes, `stacks: ${stacks}`] };
    } finally {
      removeNonceFile();
      rmSync(out, { recursive: true, force: true });
    }
  }

  const inProcess = {
    'node-engine': () => nodeEngine(ctx),
    'ignore-rules': () => ignoreRules(ctx),
    'manifest-pins': () => manifestPins(ctx),
    'manifest-specifiers': () => manifestSpecifiers(ctx),
    'config-scan': () => configScan(ctx),
    'secret-scan': () => secretScan(ctx),
    'forbidden-terms': () => forbiddenTerms(ctx),
    'bundle-scan-source': () => bundleScanSource(ctx),
    'import-graph': () => importGraph(ctx),
    'scope-consistency': () => scopeConsistency(ctx),
    lockfile: () => lockfileRow(),
    coverage: () => {
      const scope = configs['coverage-scope'];
      return scope.ok ? evaluateCoverage({ root, scope: scope.value }) : configFailure(scope.error);
    },
    'bundle-scan-dist': () => bundleScanDist(ctx),
    'licence-list': () => licenceRow(),
  };

  function readLock() {
    const abs = join(root, 'package-lock.json');
    if (!existsSync(abs)) return { lock: null };
    try {
      return { lock: JSON.parse(readFileSync(abs, 'utf8')) };
    } catch {
      return { lock: null, parseError: true };
    }
  }

  function lockfileRow() {
    const floors = configs['version-floors'];
    const hosts = configs['registry-hosts'];
    if (!floors.ok) return configFailure(floors.error);
    if (!hosts.ok) return configFailure(hosts.error);
    const manifests = [];
    for (const rel of ctx.files.filter((f) => /(^|\/)package\.json$/.test(f))) {
      const j = loadJson(root, rel);
      if (j.ok) manifests.push({ rel, json: j.value });
    }
    let npmrcText = null;
    try {
      npmrcText = readFileSync(join(root, '.npmrc'), 'utf8');
    } catch {
      npmrcText = null;
    }
    return checkLockfile({ ...readLock(), manifests, floors: floors.value, npmrcText, hostEntries: hosts.value, now: ctx.now });
  }

  function licenceRow() {
    const { lock } = readLock();
    const data = buildLicences(lock, ctx.now.toISOString());
    if (data.packages.length === 0) {
      return { status: 'not-run', findings: null, blocker: { class: 'not-yet-delivered', detail: '0 packages in the lockfile; nothing listed' }, notes: [], inputsEvaluated: 0 };
    }
    state.licences = data;
    const flagged = data.packages.filter((p) => p.flagged).length;
    return { status: 'passed', findings: flagged, blocker: null, notes: [`packages: ${data.packages.length}`, `flagged: ${flagged}`], inputsEvaluated: data.packages.length };
  }

  async function executeRow(row) {
    const { seconds, note } = timeoutFor(row, env);
    const startedAt = now().toISOString();
    const t0 = Date.now();
    state.current = row.id;
    state.lastExit = null;
    rowDeadline = row.kind === 'in-process' ? t0 + seconds * 1000 : Infinity;
    let result;
    try {
      if (SCAN_LIMIT_ROWS.has(row.id) && !scanLimits.ok) result = configFailure(scanLimits.error);
      else result = row.kind === 'command' ? await commandRow(row, seconds) : await inProcess[row.id]();
    } catch (err) {
      if (err?.code === 'DEADLINE' && err.kind === 'total') throw err;
      result =
        err?.code === 'DEADLINE'
          ? { status: 'failed', findings: 1, blocker: null, notes: ['scan-deadline'] }
          : { status: 'failed', findings: 1, blocker: null, notes: [`internal-error: ${err?.name ?? 'Error'}`] };
    }
    rowDeadline = Infinity;
    if (note) result = { ...result, notes: [...(result.notes ?? []), note] };
    const exitCode = result.exitCode ?? state.lastExit;
    const durationMs = Date.now() - t0;
    const run = { command: commandText(row), exitCode, startedAt, durationMs };
    try {
      return createRow(row, result, run, root);
    } catch (err) {
      return createRow(row, { status: 'failed', findings: 1, blocker: null, notes: [`report-guard: ${err.message}`] }, run, root);
    }
  }

  async function loop() {
    for (const row of CATALOGUE) {
      if (state.aborted) return;
      const blocked = row.prerequisites
        .map((id) => rows.find((r) => r.id === id))
        .find((r) => !r || r.status !== 'passed');
      const out = blocked ? prerequisiteRow(row, blocked.id, blocked.status) : await executeRow(row);
      if (state.aborted) return;
      rows.push(out);
      print(`[${out.status}] ${out.id}${out.blocker ? ` (${out.blocker.class}: ${out.blocker.detail})` : ''}\n`);
    }
  }

  let exitReason = 'completed';
  let timer;
  const watchdog = new Promise((resolve) => {
    timer = setTimeout(() => resolve('watchdog'), total.seconds * 1000);
  });

  // SIGINT and SIGTERM (security design 5.6). The handler runs synchronously and in this order:
  // remove this run's nonce file, kill the current child, mark the run aborted, and settle the
  // `signalled` promise. A running in-process scan stops at its next tick.
  let resolveSignal;
  const signalled = new Promise((resolve) => {
    resolveSignal = resolve;
  });
  const handlers = ['SIGINT', 'SIGTERM'].map((name) => {
    const handler = () => {
      removeNonceFile();
      try {
        state.kill?.();
      } catch {
        // The child is already gone.
      }
      state.aborted = true;
      resolveSignal({ signal: name });
    };
    signals.once(name, handler);
    return [name, handler];
  });

  const interrupted = (spec, signal) =>
    createRow(
      spec,
      { status: 'not-run', findings: null, blocker: { class: 'environment', detail: `interrupted: ${signal}` }, notes: [] },
      spec.id === state.current ? { command: commandText(spec), exitCode: null, startedAt: nowDate.toISOString(), durationMs: Date.now() - runStarted } : null,
      root,
    );

  try {
    const outcome = await Promise.race([loop().then(() => 'done'), watchdog, signalled]);
    if (outcome === 'watchdog') {
      state.aborted = true;
      exitReason = 'timeout';
      try {
        state.kill?.();
      } catch {
        // The child is already gone.
      }
      if (state.current && !rows.some((r) => r.id === state.current)) {
        const spec = CATALOGUE.find((r) => r.id === state.current);
        const expired =
          spec.timeout.onExpiry === 'failed'
            ? createRow(spec, { status: 'failed', findings: 1, blocker: null, notes: [`total-run watchdog after ${total.seconds} s`] }, { command: commandText(spec), exitCode: null, startedAt: nowDate.toISOString(), durationMs: Date.now() - runStarted }, root)
            : watchdogRow(spec, total.seconds);
        rows.push(expired);
      }
      for (const spec of CATALOGUE) if (!rows.some((r) => r.id === spec.id)) rows.push(watchdogRow(spec, total.seconds));
    } else if (outcome !== 'done') {
      // The exit reasons of the report schema are a closed list, so a signal is an
      // internal-error with every unfinished row not-run (class environment).
      exitReason = 'internal-error';
      for (const spec of CATALOGUE) if (!rows.some((r) => r.id === spec.id)) rows.push(interrupted(spec, outcome.signal));
    }
  } catch (err) {
    exitReason = err?.code === 'DEADLINE' ? 'timeout' : 'internal-error';
    for (const spec of CATALOGUE) if (!rows.some((r) => r.id === spec.id)) rows.push(watchdogRow(spec, total.seconds));
  } finally {
    clearTimeout(timer);
    for (const [name, handler] of handlers) signals.removeListener(name, handler);
    removeNonceFile();
  }

  const { approvalConfig, lines } = approvalSummary(root, ctx.now);
  const npmAgent = /^npm\/(\S+)/.exec(env.npm_config_user_agent ?? '');
  const build = (rowsNow) =>
    buildReport({
      rows: rowsNow,
      exitReason,
      node: process.version,
      npm: npmAgent ? npmAgent[1] : null,
      fileListSource: fileList.source,
      pinsVerifiedByInstall: rowsNow.some((r) => r.id === 'install' && r.status === 'passed') && rowsNow.some((r) => r.id === 'lockfile' && r.status === 'passed'),
      sourceRevision: gitOutput(root, ['rev-parse', 'HEAD']),
      workingTreeDirty: (() => {
        const s = gitOutput(root, ['status', '--porcelain']);
        return s === null ? null : s.length > 0;
      })(),
      approvalConfig,
      now: ctx.now,
    });
  let report = build(rows);
  mkdirSync(join(root, 'reports'), { recursive: true });
  const write = () => {
    writeAtomic(root, 'reports/verify.json', `${JSON.stringify(report, null, 2)}\n`);
    writeAtomic(root, 'reports/verify.md', renderMarkdown(report, lines));
    if (state.licences) writeAtomic(root, 'reports/licences.json', `${JSON.stringify(state.licences, null, 2)}\n`);
  };
  write();

  // Self-scan: the report files themselves must not hold a secret-shaped string.
  const reportFiles = readdirSync(join(root, 'reports')).filter((n) => !n.includes('.tmp-')).map((n) => `reports/${n}`);
  const self = await secretScan({ ...ctx, files: reportFiles, skippedFromList: [], tick: undefined });
  if (self.status === 'failed') {
    const withheld = rows.map((r) =>
      r.id === 'secret-scan'
        ? { ...r, status: 'failed', findings: (r.findings ?? 0) + self.findings, notes: [...r.notes, 'self-scan: a report file held a secret-shaped string; excerpts withheld'], excerpt: null }
        : { ...r, excerpt: null, notes: [] },
    );
    rows.splice(0, rows.length, ...withheld);
    report = build(rows);
    write();
  }
  report.exitCode = computeExitCode(rows, exitReason);
  report.summary = summarise(rows);
  return { report, exitCode: report.exitCode };
}
