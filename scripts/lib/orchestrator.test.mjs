import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runVerify } from './orchestrator.mjs';
import { OutputCapture } from './redactor.mjs';
import { catalogueIds } from './catalogue.mjs';
import { cleanupRepos, makeRepo } from './test-support.mjs';

afterEach(cleanupRepos);

const REAL = new URL('../..', import.meta.url).pathname;
const COPY = ['config', 'package.json', '.gitignore', '.npmrc', 'web/package.json', 'web/index.html', 'web/vite.config.ts', 'web/tsconfig.json', 'web/src/main.ts', 'infra/package.json', 'infra/cdk.json', 'infra/tsconfig.json', 'infra/env.d.ts', 'infra/test/fixtures/site-asset/index.html'];

/** A temporary repository that holds the unit's real skeleton files. */
function skeleton({ lock = false } = {}) {
  const root = makeRepo({});
  for (const rel of COPY) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    cpSync(join(REAL, rel), join(root, rel), { recursive: true });
  }
  // A planned feature directory holds a .gitkeep. An active one must hold a product source file,
  // or scope-consistency reports active-without-source (TSD-08). The copied coverage-scope.json
  // is the real one, so units that have landed code are active here too.
  const scope = JSON.parse(readFileSync(join(REAL, 'config/coverage-scope.json'), 'utf8'));
  const active = new Set(scope.entries.filter((e) => e.status === 'active').map((e) => e.dir));
  for (const dir of JSON.parse(readFileSync(join(REAL, 'config/layers.json'), 'utf8')).layers.flatMap((l) => l.dirs)) {
    mkdirSync(join(root, 'web/src', dir), { recursive: true });
    if (active.has(dir)) writeFileSync(join(root, 'web/src', dir, 'index.ts'), 'export {};\n');
    else writeFileSync(join(root, 'web/src', dir, '.gitkeep'), '');
  }
  if (lock) {
    const packages = { '': {} };
    for (const rel of ['package.json', 'web/package.json', 'infra/package.json']) {
      const json = JSON.parse(readFileSync(join(root, rel), 'utf8'));
      for (const section of ['dependencies', 'devDependencies']) {
        for (const [name, version] of Object.entries(json[section] ?? {})) {
          packages[`node_modules/${name}`] = { version, resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`, license: 'MIT' };
        }
      }
    }
    writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages }));
  }
  return root;
}

const result = (exitCode, { stdout = '', stderr = '' } = {}) => {
  const out = new OutputCapture();
  const err = new OutputCapture();
  if (stdout) out.add(stdout);
  if (stderr) err.add(stderr);
  return { exitCode, signal: null, timedOut: false, spawnError: null, elapsedMs: 5, stdout: out, stderr: err, redactionFailed: false };
};

const options = (root, run, extra = {}) => ({
  root,
  env: { npm_config_user_agent: 'npm/11.17.0 node/v24.19.0 linux x64' },
  now: () => new Date('2026-12-04T01:02:03Z'),
  print: () => {},
  run,
  ...extra,
});
const statuses = (report) => Object.fromEntries(report.checks.map((c) => [c.id, c.status]));

describe('verify end to end (fake commands)', () => {
  it('reports a blocked registry as not-run (environment) and still runs the dependency-free rows', async () => {
    const root = skeleton({ lock: true });
    const calls = [];
    const envs = [];
    const run = async (o) => {
      const line = [o.file, ...o.args].join(' ');
      calls.push(line);
      envs.push([line, o.env.npm_config_audit]);
      if (line.startsWith('npm audit')) return result(1, { stdout: JSON.stringify({ error: { code: 'E403', summary: 'Forbidden' } }) });
      return result(1, { stderr: 'npm error code E403\nnpm error 403 Forbidden - GET https://registry.npmjs.org/three\n' });
    };
    const { report, exitCode } = await runVerify(options(root, run));
    const s = statuses(report);
    expect(calls.filter((c) => c === 'npm ci')).toHaveLength(1);
    expect(calls.filter((c) => c.startsWith('npm audit'))).toHaveLength(2);
    expect(envs.find(([l]) => l === 'npm ci')[1]).toBe('false');
    expect(envs.find(([l]) => l.startsWith('npm audit'))[1]).toBeUndefined();
    expect(s['audit-web']).toBe('not-run');
    expect(report.checks.find((c) => c.id === 'audit-web').blocker).toEqual({ class: 'environment', detail: 'E403' });
    expect(s.install).toBe('not-run');
    const install = report.checks.find((c) => c.id === 'install');
    expect(install.blocker).toEqual({ class: 'environment', detail: 'E403' });
    expect(install.manualScript).toBe('MS-VERIFY-INSTALL');
    expect(install.exitCode).toBe(1);
    expect(install.command).toBe('npm ci');
    for (const id of ['format', 'lint', 'typecheck', 'test', 'build-web', 'cdk-synth', 'licence-list']) {
      expect(report.checks.find((c) => c.id === id).blocker.class).toBe('prerequisite');
    }
    for (const id of ['node-engine', 'ignore-rules', 'manifest-pins', 'manifest-specifiers', 'config-scan', 'secret-scan', 'forbidden-terms', 'bundle-scan-source', 'import-graph', 'scope-consistency', 'lockfile']) {
      expect(s[id]).toBe('passed');
    }
    expect(exitCode).toBe(2);
    expect(report.checks.map((c) => c.id)).toEqual(catalogueIds());
    expect(report.summary.failed).toBe(0);
    expect(report.pinsVerifiedByInstall).toBe(false);
    expect(report.npm).toBe('11.17.0');
  });

  it('writes verify.json and verify.md and leaves no temporary file', async () => {
    const root = skeleton({ lock: true });
    await runVerify(options(root, async () => result(1, { stderr: 'npm error code ENOTFOUND\n' })));
    const json = JSON.parse(readFileSync(join(root, 'reports/verify.json'), 'utf8'));
    expect(json.schemaVersion).toBe('1');
    expect(json.fileListSource).toBe('walk');
    expect(readFileSync(join(root, 'reports/verify.md'), 'utf8')).toContain('| install | not-run |');
    expect(json.approvalConfig['audit-waivers'].validEntries).toBe(0);
    expect(json.approvalConfig['url-allowlist'].sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('records install as not-yet-delivered while there is no lockfile, and does not spawn npm', async () => {
    const root = skeleton();
    let spawned = 0;
    const { report, exitCode } = await runVerify(options(root, async () => { spawned += 1; return result(0); }));
    expect(spawned).toBe(0);
    expect(report.checks.find((c) => c.id === 'install').blocker.class).toBe('not-yet-delivered');
    expect(report.checks.find((c) => c.id === 'lockfile').status).toBe('not-run');
    expect(exitCode).toBe(2);
  });

  it('does not run npm ci when node_modules is the engine symlink (DS-19)', async () => {
    const root = skeleton({ lock: true });
    symlinkSync(join(root, 'web'), join(root, 'node_modules'));
    const calls = [];
    const run = async (o) => {
      calls.push([o.file, ...o.args].join(' '));
      return result(0, { stdout: JSON.stringify({ vulnerabilities: {} }) });
    };
    const { report } = await runVerify(options(root, run));
    expect(calls.filter((c) => c === 'npm ci')).toHaveLength(0);
    expect(report.checks.find((c) => c.id === 'install').blocker.detail).toBe('node-modules-is-engine-symlink');
  });

  it('marks rows passed only with a run record, and fails a command that exits non-zero', async () => {
    const root = skeleton({ lock: true });
    const run = async (o) => {
      const line = [o.file, ...o.args].join(' ');
      if (line.includes('eslint')) return result(1, { stdout: 'a.ts 1:1 error x\n' });
      if (line.includes('npm audit')) return result(0, { stdout: JSON.stringify({ vulnerabilities: {} }) });
      return result(0);
    };
    const { report, exitCode } = await runVerify(options(root, run));
    const s = statuses(report);
    expect(s.install).toBe('passed');
    expect(s.lint).toBe('failed');
    expect(s.format).toBe('passed');
    expect(s.typecheck).toBe('passed');
    expect(s['build-web']).toBe('passed');
    expect(s['audit-web']).toBe('passed');
    expect(s['audit-infra']).toBe('passed');
    expect(s.coverage).toBe('not-run');
    expect(s['cdk-synth']).toBe('not-run');
    expect(report.checks.find((c) => c.id === 'cdk-synth').blocker.class).toBe('not-yet-delivered');
    for (const c of report.checks.filter((c) => c.status === 'passed')) expect(c.startedAt).toBeTruthy();
    expect(exitCode).toBe(1);
  });

  it('maps a network timeout to not-run and a local timeout to failed', async () => {
    const root = skeleton({ lock: true });
    const run = async (o) => {
      const line = [o.file, ...o.args].join(' ');
      if (line === 'npm ci' || line.includes('npm audit')) return { ...result(null), timedOut: true, elapsedMs: 600000 };
      return result(0);
    };
    const first = await runVerify(options(root, run));
    expect(first.report.checks.find((c) => c.id === 'install').blocker.class).toBe('timeout');
    const run2 = async (o) => {
      const line = [o.file, ...o.args].join(' ');
      if (line.includes('prettier')) return { ...result(null), timedOut: true, elapsedMs: 601000 };
      return result(0);
    };
    const second = await runVerify(options(skeleton({ lock: true }), run2));
    const format = second.report.checks.find((c) => c.id === 'format');
    expect(format.status).toBe('failed');
    expect(format.notes.join(' ')).toContain('timeout after');
  });

  it('is idempotent: two runs on identical input give identical rows apart from timing (VT-14)', async () => {
    const root = skeleton({ lock: true });
    const run = async () => result(1, { stderr: 'npm error code E403\n' });
    const strip = (r) => r.checks.map((c) => ({ ...c, startedAt: null, durationMs: null }));
    const a = await runVerify(options(root, run));
    const b = await runVerify(options(root, run));
    expect(strip(b.report)).toEqual(strip(a.report));
  });

  it('the watchdog kills the running command, marks the rest not-run and exits 1', async () => {
    const root = skeleton({ lock: true });
    let killed = 0;
    const run = (o) =>
      new Promise((resolve) => {
        o.register(() => {
          killed += 1;
          resolve({ ...result(null), timedOut: true });
        });
      });
    const { report, exitCode } = await runVerify(options(root, run, { totalSeconds: 0.2 }));
    expect(killed).toBe(1);
    expect(exitCode).toBe(1);
    expect(report.exitReason).toBe('timeout');
    expect(report.checks.map((c) => c.id)).toEqual(catalogueIds());
    expect(report.checks.find((c) => c.id === 'install').blocker.class).toBe('timeout');
    expect(report.checks.find((c) => c.id === 'lint').blocker.class).toBe('timeout');
  });

  it('fails a scan row closed when config/scan-limits.json is malformed', async () => {
    const root = skeleton({ lock: true });
    writeFileSync(join(root, 'config/scan-limits.json'), '{ not json');
    const { report } = await runVerify(options(root, async () => result(0)));
    expect(report.checks.find((c) => c.id === 'secret-scan').status).toBe('failed');
    expect(report.checks.find((c) => c.id === 'config-scan').status).toBe('failed');
  });

  it('synth: the fixture and both test-seam variables reach the cdk command', async () => {
    const root = skeleton({ lock: true });
    mkdirSync(join(root, 'infra/bin'), { recursive: true });
    writeFileSync(join(root, 'infra/bin/app.ts'), 'export {};\n');
    let seen;
    const run = async (o) => {
      if (o.args.includes('synth')) {
        seen = o;
        const out = o.args[o.args.indexOf('--output') + 1];
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, 'manifest.json'), JSON.stringify({ artifacts: { S: { type: 'aws:cloudformation:stack' } } }));
      }
      return result(0, { stdout: JSON.stringify({ vulnerabilities: {} }) });
    };
    const { report } = await runVerify(options(root, run));
    expect(report.checks.find((c) => c.id === 'cdk-synth').status).toBe('passed');
    expect(seen.env.SZ_SKIP_WEB_BUILD).toBe('1');
    expect(seen.env.SZ_SITE_ASSET_PATH).toBe(join(root, 'infra/test/fixtures/site-asset'));
    expect(seen.args).toEqual(expect.arrayContaining(['-c', 'sz-no-publish=true']));
    expect(seen.args.indexOf('-c')).toBe(seen.args.indexOf('sz-no-publish=true') - 1);
    expect(seen.cwd).toBe(join(root, 'infra'));
    expect(existsSync(seen.args[seen.args.indexOf('--output') + 1])).toBe(false);
  });
});
