// C-1: the single definition of secret shapes. The redactor, secret-scan and the dist scan
// all read this list, so the three cannot drift apart. Every "or more" quantifier is bounded
// (at most 255) so matching is linear and no pattern can backtrack catastrophically.
//
// Do not write a literal that matches one of these shapes anywhere else in the repository.
// Tests build their fixtures at run time by concatenating fragments.

export const SECRET_PATTERNS = Object.freeze([
  {
    id: 'aws-access-key-id',
    source: '(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])',
    flags: '',
  },
  {
    id: 'aws-secret-assignment',
    source: 'aws_secret_access_key["\']?\\s{0,8}[=:]\\s{0,8}["\']?[A-Za-z0-9/+=]{40}',
    flags: 'i',
  },
  {
    id: 'pem-private-key',
    source: '-----BEGIN(?: [A-Z]{1,20}){0,3} PRIVATE KEY-----',
    flags: '',
  },
  {
    id: 'npm-auth-line',
    source: '_auth(?:Token)?=(?!\\$\\{)[^\\s]{1,255}',
    flags: '',
  },
  {
    id: 'npm-token',
    source: '(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36}(?![A-Za-z0-9])',
    flags: '',
  },
  {
    id: 'github-token',
    source: '(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9]{36,255}(?![A-Za-z0-9])',
    flags: '',
  },
  {
    id: 'github-fine-grained-pat',
    source: '(?<![A-Za-z0-9])github_pat_\\w{22,255}',
    flags: '',
  },
  {
    id: 'slack-token',
    source: '(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,255}',
    flags: '',
  },
]);

/**
 * The PEM footer shape (security design 5.2). It sits next to the header on purpose, but it is
 * NOT a ninth secret id: it never enters SECRET_PATTERNS, so the secret scan and the id table of
 * the tests are unchanged. The redactor uses it to find where an inline key ends. The longest
 * footer is 88 characters.
 */
export const PEM_FOOTER_SOURCE = '-----END(?: [A-Z]{1,20}){0,3} PRIVATE KEY-----';

/** A fresh global regular expression for the PEM footer. */
export const compilePemFooter = () => new RegExp(PEM_FOOTER_SOURCE, 'g');

/** Longest possible match is well under this, so a 512-byte chunk overlap never misses one. */
export const MAX_PATTERN_SPAN = 512;

/** Compile fresh global regular expressions (callers must not share `lastIndex` state). */
export function compilePatterns() {
  return SECRET_PATTERNS.map((p) => ({ id: p.id, re: new RegExp(p.source, `${p.flags}g`) }));
}

/** Return `[{ patternId, index }]` for every match in `text`. Never returns the matched text. */
export function findSecretMatches(text) {
  const hits = [];
  for (const { id, re } of compilePatterns()) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      hits.push({ patternId: id, index: m.index });
      if (m[0].length === 0) re.lastIndex += 1;
    }
  }
  return hits;
}

export function patternById(id) {
  const p = SECRET_PATTERNS.find((x) => x.id === id);
  return p ? new RegExp(p.source, p.flags) : null;
}
