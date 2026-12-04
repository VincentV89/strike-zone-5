import { afterEach, describe, expect, it } from 'vitest';
import {
  configScan, forbiddenTerms, ignoreRules, manifestPins, manifestSpecifiers, nodeEngine,
  scopeConsistency,
} from './static-scans.mjs';
import { cleanupRepos, fake, makeRepo, scanContext } from './test-support.mjs';

afterEach(cleanupRepos);

const names = (r) => r.notes.filter((n) => n.startsWith('finding:')).join('\n');
const ctxFor = (files, configs) => {
  const root = makeRepo(files);
  return scanContext(root, Object.keys(files).sort(), configs);
};

const GOOD_IGNORE = '.env*\n.aws/\n*.pem\nnode_modules/\ncoverage/\nreports/\ncdk.out/\nweb/dist/\n';

describe('node-engine', () => {
  const files = { 'package.json': JSON.stringify({ engines: { node: '^22.12.0 || >=24.0.0' } }) };
  it('passes the observed Node 24 and Node 22.12', () => {
    expect(nodeEngine(ctxFor(files), 'v24.19.0').status).toBe('passed');
    expect(nodeEngine(ctxFor(files), 'v22.12.0').status).toBe('passed');
  });
  it('fails Node 20 and Node 21, never not-run', () => {
    expect(nodeEngine(ctxFor(files), 'v20.19.0').status).toBe('failed');
    expect(nodeEngine(ctxFor(files), 'v21.7.0').status).toBe('failed');
  });
  it('fails when engines.node is missing', () => {
    expect(nodeEngine(ctxFor({ 'package.json': '{}' }), 'v24.0.0').status).toBe('failed');
  });
});

describe('ignore-rules (SEC-WF-02)', () => {
  it('passes the committed policy', () => {
    const r = ignoreRules(ctxFor({ '.gitignore': GOOD_IGNORE, '.npmrc': 'save-exact=true\n' }));
    expect(r.status).toBe('passed');
  });
  it('fails on a missing entry, a missing save-exact and an auth line', () => {
    const r = ignoreRules(
      ctxFor({ '.gitignore': '.env*\n', '.npmrc': `${fake.npmAuthLine()}\nregistry=http://example.test/\n` }),
    );
    expect(r.status).toBe('failed');
    const text = names(r);
    expect(text).toContain('missing-entry:web/dist/');
    expect(text).toContain('missing-save-exact');
    expect(text).toContain('npm-auth-line');
    expect(text).toContain('registry-not-https');
  });
  it('allows an environment reference instead of a token', () => {
    const ref = ['//registry.npmjs.org/:_auth', 'Token=${NPM_TOKEN}'].join('');
    const r = ignoreRules(ctxFor({ '.gitignore': GOOD_IGNORE, '.npmrc': `save-exact=true\n${ref}\n` }));
    expect(r.status).toBe('passed');
  });
  it('fails when a file is missing', () => {
    expect(ignoreRules(ctxFor({ '.gitignore': GOOD_IGNORE })).status).toBe('failed');
  });
});

describe('manifest-pins and manifest-specifiers (VT-4)', () => {
  const manifest = (deps, extra = {}) => JSON.stringify({ name: 'x', devDependencies: deps, ...extra });
  it('accepts exact pins and enforces the floor', () => {
    const ok = ctxFor({ 'package.json': manifest({ 'aws-cdk-lib': '2.156.0' }) }, { 'version-floors': { 'aws-cdk-lib': '2.156.0' } });
    expect(manifestPins(ok).status).toBe('passed');
    const low = ctxFor({ 'package.json': manifest({ 'aws-cdk-lib': '2.155.9' }) }, { 'version-floors': { 'aws-cdk-lib': '2.156.0' } });
    expect(names(manifestPins(low))).toContain('below-floor:aws-cdk-lib');
  });
  it('rejects ranges, tags and unparseable versions', () => {
    for (const bad of ['^1.0.0', '~1.0.0', '>=1.0.0', '*', 'latest', '1.x', '1.0.0 || 2.0.0', 'next']) {
      const r = manifestPins(ctxFor({ 'package.json': manifest({ a: bad }) }));
      expect(r.status).toBe('failed');
    }
  });
  it('fails closed when version-floors is missing or malformed', () => {
    const ctx = ctxFor({ 'package.json': manifest({ a: '1.0.0' }) });
    ctx.configs['version-floors'] = { ok: false, error: 'config/version-floors.json: ENOENT' };
    expect(manifestPins(ctx).status).toBe('failed');
  });
  it('is not-run for 0 manifests', () => {
    expect(manifestPins(ctxFor({ 'a.txt': 'x' })).status).toBe('not-run');
  });
  it('rejects git, http and file sources, foreign npm aliases and publishConfig.registry', () => {
    const deps = {
      a: 'github:user/repo',
      b: 'git+https://example.test/x.git',
      c: 'https://example.test/x.tgz',
      d: 'file:../x',
      e: 'npm:other@1.0.0',
    };
    const r = manifestSpecifiers(
      ctxFor({ 'package.json': manifest(deps, { publishConfig: { registry: 'https://example.test/' } }) }),
    );
    const text = names(r);
    for (const n of ['a', 'b', 'c', 'd', 'e']) expect(text).toContain(`:${n}`);
    expect(text).toContain('publishConfig-registry');
  });
  it('records install scripts and passes clean manifests', () => {
    const r = manifestSpecifiers(
      ctxFor({ 'package.json': manifest({ a: '1.0.0' }, { scripts: { postinstall: 'node x.js' } }) }),
    );
    expect(r.status).toBe('passed');
    expect(r.notes.join('\n')).toContain('install-script: package.json postinstall');
  });
});

describe('config-scan (VT-5)', () => {
  it('flags account binding keys, a 12-digit id and VITE_ variables', () => {
    const r = configScan(
      ctxFor({
        'infra/cdk.json': JSON.stringify({ app: 'x', context: { account: 'x' }, note: '123456789012' }),
        'web/src/main.ts': 'const k = import.meta.env.VITE_API_KEY;',
      }),
    );
    const text = names(r);
    expect(text).toContain('account-binding-key:context.account');
    expect(text).toContain('twelve-digit-number');
    expect(text).toContain('vite-variable');
  });
  it('flags a widened envPrefix but not the test-seam variable names', () => {
    const bad = configScan(ctxFor({ 'web/vite.config.ts': "export default { envPrefix: ['X_'] };" }));
    expect(names(bad)).toContain('env-prefix-widened');
    const ok = configScan(
      ctxFor({
        'infra/cdk.json': JSON.stringify({ app: 'node x', build: 'SZ_SKIP_WEB_BUILD SZ_SITE_ASSET_PATH' }),
        'web/vite.config.ts': '// no envPrefix here\nexport default {};',
      }),
    );
    expect(ok.status).toBe('passed');
  });
  it('treats an oversize config as a finding', () => {
    const ctx = ctxFor({ 'infra/cdk.json': '{"app":"x"}' }, { 'scan-limits': { maxTextFileBytes: 1024, skipList: [] } });
    ctx.configs['scan-limits'].value.maxTextFileBytes = 4;
    expect(names(configScan(ctx))).toContain('skipped:too-large');
  });
  it('fails closed on a malformed scan-limits file', () => {
    const ctx = ctxFor({ 'infra/cdk.json': '{}' });
    ctx.configs['scan-limits'] = { ok: false, error: 'bad' };
    expect(configScan(ctx).status).toBe('failed');
  });
});

describe('forbidden-terms (VT-16)', () => {
  const term = fake.forbiddenTerm();
  it('finds a term in a name and in contents, of any file type, and in a large file', async () => {
    const big = Buffer.concat([Buffer.alloc(2 * 1024 * 1024, 0x20), Buffer.from(term.toUpperCase())]);
    const r = await forbiddenTerms(
      ctxFor({ [`web/${term}.txt`]: 'x', 'web/a.png': Buffer.from(`\0${term}`), 'web/big.txt': big }),
    );
    const text = names(r);
    expect(text).toContain('forbidden-term-in-name-0');
    expect(text).toContain('web/a.png');
    expect(text).toContain('web/big.txt');
  });
  it('excludes .aidlc/ and aidlc-docs/ for this check only, and the terms file itself', async () => {
    const r = await forbiddenTerms(
      ctxFor({
        '.aidlc/rules.md': term,
        'aidlc-docs/x.md': term,
        'config/forbidden-terms.json': term,
        'web/ok.ts': 'fine',
      }),
    );
    expect(r.status).toBe('passed');
    expect(r.notes).toContain('methodology-dirs-excluded');
  });
  it('honours wholeWord terms', async () => {
    const word = ['cs', 'go'].join('');
    const wc = { 'forbidden-terms': [{ term: word, wholeWord: true }] };
    expect((await forbiddenTerms(ctxFor({ 'web/a.txt': `${word}ing` }, wc))).status).toBe('passed');
    expect((await forbiddenTerms(ctxFor({ 'web/a.txt': `play ${word} now` }, wc))).status).toBe('failed');
  });
  it('rejects an exclusion of a shipped path and ignores one without approvedBy', async () => {
    const good = { reason: 'doc', approvedBy: 'Reviewer', addedOn: '2026-01-01' };
    const r1 = await forbiddenTerms(
      ctxFor({ 'web/a.txt': term }, { 'forbidden-terms-exclude': [{ path: 'web/', ...good }] }),
    );
    expect(names(r1)).toContain('exclusion-covers-shipped-path:web/');
    const r2 = await forbiddenTerms(
      ctxFor({ 'docs/a.md': term }, { 'forbidden-terms-exclude': [{ path: 'docs/', ...good, approvedBy: '' }] }),
    );
    expect(r2.status).toBe('failed');
    const r3 = await forbiddenTerms(
      ctxFor({ 'docs/a.md': term, 'web/ok.ts': 'fine' }, { 'forbidden-terms-exclude': [{ path: 'docs/', ...good }] }),
    );
    expect(r3.status).toBe('passed');
    const r4 = await forbiddenTerms(
      ctxFor({ 'README.md': term }, { 'forbidden-terms-exclude': [{ path: 'README.md', ...good }] }),
    );
    expect(names(r4)).toContain('exclusion-covers-shipped-path:README.md');
  });
  it('fails closed on a missing terms file', async () => {
    const ctx = ctxFor({ 'a.txt': 'x' });
    ctx.configs['forbidden-terms'] = { ok: false, error: 'missing' };
    expect((await forbiddenTerms(ctx)).status).toBe('failed');
  });
});

describe('scope-consistency (TSD-08)', () => {
  const scope = (entries) => ({ excludedSuffixes: ['.test.ts'], excludedFiles: [], entries });
  const entry = (dir, status = 'planned', kind = 'core') => ({ dir, kind, status, owner: 'u' });
  it('passes when disk, scope file and layer table agree', () => {
    const r = scopeConsistency(
      ctxFor({ 'web/src/low/.gitkeep': '', 'web/src/high/.gitkeep': '' }, { 'coverage-scope': scope([entry('low'), entry('high')]) }),
    );
    expect(r.status).toBe('passed');
  });
  it('flags an unclassified directory, a missing planned directory and an unlisted layer', () => {
    const r = scopeConsistency(
      ctxFor({ 'web/src/low/.gitkeep': '', 'web/src/extra/.gitkeep': '' }, { 'coverage-scope': scope([entry('low'), entry('high')]) }),
    );
    const text = names(r);
    expect(text).toContain('unclassified-directory');
    expect(text).toContain('planned-directory-missing');
  });
  it('flags an active entry with no source file', () => {
    const r = scopeConsistency(
      ctxFor(
        { 'web/src/low/a.test.ts': 'x', 'web/src/high/.gitkeep': '' },
        { 'coverage-scope': scope([entry('low', 'active'), entry('high')]) },
      ),
    );
    expect(names(r)).toContain('active-without-source');
  });
  it('accepts an active entry that has a non-test source file', () => {
    const r = scopeConsistency(
      ctxFor(
        { 'web/src/low/a.ts': 'export {};', 'web/src/high/.gitkeep': '' },
        { 'coverage-scope': scope([entry('low', 'active'), entry('high')]) },
      ),
    );
    expect(r.status).toBe('passed');
  });
  it('fails when the scope file is missing', () => {
    const ctx = ctxFor({ 'web/src/low/.gitkeep': '' });
    ctx.configs['coverage-scope'] = { ok: false, error: 'missing' };
    expect(scopeConsistency(ctx).status).toBe('failed');
  });
  it('a new unit needs one layer row and one scope row and no rule code (VT-13)', () => {
    const files = { 'web/src/low/.gitkeep': '', 'web/src/high/.gitkeep': '', 'web/src/fake-unit/.gitkeep': '' };
    const layers = { layers: [{ id: 'L0', dirs: ['low'] }, { id: 'L1', dirs: ['high', 'fake-unit'] }] };
    const r = scopeConsistency(
      ctxFor(files, { layers, 'coverage-scope': scope([entry('low'), entry('high'), entry('fake-unit')]) }),
    );
    expect(r.status).toBe('passed');
  });
});
