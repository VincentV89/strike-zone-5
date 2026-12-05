import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decideHook, main, readNonceFile, repoRoot } from './cdk-build-hook.mjs';

const N1 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const N2 = '0f1e2d3c4b5a69788796a5b4c3d2e1f0';
const PATH_VALUE = '/very/secret/fixture/path';

/** The 16-row decision table of the security design 5.5. */
const ROWS = [
  { row: 1, env: {}, files: {}, want: 'build' },
  { row: 2, env: { SZ_SKIP_WEB_BUILD: '0' }, files: {}, want: 'build' },
  { row: 3, env: { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: PATH_VALUE, SZ_SEAM_NONCE: N1 }, files: { [N1]: N1 }, want: 'skip', reads: [N1] },
  { row: 4, env: { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: PATH_VALUE }, files: {}, want: 'refuse' },
  { row: 5, env: { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: PATH_VALUE }, files: { [N2]: N2 }, want: 'refuse' },
  { row: 6, env: { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: PATH_VALUE, SZ_SEAM_NONCE: N1 }, files: {}, want: 'refuse', reads: [N1] },
  { row: 7, env: { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: PATH_VALUE, SZ_SEAM_NONCE: N1 }, files: { [N1]: N2 }, want: 'refuse', reads: [N1] },
  { row: 8, env: { SZ_SKIP_WEB_BUILD: '1', SZ_SEAM_NONCE: N1 }, files: { [N1]: N1 }, want: 'refuse' },
  { row: 9, env: { SZ_SKIP_WEB_BUILD: 'true', SZ_SITE_ASSET_PATH: PATH_VALUE, SZ_SEAM_NONCE: N1 }, files: { [N1]: N1 }, want: 'refuse' },
  { row: 10, env: { SZ_SEAM_NONCE: N1 }, files: { [N1]: N1 }, want: 'refuse' },
  { row: 11, env: { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: PATH_VALUE, SZ_SEAM_NONCE: 'abc' }, files: {}, want: 'refuse' },
  { row: 12, env: { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: PATH_VALUE, SZ_SEAM_NONCE: N1.toUpperCase() }, files: {}, want: 'refuse' },
  { row: 13, env: { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: PATH_VALUE, SZ_SEAM_NONCE: '' }, files: {}, want: 'refuse' },
  { row: 14, env: { SZ_SEAM_NONCE: '' }, files: {}, want: 'build' },
  { row: 15, env: { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: PATH_VALUE, SZ_SEAM_NONCE: N1 }, files: { [N1]: N1, [N2]: N2 }, want: 'skip', reads: [N1] },
  { row: 16, env: { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: PATH_VALUE, SZ_SEAM_NONCE: '../../etc/passwd' }, files: {}, want: 'refuse', reads: [] },
];

function decide(row) {
  const calls = [];
  const reader = (nonce) => {
    calls.push(nonce);
    return Object.hasOwn(row.files, nonce) ? row.files[nonce] : null;
  };
  return { decision: decideHook(row.env, reader), calls };
}

describe('cdk build hook decision table (T-WFN-8)', () => {
  it.each(ROWS)('row $row gives $want', (row) => {
    const { decision, calls } = decide(row);
    expect(decision.action).toBe(row.want);
    expect(decision.exitCode).toBe(row.want === 'refuse' ? 1 : 0);
    for (const nonce of calls) expect(nonce).toMatch(/^[0-9a-f]{32}$/);
    if (row.reads) expect(calls).toEqual(row.reads);
  });

  it('has 16 rows and reaches every outcome', () => {
    expect(ROWS).toHaveLength(16);
    expect(new Set(ROWS.map((r) => r.want))).toEqual(new Set(['build', 'skip', 'refuse']));
  });

  it('every nonce handed to the reader matches the 32-hex shape, over a hostile corpus', () => {
    const hostile = ['', 'abc', '../x', 'A'.repeat(32), `${N1}0`, N1.slice(1), 'g'.repeat(32), `${N1}\n`, '\u0000'.repeat(32)];
    for (const nonce of hostile) {
      const seen = [];
      decideHook(
        { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: PATH_VALUE, SZ_SEAM_NONCE: nonce },
        (n) => {
          seen.push(n);
          return null;
        },
      );
      for (const n of seen) expect(n).toMatch(/^[0-9a-f]{32}$/);
    }
  });

  it('treats a skip value other than exactly 1 as not set (SEC-WF-14 row 1, AM-WFD-6)', () => {
    for (const v of ['true', 'TRUE', '0', ' 1', '1 ', 'yes']) {
      expect(decideHook({ SZ_SKIP_WEB_BUILD: v }).action).toBe('build');
      expect(decideHook({ SZ_SKIP_WEB_BUILD: v, SZ_SITE_ASSET_PATH: '/p' }).action).toBe('refuse');
    }
  });

  it('works without a reader: nothing is live, so the seam is refused', () => {
    const env = { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: PATH_VALUE, SZ_SEAM_NONCE: N1 };
    expect(decideHook(env).action).toBe('refuse');
  });
});

describe('cdk build hook messages (T-WFN-16)', () => {
  it('no message of the 16 rows contains the path, the nonce, the file content or a variable value', () => {
    const forbidden = [PATH_VALUE, N1, N2, N1.toUpperCase(), '../../etc/passwd', 'passwd'];
    const messages = new Set();
    for (const row of ROWS) {
      const { decision } = decide(row);
      messages.add(decision.message);
      for (const text of forbidden) expect(decision.message, `row ${row.row}`).not.toContain(text);
    }
    // Four refusal literals, one skip literal, one build literal.
    expect(messages.size).toBe(6);
  });

  it('keeps the wording of the build and skip messages', () => {
    expect(decideHook({}).message).toBe('deploying web/dist (built now)');
    const ok = decide(ROWS[2]).decision;
    expect(ok.message).toBe('web build skipped (verify synth only)');
    const refused = decide(ROWS[3]).decision;
    expect(refused.message).toContain('refusing the test seam');
    expect(refused.message).toContain('Unset SZ_SKIP_WEB_BUILD, SZ_SITE_ASSET_PATH and SZ_SEAM_NONCE to deploy web/dist.');
  });
});

describe('cdk build hook main (VT-11)', () => {
  const quiet = (fn) => {
    const log = console.log;
    const err = console.error;
    console.log = () => {};
    console.error = () => {};
    try {
      return fn();
    } finally {
      console.log = log;
      console.error = err;
    }
  };

  it('builds from the repository root whatever the working directory, and returns the exit code', () => {
    const calls = [];
    const spawn = (cmd, args, opts) => {
      calls.push({ cmd, args, cwd: opts.cwd });
      return { status: 7 };
    };
    expect(quiet(() => main({}, spawn))).toBe(7);
    expect(calls).toEqual([{ cmd: 'npm', args: ['run', 'build', '--workspace', 'web'], cwd: repoRoot() }]);
  });

  it('does not start a build in the skip and refuse cases', () => {
    let started = 0;
    const spawn = () => {
      started += 1;
      return { status: 0 };
    };
    const live = { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: '/p', SZ_SEAM_NONCE: N1 };
    const reader = (n) => (n === N1 ? N1 : null);
    quiet(() => {
      expect(main(live, spawn, reader)).toBe(0);
      expect(main({ SZ_SKIP_WEB_BUILD: '1' }, spawn, reader)).toBe(1);
      expect(main({ SZ_SITE_ASSET_PATH: '/p' }, spawn, reader)).toBe(1);
      expect(main({ ...live, SZ_SEAM_NONCE: N2 }, spawn, reader)).toBe(1);
    });
    expect(started).toBe(0);
  });

  it('reports a build that could not start as a failure', () => {
    const spawn = () => ({ error: Object.assign(new Error('x'), { code: 'ENOENT' }) });
    expect(quiet(() => main({}, spawn))).toBe(1);
  });

  it('prints refusals to stderr and everything else to stdout', () => {
    const out = [];
    const err = [];
    const log = console.log;
    const error = console.error;
    console.log = (t) => out.push(t);
    console.error = (t) => err.push(t);
    try {
      main({ SZ_SKIP_WEB_BUILD: '1' }, () => ({ status: 0 }), () => null);
    } finally {
      console.log = log;
      console.error = error;
    }
    expect(out).toEqual([]);
    expect(err).toHaveLength(1);
    expect(err[0]).toContain('refusing the test seam');
  });
});

describe('readNonceFile', () => {
  it('reads only the file named by a valid nonce, and returns null for anything else', () => {
    const dir = join(repoRoot(), 'reports');
    mkdirSync(dir, { recursive: true });
    const nonce = '1234567890abcdef1234567890abcdef';
    const abs = join(dir, `.seam-nonce-${nonce}`);
    try {
      expect(readNonceFile(nonce)).toBeNull();
      writeFileSync(abs, nonce);
      expect(readNonceFile(nonce)).toBe(nonce);
      writeFileSync(abs, 'x'.repeat(65));
      expect(readNonceFile(nonce)).toBeNull();
    } finally {
      rmSync(abs, { force: true });
    }
  });
});
