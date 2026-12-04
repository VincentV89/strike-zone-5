// Test helpers that need no aws-cdk-lib (SEC-SI-15). Not a test file.
// - withEnv saves, sets and restores the two seam variables in a finally block (SEC-SI-15 b)
// - makeTempDir registers each directory; a test file calls `afterAll(removeTempDirs)` so the
//   1 GB workspace disk is not filled (SEC-SI-15 c)
// - Secret-shaped or account-shaped values are built by concatenation inside a test, never held
//   as one literal in a tracked file (SEC-SI-15 a).

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export const INFRA_DIR = resolve(here, '..');
export const REPO_ROOT = resolve(here, '..', '..');
export const FIXTURE_DIR = join(here, 'fixtures', 'site-asset');

export type EnvOverrides = Readonly<Record<string, string | undefined>>;

/** Run `fn` with some environment variables changed, and restore every one of them afterwards. */
export function withEnv<T>(overrides: EnvOverrides, fn: () => T): T {
  const saved = new Map<string, string | undefined>();
  for (const key of Object.keys(overrides)) saved.set(key, process.env[key]);
  try {
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    return fn();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const tempDirs: string[] = [];

export function makeTempDir(prefix = 'sz-infra-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

export function removeTempDirs(): void {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export function readJsonFile(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}
