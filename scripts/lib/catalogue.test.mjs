import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOGUE, assertCatalogueSafe, catalogueIds, commandText, timeoutFor } from './catalogue.mjs';
import { parseTimeoutEnv } from './config.mjs';

const EXPECTED_IDS = [
  'node-engine', 'ignore-rules', 'manifest-pins', 'manifest-specifiers', 'config-scan', 'secret-scan',
  'forbidden-terms', 'bundle-scan-source', 'import-graph', 'scope-consistency', 'install', 'lockfile',
  'format', 'lint', 'typecheck', 'test', 'coverage', 'build-web', 'bundle-scan-dist', 'cdk-synth',
  'licence-list', 'audit-web', 'audit-infra',
];

describe('check catalogue (TSD-07)', () => {
  it('is the closed list of 23 stable ids in the documented order', () => {
    expect(catalogueIds()).toEqual(EXPECTED_IDS);
  });
  it('lists every prerequisite before its dependent', () => {
    const seen = new Set();
    for (const row of CATALOGUE) {
      for (const p of row.prerequisites) expect(seen.has(p)).toBe(true);
      seen.add(row.id);
    }
  });
  it('gives the ten dependency-free rows no prerequisite, except lockfile', () => {
    for (const id of EXPECTED_IDS.slice(0, 10)) {
      expect(CATALOGUE.find((r) => r.id === id).prerequisites).toEqual([]);
    }
  });
  it('marks only licence-list and audit-infra as non-gating', () => {
    expect(CATALOGUE.filter((r) => !r.gating).map((r) => r.id)).toEqual(['licence-list', 'audit-infra']);
  });
  it('has no shell metacharacter or placeholder in any command argument', () => {
    expect(() => assertCatalogueSafe()).not.toThrow();
    for (const row of CATALOGUE) {
      for (const c of row.commands ?? []) {
        for (const arg of [c.file, ...c.args]) expect(arg).not.toMatch(/[;&|$`<>{}"']/);
      }
    }
  });
  it('runs every npx command with --no-install', () => {
    for (const row of CATALOGUE) {
      for (const c of row.commands ?? []) if (c.file === 'npx') expect(c.args[0]).toBe('--no-install');
    }
  });
  it('treats a network timeout as not-run and a local timeout as failed', () => {
    const by = (id) => CATALOGUE.find((r) => r.id === id).timeout.onExpiry;
    expect(by('install')).toBe('not-run');
    expect(by('audit-web')).toBe('not-run');
    for (const id of ['format', 'lint', 'typecheck', 'test', 'build-web', 'cdk-synth']) expect(by(id)).toBe('failed');
  });
  it('has the documented default deadlines', () => {
    const secs = (id) => CATALOGUE.find((r) => r.id === id).timeout.seconds;
    expect([secs('install'), secs('audit-web'), secs('format'), secs('cdk-synth'), secs('secret-scan')]).toEqual([600, 120, 600, 300, 120]);
  });
  it('gives the test row a 900 s default and keeps the run limit as the overall bound', () => {
    const test = CATALOGUE.find((r) => r.id === 'test');
    expect(timeoutFor(test, {}).seconds).toBe(900);
    expect(timeoutFor(test, { SZ_VERIFY_TIMEOUT_TEST_S: '3600' }).seconds).toBe(3600);
  });
  it('audits dev dependencies too, so the build toolchain (vite, esbuild, rollup) is covered', () => {
    for (const id of ['audit-web', 'audit-infra']) {
      const args = CATALOGUE.find((r) => r.id === id).commands[0].args;
      expect(args).not.toContain('--omit=dev');
      expect(args).toContain('--audit-level=high');
    }
  });
  it('passes the per-invocation no-publish context flag to cdk synth', () => {
    const args = CATALOGUE.find((r) => r.id === 'cdk-synth').commands[0].args;
    expect(args.slice(-2)).toEqual(['-c', 'sz-no-publish=true']);
  });
  it('records command text from the catalogue only', () => {
    expect(commandText(CATALOGUE.find((r) => r.id === 'install'))).toBe('npm ci');
    expect(commandText(CATALOGUE.find((r) => r.id === 'secret-scan'))).toBe('in-process:secret-scan');
  });
});

describe('timeout overrides (VT-9)', () => {
  it('accepts an integer in range and ignores anything else', () => {
    expect(parseTimeoutEnv({ X: '300' }, 'X', 120)).toEqual({ seconds: 300, note: null });
    for (const bad of ['9', '3601', 'abc', '1.5', '-5', '0x10']) {
      expect(parseTimeoutEnv({ X: bad }, 'X', 120)).toEqual({ seconds: 120, note: 'timeout-env-invalid' });
    }
    expect(parseTimeoutEnv({}, 'X', 120)).toEqual({ seconds: 120, note: null });
  });
  it('resolves a row deadline from its variable', () => {
    const install = CATALOGUE.find((r) => r.id === 'install');
    expect(timeoutFor(install, { SZ_VERIFY_TIMEOUT_INSTALL_S: '900' }).seconds).toBe(900);
    expect(timeoutFor(install, {}).seconds).toBe(600);
  });
});

describe('no-network invariant (VT-10)', () => {
  const dir = new URL('..', import.meta.url).pathname;
  const files = [
    ...readdirSync(join(dir, 'lib')).filter((f) => f.endsWith('.mjs')).map((f) => join(dir, 'lib', f)),
    ...readdirSync(dir).filter((f) => f.endsWith('.mjs')).map((f) => join(dir, f)),
  ].filter((f) => !f.endsWith('.test.mjs'));
  const ALLOWED = new Set([
    'node:fs', 'node:fs/promises', 'node:path', 'node:child_process', 'node:os', 'node:process',
    'node:url', 'node:crypto', 'node:util', 'node:string_decoder', 'node:timers/promises',
  ]);
  const importsOf = (text) =>
    [...text.matchAll(/^import\s[^;]*?\sfrom\s+['"]([^'"]+)['"]|^import\s+['"]([^'"]+)['"]/gm)].map(
      (m) => m[1] ?? m[2],
    );
  it('imports only the allowed Node built-ins or relative modules', () => {
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) {
      for (const spec of importsOf(readFileSync(f, 'utf8'))) {
        if (spec.startsWith('.')) continue;
        expect(`${f}: ${spec}`).toBe(ALLOWED.has(spec) ? `${f}: ${spec}` : `${f}: an allowed module`);
      }
    }
  });
  it('imports no network module and makes no fetch call', () => {
    const banned = ['http', 'https', 'http2', 'net', 'dgram', 'dns', 'tls'].flatMap((m) => [m, `node:${m}`]);
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const spec of importsOf(text)) expect(banned.includes(spec)).toBe(false);
      expect(/\bfetch\s*\(/.test(text)).toBe(false);
    }
  });
});
