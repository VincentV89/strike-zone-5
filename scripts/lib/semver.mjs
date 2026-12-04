// Small in-script semver helper (no `semver` package, so verify stays dependency-free).

const EXACT = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Parse a full MAJOR.MINOR.PATCH version. Returns null for anything else. */
export function parseVersion(text) {
  if (typeof text !== 'string') return null;
  const m = EXACT.exec(text.trim());
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ?? null };
}

export function isExactVersion(text) {
  return typeof text === 'string' && EXACT.test(text);
}

/** Compare two parsed versions. A pre-release sorts below the same release. */
export function compareParsed(a, b) {
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1;
  }
  if (a.pre === b.pre) return 0;
  if (a.pre === null) return 1;
  if (b.pre === null) return -1;
  return a.pre < b.pre ? -1 : 1;
}

/** Compare two version strings. Throws if either cannot be parsed. */
export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) throw new Error(`cannot compare versions: ${String(a)} and ${String(b)}`);
  return compareParsed(pa, pb);
}

function upperBoundForCaret(v) {
  if (v.major > 0) return { major: v.major + 1, minor: 0, patch: 0, pre: null };
  if (v.minor > 0) return { major: 0, minor: v.minor + 1, patch: 0, pre: null };
  return { major: 0, minor: 0, patch: v.patch + 1, pre: null };
}

function satisfiesComparator(version, token) {
  const m = /^(\^|>=|<=|>|<|=)?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(token);
  if (!m) return null;
  const target = parseVersion(m[2]);
  if (!target) return null;
  const op = m[1] ?? '=';
  const cmp = compareParsed(version, target);
  switch (op) {
    case '^':
      return cmp >= 0 && compareParsed(version, upperBoundForCaret(target)) < 0;
    case '>=':
      return cmp >= 0;
    case '<=':
      return cmp <= 0;
    case '>':
      return cmp > 0;
    case '<':
      return cmp < 0;
    default:
      return cmp === 0;
  }
}

/**
 * Evaluate a small range grammar: alternatives joined by `||`, each a space-separated AND of
 * comparators (`^`, `>=`, `>`, `<=`, `<`, `=` or a bare version). Returns `true`, `false`, or
 * `null` when the range or the version cannot be parsed (callers treat null as a failure).
 */
export function satisfiesRange(versionText, range) {
  const version = parseVersion(String(versionText).replace(/^v/, ''));
  if (!version || typeof range !== 'string' || range.trim() === '') return null;
  let sawUnparseable = false;
  for (const alternative of range.split('||')) {
    const tokens = alternative.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) {
      sawUnparseable = true;
      continue;
    }
    let all = true;
    for (const token of tokens) {
      const r = satisfiesComparator(version, token);
      if (r === null) {
        sawUnparseable = true;
        all = false;
        break;
      }
      if (!r) all = false;
    }
    if (all) return true;
  }
  return sawUnparseable ? null : false;
}
