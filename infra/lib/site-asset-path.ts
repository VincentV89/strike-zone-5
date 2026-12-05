// Published-content integrity (SEC-SI-10, TSD-SI-11, DD-SI-4, DD-SI-11, DA-SI-15).
//
// One pure function decides which folder the stack publishes, and fails closed with a message
// that names the cause. It never reads process.env or the file system itself: the caller passes
// the environment, the repository root and a small file-system view. Messages name variables but
// never print their values. The only environment-derived value that is ever printed is the
// resolved path, once, by bin/app.ts.
//
// Evaluation order is fixed, and the first failure wins (DS-SI-01, AM-SI-1):
//   1 path set, skip not exactly "1"            PATH_WITHOUT_SKIP        (hook row 4)
//   2 skip "1", path unset or empty             SKIP_WITHOUT_PATH        (hook row 3)
//   3 the seam pair is present and the context flag sz-no-publish is not "true"
//                                               SEAM_WITHOUT_NO_PUBLISH  (whatever the folder holds)
//   4 path from the variable is not absolute    PATH_NOT_ABSOLUTE
//   5 candidate (web/dist, or the path when both are set) does not exist
//                                               PATH_MISSING
//   6 candidate is not a directory              PATH_NOT_DIRECTORY
//   7 index.html is missing                     INDEX_MISSING
//   7b index.html cannot be read                INDEX_UNREADABLE
//   8 no seam pair and index.html holds the synth-fixture marker
//                                               FIXTURE_MARKER_IN_DEPLOY
//
// The flag alone, without the pair, is harmless: web/dist resolves and step 8 still applies. A flag
// that was persisted somewhere cannot publish anything by itself; it only becomes dangerous together
// with a stale pair, which is why SEC-SI-18 forbids persisting it (a test checks cdk.json).

import { isAbsolute, join, resolve } from 'node:path';
import { NO_PUBLISH_CONTEXT_KEY, SYNTH_FIXTURE_MARKER } from './policy.js';

export interface FsView {
  exists(path: string): boolean;
  isDirectory(path: string): boolean;
  readText(path: string): string;
}

export type AssetPathErrorCode =
  | 'PATH_WITHOUT_SKIP'
  | 'SKIP_WITHOUT_PATH'
  | 'PATH_NOT_ABSOLUTE'
  | 'PATH_MISSING'
  | 'PATH_NOT_DIRECTORY'
  | 'INDEX_MISSING'
  | 'INDEX_UNREADABLE'
  | 'FIXTURE_MARKER_IN_DEPLOY'
  | 'SEAM_WITHOUT_NO_PUBLISH';

export class AssetPathError extends Error {
  readonly code: AssetPathErrorCode;

  constructor(code: AssetPathErrorCode, message: string) {
    super(message);
    this.name = 'AssetPathError';
    this.code = code;
  }
}

export interface AssetPathContext {
  /** True only when the CDK context flag `sz-no-publish` is "true" (verify cdk-synth, teardown). */
  readonly noPublish?: boolean;
}

export type EnvView = Readonly<Record<string, string | undefined>>;

export function resolveSiteAssetPath(
  env: EnvView,
  repoRoot: string,
  fs: FsView,
  context: AssetPathContext = {},
): string {
  const skip = env.SZ_SKIP_WEB_BUILD === '1';
  const rawPath = env.SZ_SITE_ASSET_PATH ?? '';
  const hasPath = rawPath !== '';

  if (hasPath && !skip) {
    throw new AssetPathError(
      'PATH_WITHOUT_SKIP',
      'SZ_SITE_ASSET_PATH is set but SZ_SKIP_WEB_BUILD is not 1. Unset SZ_SITE_ASSET_PATH to publish web/dist.',
    );
  }
  if (skip && !hasPath) {
    throw new AssetPathError(
      'SKIP_WITHOUT_PATH',
      'SZ_SKIP_WEB_BUILD is 1 but SZ_SITE_ASSET_PATH is not set. Set both (test only) or neither.',
    );
  }

  if (hasPath && context.noPublish !== true) {
    throw new AssetPathError(
      'SEAM_WITHOUT_NO_PUBLISH',
      `SZ_SKIP_WEB_BUILD and SZ_SITE_ASSET_PATH are both set, but this run does not carry the context flag ${NO_PUBLISH_CONTEXT_KEY}=true. ` +
        'Only verify (cdk-synth) sets the pair together with the flag. Unset both SZ_ variables to deploy.',
    );
  }

  let candidate: string;
  if (hasPath) {
    if (!isAbsolute(rawPath)) {
      throw new AssetPathError('PATH_NOT_ABSOLUTE', 'SZ_SITE_ASSET_PATH must be an absolute path.');
    }
    candidate = resolve(rawPath);
  } else {
    candidate = resolve(repoRoot, 'web', 'dist');
  }

  if (!fs.exists(candidate)) {
    throw new AssetPathError('PATH_MISSING', 'The folder to publish does not exist. Build the web app first.');
  }
  if (!fs.isDirectory(candidate)) {
    throw new AssetPathError('PATH_NOT_DIRECTORY', 'The path to publish is not a directory.');
  }
  const indexPath = join(candidate, 'index.html');
  if (!fs.exists(indexPath)) {
    throw new AssetPathError('INDEX_MISSING', 'The folder to publish has no index.html.');
  }

  let indexText: string;
  try {
    indexText = fs.readText(indexPath);
  } catch {
    // The caught value is never read: a library message can contain the path.
    throw new AssetPathError('INDEX_UNREADABLE', 'The index.html of the folder to publish cannot be read.');
  }
  if (!skip && indexText.includes(SYNTH_FIXTURE_MARKER)) {
    throw new AssetPathError(
      'FIXTURE_MARKER_IN_DEPLOY',
      'The folder to publish is the synth fixture. It is for tests only and is never deployed.',
    );
  }
  return candidate;
}

/**
 * Interpret the value of the `sz-no-publish` CDK context key, as returned by
 * `app.node.tryGetContext(NO_PUBLISH_CONTEXT_KEY)`. The CLI passes `-c key=value` as a string, and
 * a programmatic caller may pass a boolean. Anything else, including undefined, counts as not set,
 * so an unexpected value can only make the resolver stricter, never more permissive.
 */
export function isNoPublishContext(value: unknown): boolean {
  return value === true || value === 'true';
}
