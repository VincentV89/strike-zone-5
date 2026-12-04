// Test helpers. Secret-shaped and forbidden-term fixtures are built at run time by joining
// fragments, so no tracked file holds a literal that matches the repository's own scans (DS-6).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const fake = {
  awsKeyId: () => ['AK', 'IA', 'ABCDEFGHIJKLMNOP'].join(''),
  awsSecretAssignment: () => ['aws_secret', '_access_key', '=', 'A'.repeat(40)].join(''),
  pemBegin: () => ['-----', 'BEGIN ', 'RSA ', 'PRIVATE KEY', '-----'].join(''),
  pemEnd: () => ['-----', 'END ', 'RSA ', 'PRIVATE KEY', '-----'].join(''),
  npmAuthLine: () => ['_auth', 'Token', '=', 'abc123def456'].join(''),
  npmToken: () => ['npm', '_', 'x'.repeat(36)].join(''),
  githubToken: () => ['gh', 'p_', 'A'.repeat(36)].join(''),
  githubFineGrained: () => ['github', '_pat_', 'B'.repeat(30)].join(''),
  slackToken: () => ['xo', 'xb-', '1234567890-abcdef'].join(''),
  forbiddenTerm: () => ['counter', '-strike'].join(''),
};

const made = [];

/** Create a temporary repository directory from a map of relative path to text or Buffer. */
export function makeRepo(files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'sz-test-'));
  made.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return root;
}

export function cleanupRepos() {
  while (made.length > 0) rmSync(made.pop(), { recursive: true, force: true });
}

export const NOW = new Date('2026-12-04T00:00:00Z');

/** A scan context for a directory made by makeRepo. Configs are passed as `{ name: value }`. */
export function scanContext(root, files, configs = {}) {
  const ok = (value) => ({ ok: true, value });
  return {
    root,
    files,
    skippedFromList: [],
    now: NOW,
    skipList: [],
    configs: {
      'version-floors': ok({}),
      'url-allowlist': ok([]),
      'scan-limits': ok({ maxTextFileBytes: 64 * 1024 * 1024, skipList: [] }),
      'forbidden-terms': ok([{ term: fake.forbiddenTerm() }]),
      'forbidden-terms-exclude': ok([]),
      'coverage-scope': ok({ excludedSuffixes: ['.test.ts'], excludedFiles: [], entries: [] }),
      layers: ok({ layers: [{ id: 'L0', dirs: ['low'] }, { id: 'L1', dirs: ['high'] }] }),
      ...Object.fromEntries(Object.entries(configs).map(([k, v]) => [k, v && 'ok' in v ? v : ok(v)])),
    },
  };
}

/** The config files every scan context needs (used by tests that load the real repository). */
export const CONFIG_NAMES_FOR_TESTS = [
  'version-floors', 'audit-waivers', 'url-allowlist', 'registry-hosts', 'forbidden-terms',
  'forbidden-terms-exclude', 'scan-limits', 'coverage-scope', 'layers',
];
