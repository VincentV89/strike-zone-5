import { describe, expect, it } from 'vitest';
import { decideHook, main, repoRoot } from './cdk-build-hook.mjs';

describe('cdk build hook (VT-11)', () => {
  it('row 1: neither variable set builds web/dist now', () => {
    const d = decideHook({});
    expect(d.action).toBe('build');
    expect(d.message).toBe('deploying web/dist (built now)');
  });
  it('row 2: skip=1 with a path skips and prints the path', () => {
    const d = decideHook({ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: '/tmp/fixture' });
    expect(d.action).toBe('skip');
    expect(d.exitCode).toBe(0);
    expect(d.message).toContain('/tmp/fixture');
  });
  it('row 3: skip=1 alone is refused', () => {
    for (const env of [{ SZ_SKIP_WEB_BUILD: '1' }, { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: '' }]) {
      const d = decideHook(env);
      expect(d.action).toBe('refuse');
      expect(d.exitCode).toBe(1);
      expect(d.message).toContain('without SZ_SITE_ASSET_PATH');
    }
  });
  it('row 4: a path without skip=1 is refused and the path is shown', () => {
    const d = decideHook({ SZ_SITE_ASSET_PATH: '/stale/path' });
    expect(d.action).toBe('refuse');
    expect(d.exitCode).toBe(1);
    expect(d.message).toContain('/stale/path');
  });
  it('treats any skip value other than exactly 1 as not set', () => {
    for (const v of ['true', 'TRUE', '0', ' 1', '1 ', 'yes']) {
      expect(decideHook({ SZ_SKIP_WEB_BUILD: v, SZ_SITE_ASSET_PATH: '/p' }).action).toBe('refuse');
      expect(decideHook({ SZ_SKIP_WEB_BUILD: v }).action).toBe('build');
    }
  });
  it('builds from the repository root whatever the working directory, and returns the exit code', () => {
    const calls = [];
    const spawn = (cmd, args, opts) => {
      calls.push({ cmd, args, cwd: opts.cwd });
      return { status: 7 };
    };
    const quiet = console.log;
    console.log = () => {};
    try {
      expect(main({}, spawn)).toBe(7);
    } finally {
      console.log = quiet;
    }
    expect(calls).toEqual([{ cmd: 'npm', args: ['run', 'build', '--workspace', 'web'], cwd: repoRoot() }]);
  });
  it('does not start a build in the skip and refuse cases', () => {
    let started = 0;
    const spawn = () => {
      started += 1;
      return { status: 0 };
    };
    const log = console.log;
    const err = console.error;
    console.log = () => {};
    console.error = () => {};
    try {
      expect(main({ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: '/p' }, spawn)).toBe(0);
      expect(main({ SZ_SKIP_WEB_BUILD: '1' }, spawn)).toBe(1);
      expect(main({ SZ_SITE_ASSET_PATH: '/p' }, spawn)).toBe(1);
    } finally {
      console.log = log;
      console.error = err;
    }
    expect(started).toBe(0);
  });
  it('reports a build that could not start as a failure', () => {
    const err = console.error;
    const log = console.log;
    console.error = () => {};
    console.log = () => {};
    try {
      expect(main({}, () => ({ error: Object.assign(new Error('x'), { code: 'ENOENT' }) }))).toBe(1);
    } finally {
      console.error = err;
      console.log = log;
    }
  });
});
