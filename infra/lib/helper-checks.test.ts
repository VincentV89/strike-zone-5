import { describe, expect, it } from 'vitest';
import { clone, goodContext, goodTemplate, properties, resource } from '../test/good-template.js';
import type { CheckContext, TemplateChecker } from './check-types.js';
import { CHECKERS, evaluateTemplate, formatSeedGaps, formatViolations } from './evaluate.js';
import {
  checkDestroyChain,
  checkHelperFunctions,
  checkIam,
  checkManagedLogs,
  checkRemoval,
  checkRuntimeGate,
} from './helper-checks.js';
import type { RuntimeException } from './policy.js';

type Json = Record<string, unknown>;
const ctx: CheckContext = goodContext();
const DEPLOY_FN = 'CustomCDKBucketDeployment8693BB64968944B69AAFB0CC9EB8756C81C01536';
const DELETE_FN = 'CustomS3AutoDeleteObjectsCustomResourceProviderHandler9D90184F';

function broken(mutate: (t: Json) => void): Json {
  const t = clone(goodTemplate());
  mutate(t);
  return t;
}

function codes(checker: TemplateChecker, template: unknown, context: CheckContext = ctx): string[] {
  return checker(template, context).violations.map((v) => v.code);
}

describe('good template (positive control)', () => {
  it.each([
    ['helper functions', checkHelperFunctions],
    ['runtime gate', checkRuntimeGate],
    ['managed logs', checkManagedLogs],
    ['destroy chain', checkDestroyChain],
    ['removal', checkRemoval],
    ['iam', checkIam],
  ])('%s: no violations and something evaluated', (_name, checker) => {
    const result = checker(goodTemplate(), ctx);
    expect(result.violations).toEqual([]);
    expect(result.evaluated).toBeGreaterThan(0);
  });
});

describe('checkHelperFunctions (SEC-SI-07 a)', () => {
  it('reports too many functions', () => {
    const t = broken((x) => {
      for (let i = 0; i < 3; i += 1) (x.Resources as Json)[`CustomCDKBucketDeploymentExtra${i}`] = clone(resource(x, DEPLOY_FN));
    });
    expect(codes(checkHelperFunctions, t)).toContain('HELPER_COUNT_OUT_OF_RANGE');
  });

  it('reports no functions in cdk-helpers mode', () => {
    expect(codes(checkHelperFunctions, { Resources: {} })).toContain('HELPER_COUNT_OUT_OF_RANGE');
  });

  it('reports a function with an unknown logical-id prefix', () => {
    const t = broken((x) => ((x.Resources as Json).Mystery = clone(resource(x, DEPLOY_FN))));
    expect(codes(checkHelperFunctions, t)).toEqual(['HELPER_ID_UNEXPECTED']);
  });

  it('expects zero functions in no-helpers mode', () => {
    const result = checkHelperFunctions(goodTemplate(), { mode: 'no-helpers' });
    expect(result.violations.map((v) => v.code)).toContain('HELPER_COUNT_OUT_OF_RANGE');
  });
});

describe('checkRuntimeGate (SEC-SI-07 b)', () => {
  const deprecated = (t: Json) => ((properties(t, DEPLOY_FN).Runtime = 'nodejs18.x'));

  it('reports a deprecated runtime', () => {
    expect(codes(checkRuntimeGate, broken(deprecated))).toEqual(['RUNTIME_DEPRECATED']);
  });

  it('reports a runtime that is missing or not a plain string', () => {
    expect(codes(checkRuntimeGate, broken((t) => delete properties(t, DEPLOY_FN).Runtime))).toEqual(['RUNTIME_UNREADABLE']);
    expect(codes(checkRuntimeGate, broken((t) => (properties(t, DEPLOY_FN).Runtime = { Ref: 'P' })))).toEqual(['RUNTIME_UNREADABLE']);
  });

  it('prints each observed runtime and says when the list is seed-based', () => {
    const notes = checkRuntimeGate(goodTemplate(), ctx).notes ?? [];
    expect(notes).toContain('runtime nodejs22.x on ' + DELETE_FN);
    expect(notes.some((n) => n.includes('seed-based'))).toBe(true);
  });

  it('says the list was read when no row is a seed', () => {
    const read = [{ id: 'nodejs18.x', deprecatedOn: '2025-09-01', source: 'https://example.test/table', readOn: '2026-12-04' }];
    const notes = checkRuntimeGate(goodTemplate(), goodContext({ deprecatedRuntimes: read })).notes ?? [];
    expect(notes.some((n) => n.includes('read against its source'))).toBe(true);
  });

  describe('exceptions need a human, an expiry within 90 days and the clock only when they exist', () => {
    const entry = (over: Partial<RuntimeException>): RuntimeException => ({
      runtime: 'nodejs18.x',
      approvedBy: 'a named person',
      expires: '2027-01-10',
      reason: 'test',
      ...over,
    });
    const run = (e: RuntimeException, asOf: string | null = '2026-12-04') =>
      codes(
        checkRuntimeGate,
        broken(deprecated),
        goodContext({ runtimeExceptions: [e], ...(asOf === null ? {} : { asOf }) }),
      );

    it('lets an unexpired exception cover the runtime', () => {
      expect(run(entry({}))).toEqual([]);
    });
    it('does not let an exception for another runtime cover it', () => {
      expect(run(entry({ runtime: 'python3.8' }))).toEqual(['RUNTIME_DEPRECATED']);
    });
    it('rejects an empty approver', () => {
      expect(run(entry({ approvedBy: '   ' }))).toEqual(['EXCEPTION_APPROVER_MISSING', 'RUNTIME_DEPRECATED']);
    });
    it('rejects an expired exception', () => {
      expect(run(entry({ expires: '2026-12-03' }))).toContain('EXCEPTION_EXPIRED');
    });
    it('rejects an expiry that is not an ISO date', () => {
      expect(run(entry({ expires: 'soon' }))).toContain('EXCEPTION_EXPIRY_INVALID');
    });
    it('rejects an expiry more than 90 days away', () => {
      expect(run(entry({ expires: '2027-03-05' }))).toContain('EXCEPTION_TOO_LONG');
      expect(run(entry({ expires: '2027-03-04' }))).toEqual([]);
    });
    it('needs asOf when an exception exists', () => {
      expect(run(entry({}), null)).toContain('EXCEPTION_ASOF_MISSING');
    });
    it('does not need asOf when there is no exception (the test stays deterministic)', () => {
      expect(codes(checkRuntimeGate, goodTemplate(), goodContext({ runtimeExceptions: [] }))).toEqual([]);
    });
  });
});

describe('checkManagedLogs (SEC-SI-07 c)', () => {
  it('reports a function with no log group', () => {
    const t = broken((x) => delete properties(x, DEPLOY_FN).LoggingConfig);
    expect(codes(checkManagedLogs, t)).toEqual(['MANAGED_LOG_GROUP_MISSING']);
  });

  it('reports a log group that is not in the template', () => {
    const t = broken((x) => (properties(x, DELETE_FN).LoggingConfig = { LogGroup: { Ref: 'Elsewhere' } }));
    expect(codes(checkManagedLogs, t)).toEqual(['MANAGED_LOG_GROUP_MISSING']);
  });

  it('reports a log group name given as a plain string', () => {
    const t = broken((x) => (properties(x, DELETE_FN).LoggingConfig = { LogGroup: '/aws/lambda/x' }));
    expect(codes(checkManagedLogs, t)).toEqual(['MANAGED_LOG_GROUP_MISSING']);
  });
});

describe('checkDestroyChain (SEC-SI-07 c, SEC-SI-09)', () => {
  it('reports a custom resource whose function has no declared log group', () => {
    const t = broken((x) => delete properties(x, DELETE_FN).LoggingConfig);
    expect(codes(checkDestroyChain, t)).toEqual(['CUSTOM_RESOURCE_TARGET_UNMANAGED']);
  });

  it('reports a ServiceToken that is not a function of this template', () => {
    const t = broken((x) => (properties(x, 'SiteContentCustomResource').ServiceToken = 'arn:aws:lambda:elsewhere'));
    expect(codes(checkDestroyChain, t)).toEqual(['CUSTOM_RESOURCE_TARGET_UNMANAGED']);
  });
});

describe('checkRemoval (SEC-SI-09)', () => {
  it.each([
    ['DeletionPolicy', (t: Json) => (resource(t, 'SiteBucket').DeletionPolicy = 'Retain')],
    ['UpdateReplacePolicy', (t: Json) => (resource(t, 'DeployRole').UpdateReplacePolicy = 'Retain')],
  ])('reports Retain in %s anywhere in the template', (_name, mutate) => {
    expect(codes(checkRemoval, broken(mutate))).toContain('REMOVAL_RETAIN_FOUND');
  });

  it('reports a bucket without Delete policies', () => {
    expect(codes(checkRemoval, broken((t) => delete resource(t, 'SiteBucket').DeletionPolicy))).toContain('REMOVAL_NOT_DELETE');
  });

  it('reports a log group that library defaults would retain', () => {
    expect(codes(checkRemoval, broken((t) => delete resource(t, 'DeployFnLogGroup').UpdateReplacePolicy))).toContain('REMOVAL_NOT_DELETE');
  });

  it('reports a log group without a finite retention', () => {
    expect(codes(checkRemoval, broken((t) => delete properties(t, 'DeployFnLogGroup').RetentionInDays))).toContain('LOG_RETENTION_MISSING');
  });
});

describe('checkIam (SEC-SI-08)', () => {
  const deploy = (t: Json) => ((properties(t, 'DeployRolePolicy').PolicyDocument as Json).Statement as Json[]);

  it('fails closed on an unlisted partial wildcard set, and lists the exact set', () => {
    const result = checkIam(goodTemplate(), { mode: 'cdk-helpers' });
    const found = result.violations.filter((v) => v.code === 'IAM_PARTIAL_WILDCARD_UNLISTED');
    expect(found.length).toBeGreaterThan(0);
    expect(found.some((v) => v.detail.includes('s3:getbucket*'))).toBe(true);
  });

  it.each([
    ['a full wildcard', (t: Json) => deploy(t).push({ Action: '*', Effect: 'Allow', Resource: 'x' })],
    ['a service wildcard', (t: Json) => deploy(t).push({ Action: 's3:*', Effect: 'Allow', Resource: 'x' })],
  ])('reports %s', (_name, mutate) => {
    expect(codes(checkIam, broken(mutate))).toContain('IAM_ACTION_STAR');
  });

  it('reports a NotAction Allow', () => {
    const t = broken((x) => deploy(x).push({ NotAction: 'iam:*', Effect: 'Allow', Resource: 'x' }));
    expect(codes(checkIam, t)).toContain('IAM_NOT_ELEMENT_ALLOW');
  });

  it('reports a partial wildcard whose action set is not listed', () => {
    const t = broken((x) => deploy(x).push({ Action: ['s3:Get*'], Effect: 'Allow', Resource: 'x' }));
    expect(codes(checkIam, t)).toContain('IAM_PARTIAL_WILDCARD_UNLISTED');
  });

  it('reports Resource "*" with an action set that is not listed', () => {
    const t = broken((x) => deploy(x).push({ Action: 'cloudfront:CreateDistribution', Effect: 'Allow', Resource: '*' }));
    expect(codes(checkIam, t)).toContain('IAM_RESOURCE_STAR_UNLISTED');
  });

  it('reports Resource "*" when the listed set has an extra action (exact sets only)', () => {
    const t = broken((x) => ((deploy(x)[2] as Json).Action = ['cloudfront:GetInvalidation', 'cloudfront:CreateInvalidation', 'cloudfront:DeleteDistribution']));
    expect(codes(checkIam, t)).toContain('IAM_RESOURCE_STAR_UNLISTED');
  });

  it('accepts the listed invalidation set in any order and case', () => {
    const t = broken((x) => ((deploy(x)[2] as Json).Action = ['CloudFront:CreateInvalidation', 'cloudfront:getinvalidation']));
    expect(codes(checkIam, t)).toEqual([]);
  });

  it('ignores a Deny statement', () => {
    const t = broken((x) => deploy(x).push({ Action: '*', Effect: 'Deny', Resource: '*' }));
    expect(codes(checkIam, t)).toEqual([]);
  });

  it.each([
    ['a non-Lambda trust principal', (t: Json) => (((resource(t, 'DeployRole').Properties as Json).AssumeRolePolicyDocument as Json).Statement = [{ Action: 'sts:AssumeRole', Effect: 'Allow', Principal: { Service: 'ec2.amazonaws.com' } }])],
    ['a trust action other than AssumeRole', (t: Json) => (((resource(t, 'DeployRole').Properties as Json).AssumeRolePolicyDocument as Json).Statement = [{ Action: 'sts:*', Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' } }])],
    ['no trust statement', (t: Json) => (((resource(t, 'DeployRole').Properties as Json).AssumeRolePolicyDocument as Json).Statement = [])],
  ])('reports %s', (_name, mutate) => {
    expect(codes(checkIam, broken(mutate))).toContain('IAM_TRUST_UNEXPECTED');
  });

  it('reports a managed policy other than basic execution', () => {
    const t = broken((x) => ((properties(x, 'DeployRole').ManagedPolicyArns as unknown[]).push('arn:aws:iam::aws:policy/AdministratorAccess')));
    expect(codes(checkIam, t)).toContain('IAM_MANAGED_POLICY_UNEXPECTED');
  });

  describe('an unreadable Action or Resource is a violation, never a pass (review finding 5)', () => {
    const unreadable = { 'Fn::ImportValue': 'elsewhere' };
    it.each([
      ['a Resource that is an unknown intrinsic', (t: Json) => deploy(t).push({ Action: 's3:GetObject', Effect: 'Allow', Resource: unreadable })],
      ['a Resource list holding one unknown intrinsic', (t: Json) => deploy(t).push({ Action: 's3:GetObject', Effect: 'Allow', Resource: ['arn:x', unreadable] })],
      ['an Action that is an unknown intrinsic', (t: Json) => deploy(t).push({ Action: unreadable, Effect: 'Allow', Resource: 'arn:x' })],
      ['a Sub that cannot be rendered', (t: Json) => deploy(t).push({ Action: 's3:GetObject', Effect: 'Allow', Resource: { 'Fn::Sub': ['${v}', { v: unreadable }] } })],
    ])('reports %s', (_name, mutate) => {
      expect(codes(checkIam, broken(mutate))).toContain('IAM_VALUE_UNREADABLE');
    });

    it('reports it in a bucket policy Allow statement too', () => {
      const t = broken((x) => {
        const statements = ((properties(x, 'SiteBucketPolicy').PolicyDocument as Json).Statement as Json[]);
        (statements[1] as Json).Resource = unreadable;
      });
      expect(codes(checkIam, t)).toContain('IAM_VALUE_UNREADABLE');
    });

    it('renders a Sub resource, so the statement is checked instead of rejected', () => {
      const t = broken((x) => deploy(x).push({ Action: 's3:GetObject', Effect: 'Allow', Resource: { 'Fn::Sub': 'arn:${AWS::Partition}:s3:::${SiteBucket}/*' } }));
      expect(codes(checkIam, t)).toEqual([]);
    });

    it('still ignores an unreadable Deny statement (a Deny cannot widen access)', () => {
      const t = broken((x) => deploy(x).push({ Action: unreadable, Effect: 'Deny', Resource: unreadable }));
      expect(codes(checkIam, t)).toEqual([]);
    });
  });

  it('checks inline role policies too', () => {
    const t = broken((x) => (properties(x, 'DeployRole').Policies = [{ PolicyName: 'p', PolicyDocument: { Statement: [{ Action: 's3:*', Effect: 'Allow', Resource: 'x' }] } }]));
    expect(codes(checkIam, t)).toContain('IAM_ACTION_STAR');
  });
});

describe('evaluateTemplate (DD-SI-1, DP-3)', () => {
  it('returns no violation for the good template and evaluates every checker', () => {
    const result = evaluateTemplate(goodTemplate(), ctx);
    expect(formatViolations(result.violations)).toBe('');
    for (const entry of CHECKERS) expect(result.evaluated[entry.name]).toBeDefined();
  });

  it('reports NOTHING_EVALUATED for an empty template, never a pass', () => {
    const result = evaluateTemplate({}, ctx);
    const empty = result.violations.filter((v) => v.code === 'NOTHING_EVALUATED').map((v) => v.detail);
    expect(empty.length).toBeGreaterThanOrEqual(10);
    expect(empty.some((d) => d.includes('buckets'))).toBe(true);
  });

  it('survives input that is not a template at all', () => {
    for (const input of [null, undefined, 3, 'x', [], { Resources: 'x' }]) {
      expect(evaluateTemplate(input, ctx).violations.some((v) => v.code === 'NOTHING_EVALUATED')).toBe(true);
    }
  });

  it('returns every problem in one run, in a stable order', () => {
    const t = broken((x) => {
      resource(x, 'SiteBucket').DeletionPolicy = 'Retain';
      (properties(x, 'SiteBucket').PublicAccessBlockConfiguration as Json).BlockPublicAcls = false;
      ((x.Resources as Json).Queue = { Type: 'AWS::SQS::Queue', Properties: {} });
    });
    const first = evaluateTemplate(t, ctx).violations.map((v) => `${v.rule} ${v.code} ${v.logicalId}`);
    const second = evaluateTemplate(clone(t), ctx).violations.map((v) => `${v.rule} ${v.code} ${v.logicalId}`);
    expect(first).toEqual(second);
    expect(first).toEqual(expect.arrayContaining([
      'SEC-SI-01 BUCKET_PUBLIC_ACCESS_INCOMPLETE SiteBucket',
      'SEC-SI-06 RESOURCE_TYPE_NOT_ALLOWED Queue',
      'SEC-SI-09 REMOVAL_RETAIN_FOUND SiteBucket',
    ]));
  });

  it('does not expect helper functions in no-helpers mode', () => {
    const t = broken((x) => {
      for (const id of Object.keys(x.Resources as Json)) {
        const type = ((x.Resources as Json)[id] as Json).Type as string;
        if (type.startsWith('Custom::') || type.startsWith('AWS::Lambda') || type === 'AWS::Logs::LogGroup' || type === 'AWS::IAM::Role' || type === 'AWS::IAM::Policy') delete (x.Resources as Json)[id];
      }
      const statements = ((properties(x, 'SiteBucketPolicy').PolicyDocument as Json).Statement as Json[]);
      statements.splice(1, 1);
    });
    const result = evaluateTemplate(t, { mode: 'no-helpers' });
    expect(formatViolations(result.violations)).toBe('');
  });
});

// T-SDSI-11 (security-design 4.4): which unlisted sets may be reported as seed gaps. Eligibility is
// decided by the checker, the partition by evaluateTemplate. Each row is evaluated and counted.
describe('seed-gap eligibility of IAM and helper violations (DS-SI-06, T-SDSI-11)', () => {
  const deployStatements = (t: Json) => ((properties(t, 'DeployRolePolicy').PolicyDocument as Json).Statement as Json[]);

  /** The set of IAM violations the statement adds, and which of them carry a seed-gap key. */
  function iamOutcome(action: string | string[], resource = 'arn:x'): { codes: string[]; eligible: boolean[] } {
    const t = broken((x) => deployStatements(x).push({ Action: action, Effect: 'Allow', Resource: resource }));
    const added = checkIam(t, ctx).violations.filter((v) => v.code.startsWith('IAM_PARTIAL') || v.code.startsWith('IAM_RESOURCE_STAR'));
    return { codes: added.map((v) => v.code), eligible: added.map((v) => v.seedGap === 'iamSets') };
  }

  it.each([
    ['s3 partial wildcards only', ['s3:GetObject*', 's3:List*'], true],
    ['upper-case service', ['S3:Abort*'], true],
    ['s3 partial wildcard with a concrete s3 action', ['s3:Get*', 's3:PutObject'], true],
    ['an iam action with a wildcard', ['iam:Pass*'], false],
    ['an s3 wildcard together with kms', ['s3:GetObject*', 'kms:Decrypt'], false],
    ['an s3 wildcard together with a service wildcard', ['s3:GetObject*', 's3:*'], false],
    ['an sts wildcard', ['sts:Assume*'], false],
    ['a lambda wildcard', ['lambda:Invoke*'], false],
  ])('partial wildcard: %s', (_name, actions, eligible) => {
    const outcome = iamOutcome(actions);
    expect(outcome.codes).toContain('IAM_PARTIAL_WILDCARD_UNLISTED');
    expect(outcome.eligible[outcome.codes.indexOf('IAM_PARTIAL_WILDCARD_UNLISTED')]).toBe(eligible);
  });

  it.each([
    ['an unlisted s3 action on star', ['s3:ListAllMyBuckets'], true],
    ['an unlisted cloudfront action on star', ['cloudfront:CreateInvalidation', 'cloudfront:ListInvalidations'], true],
    ['an iam action on star', ['iam:PassRole'], false],
    ['a kms action on star', ['kms:Decrypt'], false],
    ['cloudfront with ec2 on star', ['cloudfront:GetInvalidation', 'ec2:DescribeVpcs'], false],
  ])('Resource star: %s', (_name, actions, eligible) => {
    const outcome = iamOutcome(actions, '*');
    expect(outcome.codes).toContain('IAM_RESOURCE_STAR_UNLISTED');
    expect(outcome.eligible[outcome.codes.indexOf('IAM_RESOURCE_STAR_UNLISTED')]).toBe(eligible);
  });

  it('never marks a full wildcard or an empty action list as eligible', () => {
    for (const action of ['*', 's3:*']) {
      const t = broken((x) => deployStatements(x).push({ Action: action, Effect: 'Allow', Resource: 'arn:x' }));
      const star = checkIam(t, ctx).violations.filter((v) => v.code === 'IAM_ACTION_STAR');
      expect(star.length).toBeGreaterThan(0);
      expect(star.every((v) => v.seedGap === undefined)).toBe(true);
    }
  });

  it('keeps a helper count above the ceiling hard, and one inside it soft', () => {
    const withExtra = (extra: number) =>
      broken((x) => {
        for (let i = 0; i < extra; i += 1) (x.Resources as Json)[`CustomCDKBucketDeploymentExtra${i}`] = clone(resource(x, DEPLOY_FN));
      });
    // Good template has 2 functions, the mode allows 1 to 3. 3 extra gives 5 (plausible), 6 extra gives 8 (hard).
    const soft = checkHelperFunctions(withExtra(3), ctx).violations.find((v) => v.code === 'HELPER_COUNT_OUT_OF_RANGE');
    expect(soft?.seedGap).toBe('helperCount');
    const hard = checkHelperFunctions(withExtra(6), ctx).violations.find((v) => v.code === 'HELPER_COUNT_OUT_OF_RANGE');
    expect(hard).toBeDefined();
    expect(hard?.seedGap).toBeUndefined();
  });

  it('keeps zero functions hard and an unknown prefix soft only for a plausible count', () => {
    const none = checkHelperFunctions({ Resources: {} }, ctx).violations.find((v) => v.code === 'HELPER_COUNT_OUT_OF_RANGE');
    expect(none?.seedGap).toBeUndefined();
    const mystery = broken((x) => ((x.Resources as Json).Mystery = clone(resource(x, DEPLOY_FN))));
    expect(checkHelperFunctions(mystery, ctx).violations.map((v) => v.seedGap)).toEqual(['helperPrefixes']);
  });

  it('partitions in evaluateTemplate: eligible and seed is soft, observed or ineligible is hard', () => {
    const t = broken((x) => deployStatements(x).push({ Action: ['s3:Get*'], Effect: 'Allow', Resource: 'arn:x' }, { Action: ['iam:Pass*'], Effect: 'Allow', Resource: 'arn:x' }));
    const seeded = evaluateTemplate(t, ctx);
    expect(seeded.seedGaps.map((v) => v.code)).toEqual(['IAM_PARTIAL_WILDCARD_UNLISTED']);
    expect(seeded.violations.map((v) => v.code)).toEqual(['IAM_PARTIAL_WILDCARD_UNLISTED']);
    expect(formatSeedGaps(seeded.seedGaps)).toContain('SEED-GAP[iamSets]');
    const observed = evaluateTemplate(t, { ...ctx, provenance: { helperCount: 'seed', helperPrefixes: 'seed', iamSets: 'observed', cacheId: 'seed' } });
    expect(observed.seedGaps).toEqual([]);
    expect(observed.violations.map((v) => v.code)).toEqual(['IAM_PARTIAL_WILDCARD_UNLISTED', 'IAM_PARTIAL_WILDCARD_UNLISTED']);
  });

  it('never makes a deprecated runtime or an empty evaluation soft, even with every key a seed', () => {
    const allSeed = { ...ctx, provenance: { helperCount: 'seed', helperPrefixes: 'seed', iamSets: 'seed', cacheId: 'seed' } } as const;
    const deprecated = broken((x) => (properties(x, DEPLOY_FN).Runtime = 'python3.9'));
    const result = evaluateTemplate(deprecated, allSeed);
    expect(result.violations.map((v) => v.code)).toContain('RUNTIME_DEPRECATED');
    expect(result.seedGaps.map((v) => v.code)).not.toContain('RUNTIME_DEPRECATED');
    const empty = evaluateTemplate({}, allSeed);
    expect(empty.violations.some((v) => v.code === 'NOTHING_EVALUATED')).toBe(true);
    expect(empty.seedGaps.some((v) => v.code === 'NOTHING_EVALUATED')).toBe(false);
  });
});
