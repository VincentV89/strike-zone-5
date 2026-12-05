// Policy data for the site stack (TSD-SI-06, security-design 5.0). Data only: the pure checkers
// that read these constants live in template-checks.ts and manifest-check.ts, and the stack,
// the compliance aspect and the tests import the same values, so a rule has one place to change.
//
// A value marked `seed` was recalled or reported, not read from its authority in this build
// environment (no registry, no AWS access). Tests that depend on a seed pass on seed data. They
// are not verification until MS-SITE-PINS replaces the seed with an observed value and a read date.
//
// Approver-owned entries (ACCEPTED_RUNTIME_EXCEPTIONS) start empty. The agent never fills
// `approvedBy`; a person supplies it (DP-9).

// PIN BUMP (probable before the first merge, not an edge case; review round 1, finding 3)
//
// Expected outcome of MS-SITE-PINS for the committed pins (aws-cdk-lib 2.170.0, from late 2024):
// the helper functions of BucketDeployment and autoDeleteObjects are recalled to run runtimes that
// are in DEPRECATED_RUNTIMES at the check date 2026-12-04 (a Python 3.9 or an older Node.js
// runtime), so RUNTIME_DEPRECATED is expected and the pin must move to the newest stable line.
// Evidence on 2026-12-04 is search snippets only: the CDK docs line was 2.278.0 and
// autoDeleteObjects was reported to use nodejs22.x there. The Lambda runtimes table could not be
// fetched, so readOn stays "not-read" and nothing below is observed.
//
// Procedure, with the owner of each file. Every pin stays exact. A pin never goes down.
//   1  Registry machine: `npm view aws-cdk-lib version`, `npm view aws-cdk version`, and the
//      constructs peer range of the chosen library. Record the commands' date.
//   2  infra/package.json: exact pins of aws-cdk-lib, constructs, aws-cdk, tsx.   (site-infrastructure,
//      exact-pin edits only; no other change to this file)
//   3  `npm install`; commit package-lock.json.                                    (workspace-foundation owns
//      the lockfile and the install row; the operator commits it inside Bolt B01)
//   4  This file, CLI_MIN_FOR_LIBRARY: one entry for the new library pin, the minimum CLI read
//      from the CDK compatibility table (if unreadable, the pinned CLI itself).    (site-infrastructure)
//   5  This file, the seeds: read each helper function's Runtime, logical-id prefix and the exact
//      function count from the first synth; read the AWS Lambda runtimes table and set `readOn`
//      to that day; list each reviewed partial-wildcard action set; confirm the cache policy id
//      and the template parameters; then set the matching PROVENANCE entries to 'observed'.
//      (site-infrastructure; a person reviews every IAM set, the agent copies none)
//   6  config/version-floors.json: only if code needs an API newer than 2.156.0. One line, never
//      lowered.                                                                   (workspace-foundation)
//   7  If a runtime is still deprecated with the newest library: stop. That is a blocker for SH-2.
//      A person may add an ACCEPTED_RUNTIME_EXCEPTIONS entry with approvedBy, an expiry within 90
//      days and a reason. The agent never writes it.
//   8  `npm test`, then `npm run verify` after `npm run format`. Delivery notes record the pins,
//      the observed runtimes, the count and the read date.                        (delivery-docs)
// No test file needs an edit for a pin bump: the supply-chain test reads the manifest and this map.

export type Provenance = 'seed' | 'observed';

/** ADR-012 option: A `cdk-helpers`, C `bucket-deployment-only`, B `no-helpers` (TSD-SI-15). */
export type HelperMode = 'cdk-helpers' | 'bucket-deployment-only' | 'no-helpers';

export const HELPER_MODE: HelperMode = 'cdk-helpers';

/** Stack and app wiring. */
export const SITE_STACK_ID = 'StrikeZoneSiteStack';
export const TAGS: Readonly<Record<string, string>> = { Project: 'strikezone', ManagedBy: 'cdk' };

/** Published-content integrity (SEC-SI-10, DA-SI-15). */
export const SYNTH_FIXTURE_MARKER = '<!-- sz-synth-fixture -->';
/** CDK context flag. Set only by `verify` (cdk-synth) and by a teardown, never by a deploy. */
export const NO_PUBLISH_CONTEXT_KEY = 'sz-no-publish';

/** Content freshness (TSD-SI-09, DA-SI-12). `true` is option P2: prune with revalidating headers. */
export const PRUNE_OLD_FILES = false;
export const INVALIDATION_PATHS: readonly string[] = ['/*'];

/** Bucket and logs. */
export const LOG_RETENTION_DAYS = 7;
export const MULTIPART_ABORT_DAYS = 7;

/** Distribution. */
export const ERROR_CACHE_SECONDS = 10;
export const SPA_FALLBACK_STATUSES: readonly number[] = [403, 404];
export const SPA_FALLBACK_PATH = '/index.html';
/** CloudFront managed CachingOptimized policy id. Recalled, not read from AWS: a seed. */
export const MANAGED_CACHING_OPTIMIZED_ID = '658327ea-f89d-4fab-a63d-7e88639e58f6';

/** SEC-SI-06. The closed set of resource types for `cdk-helpers` mode. */
export const ALLOWED_RESOURCE_TYPES: readonly string[] = [
  'AWS::S3::Bucket',
  'AWS::S3::BucketPolicy',
  'AWS::CloudFront::Distribution',
  'AWS::CloudFront::OriginAccessControl',
  'AWS::CloudFront::ResponseHeadersPolicy',
  'AWS::IAM::Role',
  'AWS::IAM::Policy',
  'AWS::Lambda::Function',
  'AWS::Lambda::LayerVersion',
  'AWS::Logs::LogGroup',
  'Custom::S3AutoDeleteObjects',
  'Custom::CDKBucketDeployment',
];

/** Added in every mode: the synthesizer adds it at render time and the aspect never sees it. */
export const OPTIONAL_RESOURCE_TYPES: readonly string[] = ['AWS::CDK::Metadata'];

const HELPER_ONLY_TYPES: readonly string[] = [
  'AWS::Lambda::Function',
  'AWS::Lambda::LayerVersion',
  'AWS::Logs::LogGroup',
  'Custom::S3AutoDeleteObjects',
  'Custom::CDKBucketDeployment',
];

/** The effective allowlist for a helper mode (TSD-SI-15). */
export function effectiveResourceTypes(mode: HelperMode): readonly string[] {
  let types: readonly string[] = ALLOWED_RESOURCE_TYPES;
  if (mode === 'bucket-deployment-only') {
    types = types.filter((t) => t !== 'Custom::S3AutoDeleteObjects');
  } else if (mode === 'no-helpers') {
    types = types.filter((t) => !HELPER_ONLY_TYPES.includes(t));
  }
  return [...types, ...OPTIONAL_RESOURCE_TYPES];
}

/** Template parameters the synthesizer may emit (DD-SI-7). Seed: confirmed at the first synth. */
export const ALLOWED_TEMPLATE_PARAMETERS: readonly string[] = ['BootstrapVersion'];

/** Count of `AWS::Lambda::Function` per mode. Seed, tightened to the exact count at MS-SITE-PINS. */
export const EXPECTED_HELPER_FUNCTIONS: Readonly<
  Record<HelperMode, { readonly min: number; readonly max: number }>
> = {
  'cdk-helpers': { min: 1, max: 3 },
  'bucket-deployment-only': { min: 1, max: 2 },
  'no-helpers': { min: 0, max: 0 },
};

/** Logical-id prefixes of the CDK helper functions. Seed (recalled). */
export const HELPER_FUNCTION_ID_PREFIXES: readonly string[] = [
  'CustomCDKBucketDeployment',
  'CustomS3AutoDeleteObjectsCustomResourceProviderHandler',
];

export interface DeprecatedRuntime {
  /** Lambda runtime identifier. */
  readonly id: string;
  /** ISO date, or "unknown" when only the status was recorded. */
  readonly deprecatedOn: string;
  /** The authority for this row. */
  readonly source: string;
  /** ISO date the source was read, or "not-read" while the row is a seed. */
  readonly readOn: string;
}

export const LAMBDA_RUNTIMES_SOURCE = 'https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html';

function seedRuntime(id: string, deprecatedOn = 'unknown'): DeprecatedRuntime {
  return { id, deprecatedOn, source: LAMBDA_RUNTIMES_SOURCE, readOn: 'not-read' };
}

/**
 * Seed list of deprecated Lambda runtimes (TSD-SI-06). Dates for python3.9 (2025-12-15, from a
 * search snippet) and nodejs20.x (2026-04-30, from a reviewer report) were not read against
 * AWS's page. `readOn` stays "not-read" until MS-SITE-PINS reads the table.
 */
export const DEPRECATED_RUNTIMES: readonly DeprecatedRuntime[] = [
  seedRuntime('nodejs12.x'),
  seedRuntime('nodejs14.x'),
  seedRuntime('nodejs16.x'),
  seedRuntime('nodejs18.x'),
  seedRuntime('nodejs20.x', '2026-04-30'),
  seedRuntime('python3.6'),
  seedRuntime('python3.7'),
  seedRuntime('python3.8'),
  seedRuntime('python3.9', '2025-12-15'),
  seedRuntime('java8'),
  seedRuntime('dotnetcore3.1'),
  seedRuntime('ruby2.7'),
  seedRuntime('go1.x'),
  seedRuntime('provided'),
];

export interface RuntimeException {
  readonly runtime: string;
  /** Non-empty, supplied by a human. The agent never fills this field. */
  readonly approvedBy: string;
  /** ISO date, at most 90 days after the date the check runs. */
  readonly expires: string;
  readonly reason: string;
}

/** Approver-gated. Seed: empty. Every entry is listed in the delivery notes. */
export const ACCEPTED_RUNTIME_EXCEPTIONS: readonly RuntimeException[] = [];

export const MAX_EXCEPTION_DAYS = 90;

/** Exact action sets that may contain a trailing `*` (SEC-SI-08 b). Seed: empty, fail closed. */
export const ALLOWED_PARTIAL_WILDCARD_ACTION_SETS: readonly (readonly string[])[] = [];

/** Exact action sets that may use `Resource: "*"` (SEC-SI-08 c). Seed: recalled, unverified. */
export const ALLOWED_WILDCARD_RESOURCE_ACTION_SETS: readonly (readonly string[])[] = [
  ['cloudfront:CreateInvalidation', 'cloudfront:GetInvalidation'],
];

/** Minimum `aws-cdk` CLI for each exact `aws-cdk-lib` pin (SEC-SI-13). A pin with no entry fails. */
export const CLI_MIN_FOR_LIBRARY: Readonly<Record<string, string>> = {
  '2.170.0': '2.170.0',
};

/** The only dependency names the infra workspace may declare (SEC-SI-13). */
export const INFRA_DEPENDENCIES: readonly string[] = ['aws-cdk-lib', 'constructs'];
export const INFRA_DEV_DEPENDENCIES: readonly string[] = ['aws-cdk', 'tsx'];
export const LIFECYCLE_SCRIPTS: readonly string[] = [
  'preinstall',
  'install',
  'postinstall',
  'prepare',
  'prepublish',
  'prepublishOnly',
];

export interface CspDirective {
  readonly name: string;
  readonly sources: readonly string[];
}

/**
 * The enforced Content-Security-Policy (SEC-SI-05), in the order it is joined. Directives that are
 * not listed (font-src, media-src, worker-src, manifest-src, child-src) fall back to default-src,
 * so blob or data workers and worklets and inlined font or audio files are blocked. See the
 * obligations CSP-C1 to CSP-C9 and test/csp-source-guard.test.ts.
 */
export const CSP_DIRECTIVES: readonly CspDirective[] = [
  { name: 'default-src', sources: ["'self'"] },
  { name: 'script-src', sources: ["'self'"] },
  { name: 'style-src', sources: ["'self'", "'unsafe-inline'"] },
  { name: 'img-src', sources: ["'self'", 'data:', 'blob:'] },
  { name: 'connect-src', sources: ["'self'"] },
  { name: 'object-src', sources: ["'none'"] },
  { name: 'base-uri', sources: ["'self'"] },
  { name: 'form-action', sources: ["'none'"] },
  { name: 'frame-ancestors', sources: ["'none'"] },
];

export interface CspKnownWeakness {
  readonly directive: string;
  readonly token: string;
  readonly reason: string;
  /** Tracked item that removes it. */
  readonly trackedItem: string;
}

/**
 * Every use of `'unsafe-inline'` in CSP_DIRECTIVES must be listed here (a test enforces it), so a
 * weakening is visible and a new one fails. The project guardrail dom-ui-no-inline-style-no-canvas-filters
 * says never to rely on it. The approved SEC-SI-05 lists it for style-src because web/index.html
 * holds an inline <style> block and R-SI-3 keeps it until a browser run shows it can go.
 * TI-SI-1 (owner workspace-foundation): move those styles into a linked stylesheet, then drop
 * `'unsafe-inline'` here, from the exact-value test and from the checker in one change.
 */
export const CSP_KNOWN_WEAKNESSES: readonly CspKnownWeakness[] = [
  {
    directive: 'style-src',
    token: "'unsafe-inline'",
    reason: 'web/index.html holds an inline <style> block (R-SI-3, SEC-SI-05)',
    trackedItem: 'TI-SI-1',
  },
];

/** Tokens that must never appear in any directive (SEC-SI-05). */
export const FORBIDDEN_CSP_TOKENS: readonly string[] = ["'unsafe-eval'", '*', 'http:', 'https:'];

export function cspString(directives: readonly CspDirective[] = CSP_DIRECTIVES): string {
  return directives.map((d) => `${d.name} ${d.sources.join(' ')}`).join('; ');
}

export const REQUIRED_HEADERS = {
  hstsMaxAgeSeconds: 31536000,
  frameOption: 'DENY',
  referrerPolicy: 'no-referrer',
} as const;

export type SeedKey = 'runtimes' | 'helperCount' | 'helperPrefixes' | 'iamSets' | 'cacheId';
/** The provenance keys a violation may be soft against. `runtimes` is never soft. */
export type SeedGapKey = Exclude<SeedKey, 'runtimes'>;

/**
 * Where each external value came from (DP-5). MS-SITE-PINS changes an entry to `observed` in the
 * same edit that replaces the value and records the read date. `runtimes` is derived from the
 * `readOn` field of the runtime list, so it cannot be flipped on its own.
 */
export const PROVENANCE: Readonly<Record<SeedGapKey, Provenance>> = {
  helperCount: 'seed',
  helperPrefixes: 'seed',
  iamSets: 'seed',
  cacheId: 'seed',
};

export function seedState(): Readonly<Record<SeedKey, Provenance>> {
  const runtimesRead = DEPRECATED_RUNTIMES.every((r) => r.readOn !== 'not-read');
  return { runtimes: runtimesRead ? 'observed' : 'seed', ...PROVENANCE };
}

/** One line for the test output. A green row with any `seed` entry is "passed on seed data". */
export function seedStateLine(): string {
  const state = seedState();
  const parts = Object.entries(state).map(([key, value]) => `${key}=${value}`);
  const seeded = Object.values(state).some((v) => v === 'seed');
  return `SEED-STATE: ${parts.join(' ')}${seeded ? ' (passes on seed data are not verification)' : ''}`;
}

/**
 * SEED GAPS (DS-SI-06, SEC-SI-21). A violation of one of these codes is reported but does not fail
 * the `test` row while the value it depends on is still a seed (PROVENANCE says `seed`), and only
 * when the checker also judged it eligible (see helper-checks.ts and template-checks.ts). Once the
 * matching PROVENANCE entry is `observed` the same condition is a hard violation, so the soft class
 * cannot become permanent by neglect.
 *
 * The map is closed. A code that is not here can never be soft: RUNTIME_DEPRECATED (a real defect
 * of the pinned library) and NOTHING_EVALUATED (a vacuous pass) are deliberately absent.
 */
const SEED_GAP_CODE_TABLE: readonly (readonly [string, SeedGapKey])[] = [
  ['IAM_PARTIAL_WILDCARD_UNLISTED', 'iamSets'],
  ['IAM_RESOURCE_STAR_UNLISTED', 'iamSets'],
  ['HELPER_ID_UNEXPECTED', 'helperPrefixes'],
  ['HELPER_COUNT_OUT_OF_RANGE', 'helperCount'],
  ['CACHE_POLICY_NOT_MANAGED', 'cacheId'],
];

export const SEED_GAP_CODES: readonly string[] = SEED_GAP_CODE_TABLE.map(([code]) => code);

/** The provenance key a code is soft against, or undefined when the code can never be soft. */
export function seedGapKeyOf(code: string): SeedGapKey | undefined {
  return SEED_GAP_CODE_TABLE.find(([known]) => known === code)?.[1];
}

/**
 * Services whose partial-wildcard grants may be soft while the allowlist is unobserved. Judgement
 * value (OI-SDSI-4), open for SH-2. CDK's own bucket grants use `s3:GetObject*` and `s3:List*`.
 */
export const SEED_GAP_SERVICES: readonly string[] = ['s3'];

/** Services a Resource "*" statement may use while soft: the seed services plus the invalidation grant. */
export const SEED_GAP_WILDCARD_RESOURCE_SERVICES: readonly string[] = [...SEED_GAP_SERVICES, 'cloudfront'];

/**
 * Helper-function count above which a count or prefix violation is always hard. Judgement value
 * (OI-SDSI-4): the stack expects 1 to 3, so a count above 6 is not a recalled-prefix problem.
 */
export const HARD_MAX_HELPER_FUNCTIONS = 6;
