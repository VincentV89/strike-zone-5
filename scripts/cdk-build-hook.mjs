#!/usr/bin/env node
// cdk build hook (TSD-03, security-design 5.9). `cdk` runs this through the "build" key of
// infra/cdk.json. Node built-ins only.
//
// SZ_SKIP_WEB_BUILD and SZ_SITE_ASSET_PATH are test seams for `verify` (cdk-synth). They must
// travel together, so a stale shell variable can never publish the synth fixture or skip the
// build of the real site:
//
//   SZ_SKIP_WEB_BUILD  SZ_SITE_ASSET_PATH  behaviour
//   not exactly 1      unset or empty      build web/dist now (the default for `cdk deploy --all`)
//   1                  set                 skip the build (synth only)
//   1                  unset or empty      refuse, exit 1
//   not exactly 1      set                 refuse, exit 1

import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Pure decision function, tested for all four rows. */
export function decideHook(env) {
  const skip = env.SZ_SKIP_WEB_BUILD === '1';
  const assetPath = env.SZ_SITE_ASSET_PATH ?? '';
  const hasPath = assetPath !== '';
  if (!skip && !hasPath) {
    return { action: 'build', exitCode: 0, message: 'deploying web/dist (built now)' };
  }
  if (skip && hasPath) {
    return {
      action: 'skip',
      exitCode: 0,
      message: `web build skipped (test only), asset path: ${assetPath}`,
    };
  }
  if (skip) {
    return {
      action: 'refuse',
      exitCode: 1,
      message: 'refusing to skip the web build without SZ_SITE_ASSET_PATH',
    };
  }
  return {
    action: 'refuse',
    exitCode: 1,
    message:
      `SZ_SITE_ASSET_PATH is set (${assetPath}) but SZ_SKIP_WEB_BUILD is not 1; refusing so the ` +
      'fixture or a stale path is not deployed. Unset SZ_SITE_ASSET_PATH to deploy web/dist.',
  };
}

/** The repository root, resolved from this file so the working directory of `cdk` is irrelevant. */
export const repoRoot = () => resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function main(env = process.env, spawn = spawnSync) {
  const decision = decideHook(env);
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
