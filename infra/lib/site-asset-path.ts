// Published-content integrity (SEC-SI-10, TSD-SI-11, DD-SI-4, DD-SI-11, DA-SI-15).
//
// One pure function decides which folder the stack publishes, and fails closed with a message
// that names the cause. It never reads process.env or the file system itself: the caller passes
// the environment, the repository root and a small file-system view. Messages name variables but
// never print their values. The only environment-derived value that is ever printed is the
// resolved path, once, by bin/app.ts.
//
// Evaluation order is fixed, and the first failure wins:
//   1 path set, skip not exactly "1"            PATH_WITHOUT_SKIP        (hook row 4)
//   2 skip "1", path unset or empty             SKIP_WITHOUT_PATH        (hook row 3)
//   3 candidate: web/dist, or the path when both are set
//   4 path from the variable is not absolute    PATH_NOT_ABSOLUTE
//   5 candidate does not exist                  PATH_MISSING
//   6 candidate is not a directory              PATH_NOT_DIRECTORY
//   7 index.html is missing                     INDEX_MISSING
//   8 index.html holds the synth-fixture marker, and the seam pair with the no-publish flag is not
//     present                                   FIXTURE_MARKER_IN_DEPLOY or FIXTURE_WITHOUT_NO_PUBLISH

import { isAbsolute, join, resolve } from 'node:path';
import { NO_PUBLISH_CONTEXT_KEY, SYNTH_FIXTURE_MARKER } from './policy.js';
import { prop } from './intrinsics.js';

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
  | 'FIXTURE_MARKER_IN_DEPLOY'
  | 'FIXTURE_WITHOUT_NO_PUBLISH';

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

  if (fs.readText(indexPath).includes(SYNTH_FIXTURE_MARKER)) {
    if (!skip) {
      throw new AssetPathError(
        'FIXTURE_MARKER_IN_DEPLOY',
        'The folder to publish is the synth fixture. It is for tests only and is never deployed.',
      );
    }
    if (context.noPublish !== true) {
      throw new AssetPathError(
        'FIXTURE_WITHOUT_NO_PUBLISH',
        `The folder to publish is the synth fixture, and this run does not carry the context flag ${NO_PUBLISH_CONTEXT_KEY}=true. ` +
          'Only verify (cdk-synth) and a teardown set it. Unset the two SZ_ variables to deploy.',
      );
    }
  }
  return candidate;
}

/**
 * Read the `sz-no-publish` flag from the JSON the CDK CLI passes to the app (the CDK_CONTEXT_JSON
 * variable, recalled and unverified). Anything unreadable counts as "not set", so a broken value
 * can only make the resolver stricter, never more permissive.
 */
export function parseNoPublishFlag(contextJson: string | undefined): boolean {
  if (contextJson === undefined || contextJson === '') return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(contextJson);
  } catch {
    return false;
  }
  const value = prop(parsed, NO_PUBLISH_CONTEXT_KEY);
  return value === true || value === 'true';
}
