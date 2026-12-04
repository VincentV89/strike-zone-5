// C-7: run one fixed command (security-design 5.8).
// - argv comes from the catalogue, never from repository content
// - stdin is ignored, so a tool that asks a question reads end of input and fails
// - output goes through the streaming redactor before it is printed or stored
// - a deadline kills the whole process tree

import { spawn } from 'node:child_process';
import { LineRedactor, OutputCapture } from './redactor.mjs';

const SHELL_METACHARACTERS = /[;&|$`<>"'\\\n]/;
const KILL_GRACE_MS = 5000;

/** Arguments are constants, but refuse anything that could change meaning under a shell. */
export function assertSafeArgs(args) {
  for (const arg of args) {
    if (SHELL_METACHARACTERS.test(arg)) throw new Error(`unsafe command argument: ${arg}`);
  }
}

function quoteForCmd(arg) {
  return /\s/.test(arg) ? `"${arg}"` : arg;
}

export function defaultKillTree(child, platform = process.platform, spawnImpl = spawn) {
  if (!child.pid) return;
  try {
    if (platform === 'win32') {
      spawnImpl('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } else {
      process.kill(-child.pid, 'SIGKILL');
    }
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // The process is already gone.
    }
  }
}

/**
 * @param {{ file: string, args: string[], cwd: string, env: object, timeoutMs: number,
 *   print?: (text: string) => void, spawnImpl?: typeof spawn, platform?: string,
 *   killTree?: Function, register?: (kill: () => void) => void }} options
 */
export function runCommand(options) {
  const {
    file,
    args,
    cwd,
    env,
    timeoutMs,
    print = () => {},
    spawnImpl = spawn,
    platform = process.platform,
    killTree = defaultKillTree,
    register,
  } = options;
  assertSafeArgs(args);
  const winShell = platform === 'win32' && /^(?:npm|npx)$/.test(file);
  const started = Date.now();
  const stdout = new OutputCapture();
  const stderr = new OutputCapture();
  let redactionFailed = false;

  return new Promise((resolve) => {
    let child;
    try {
      child = spawnImpl(file, winShell ? args.map(quoteForCmd) : args, {
        cwd,
        env,
        shell: winShell,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: platform !== 'win32',
        windowsHide: true,
      });
    } catch (err) {
      resolve({
        exitCode: null,
        signal: null,
        timedOut: false,
        spawnError: err?.code ?? 'spawn-failed',
        elapsedMs: 0,
        stdout,
        stderr,
        redactionFailed,
      });
      return;
    }
    let timedOut = false;
    let settled = false;
    let timer;
    let grace;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      resolve({
        timedOut,
        spawnError: null,
        elapsedMs: Date.now() - started,
        stdout,
        stderr,
        redactionFailed,
        ...result,
      });
    };
    const makeRedactor = (capture) =>
      new LineRedactor((text) => {
        capture.add(text);
        if (!redactionFailed) print(text);
      });
    const redactors = [makeRedactor(stdout), makeRedactor(stderr)];
    const feed = (redactor, chunk) => {
      try {
        redactor.write(chunk);
      } catch {
        redactionFailed = true;
      }
    };
    child.stdout?.on('data', (c) => feed(redactors[0], c));
    child.stderr?.on('data', (c) => feed(redactors[1], c));
    const kill = () => killTree(child, platform, spawnImpl);
    register?.(kill);
    timer = setTimeout(() => {
      timedOut = true;
      kill();
      grace = setTimeout(() => finish({ exitCode: null, signal: 'SIGKILL' }), KILL_GRACE_MS);
    }, timeoutMs);
    child.on('error', (err) =>
      finish({ exitCode: null, signal: null, spawnError: err?.code ?? 'spawn-failed' }),
    );
    child.on('close', (code, signal) => {
      for (const r of redactors) {
        try {
          r.end();
        } catch {
          redactionFailed = true;
        }
      }
      finish({ exitCode: code, signal });
    });
  });
}
