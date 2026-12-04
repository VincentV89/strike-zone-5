// Scan accounting rule (security-design 5.0). Every gating scan records what it evaluated,
// what it skipped and why, and what it found. A skipped input is never counted as evaluated and
// is itself a finding unless an approver-owned skip-list entry covers it.

import { approvalProblem } from './config.mjs';

const MAX_DETAIL_NOTES = 50;

export class ScanAccount {
  constructor() {
    this.evaluated = 0;
    this.skipped = [];
    this.findings = [];
    this.notes = [];
  }

  evaluate(count = 1) {
    this.evaluated += count;
  }

  skip(path, reason) {
    this.skipped.push({ path, reason });
  }

  find(file, rule, line = null) {
    this.findings.push({ file, rule, line });
  }

  note(text) {
    this.notes.push(text);
  }
}

function covers(entry, path) {
  if (typeof entry.path !== 'string' || entry.path === '') return false;
  return entry.path.endsWith('/') ? path.startsWith(entry.path) : entry.path === path;
}

/**
 * Turn an account into a check result.
 * @param {ScanAccount} acc
 * @param {{ skipList?: object[], now: Date, emptyDetail?: string }} options
 */
export function finishScan(acc, { skipList = [], now, emptyDetail } = {}) {
  const usable = skipList.filter(
    (e) => approvalProblem(e, now) === null && typeof e.reason === 'string' && e.reason.trim(),
  );
  const findings = [...acc.findings];
  const notes = [...acc.notes];
  for (const s of acc.skipped) {
    const entry = usable.find((e) => covers(e, s.path));
    if (entry) notes.push(`skip-approved: ${s.path} (${s.reason}) by ${entry.approvedBy}`);
    else findings.push({ file: s.path, rule: `skipped:${s.reason}`, line: null });
  }
  const detail = findings.slice(0, MAX_DETAIL_NOTES).map((f) => {
    const where = f.line ? `${f.file}:${f.line}` : f.file;
    return `finding: ${where} ${f.rule}`;
  });
  if (findings.length > MAX_DETAIL_NOTES) notes.push(`findings-truncated: ${findings.length}`);
  notes.push(...detail);
  if (findings.length > 0) {
    return { status: 'failed', findings: findings.length, blocker: null, notes, inputsEvaluated: acc.evaluated };
  }
  if (acc.evaluated === 0) {
    return {
      status: 'not-run',
      findings: null,
      blocker: {
        class: 'not-yet-delivered',
        detail: emptyDetail ?? '0 inputs evaluated; nothing was scanned',
      },
      notes,
      inputsEvaluated: 0,
    };
  }
  return { status: 'passed', findings: 0, blocker: null, notes, inputsEvaluated: acc.evaluated };
}

/** A result for a check whose configuration could not be loaded (P-1: fail closed). */
export function configFailure(error) {
  return {
    status: 'failed',
    findings: 1,
    blocker: null,
    notes: [`config-invalid: ${error}`],
    inputsEvaluated: 0,
  };
}
