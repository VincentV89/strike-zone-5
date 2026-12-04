// Coverage evaluation (TSD-04, TSD-08). One scope definition (config/coverage-scope.json) is
// read by Vitest, by this check and by the scope test. A scope with 0 core files is not-run
// (no-vacuous-pass rule), never passed.

import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { toPosix } from './filelist.mjs';

export const COVERAGE_FLOOR_PERCENT = 80;

/** True when `rel` is a core-kind product file under the coverage scope. */
export function isCoreFile(rel, scope) {
  const m = /^web\/src\/([^/]+)\/.+\.tsx?$/.exec(rel);
  if (!m) return false;
  const entry = scope.entries.find((e) => e.dir === m[1]);
  if (!entry || entry.kind !== 'core') return false;
  if (scope.excludedFiles.includes(rel)) return false;
  return !scope.excludedSuffixes.some((suffix) => rel.endsWith(suffix));
}

/** Evaluate coverage/coverage-summary.json (Vitest json-summary reporter). */
export function evaluateCoverage({ root, scope, summaryPath = 'coverage/coverage-summary.json' }) {
  const abs = join(root, summaryPath);
  if (!existsSync(abs)) {
    return {
      status: 'not-run',
      findings: null,
      blocker: { class: 'prerequisite', detail: 'no coverage summary was produced by the test run' },
      notes: [],
      inputsEvaluated: 0,
    };
  }
  let summary;
  try {
    summary = JSON.parse(readFileSync(abs, 'utf8'));
  } catch {
    return { status: 'failed', findings: 1, blocker: null, notes: ['coverage-summary-unparseable'], inputsEvaluated: 0 };
  }
  let total = 0;
  let covered = 0;
  let files = 0;
  for (const [key, value] of Object.entries(summary)) {
    if (key === 'total') continue;
    const rel = toPosix(relative(root, key));
    if (!isCoreFile(rel, scope)) continue;
    files += 1;
    total += value?.lines?.total ?? 0;
    covered += value?.lines?.covered ?? 0;
  }
  if (files === 0 || total === 0) {
    return {
      status: 'not-run',
      findings: null,
      blocker: { class: 'not-yet-delivered', detail: '0 core files in scope; nothing measured' },
      notes: [],
      inputsEvaluated: 0,
    };
  }
  const percent = (covered / total) * 100;
  const note = `core line coverage ${percent.toFixed(2)}% over ${files} files (floor ${COVERAGE_FLOOR_PERCENT}%)`;
  return {
    status: percent >= COVERAGE_FLOOR_PERCENT ? 'passed' : 'failed',
    findings: percent >= COVERAGE_FLOOR_PERCENT ? 0 : 1,
    blocker: null,
    notes: [note],
    inputsEvaluated: files,
  };
}
