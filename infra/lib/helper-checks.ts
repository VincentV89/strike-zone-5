// Pure checkers for the deploy-time helper functions, their logs, removal and IAM
// (security-design 5.5 and 5.6, SEC-SI-07 to SEC-SI-09). Same contract as template-checks.ts.

import { asArray, dig, getAttTarget, isRecord, isUnknown, normalise, prop, refTarget } from './intrinsics.js';
import {
  type CheckContext,
  type TemplateChecker,
  type Violation,
  effective,
  ofType,
  resourcesOf,
  violation,
} from './check-types.js';
import {
  type SeedGapKey,
  HARD_MAX_HELPER_FUNCTIONS,
  MAX_EXCEPTION_DAYS,
  SEED_GAP_SERVICES,
  SEED_GAP_WILDCARD_RESOURCE_SERVICES,
  type RuntimeException,
} from './policy.js';
import {
  actionSetKey,
  actionsOf,
  principalsOf,
  resourcesOfStatement,
  setMatches,
  statementsOf,
} from './statements.js';

const LAMBDA_FUNCTION = 'AWS::Lambda::Function';
const LOG_GROUP = 'AWS::Logs::LogGroup';
const BASIC_EXECUTION_SUFFIX = 'policy/service-role/AWSLambdaBasicExecutionRole';

/** SEC-SI-07 (a), (d): the function count is in range and every function is a known helper. */
export const checkHelperFunctions: TemplateChecker = (template, ctx) => {
  const { expectedHelpers, helperPrefixes } = effective(ctx);
  const functions = ofType(template, LAMBDA_FUNCTION);
  const violations: Violation[] = [];
  // Eligible to be soft while the seed is unobserved only for a plausible count: at least one
  // function and at most HARD_MAX_HELPER_FUNCTIONS. Zero is a separate failure in manageFunctionLogs
  // and a larger count is a genuine defect, not a recalled-prefix problem (DS-SI-06).
  const plausible = functions.length >= 1 && functions.length <= HARD_MAX_HELPER_FUNCTIONS;
  if (functions.length < expectedHelpers.min || functions.length > expectedHelpers.max) {
    violations.push(
      violation(
        'SEC-SI-07',
        'HELPER_COUNT_OUT_OF_RANGE',
        '(template)',
        `found ${functions.length} functions, expected ${expectedHelpers.min} to ${expectedHelpers.max} for mode ${ctx.mode}`,
        plausible ? 'helperCount' : undefined,
      ),
    );
  }
  for (const fn of functions) {
    if (!helperPrefixes.some((prefix) => fn.logicalId.startsWith(prefix))) {
      violations.push(
        violation('SEC-SI-07', 'HELPER_ID_UNEXPECTED', fn.logicalId, 'the logical id has no known helper prefix', plausible ? 'helperPrefixes' : undefined),
      );
    }
  }
  return { evaluated: functions.length, violations };
};

interface IsoDate {
  readonly ok: boolean;
  readonly millis: number;
}

function parseIsoDate(text: string | undefined): IsoDate {
  if (text === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return { ok: false, millis: 0 };
  const millis = Date.parse(`${text}T00:00:00Z`);
  return Number.isNaN(millis) ? { ok: false, millis: 0 } : { ok: true, millis };
}

const DAY_MS = 86_400_000;

/** Exceptions that count at `asOf`, plus a violation for each one that is rejected. */
function acceptedExceptions(
  exceptions: readonly RuntimeException[],
  asOf: string | undefined,
): { accepted: readonly string[]; violations: readonly Violation[] } {
  const violations: Violation[] = [];
  const accepted: string[] = [];
  if (exceptions.length === 0) return { accepted, violations };
  const now = parseIsoDate(asOf);
  const reject = (code: string, runtime: string, detail: string) =>
    violations.push(violation('SEC-SI-07', code, runtime, detail));
  if (!now.ok) {
    reject('EXCEPTION_ASOF_MISSING', '(exceptions)', 'runtime exceptions exist, so the check needs asOf (an ISO date)');
    return { accepted, violations };
  }
  for (const e of exceptions) {
    const expires = parseIsoDate(e.expires);
    if (e.approvedBy.trim() === '') reject('EXCEPTION_APPROVER_MISSING', e.runtime, 'approvedBy is empty');
    else if (!expires.ok) reject('EXCEPTION_EXPIRY_INVALID', e.runtime, 'expires is not an ISO date');
    else if (expires.millis < now.millis) reject('EXCEPTION_EXPIRED', e.runtime, 'the exception has expired');
    else if (expires.millis - now.millis > MAX_EXCEPTION_DAYS * DAY_MS) reject('EXCEPTION_TOO_LONG', e.runtime, `expires more than ${MAX_EXCEPTION_DAYS} days after asOf`);
    else accepted.push(e.runtime);
  }
  return { accepted, violations };
}

/** SEC-SI-07 (b): no function runs a deprecated runtime, unless an unexpired exception covers it. */
export const checkRuntimeGate: TemplateChecker = (template, ctx) => {
  const { deprecatedRuntimes, runtimeExceptions } = effective(ctx);
  const functions = ofType(template, LAMBDA_FUNCTION);
  const exceptions = acceptedExceptions(runtimeExceptions, ctx.asOf);
  const violations: Violation[] = [...exceptions.violations];
  const notes: string[] = [];
  for (const fn of functions) {
    const runtime = fn.properties.Runtime;
    if (typeof runtime !== 'string' || runtime === '') {
      violations.push(violation('SEC-SI-07', 'RUNTIME_UNREADABLE', fn.logicalId, 'Runtime is missing or not a plain string'));
      continue;
    }
    notes.push(`runtime ${runtime} on ${fn.logicalId}`);
    const deprecated = deprecatedRuntimes.some((d) => d.id === runtime);
    if (deprecated && !exceptions.accepted.includes(runtime)) {
      violations.push(violation('SEC-SI-07', 'RUNTIME_DEPRECATED', fn.logicalId, `runtime ${runtime} is in the deprecated list`));
    }
  }
  const unread = deprecatedRuntimes.filter((d) => d.readOn === 'not-read').length;
  notes.push(
    unread > 0
      ? `runtime list is seed-based (${unread} of ${deprecatedRuntimes.length} rows not read against the source)`
      : 'runtime list was read against its source',
  );
  return { evaluated: functions.length, violations, notes };
};

function logGroupIds(template: unknown): ReadonlySet<string> {
  return new Set(ofType(template, LOG_GROUP).map((r) => r.logicalId));
}

function managedGroupOf(properties: Record<string, unknown>, groups: ReadonlySet<string>): string | undefined {
  const target = refTarget(normalise(dig(properties, 'LoggingConfig', 'LogGroup')));
  return target !== undefined && groups.has(target) ? target : undefined;
}

/** SEC-SI-07 (c): every function points at a log group declared in the same template. */
export const checkManagedLogs: TemplateChecker = (template) => {
  const functions = ofType(template, LAMBDA_FUNCTION);
  const groups = logGroupIds(template);
  const violations = functions
    .filter((fn) => managedGroupOf(fn.properties, groups) === undefined)
    .map((fn) => violation('SEC-SI-07', 'MANAGED_LOG_GROUP_MISSING', fn.logicalId, 'LoggingConfig.LogGroup does not reference a log group of this template'));
  return { evaluated: functions.length, violations };
};

/**
 * SEC-SI-07 (c), SEC-SI-09: custom resource -> ServiceToken function -> log group. CloudFormation
 * deletes in reverse dependency order, so the group outlives the delete-time invocation. The Ref
 * inside LoggingConfig is what creates that order.
 */
export const checkDestroyChain: TemplateChecker = (template) => {
  const customs = resourcesOf(template).filter((r) => r.type.startsWith('Custom::'));
  const functions = new Map(ofType(template, LAMBDA_FUNCTION).map((f) => [f.logicalId, f] as const));
  const groups = logGroupIds(template);
  const violations: Violation[] = [];
  for (const custom of customs) {
    const target = getAttTarget(normalise(custom.properties.ServiceToken));
    const fn = target === undefined ? undefined : functions.get(target);
    if (fn === undefined || managedGroupOf(fn.properties, groups) === undefined) {
      violations.push(violation('SEC-SI-07', 'CUSTOM_RESOURCE_TARGET_UNMANAGED', custom.logicalId, 'the ServiceToken function has no declared log group'));
    }
  }
  return { evaluated: customs.length, violations };
};

/** SEC-SI-09: nothing retains, buckets and log groups delete, log groups have a retention. */
export const checkRemoval: TemplateChecker = (template) => {
  const resources = resourcesOf(template);
  const violations: Violation[] = [];
  const add = (code: string, id: string, detail: string) => violations.push(violation('SEC-SI-09', code, id, detail));
  for (const r of resources) {
    const policies = [r.raw.DeletionPolicy, r.raw.UpdateReplacePolicy];
    if (policies.includes('Retain')) add('REMOVAL_RETAIN_FOUND', r.logicalId, 'a Retain policy is not allowed');
    const mustDelete = r.type === 'AWS::S3::Bucket' || r.type === LOG_GROUP;
    if (mustDelete && !(policies[0] === 'Delete' && policies[1] === 'Delete')) {
      add('REMOVAL_NOT_DELETE', r.logicalId, 'DeletionPolicy and UpdateReplacePolicy must both be Delete');
    }
    if (r.type === LOG_GROUP && typeof r.properties.RetentionInDays !== 'number') {
      add('LOG_RETENTION_MISSING', r.logicalId, 'a log group needs RetentionInDays');
    }
  }
  return { evaluated: resources.length, violations };
};

function isBasicExecution(arn: unknown): boolean {
  return normalise(arn).endsWith(BASIC_EXECUTION_SUFFIX);
}

function checkTrust(role: { logicalId: string; properties: Record<string, unknown> }, add: (c: string, id: string, d: string) => void): number {
  const statements = statementsOf(prop(role.properties, 'AssumeRolePolicyDocument'));
  let evaluated = 0;
  if (statements.length === 0) add('IAM_TRUST_UNEXPECTED', role.logicalId, 'the role has no trust statement');
  for (const statement of statements) {
    evaluated += 1;
    const ok =
      statement.Effect === 'Allow' &&
      actionsOf(statement).join() === 'sts:AssumeRole' &&
      principalsOf(statement).join() === 'Service:lambda.amazonaws.com';
    if (!ok) add('IAM_TRUST_UNEXPECTED', role.logicalId, 'a trust statement is not sts:AssumeRole for lambda.amazonaws.com');
  }
  return evaluated;
}

/** Service part of an action such as `s3:GetObject*`, lower-cased. Empty when there is no colon. */
function serviceOf(action: string): string {
  const colon = action.indexOf(':');
  return colon < 0 ? '' : action.slice(0, colon).toLowerCase();
}

/**
 * Whether an unlisted action set may be reported as a seed gap instead of a failure (DS-SI-06).
 * Every action must be on an allowed service and none may be a full wildcard (`*` or `service:*`).
 * Concrete actions of those services are fine: they are exact and narrow, and only the partial
 * wildcard is what the unobserved list cannot yet vouch for. One action on another service, such as
 * iam, sts or kms, keeps the whole statement hard.
 */
function eligibleForSeedGap(actions: readonly string[], services: readonly string[]): boolean {
  if (actions.length === 0) return false;
  return actions.every((a) => a !== '*' && !a.endsWith(':*') && services.includes(serviceOf(a)));
}

function checkAllowStatement(
  statement: Record<string, unknown>,
  owner: string,
  ctx: CheckContext,
  add: (c: string, id: string, d: string, seedGap?: SeedGapKey) => void,
): void {
  const { partialWildcardSets, wildcardResourceSets } = effective(ctx);
  if ('NotAction' in statement || 'NotResource' in statement || 'NotPrincipal' in statement) {
    add('IAM_NOT_ELEMENT_ALLOW', owner, 'an Allow statement uses NotAction, NotResource or NotPrincipal');
    return;
  }
  const actions = actionsOf(statement);
  if (actions.some(isUnknown) || resourcesOfStatement(statement).some(isUnknown)) {
    add('IAM_VALUE_UNREADABLE', owner, 'an Action or Resource holds an intrinsic the checker cannot render');
    return;
  }
  const star = actions.filter((a) => a === '*' || a.endsWith(':*'));
  if (star.length > 0) add('IAM_ACTION_STAR', owner, `action "${star[0] ?? ''}" is a full wildcard`);
  const partial = actions.some((a) => a.includes('*') && !star.includes(a));
  if (partial && !setMatches(actions, partialWildcardSets)) {
    add(
      'IAM_PARTIAL_WILDCARD_UNLISTED',
      owner,
      `action set not listed: ${actionSetKey(actions)}`,
      eligibleForSeedGap(actions, SEED_GAP_SERVICES) ? 'iamSets' : undefined,
    );
  }
  if (resourcesOfStatement(statement).includes('*') && !setMatches(actions, wildcardResourceSets)) {
    add(
      'IAM_RESOURCE_STAR_UNLISTED',
      owner,
      `Resource "*" with an unlisted action set: ${actionSetKey(actions)}`,
      eligibleForSeedGap(actions, SEED_GAP_WILDCARD_RESOURCE_SERVICES) ? 'iamSets' : undefined,
    );
  }
}

/** SEC-SI-08: least privilege, stated as template-level assertions. */
export const checkIam: TemplateChecker = (template, ctx) => {
  const violations: Violation[] = [];
  const add = (code: string, id: string, detail: string, seedGap?: SeedGapKey) =>
    violations.push(violation('SEC-SI-08', code, id, detail, seedGap));
  let evaluated = 0;
  const documents: { owner: string; document: unknown }[] = [];
  for (const policy of ofType(template, 'AWS::IAM::Policy')) documents.push({ owner: policy.logicalId, document: prop(policy.properties, 'PolicyDocument') });
  for (const policy of ofType(template, 'AWS::S3::BucketPolicy')) documents.push({ owner: policy.logicalId, document: prop(policy.properties, 'PolicyDocument') });
  const roles = ofType(template, 'AWS::IAM::Role');
  for (const role of roles) {
    for (const inline of asArray(role.properties.Policies)) {
      if (isRecord(inline)) documents.push({ owner: role.logicalId, document: inline.PolicyDocument });
    }
    evaluated += checkTrust(role, add);
    for (const arn of asArray(role.properties.ManagedPolicyArns)) {
      if (!isBasicExecution(arn)) add('IAM_MANAGED_POLICY_UNEXPECTED', role.logicalId, 'only the AWS-managed Lambda basic-execution policy is allowed');
    }
  }
  for (const { owner, document } of documents) {
    for (const statement of statementsOf(document)) {
      if (statement.Effect !== 'Allow') continue;
      evaluated += 1;
      checkAllowStatement(statement, owner, ctx, add);
    }
  }
  return { evaluated, violations };
};
