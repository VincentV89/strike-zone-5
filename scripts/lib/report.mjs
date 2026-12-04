// C-9: report builder (SEC-WF-12, TSD-14). There is no code path that writes `passed` by
// default: a passed row needs a run record, and a scan row needs at least one evaluated input.

import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { redactText } from './redactor.mjs';

export const SCHEMA_VERSION = '1';
const STATUSES = new Set(['passed', 'failed', 'not-run']);
const BLOCKER_CLASSES = new Set(['environment', 'timeout', 'not-yet-delivered', 'prerequisite']);
const MAX_NOTES = 60;
export const MANUAL_SCRIPT_INSTALL = 'MS-VERIFY-INSTALL';

/** Strip the repository root so a local user name does not leak into a shared report. */
export function stripRoot(text, root) {
  if (!root) return text;
  const forward = root.split('\\').join('/');
  return text.split(root).join('<repo>').split(forward).join('<repo>');
}

const clean = (text, root) => redactText(stripRoot(String(text), root));

/**
 * Create one row. Throws when the evidence does not support the status (SEC-WF-12).
 * @param {{ id: string, gating: boolean }} spec
 * @param {object} result  { status, findings, blocker, notes, inputsEvaluated?, excerpt?, redactionFailed? }
 * @param {{ command: string, exitCode: number|null, startedAt: string, durationMs: number }|null} run
 */
export function createRow(spec, result, run, root = '') {
  if (!STATUSES.has(result.status)) throw new Error(`row ${spec.id}: bad status ${result.status}`);
  if (result.status === 'passed') {
    if (!run) throw new Error(`row ${spec.id}: cannot be passed without a run record`);
    if (result.inputsEvaluated === 0) {
      throw new Error(`row ${spec.id}: cannot be passed with 0 inputs evaluated`);
    }
  }
  if (result.status === 'not-run') {
    if (!result.blocker || !BLOCKER_CLASSES.has(result.blocker.class)) {
      throw new Error(`row ${spec.id}: not-run needs a blocker class`);
    }
  }
  const blocker = result.blocker
    ? { class: result.blocker.class, detail: clean(result.blocker.detail ?? '', root) }
    : null;
  const notes = (result.notes ?? []).slice(0, MAX_NOTES).map((n) => clean(n, root));
  let excerpt = null;
  if (result.redactionFailed) excerpt = '[redaction failed, output withheld]';
  else if (typeof result.excerpt === 'string' && result.excerpt !== '') {
    excerpt = clean(result.excerpt, root);
  }
  if (result.redactionFailed) notes.push('redaction-failed');
  return {
    id: spec.id,
    status: result.status,
    gating: spec.gating,
    command: run?.command ?? `in-process:${spec.id}`,
    exitCode: run?.exitCode ?? null,
    startedAt: run?.startedAt ?? null,
    durationMs: run ? Math.round(run.durationMs) : null,
    findings: result.findings ?? null,
    blocker,
    manualScript:
      blocker?.class === 'environment' ? MANUAL_SCRIPT_INSTALL : (result.manualScript ?? null),
    notes,
    excerpt,
  };
}

/** A row whose prerequisite is not passed. Always not-run, class prerequisite. */
export function prerequisiteRow(spec, prereqId, prereqStatus) {
  return {
    id: spec.id,
    status: 'not-run',
    gating: spec.gating,
    command: `in-process:${spec.id}`,
    exitCode: null,
    startedAt: null,
    durationMs: null,
    findings: null,
    blocker: { class: 'prerequisite', detail: `requires ${prereqId} (${prereqStatus})` },
    manualScript: null,
    notes: [],
    excerpt: null,
  };
}

/** Rows that never started because the total-run watchdog fired. */
export function watchdogRow(spec, seconds) {
  return {
    ...prerequisiteRow(spec, '', ''),
    blocker: { class: 'timeout', detail: `total-run watchdog after ${seconds} s` },
  };
}

/** Pure function of the rows and the exit reason (security-design 5.7). */
export function computeExitCode(rows, exitReason = 'completed') {
  if (exitReason === 'timeout' || exitReason === 'internal-error') return 1;
  if (rows.some((r) => r.status === 'failed' && r.gating)) return 1;
  if (rows.length > 0 && rows.every((r) => r.status === 'passed')) return 0;
  if (rows.some((r) => r.status === 'not-run')) return 2;
  return rows.length === 0 ? 2 : 0;
}

export function summarise(rows) {
  return {
    passed: rows.filter((r) => r.status === 'passed').length,
    failed: rows.filter((r) => r.status === 'failed').length,
    notRun: rows.filter((r) => r.status === 'not-run').length,
    nonGatingFailures: rows.filter((r) => r.status === 'failed' && !r.gating).map((r) => r.id),
  };
}

export function buildReport({
  rows,
  exitReason = 'completed',
  node,
  npm = null,
  fileListSource = null,
  pinsVerifiedByInstall = false,
  sourceRevision = null,
  workingTreeDirty = null,
  approvalConfig = {},
  now,
}) {
  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: now.toISOString(),
    node,
    npm,
    exitCode: computeExitCode(rows, exitReason),
    exitReason,
    pinsVerifiedByInstall,
    fileListSource,
    sourceRevision,
    workingTreeDirty,
    approvalConfig,
    checks: rows,
    summary: summarise(rows),
  };
}

export function renderMarkdown(report, approvals = []) {
  const lines = [
    '# verify report',
    '',
    `Generated ${report.generatedAt} on node ${report.node}. Exit code ${report.exitCode} (${report.exitReason}).`,
    `Schema ${report.schemaVersion}. Pins verified by install: ${report.pinsVerifiedByInstall}.`,
    `Source revision: ${report.sourceRevision ?? 'unknown'}; working tree dirty: ${report.workingTreeDirty ?? 'unknown'}.`,
    '',
    '| Check | Status | Gating | Detail |',
    '|---|---|---|---|',
  ];
  for (const r of report.checks) {
    const detail = r.blocker
      ? `${r.blocker.class}: ${r.blocker.detail}`
      : `findings ${r.findings ?? '-'}`;
    lines.push(
      `| ${r.id} | ${r.status} | ${r.gating ? 'yes' : 'no'} | ${detail.replace(/\|/g, '/')} |`,
    );
  }
  lines.push(
    '',
    `Passed ${report.summary.passed}, failed ${report.summary.failed}, not run ${report.summary.notRun}.`,
    'A not-run row is not a pass. Each one is listed above with its blocker class.',
    '',
    '## Approval-gated config entries in effect',
    '',
  );
  if (approvals.length === 0) lines.push('None.');
  for (const a of approvals) lines.push(`- ${a}`);
  return `${lines.join('\n')}\n`;
}

export const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/** Write to a temporary name, then rename, so a reader never sees a half-written file. */
export function writeAtomic(root, relPath, content) {
  mkdirSync(join(root, 'reports'), { recursive: true });
  const finalPath = join(root, relPath);
  const tmp = `${finalPath}.tmp-${process.pid}`;
  writeFileSync(tmp, content, 'utf8');
  renameSync(tmp, finalPath);
}
