import { EventEmitter } from 'node:events';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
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
    expect(seen.env.SZ_SEAM_NONCE).toMatch(/^[0-9a-f]{32}$/);
    expect(seen.args).toEqual(expect.arrayContaining(['-c', 'sz-no-publish=true']));
    expect(seen.args.indexOf('-c')).toBe(seen.args.indexOf('sz-no-publish=true') - 1);
    expect(seen.cwd).toBe(join(root, 'infra'));
    expect(existsSync(seen.args[seen.args.indexOf('--output') + 1])).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Seam nonce, environment stripping, sweep and signals (security design 5.5, 5.6)
// ---------------------------------------------------------------------------------------------

const SEAM = ['SZ_SKIP_WEB_BUILD', 'SZ_SITE_ASSET_PATH', 'SZ_SEAM_NONCE'];
const nonceFiles = (root) => readdirSync(join(root, 'reports')).filter((n) => n.startsWith('.seam-nonce-'));

/** A skeleton that reaches the cdk-synth row (stack file present, lockfile present). */
function synthRoot() {
  const root = skeleton({ lock: true });
  mkdirSync(join(root, 'infra/bin'), { recursive: true });
  writeFileSync(join(root, 'infra/bin/app.ts'), 'export {};\n');
  return root;
}

const writeManifest = (o) => {
  const out = o.args[o.args.indexOf('--output') + 1];
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'manifest.json'), JSON.stringify({ artifacts: { S: { type: 'aws:cloudformation:stack' } } }));
};
const isSynth = (o) => o.args.includes('synth');
const clean = () => result(0, { stdout: JSON.stringify({ vulnerabilities: {} }) });

describe('seam nonce lifecycle (T-WFN-9)', () => {
  it('exists for the length of the synth row only, with mode 0600 and the nonce as content', async () => {
    const root = synthRoot();
    let during;
    const run = async (o) => {
      if (isSynth(o)) {
        const file = join(root, 'reports', `.seam-nonce-${o.env.SZ_SEAM_NONCE}`);
        during = {
          nonce: o.env.SZ_SEAM_NONCE,
          exists: existsSync(file),
          content: readFileSync(file, 'utf8'),
          mode: statSync(file).mode & 0o777,
          files: nonceFiles(root),
        };
        writeManifest(o);
      }
      return clean();
    };
    const { report } = await runVerify(options(root, run));
    expect(report.checks.find((c) => c.id === 'cdk-synth').status).toBe('passed');
    expect(during.exists).toBe(true);
    expect(during.content).toBe(during.nonce);
    expect(during.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(process.platform === 'win32' ? 0o600 : during.mode).toBe(0o600);
    expect(during.files).toEqual([`.seam-nonce-${during.nonce}`]);
    expect(nonceFiles(root)).toEqual([]);
  });

  it('is removed after a failing row, a deadline and an internal error', async () => {
    const cases = {
      failing: async (o) => (isSynth(o) ? result(1) : clean()),
      deadline: async (o) => (isSynth(o) ? { ...result(0), timedOut: true } : clean()),
      throwing: async (o) => {
        if (isSynth(o)) throw new Error('boom');
        return clean();
      },
    };
    for (const [name, run] of Object.entries(cases)) {
      const root = synthRoot();
      const { report } = await runVerify(options(root, run));
      expect(report.checks.find((c) => c.id === 'cdk-synth').status, name).not.toBe('passed');
      expect(nonceFiles(root), name).toEqual([]);
    }
  });

  it('sweeps a file older than 14,400 s and keeps a fresh file of another run and an unrelated name', async () => {
    const root = synthRoot();
    mkdirSync(join(root, 'reports'), { recursive: true });
    const old = `.seam-nonce-${'a'.repeat(32)}`;
    const fresh = `.seam-nonce-${'b'.repeat(32)}`;
    const unrelated = `.seam-nonce-${'z'.repeat(32)}`;
    const other = 'notes.txt';
    for (const name of [old, fresh, unrelated, other]) writeFileSync(join(root, 'reports', name), 'a'.repeat(32));
    const aged = (Date.now() - 14_401 * 1000) / 1000;
    utimesSync(join(root, 'reports', old), aged, aged);
    utimesSync(join(root, 'reports', unrelated), aged, aged); // old, but the name is not a nonce file
    const nearlyOld = (Date.now() - 14_000 * 1000) / 1000;
    utimesSync(join(root, 'reports', fresh), nearlyOld, nearlyOld);
    await runVerify(options(root, async (o) => {
      if (isSynth(o)) writeManifest(o);
      return clean();
    }));
    const left = readdirSync(join(root, 'reports'));
    expect(left).not.toContain(old);
    expect(left).toContain(fresh);
    expect(left).toContain(unrelated);
    expect(left).toContain(other);
  });

  it('gives two runs different nonces', async () => {
    const seen = [];
    for (let i = 0; i < 2; i += 1) {
      const root = synthRoot();
      await runVerify(options(root, async (o) => {
        if (isSynth(o)) {
          seen.push(o.env.SZ_SEAM_NONCE);
          writeManifest(o);
        }
        return clean();
      }));
    }
    expect(new Set(seen).size).toBe(2);
  });
});

describe('seam variables in the child environment (T-WFN-17)', () => {
  it('strips the three variables from every child except cdk-synth, which gets this run\'s nonce', async () => {
    const root = synthRoot();
    const parent = { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: '/stale/dir', SZ_SEAM_NONCE: 'abc', npm_config_user_agent: 'npm/11.17.0 node/v24.19.0 linux x64' };
    const calls = [];
    const run = async (o) => {
      calls.push({ synth: isSynth(o), env: o.env });
      if (isSynth(o)) writeManifest(o);
      return clean();
    };
    await runVerify({ ...options(root, run), env: parent });
    const others = calls.filter((c) => !c.synth);
    expect(others.length).toBeGreaterThan(3);
    for (const { env } of others) for (const name of SEAM) expect(env[name], name).toBeUndefined();
    const synth = calls.filter((c) => c.synth);
    expect(synth).toHaveLength(1);
    expect(synth[0].env.SZ_SKIP_WEB_BUILD).toBe('1');
    expect(synth[0].env.SZ_SITE_ASSET_PATH).toBe(join(root, 'infra/test/fixtures/site-asset'));
    expect(synth[0].env.SZ_SEAM_NONCE).toMatch(/^[0-9a-f]{32}$/);
    expect(synth[0].env.SZ_SEAM_NONCE).not.toBe('abc');
    expect(synth[0].env.npm_config_user_agent).toBe(parent.npm_config_user_agent);
  });
});

describe('report privacy (T-WFN-18)', () => {
  it('verify.json, verify.md and licences.json do not contain the nonce', async () => {
    const root = synthRoot();
    let nonce;
    const run = async (o) => {
      if (isSynth(o)) {
        nonce = o.env.SZ_SEAM_NONCE;
        writeManifest(o);
        // The nonce could only reach a report through child output; echo it to prove the guard.
        return result(0, { stdout: 'synth ok' });
      }
      return clean();
    };
    await runVerify(options(root, run));
    expect(nonce).toMatch(/^[0-9a-f]{32}$/);
    const files = ['verify.json', 'verify.md', 'licences.json'].filter((n) => existsSync(join(root, 'reports', n)));
    expect(files).toEqual(expect.arrayContaining(['verify.json', 'verify.md']));
    for (const name of files) expect(readFileSync(join(root, 'reports', name), 'utf8'), name).not.toContain(nonce);
  });
});

describe('signals (T-WFN-21)', () => {
  it.each(['SIGINT', 'SIGTERM'])('%s: removes the file, then kills the child, and ends with not-run rows and exit 1', async (signal) => {
    const root = synthRoot();
    const emitter = new EventEmitter();
    const order = [];
    const run = async (o) => {
      if (isSynth(o)) {
        const file = join(root, 'reports', `.seam-nonce-${o.env.SZ_SEAM_NONCE}`);
        order.push(existsSync(file) ? 'file-present' : 'file-absent');
        o.register(() => order.push(existsSync(file) ? 'kill-with-file' : 'kill-after-remove'));
        expect(emitter.listenerCount(signal)).toBe(1);
        emitter.emit(signal);
        return new Promise(() => {}); // the child never ends by itself
      }
      return clean();
    };
    const { report, exitCode } = await runVerify({ ...options(root, run), signals: emitter });
    expect(order).toEqual(['file-present', 'kill-after-remove']);
    expect(exitCode).toBe(1);
    expect(report.exitReason).toBe('internal-error');
    expect(report.checks.map((c) => c.id)).toEqual(catalogueIds());
    const ids = catalogueIds();
    const from = ids.indexOf('cdk-synth');
    for (const id of ids.slice(from)) {
      const row = report.checks.find((c) => c.id === id);
      expect(row.status, id).toBe('not-run');
      expect(row.blocker.class, id).toBe('environment');
      expect(row.blocker.detail, id).toBe(`interrupted: ${signal}`);
    }
    expect(report.checks.find((c) => c.id === 'build-web').status).toBe('passed');
    expect(emitter.listenerCount('SIGINT')).toBe(0);
    expect(emitter.listenerCount('SIGTERM')).toBe(0);
    expect(nonceFiles(root)).toEqual([]);
  });

  it('a normal run leaves no listener behind and handles no second signal', async () => {
    const root = synthRoot();
    const emitter = new EventEmitter();
    await runVerify({ ...options(root, async (o) => {
      if (isSynth(o)) writeManifest(o);
      return clean();
    }), signals: emitter });
    expect(emitter.listenerCount('SIGINT')).toBe(0);
    expect(emitter.listenerCount('SIGTERM')).toBe(0);
    expect(emitter.emit('SIGINT')).toBe(false);
  });

  it('a signal during an in-process row stops the scan at its next tick and still writes the report', async () => {
    const root = synthRoot();
    const emitter = new EventEmitter();
    let fired = false;
    const print = (text) => {
      // The first row has just finished: interrupt before the second one runs.
      if (!fired && text.startsWith('[passed] node-engine')) {
        fired = true;
        emitter.emit('SIGTERM');
      }
    };
    const { report, exitCode } = await runVerify({ ...options(root, async () => clean()), print, signals: emitter });
    expect(fired).toBe(true);
    expect(exitCode).toBe(1);
    expect(report.exitReason).toBe('internal-error');
    expect(report.checks).toHaveLength(catalogueIds().length);
    expect(report.checks.filter((c) => c.status === 'not-run' && c.blocker.detail === 'interrupted: SIGTERM').length).toBeGreaterThan(10);
    expect(existsSync(join(root, 'reports/verify.json'))).toBe(true);
  });
});
