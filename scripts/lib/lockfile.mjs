// C-11: lockfile checks (SEC-WF-04) and the licence list (SEC-WF-07, TSD-15).
// Everything here reads an already parsed lockfile, so it is testable without npm.

import { filterApproved } from './config.mjs';
import { compareVersions, isExactVersion } from './semver.mjs';

const DEFAULT_HOST = 'registry.npmjs.org';

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/** The registry host named by the committed .npmrc, else the public registry. */
export function npmrcRegistryHost(npmrcText) {
  for (const raw of String(npmrcText ?? '').split(/\r?\n/)) {
    const m = /^\s*registry\s*=\s*(\S+)/.exec(raw);
    if (m) return hostOf(m[1]);
  }
  return DEFAULT_HOST;
}

const lockKeyName = (key) => key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);

/**
 * @param {{ lock: object|null, parseError?: boolean, manifests: {rel:string,json:object}[],
 *   floors: Record<string,string>, npmrcText: string|null, hostEntries: object[], now: Date }} input
 */
export function checkLockfile({ lock, parseError, manifests, floors, npmrcText, hostEntries, now }) {
  if (parseError) return { status: 'failed', findings: 1, blocker: null, notes: ['lockfile-unparseable'], inputsEvaluated: 0 };
  if (!lock) {
    return {
      status: 'not-run',
      findings: null,
      blocker: {
        class: 'not-yet-delivered',
        detail: 'package-lock.json is absent: run `npm install` once with registry access and commit the lockfile',
      },
      notes: [],
      inputsEvaluated: 0,
    };
  }
  const findings = [];
  if (!(lock.lockfileVersion >= 3)) findings.push('lockfile-version-below-3');
  const packages = lock.packages ?? {};
  const entries = Object.entries(packages).filter(([key]) => key !== '');
  const { valid, ignored } = filterApproved(hostEntries, ['host', 'reason'], now);
  const allowed = new Set([npmrcRegistryHost(npmrcText), ...valid.map((e) => e.host)]);
  const badHosts = new Set();
  for (const [key, entry] of entries) {
    if (entry.link || !entry.resolved) continue;
    if (!String(entry.resolved).startsWith('https://')) findings.push(`resolved-not-https:${lockKeyName(key)}`);
    const host = hostOf(entry.resolved);
    if (!host || !allowed.has(host)) badHosts.add(host ?? 'unparseable');
  }
  for (const host of badHosts) findings.push(`resolved-host-not-allowed:${host}`);
  for (const { rel, json } of manifests) {
    for (const section of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      for (const name of Object.keys(json[section] ?? {})) {
        const has = Object.keys(packages).some((k) => k === `node_modules/${name}` || k.endsWith(`/node_modules/${name}`));
        if (!has) findings.push(`missing-lock-entry:${name} (${rel})`);
      }
    }
  }
  for (const [name, floor] of Object.entries(floors)) {
    for (const [key, entry] of entries) {
      if (lockKeyName(key) !== name || !key.includes('node_modules/')) continue;
      if (!isExactVersion(entry.version) || compareVersions(entry.version, floor) < 0) {
        findings.push(`resolved-below-floor:${name}`);
      }
    }
  }
  const notes = [
    ...ignored.map((i) => `registry-host-entry-ignored: entry ${i.index} (${i.reason})`),
    ...findings.map((f) => `finding: ${f}`),
  ];
  return {
    status: findings.length > 0 ? 'failed' : 'passed',
    findings: findings.length,
    blocker: null,
    notes,
    inputsEvaluated: entries.length,
  };
}

function resolveInLock(packages, fromKey, name) {
  let base = fromKey;
  for (;;) {
    const candidate = base ? `${base}/node_modules/${name}` : `node_modules/${name}`;
    if (packages[candidate]) return candidate;
    if (!base) return null;
    const cut = base.lastIndexOf('/node_modules/');
    base = cut === -1 ? '' : base.slice(0, cut);
  }
}

function reach(packages, startKey, includeDev) {
  const seen = new Set();
  const queue = [];
  const start = packages[startKey];
  const pushDeps = (entry, dev) => {
    const names = [
      ...Object.keys(entry?.dependencies ?? {}),
      ...Object.keys(entry?.optionalDependencies ?? {}),
      ...(dev ? Object.keys(entry?.devDependencies ?? {}) : []),
    ];
    return names;
  };
  const enqueue = (from, names) => {
    for (const name of names) {
      const key = resolveInLock(packages, from, name);
      if (key && !seen.has(key)) {
        seen.add(key);
        queue.push(key);
      }
    }
  };
  enqueue(startKey, pushDeps(start, includeDev));
  while (queue.length > 0) {
    const key = queue.shift();
    enqueue(key, pushDeps(packages[key], false));
  }
  return seen;
}

const SPDX = /^[A-Za-z0-9.+-]+(?:\s+(?:AND|OR|WITH)\s+[A-Za-z0-9.+-]+)*$/;

/** Build the licence list from a parsed lockfile (TSD-15). Strings only, no compatibility call. */
export function buildLicences(lock, generatedAt) {
  const packages = lock?.packages ?? {};
  const runtimeWeb = reach(packages, 'web', false);
  const runtimeInfra = reach(packages, 'infra', false);
  const out = [];
  for (const [key, entry] of Object.entries(packages)) {
    if (key === '' || entry.link || !key.includes('node_modules/')) continue;
    let workspace = 'root';
    let scope = 'dev';
    let shipped = false;
    if (runtimeWeb.has(key)) {
      workspace = 'web';
      scope = 'runtime';
      shipped = true;
    } else if (runtimeInfra.has(key)) {
      workspace = 'infra';
      scope = 'runtime';
    } else if (reach(packages, 'web', true).has(key)) {
      workspace = 'web';
    } else if (reach(packages, 'infra', true).has(key)) {
      workspace = 'infra';
    }
    const license = typeof entry.license === 'string' ? entry.license : null;
    let flagReason = null;
    if (license === null) flagReason = 'missing licence';
    else if (!SPDX.test(license)) flagReason = 'unrecognised licence string';
    out.push({
      name: lockKeyName(key),
      version: entry.version ?? null,
      workspace,
      scope,
      shipped,
      license,
      licenseSource: license === null ? 'missing' : 'package.json',
      hasInstallScript: entry.hasInstallScript === true,
      flagged: flagReason !== null,
      flagReason,
    });
  }
  out.sort((a, b) => (a.name + a.version).localeCompare(b.name + b.version));
  return { schemaVersion: '1', generatedAt, packages: out };
}
