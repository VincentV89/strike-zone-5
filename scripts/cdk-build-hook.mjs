#!/usr/bin/env node
// cdk build hook (TSD-03, SEC-WF-14). `cdk` runs this through the "build" key of
// infra/cdk.json. Node built-ins only.
//
// SZ_SKIP_WEB_BUILD, SZ_SITE_ASSET_PATH and SZ_SEAM_NONCE are the test seam of `verify`
// (cdk-synth). The seam is open only while a verify run is live: verify writes a per-run file
// reports/.seam-nonce-<nonce> whose content is the nonce, passes the three variables to the one
// synth child, and removes the file when the row ends. A stale pair left in a shell has no live
// nonce, so it can never publish the synth fixture or skip the build of the real site.
//
// A seam variable is SZ_SKIP_WEB_BUILD equal to exactly 1, a non-empty SZ_SITE_ASSET_PATH, or a
// non-empty SZ_SEAM_NONCE. Empty values count as unset. SZ_SKIP_WEB_BUILD with any other value
// and nothing else builds (the real site is built, which is the safe outcome).
//
//   seam variables present                    behaviour
//   none                                      build web/dist now (the default for `cdk deploy --all`)
//   all three, nonce is 32 lower-case hex and
//   reports/.seam-nonce-<nonce> holds it      skip the build (synth only)
//   anything else                             refuse, exit 1
//
// No message names the value of a variable, a nonce or a file content.

import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const NONCE_SHAPE = /^[0-9a-f]{32}$/;
const REFUSAL_REASONS = Object.freeze({
  incomplete: 'the seam variables are incomplete',
  malformed: 'the run nonce is malformed',
  noRun: 'no verify run is live for this nonce',
  mismatch: 'the run nonce does not match',
});

const refuse = (reason) => ({
  action: 'refuse',
  exitCode: 1,
  message:
    `refusing the test seam: ${REFUSAL_REASONS[reason]}. ` +
    'Unset SZ_SKIP_WEB_BUILD, SZ_SITE_ASSET_PATH and SZ_SEAM_NONCE to deploy web/dist.',
});

/**
 * Pure decision function, tested over the 16-row table of the security design 5.5.
 * `readNonceFile(nonce)` returns the content of `reports/.seam-nonce-<nonce>` or null. It is
 * called only after the nonce passed the 32-hex shape check, so the name cannot carry a path.
 */
export function decideHook(env, readNonceFile = () => null) {
  const skip = env.SZ_SKIP_WEB_BUILD === '1';
  const hasPath = (env.SZ_SITE_ASSET_PATH ?? '') !== '';
  const nonce = env.SZ_SEAM_NONCE ?? '';
  const hasNonce = nonce !== '';
  if (!skip && !hasPath && !hasNonce) {
    return { action: 'build', exitCode: 0, message: 'deploying web/dist (built now)' };
  }
  if (!(skip && hasPath && hasNonce)) return refuse('incomplete');
  if (!NONCE_SHAPE.test(nonce)) return refuse('malformed');
  const content = readNonceFile(nonce);
  if (content === null || content === undefined) return refuse('noRun');
  if (content !== nonce) return refuse('mismatch');
  return { action: 'skip', exitCode: 0, message: 'web build skipped (verify synth only)' };
}

/** The repository root, resolved from this file so the working directory of `cdk` is irrelevant. */
export const repoRoot = () => resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Content of this run's nonce file, or null (absent, not a file, or larger than a nonce). */
export function readNonceFile(nonce) {
  try {
    const abs = join(repoRoot(), 'reports', `.seam-nonce-${nonce}`);
    const stat = statSync(abs);
    if (!stat.isFile() || stat.size > 64) return null;
    return readFileSync(abs, 'utf8');
  } catch {
    return null;
  }
}

export function main(env = process.env, spawn = spawnSync, readNonce = readNonceFile) {
  const decision = decideHook(env, readNonce);
  const log = decision.exitCode === 0 ? console.log : console.error;
  log(decision.message);
  if (decision.action !== 'build') return decision.exitCode;
  const res = spawn('npm', ['run', 'build', '--workspace', 'web'], {
    cwd: repoRoot(),
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env,
  });
  if (res.error) {
    console.error(`web build could not start: ${res.error.code ?? 'error'}`);
    return 1;
  }
  return res.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
