// C-8: `npm audit` evaluation and waivers (SEC-WF-05, security-design 5.3).
// Pure functions: the clock and the output are injected, so tests need no network.

import { approvalProblem, parseDate } from './config.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_WAIVER_DAYS = 90;

function waiverProblem(entry, now) {
  for (const f of ['advisoryId', 'package', 'workspace']) {
    if (typeof entry?.[f] !== 'string' || entry[f].trim() === '') return `${f} is empty`;
  }
  const base = approvalProblem(entry, now);
  if (base) return base;
  const added = parseDate(entry.addedOn);
  const expires = parseDate(entry.expires);
  if (!expires) return 'expires is not a valid date';
  if (expires.getTime() <= now.getTime()) return 'expired';
  if (expires.getTime() - added.getTime() > MAX_WAIVER_DAYS * DAY_MS) {
    return 'expires more than 90 days after addedOn';
  }
  if (expires.getTime() - now.getTime() > MAX_WAIVER_DAYS * DAY_MS) {
    return 'expires more than 90 days from now';
  }
  return null;
}

/** Waiver rules. Every failure ignores the entry; nothing here can make a row pass by default. */
export function evaluateWaivers(entries, now) {
  const valid = [];
  const ignored = [];
  entries.forEach((entry, index) => {
    const reason = waiverProblem(entry, now);
    if (reason) ignored.push({ index, reason });
    else valid.push(entry);
  });
  return { valid, ignored };
}

function parseJson(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

function advisoryIds(via) {
  const ids = [];
  if (via.source !== undefined) ids.push(String(via.source));
  const ghsa = /GHSA-[a-z0-9-]+/i.exec(via.url ?? '');
  if (ghsa) ids.push(ghsa[0]);
  return ids;
}

const SERIOUS = new Set(['high', 'critical']);

/**
 * Decide the row from npm output.
 * @returns {{ status: string, blocker: object|null, findings: number|null, notes: string[] }}
 */
export function evaluateAudit({ stdout, stderr, waivers, waiverFileError, workspace, now }) {
  if (waiverFileError) {
    return { status: 'failed', blocker: null, findings: 1, notes: ['waiver-file-invalid'] };
  }
  const parsed = parseJson(stdout) ?? parseJson(stderr);
  if (!parsed) {
    return { status: 'failed', blocker: null, findings: 1, notes: ['audit-output-not-json'] };
  }
  if (parsed.error && typeof parsed.error === 'object') {
    const code = typeof parsed.error.code === 'string' ? parsed.error.code : null;
    if (code === 'EAUDITNOLOCK') {
      return {
        status: 'not-run',
        blocker: { class: 'not-yet-delivered', detail: 'no lockfile' },
        findings: null,
        notes: [],
      };
    }
    if (code) {
      return {
        status: 'not-run',
        blocker: { class: 'environment', detail: code },
        findings: null,
        notes: [],
      };
    }
    return { status: 'failed', blocker: null, findings: 1, notes: ['audit-error-without-code'] };
  }
  if (!parsed.vulnerabilities || typeof parsed.vulnerabilities !== 'object') {
    return { status: 'failed', blocker: null, findings: 1, notes: ['audit-output-unrecognised'] };
  }
  const { valid, ignored } = evaluateWaivers(waivers, now);
  const notes = ignored.map((i) => `waiver-ignored: entry ${i.index} (${i.reason})`);
  const used = new Set();
  const memo = new Map();
  const isWaived = (name, trail = new Set()) => {
    if (memo.has(name)) return memo.get(name);
    if (trail.has(name)) return false;
    const vuln = parsed.vulnerabilities[name];
    if (!vuln) return false;
    const next = new Set(trail).add(name);
    const via = Array.isArray(vuln.via) ? vuln.via : [];
    const objects = via.filter((v) => v && typeof v === 'object');
    const refs = via.filter((v) => typeof v === 'string');
    let ok = objects.length + refs.length > 0;
    for (const adv of objects) {
      const hit = valid.find(
        (w) =>
          w.workspace === workspace &&
          w.package === (adv.name ?? name) &&
          advisoryIds(adv).includes(w.advisoryId),
      );
      if (hit) used.add(hit.advisoryId);
      else ok = false;
    }
    for (const ref of refs) if (!isWaived(ref, next)) ok = false;
    memo.set(name, ok);
    return ok;
  };
  const open = Object.entries(parsed.vulnerabilities)
    .filter(([, v]) => SERIOUS.has(v?.severity))
    .filter(([name]) => !isWaived(name))
    .map(([name]) => name);
  for (const id of used) notes.push(`waiver-applied: ${id}`);
  if (open.length > 0) {
    return {
      status: 'failed',
      blocker: null,
      findings: open.length,
      notes: [...notes, ...open.map((n) => `advisory: ${n}`)],
    };
  }
  return { status: 'passed', blocker: null, findings: 0, notes };
}
