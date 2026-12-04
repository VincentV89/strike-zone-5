import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { COVERAGE_FLOOR_PERCENT, evaluateCoverage, isCoreFile } from './coverage.mjs';
import { buildLicences, checkLockfile, npmrcRegistryHost } from './lockfile.mjs';
import { compareVersions, isExactVersion, parseVersion, satisfiesRange } from './semver.mjs';
import { cleanupRepos, makeRepo } from './test-support.mjs';

afterEach(cleanupRepos);

const NOW = new Date('2026-12-04T00:00:00Z');

describe('semver helper', () => {
  it('parses and compares exact versions', () => {
    expect(parseVersion('2.156.0')).toEqual({ major: 2, minor: 156, patch: 0, pre: null });
    expect(parseVersion('1.2')).toBeNull();
    expect(compareVersions('2.156.0', '2.156.0')).toBe(0);
    expect(compareVersions('2.155.9', '2.156.0')).toBe(-1);
    expect(compareVersions('10.0.0', '9.9.9')).toBe(1);
    expect(compareVersions('1.0.0-rc.1', '1.0.0')).toBe(-1);
    expect(() => compareVersions('x', '1.0.0')).toThrow('cannot compare');
  });
  it('recognises exact pins only', () => {
    for (const ok of ['1.0.0', '10.20.30', '1.0.0-beta.2']) expect(isExactVersion(ok)).toBe(true);
    for (const bad of ['^1.0.0', '1.0', '1.x', '', 'latest']) expect(isExactVersion(bad)).toBe(false);
  });
  it('evaluates the engines range ^22.12.0 || >=24.0.0', () => {
    const range = '^22.12.0 || >=24.0.0';
    expect(satisfiesRange('v24.19.0', range)).toBe(true);
    expect(satisfiesRange('v22.12.0', range)).toBe(true);
    expect(satisfiesRange('v22.99.1', range)).toBe(true);
    expect(satisfiesRange('v22.11.9', range)).toBe(false);
    expect(satisfiesRange('v23.0.0', range)).toBe(false);
    expect(satisfiesRange('v20.19.0', range)).toBe(false);
    expect(satisfiesRange('v25.1.0', range)).toBe(true);
    expect(satisfiesRange('v24.0.0', 'garbage')).toBeNull();
    expect(satisfiesRange('nonsense', range)).toBeNull();
  });
});

const lockOf = (packages, extra = {}) => ({ lockfileVersion: 3, packages: { '': {}, ...packages }, ...extra });
const pkg = (version, resolved, extra = {}) => ({ version, resolved, license: 'MIT', ...extra });
const manifests = [{ rel: 'infra/package.json', json: { dependencies: { 'aws-cdk-lib': '2.170.0' } } }];
const baseInput = (lock, over = {}) => ({
  lock, manifests, floors: { 'aws-cdk-lib': '2.156.0' }, npmrcText: 'save-exact=true\n', hostEntries: [], now: NOW, ...over,
});
const good = lockOf({ 'node_modules/aws-cdk-lib': pkg('2.170.0', 'https://registry.npmjs.org/aws-cdk-lib/-/aws-cdk-lib-2.170.0.tgz') });

describe('lockfile (VT-15)', () => {
  it('is not-run (not-yet-delivered) while no lockfile exists', () => {
    const r = checkLockfile(baseInput(null));
    expect(r.status).toBe('not-run');
    expect(r.blocker.class).toBe('not-yet-delivered');
    expect(r.blocker.detail).toContain('npm install');
  });
  it('fails an unparseable lockfile', () => {
    expect(checkLockfile(baseInput(null, { parseError: true })).status).toBe('failed');
  });
  it('passes a good lockfile', () => {
    expect(checkLockfile(baseInput(good)).status).toBe('passed');
  });
  it('fails an old lockfile version, a missing entry and a resolved version below the floor', () => {
    expect(checkLockfile(baseInput({ ...good, lockfileVersion: 2 })).status).toBe('failed');
    expect(checkLockfile(baseInput(lockOf({}))).notes.join('\n')).toContain('missing-lock-entry:aws-cdk-lib');
    const low = lockOf({ 'node_modules/aws-cdk-lib': pkg('2.155.0', 'https://registry.npmjs.org/x.tgz') });
    expect(checkLockfile(baseInput(low)).notes.join('\n')).toContain('resolved-below-floor:aws-cdk-lib');
  });
  it('fails a wholesale redirect to another host and a non-https URL', () => {
    const redirected = lockOf({ 'node_modules/aws-cdk-lib': pkg('2.170.0', 'https://mirror.example.test/x.tgz') });
    expect(checkLockfile(baseInput(redirected)).notes.join('\n')).toContain('resolved-host-not-allowed:mirror.example.test');
    const plain = lockOf({ 'node_modules/aws-cdk-lib': pkg('2.170.0', 'http://registry.npmjs.org/x.tgz') });
    expect(checkLockfile(baseInput(plain)).notes.join('\n')).toContain('resolved-not-https');
  });
  it('takes the allowed host from the committed .npmrc registry line', () => {
    const mirrored = lockOf({ 'node_modules/aws-cdk-lib': pkg('2.170.0', 'https://mirror.example.test/x.tgz') });
    const r = checkLockfile(baseInput(mirrored, { npmrcText: 'registry=https://mirror.example.test/\n' }));
    expect(r.status).toBe('passed');
    expect(npmrcRegistryHost('')).toBe('registry.npmjs.org');
    expect(npmrcRegistryHost('registry=https://m.example.test/a')).toBe('m.example.test');
  });
  it('honours a registry-hosts entry only with approvedBy', () => {
    const mirrored = lockOf({ 'node_modules/aws-cdk-lib': pkg('2.170.0', 'https://mirror.example.test/x.tgz') });
    const entry = { host: 'mirror.example.test', reason: 'mirror', approvedBy: 'Reviewer', addedOn: '2026-01-01' };
    expect(checkLockfile(baseInput(mirrored, { hostEntries: [entry] })).status).toBe('passed');
    expect(checkLockfile(baseInput(mirrored, { hostEntries: [{ ...entry, approvedBy: '' }] })).status).toBe('failed');
  });
  it('skips workspace links and entries with no resolved URL', () => {
    const lock = lockOf({
      'node_modules/aws-cdk-lib': pkg('2.170.0', 'https://registry.npmjs.org/x.tgz'),
      'node_modules/@strikezone/web': { resolved: 'web', link: true },
      infra: { name: '@strikezone/infra', version: '0.0.0' },
    });
    expect(checkLockfile(baseInput(lock)).status).toBe('passed');
  });
});

describe('licence list (TSD-15)', () => {
  const lock = lockOf({
    web: { dependencies: { three: '0.171.0' }, devDependencies: { vite: '5.4.11' } },
    infra: { dependencies: { 'aws-cdk-lib': '2.170.0' } },
    'node_modules/three': pkg('0.171.0', 'https://registry.npmjs.org/three.tgz', { license: 'MIT' }),
    'node_modules/vite': pkg('5.4.11', 'https://registry.npmjs.org/vite.tgz', { dev: true, hasInstallScript: true }),
    'node_modules/aws-cdk-lib': pkg('2.170.0', 'https://registry.npmjs.org/c.tgz', { license: 'Apache-2.0' }),
    'node_modules/mystery': pkg('1.0.0', 'https://registry.npmjs.org/m.tgz', { license: undefined }),
    'node_modules/weird': pkg('1.0.0', 'https://registry.npmjs.org/w.tgz', { license: 'see file!' }),
    'node_modules/@strikezone/web': { resolved: 'web', link: true },
  });
  const list = buildLicences(lock, '2026-12-04T00:00:00.000Z');
  const by = (name) => list.packages.find((p) => p.name === name);
  it('marks web runtime packages as shipped and infra runtime packages as not shipped', () => {
    expect(by('three')).toMatchObject({ workspace: 'web', scope: 'runtime', shipped: true, license: 'MIT', flagged: false });
    expect(by('aws-cdk-lib')).toMatchObject({ workspace: 'infra', scope: 'runtime', shipped: false });
  });
  it('treats web dev dependencies as dev and records install scripts', () => {
    expect(by('vite')).toMatchObject({ scope: 'dev', shipped: false, hasInstallScript: true });
  });
  it('flags a missing or unrecognised licence and skips workspace links', () => {
    expect(by('mystery')).toMatchObject({ flagged: true, licenseSource: 'missing' });
    expect(by('weird').flagReason).toBe('unrecognised licence string');
    expect(by('@strikezone/web')).toBeUndefined();
    expect(list.schemaVersion).toBe('1');
  });
  it('lists 0 packages for an empty lockfile', () => {
    expect(buildLicences(lockOf({}), 'x').packages).toEqual([]);
    expect(buildLicences(null, 'x').packages).toEqual([]);
  });
});

describe('coverage evaluation (TSD-04, TSD-08)', () => {
  const scope = {
    excludedSuffixes: ['.dom.ts', '.test.ts'],
    excludedFiles: ['web/src/main.ts'],
    entries: [
      { dir: 'sim-core', kind: 'core', status: 'active', owner: 'u' },
      { dir: 'renderer', kind: 'excluded', status: 'planned', owner: 'u' },
    ],
  };
  const summaryFor = (root, files) => {
    const summary = { total: { lines: { total: 0, covered: 0 } } };
    for (const [rel, [total, covered]] of Object.entries(files)) summary[join(root, rel)] = { lines: { total, covered } };
    const abs = join(root, 'coverage/coverage-summary.json');
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, JSON.stringify(summary));
  };
  it('recognises core files and rejects excluded kinds, suffixes and the entry file', () => {
    expect(isCoreFile('web/src/sim-core/rng.ts', scope)).toBe(true);
    expect(isCoreFile('web/src/sim-core/rng.test.ts', scope)).toBe(false);
    expect(isCoreFile('web/src/sim-core/store.dom.ts', scope)).toBe(false);
    expect(isCoreFile('web/src/renderer/a.ts', scope)).toBe(false);
    expect(isCoreFile('web/src/main.ts', scope)).toBe(false);
    expect(isCoreFile('scripts/lib/a.mjs', scope)).toBe(false);
  });
  it('is not-run when there is no summary or 0 core files (no vacuous pass)', () => {
    const root = makeRepo({});
    expect(evaluateCoverage({ root, scope }).status).toBe('not-run');
    summaryFor(root, { 'scripts/lib/a.mjs': [10, 10], 'web/src/renderer/a.ts': [10, 10] });
    const r = evaluateCoverage({ root, scope });
    expect(r.status).toBe('not-run');
    expect(r.blocker).toEqual({ class: 'not-yet-delivered', detail: '0 core files in scope; nothing measured' });
  });
  it('passes at the floor and fails below it, counting core files only', () => {
    const root = makeRepo({});
    summaryFor(root, { 'web/src/sim-core/a.ts': [100, 80], 'web/src/renderer/b.ts': [100, 0] });
    expect(evaluateCoverage({ root, scope }).status).toBe('passed');
    summaryFor(root, { 'web/src/sim-core/a.ts': [100, 79] });
    expect(evaluateCoverage({ root, scope }).status).toBe('failed');
    expect(COVERAGE_FLOOR_PERCENT).toBe(80);
  });
  it('fails an unparseable summary', () => {
    const root = makeRepo({ 'coverage/coverage-summary.json': '{not json' });
    expect(evaluateCoverage({ root, scope }).status).toBe('failed');
  });
});
