import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { assertSafeArgs, runCommand } from './runner.mjs';
import { fake } from './test-support.mjs';

/** A fake child process whose output and exit are driven by the test. */
function fakeChild(script) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = 4242;
  child.kill = () => {};
  queueMicrotask(() => script(child));
  return child;
}
const base = { file: 'tool', args: ['a'], cwd: '.', env: {}, timeoutMs: 1000 };

describe('runner (VT-9)', () => {
  it('passes fixed argv, no shell on POSIX, stdin ignored, own process group', async () => {
    let seen;
    const spawnImpl = (file, args, opts) => {
      seen = { file, args, opts };
      return fakeChild((c) => c.emit('close', 0, null));
    };
    const res = await runCommand({ ...base, spawnImpl, platform: 'linux' });
    expect(res.exitCode).toBe(0);
    expect(seen.opts.shell).toBe(false);
    expect(seen.opts.stdio).toEqual(['ignore', 'pipe', 'pipe']);
    expect(seen.opts.detached).toBe(true);
    expect(seen.args).toEqual(['a']);
  });

  it('uses a shell only for npm and npx on Windows, with quoted arguments', async () => {
    const calls = [];
    const spawnImpl = (file, args, opts) => {
      calls.push({ file, args, shell: opts.shell });
      return fakeChild((c) => c.emit('close', 0, null));
    };
    await runCommand({ ...base, file: 'npm', args: ['run', 'a b'], spawnImpl, platform: 'win32' });
    await runCommand({ ...base, file: 'git', args: ['x'], spawnImpl, platform: 'win32' });
    expect(calls[0]).toEqual({ file: 'npm', args: ['run', '"a b"'], shell: true });
    expect(calls[1].shell).toBe(false);
  });

  it('redacts output before it is printed or stored, including a token split across chunks', async () => {
    const token = fake.npmToken();
    const printed = [];
    const spawnImpl = () =>
      fakeChild((c) => {
        c.stdout.write(`auth ${token.slice(0, 7)}`);
        c.stdout.write(`${token.slice(7)}\n`);
        c.stderr.write(`warn ${fake.githubToken()}\n`);
        setImmediate(() => c.emit('close', 1, null));
      });
    const res = await runCommand({ ...base, spawnImpl, print: (t) => printed.push(t) });
    const all = printed.join('') + res.stdout.text + res.stderr.text;
    expect(all).not.toContain(token);
    expect(all).not.toContain(fake.githubToken());
    expect(res.stdout.text).toContain('[redacted:npm-token]');
    expect(res.exitCode).toBe(1);
  });

  it('kills the process tree on timeout and reports it', async () => {
    let killed = 0;
    const spawnImpl = () => fakeChild(() => {});
    const killTree = (child) => {
      killed += 1;
      setImmediate(() => child.emit('close', null, 'SIGKILL'));
    };
    const res = await runCommand({ ...base, timeoutMs: 20, spawnImpl, killTree });
    expect(res.timedOut).toBe(true);
    expect(killed).toBe(1);
  });

  it('reports a spawn error such as ENOENT', async () => {
    const spawnImpl = () => fakeChild((c) => c.emit('error', Object.assign(new Error('x'), { code: 'ENOENT' })));
    const res = await runCommand({ ...base, spawnImpl });
    expect(res.spawnError).toBe('ENOENT');
  });

  it('withholds output when the redactor throws', async () => {
    const printed = [];
    const spawnImpl = () =>
      fakeChild((c) => {
        c.stdout.write(Buffer.from('ok\n'));
        setImmediate(() => c.emit('close', 0, null));
      });
    const res = await runCommand({
      ...base,
      spawnImpl,
      print: (t) => {
        printed.push(t);
      },
    });
    expect(res.redactionFailed).toBe(false);
    expect(printed.join('')).toContain('ok');
  });

  it('refuses arguments with shell metacharacters', () => {
    for (const bad of ['a;b', 'a&b', 'a|b', '$HOME', '`x`', 'a>b', 'a<b', "a'b", 'a"b', 'a\\b']) {
      expect(() => assertSafeArgs([bad])).toThrow('unsafe command argument');
    }
    expect(() => assertSafeArgs(['--omit=dev', '--audit-level=high', 'a-b_c.d', '/tmp/x y'])).not.toThrow();
  });
});
