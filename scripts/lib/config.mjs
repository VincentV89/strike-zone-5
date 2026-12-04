// Config loading with fail-closed validation (P-1, DS-11).
// A missing or malformed gating config is an error that the owning check turns into `failed`.
// It is never treated as an empty list.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isExactVersion } from './semver.mjs';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function parseDate(value) {
  if (typeof value !== 'string' || !DATE_ONLY.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function loadJson(root, relPath) {
  try {
    return { ok: true, value: JSON.parse(readFileSync(join(root, relPath), 'utf8')) };
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? err.code : 'parse-error';
    return { ok: false, error: `${relPath}: ${String(code)}` };
  }
}

const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * Approver-owned entries need a non-empty `approvedBy` and an `addedOn` that is a valid date
 * not in the future (P-7). Returns a reason string when the entry is not valid, else null.
 */
export function approvalProblem(entry, now) {
  if (!entry || typeof entry !== 'object') return 'entry is not an object';
  if (!isNonEmptyString(entry.approvedBy)) return 'approvedBy is empty';
  const added = parseDate(entry.addedOn);
  if (!added) return 'addedOn is not a valid date (YYYY-MM-DD)';
  if (added.getTime() > now.getTime()) return 'addedOn is in the future';
  return null;
}

/** Split entries into valid ones and ignored ones (with a reason). Requires every field. */
export function filterApproved(entries, requiredFields, now) {
  const valid = [];
  const ignored = [];
  entries.forEach((entry, index) => {
    const missing = requiredFields.find((f) => !isNonEmptyString(entry?.[f]));
    const reason = missing ? `${missing} is empty` : approvalProblem(entry, now);
    if (reason) ignored.push({ index, reason });
    else valid.push(entry);
  });
  return { valid, ignored };
}

const requireArray = (v, name) => (Array.isArray(v) ? null : `${name} must be an array`);

const VALIDATORS = {
  'version-floors': (v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return 'must be an object';
    for (const [name, version] of Object.entries(v)) {
      if (!isExactVersion(version)) return `floor for ${name} is not an exact version`;
    }
    return null;
  },
  'audit-waivers': (v) => requireArray(v, 'audit-waivers'),
  'url-allowlist': (v) => requireArray(v, 'url-allowlist'),
  'registry-hosts': (v) => requireArray(v, 'registry-hosts'),
  'forbidden-terms-exclude': (v) => requireArray(v, 'forbidden-terms-exclude'),
  'forbidden-terms': (v) => {
    const notArray = requireArray(v, 'forbidden-terms');
    if (notArray) return notArray;
    if (v.length === 0) return 'forbidden-terms must list at least one term';
    return v.every((t) => isNonEmptyString(t?.term)) ? null : 'every entry needs a term';
  },
  'scan-limits': (v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return 'must be an object';
    if (!Number.isInteger(v.maxTextFileBytes) || v.maxTextFileBytes < 1024) {
      return 'maxTextFileBytes must be an integer of at least 1024';
    }
    return requireArray(v.skipList, 'skipList');
  },
  'coverage-scope': (v) => {
    if (!v || typeof v !== 'object') return 'must be an object';
    if (!Array.isArray(v.excludedSuffixes) || !Array.isArray(v.excludedFiles)) {
      return 'excludedSuffixes and excludedFiles must be arrays';
    }
    if (!Array.isArray(v.entries)) return 'entries must be an array';
    for (const e of v.entries) {
      if (!isNonEmptyString(e?.dir) || !isNonEmptyString(e?.owner)) return 'entry needs dir, owner';
      if (!['core', 'excluded'].includes(e.kind)) return `bad kind for ${e.dir}`;
      if (!['active', 'planned'].includes(e.status)) return `bad status for ${e.dir}`;
    }
    return null;
  },
  layers: (v) => {
    if (!v || !Array.isArray(v.layers) || v.layers.length === 0) return 'layers must be a list';
    const seen = new Set();
    for (const layer of v.layers) {
      if (!isNonEmptyString(layer?.id) || !Array.isArray(layer.dirs)) return 'bad layer entry';
      for (const dir of layer.dirs) {
        if (seen.has(dir)) return `directory ${dir} appears in two layers`;
        seen.add(dir);
      }
    }
    return null;
  },
};

/** Load and validate one config file by short name. Returns `{ ok, value | error }`. */
export function loadConfig(root, name) {
  const validator = VALIDATORS[name];
  if (!validator) return { ok: false, error: `unknown config ${name}` };
  const rel = name === 'layers' ? 'config/layers.json' : `config/${name}.json`;
  const loaded = loadJson(root, rel);
  if (!loaded.ok) return loaded;
  const problem = validator(loaded.value);
  return problem ? { ok: false, error: `${rel}: ${problem}` } : loaded;
}

export const APPROVER_OWNED_CONFIGS = [
  'audit-waivers',
  'url-allowlist',
  'scan-limits',
  'forbidden-terms-exclude',
  'registry-hosts',
];

/** Layer table helpers: directory name -> rank (L0 is 0). */
export function layerRanks(layersConfig) {
  const ranks = new Map();
  layersConfig.layers.forEach((layer, rank) => {
    for (const dir of layer.dirs) ranks.set(dir, rank);
  });
  return ranks;
}

/** Integer timeout override from the environment. Out-of-range values are ignored (DS-16). */
export function parseTimeoutEnv(env, name, defaultSeconds, min = 10, max = 3600) {
  const raw = env[name];
  if (raw === undefined || raw === '') return { seconds: defaultSeconds, note: null };
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    if (n >= min && n <= max) return { seconds: n, note: null };
  }
  return { seconds: defaultSeconds, note: 'timeout-env-invalid' };
}
