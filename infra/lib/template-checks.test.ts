// One crafted bad template per violation code, and the good template as the positive control
// (DP-3: a checker with no failing example is not accepted).

import { describe, expect, it } from 'vitest';
import { clone, goodContext, goodTemplate, properties, resource } from '../test/good-template.js';
import type { CheckContext, TemplateChecker } from './check-types.js';
import {
  checkBucketPolicies,
  checkBuckets,
  checkContentDeployment,
  checkDistribution,
  checkOutputs,
  checkResourceTypes,
  checkResponseHeaders,
  checkTemplateParameters,
  cspProblems,
  parseCsp,
} from './template-checks.js';
import { cspString } from './policy.js';

type Json = Record<string, unknown>;
const ctx: CheckContext = goodContext();

function codes(checker: TemplateChecker, template: unknown): string[] {
  return checker(template, ctx).violations.map((v) => v.code);
}

function broken(mutate: (t: Json) => void): Json {
  const t = clone(goodTemplate());
  mutate(t);
  return t;
}

function distributionConfig(t: Json): Json {
  return properties(t, 'SiteDistribution').DistributionConfig as Json;
}

function policyStatements(t: Json): Json[] {
  return ((properties(t, 'SiteBucketPolicy').PolicyDocument as Json).Statement as Json[]);
}

function headersSecurity(t: Json): Json {
  return ((properties(t, 'SiteHeaders').ResponseHeadersPolicyConfig as Json).SecurityHeadersConfig as Json);
}

describe('good template (positive control)', () => {
  it.each([
    ['resource types', checkResourceTypes],
    ['template parameters', checkTemplateParameters],
    ['buckets', checkBuckets],
    ['bucket policies', checkBucketPolicies],
    ['distribution', checkDistribution],
    ['response headers', checkResponseHeaders],
    ['outputs', checkOutputs],
    ['content deployment', checkContentDeployment],
  ])('%s: no violations and something evaluated', (_name, checker) => {
    const result = checker(goodTemplate(), ctx);
    expect(result.violations).toEqual([]);
    if (checker !== checkTemplateParameters) expect(result.evaluated).toBeGreaterThan(0);
  });
});

describe('checkResourceTypes (SEC-SI-06)', () => {
  it.each([
    ['AWS::EC2::SecurityGroup'],
    ['AWS::KMS::Key'],
    ['AWS::SSM::Parameter'],
    ['AWS::Lambda::Url'],
    ['AWS::Lambda::Permission'],
    ['AWS::IAM::User'],
    ['AWS::SQS::Queue'],
  ])('reports %s', (type) => {
    const t = broken((x) => ((x.Resources as Json).Extra = { Type: type, Properties: {} }));
    expect(codes(checkResourceTypes, t)).toEqual(['RESOURCE_TYPE_NOT_ALLOWED']);
  });

  it('reports a Custom:: type that is not listed exactly', () => {
    const t = broken((x) => ((x.Resources as Json).Extra = { Type: 'Custom::Other', Properties: {} }));
    expect(codes(checkResourceTypes, t)).toEqual(['RESOURCE_TYPE_NOT_ALLOWED']);
  });

  it('allows the optional metadata resource', () => {
    const t = broken((x) => ((x.Resources as Json).CDKMetadata = { Type: 'AWS::CDK::Metadata', Properties: {} }));
    expect(codes(checkResourceTypes, t)).toEqual([]);
  });

  it('flips with the helper mode: auto-delete is not allowed in bucket-deployment-only mode', () => {
    const result = checkResourceTypes(goodTemplate(), { mode: 'bucket-deployment-only' });
    expect(result.violations.map((v) => v.logicalId)).toEqual(['SiteBucketAutoDeleteObjectsCustomResource']);
  });

  it('evaluates nothing for an empty template', () => {
    expect(checkResourceTypes({}, ctx).evaluated).toBe(0);
    expect(checkResourceTypes(null, ctx).evaluated).toBe(0);
  });
});

describe('checkTemplateParameters (DD-SI-7)', () => {
  it('reports a parameter outside the allowed list', () => {
    const t = broken((x) => ((x.Parameters as Json).Other = { Type: 'String' }));
    expect(codes(checkTemplateParameters, t)).toEqual(['TEMPLATE_PARAMETER_NOT_ALLOWED']);
  });
});

describe('checkBuckets (SEC-SI-01, 02, 14)', () => {
  const cases: [string, (t: Json) => void, string][] = [
    ['one public-access flag false', (t) => ((properties(t, 'SiteBucket').PublicAccessBlockConfiguration as Json).IgnorePublicAcls = false), 'BUCKET_PUBLIC_ACCESS_INCOMPLETE'],
    ['no public-access block', (t) => delete properties(t, 'SiteBucket').PublicAccessBlockConfiguration, 'BUCKET_PUBLIC_ACCESS_INCOMPLETE'],
    ['no encryption', (t) => delete properties(t, 'SiteBucket').BucketEncryption, 'BUCKET_ENCRYPTION_MISSING_OR_KMS'],
    [
      'KMS encryption',
      (t) => {
        const rule = ((properties(t, 'SiteBucket').BucketEncryption as Json).ServerSideEncryptionConfiguration as Json[])[0] as Json;
        rule.ServerSideEncryptionByDefault = { SSEAlgorithm: 'aws:kms', KMSMasterKeyID: 'key' };
      },
      'BUCKET_ENCRYPTION_MISSING_OR_KMS',
    ],
    ['ACLs allowed', (t) => delete properties(t, 'SiteBucket').OwnershipControls, 'BUCKET_OWNERSHIP_NOT_ENFORCED'],
    ['website enabled', (t) => (properties(t, 'SiteBucket').WebsiteConfiguration = { IndexDocument: 'index.html' }), 'BUCKET_WEBSITE_ENABLED'],
    ['access logging', (t) => (properties(t, 'SiteBucket').LoggingConfiguration = { DestinationBucketName: 'x' }), 'BUCKET_LOGGING_PRESENT'],
    ['canned ACL', (t) => (properties(t, 'SiteBucket').AccessControl = 'PublicRead'), 'BUCKET_ACL_PRESENT'],
  ];
  it.each(cases)('reports %s', (_name, mutate, code) => {
    expect(codes(checkBuckets, broken(mutate))).toContain(code);
  });
});

describe('checkBucketPolicies (SEC-SI-01, 03)', () => {
  it('reports an Allow with a wildcard principal', () => {
    const t = broken((x) => policyStatements(x).push({ Action: 's3:GetObject', Effect: 'Allow', Principal: '*', Resource: '*' }));
    expect(codes(checkBucketPolicies, t)).toContain('POLICY_WILDCARD_PRINCIPAL_ALLOW');
  });

  it('reports a wildcard AWS principal in object form', () => {
    const t = broken((x) => policyStatements(x).push({ Action: 's3:GetObject', Effect: 'Allow', Principal: { AWS: '*' }, Resource: '*' }));
    expect(codes(checkBucketPolicies, t)).toContain('POLICY_WILDCARD_PRINCIPAL_ALLOW');
  });

  it('reports a CloudFront statement scoped to every distribution of the account', () => {
    const t = broken((x) => {
      const cloudFront = policyStatements(x).find((s) => (s.Principal as Json).Service === 'cloudfront.amazonaws.com') as Json;
      cloudFront.Condition = { StringEquals: { 'AWS:SourceArn': { 'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, ':cloudfront::', { Ref: 'AWS::AccountId' }, ':distribution/*']] } } };
    });
    expect(codes(checkBucketPolicies, t)).toContain('OAC_SOURCE_ARN_NOT_SCOPED');
  });

  it('reports a SourceArn that holds an intrinsic the checker does not know (fail closed)', () => {
    const t = broken((x) => {
      const cloudFront = policyStatements(x).find((s) => (s.Principal as Json).Service === 'cloudfront.amazonaws.com') as Json;
      cloudFront.Condition = { StringEquals: { 'AWS:SourceArn': { 'Fn::Sub': 'arn:x:${AWS::AccountId}' } } };
    });
    expect(codes(checkBucketPolicies, t)).toContain('OAC_SOURCE_ARN_NOT_SCOPED');
  });

  it('reports a CloudFront statement with more than s3:GetObject', () => {
    const t = broken((x) => {
      const cloudFront = policyStatements(x).find((s) => (s.Principal as Json).Service === 'cloudfront.amazonaws.com') as Json;
      cloudFront.Action = ['s3:GetObject', 's3:PutObject'];
    });
    expect(codes(checkBucketPolicies, t)).toContain('OAC_ACTION_UNEXPECTED');
  });

  it('reports a missing CloudFront statement', () => {
    const t = broken((x) => {
      const statements = policyStatements(x);
      const index = statements.findIndex((s) => (s.Principal as Json).Service === 'cloudfront.amazonaws.com');
      statements.splice(index, 1);
    });
    expect(codes(checkBucketPolicies, t)).toContain('OAC_STATEMENT_MISSING');
  });

  it('reports a missing TLS deny', () => {
    const t = broken((x) => {
      const statements = policyStatements(x);
      statements.splice(0, 1);
    });
    expect(codes(checkBucketPolicies, t)).toContain('TLS_DENY_MISSING');
  });

  it('reports a TLS deny whose condition is not aws:SecureTransport=false', () => {
    const t = broken((x) => ((policyStatements(x)[0] as Json).Condition = { Bool: { 'aws:SecureTransport': 'true' } }));
    expect(codes(checkBucketPolicies, t)).toContain('TLS_DENY_MISSING');
  });

  it('reports an Allow principal that is a role outside the template', () => {
    const t = broken((x) => policyStatements(x).push({ Action: 's3:GetObject', Effect: 'Allow', Principal: { AWS: 'arn:aws:iam::role/other' }, Resource: '*' }));
    expect(codes(checkBucketPolicies, t)).toContain('POLICY_FOREIGN_PRINCIPAL');
  });

  it('reports a bucket that has no policy at all', () => {
    const t = broken((x) => delete (x.Resources as Json).SiteBucketPolicy);
    expect(codes(checkBucketPolicies, t)).toContain('TLS_DENY_MISSING');
  });
});

describe('checkDistribution (SEC-SI-03, 04, 14)', () => {
  const cases: [string, (t: Json) => void, string][] = [
    ['HTTP allowed', (t) => ((distributionConfig(t).DefaultCacheBehavior as Json).ViewerProtocolPolicy = 'allow-all'), 'VIEWER_PROTOCOL_NOT_REDIRECT'],
    ['POST allowed', (t) => ((distributionConfig(t).DefaultCacheBehavior as Json).AllowedMethods = ['GET', 'HEAD', 'POST']), 'METHODS_NOT_GET_HEAD'],
    ['no compression', (t) => ((distributionConfig(t).DefaultCacheBehavior as Json).Compress = false), 'COMPRESS_OFF'],
    ['custom cache policy', (t) => ((distributionConfig(t).DefaultCacheBehavior as Json).CachePolicyId = 'custom'), 'CACHE_POLICY_NOT_MANAGED'],
    ['origin request policy', (t) => ((distributionConfig(t).DefaultCacheBehavior as Json).OriginRequestPolicyId = 'x'), 'BEHAVIOUR_OPTION_PRESENT'],
    ['edge function', (t) => ((distributionConfig(t).DefaultCacheBehavior as Json).FunctionAssociations = [{}]), 'BEHAVIOUR_OPTION_PRESENT'],
    ['headers policy detached', (t) => delete (distributionConfig(t).DefaultCacheBehavior as Json).ResponseHeadersPolicyId, 'HEADERS_POLICY_NOT_ATTACHED'],
    ['extra behaviour', (t) => (distributionConfig(t).CacheBehaviors = [{ PathPattern: '/x' }]), 'CACHE_BEHAVIORS_UNEXPECTED'],
    ['HTTP/1.1', (t) => (distributionConfig(t).HttpVersion = 'http1.1'), 'HTTP_VERSION_NOT_HTTP2'],
    ['all edge locations', (t) => (distributionConfig(t).PriceClass = 'PriceClass_All'), 'PRICE_CLASS_UNEXPECTED'],
    ['no root object', (t) => delete distributionConfig(t).DefaultRootObject, 'ROOT_OBJECT_UNEXPECTED'],
    ['disabled', (t) => (distributionConfig(t).Enabled = false), 'DISTRIBUTION_DISABLED'],
    ['custom domain', (t) => (distributionConfig(t).Aliases = ['example.test']), 'DISTRIBUTION_OPTION_PRESENT'],
    ['WAF', (t) => (distributionConfig(t).WebACLId = 'acl'), 'DISTRIBUTION_OPTION_PRESENT'],
    ['access logging', (t) => (distributionConfig(t).Logging = { Bucket: 'b' }), 'DISTRIBUTION_OPTION_PRESENT'],
    ['custom certificate', (t) => (distributionConfig(t).ViewerCertificate = { AcmCertificateArn: 'x' }), 'VIEWER_CERTIFICATE_UNEXPECTED'],
    ['no origin access control id', (t) => delete ((distributionConfig(t).Origins as Json[])[0] as Json).OriginAccessControlId, 'OAC_MISSING'],
    ['origin access identity', (t) => (((distributionConfig(t).Origins as Json[])[0] as Json).S3OriginConfig = { OriginAccessIdentity: 'origin-access-identity/cloudfront/x' }), 'OAI_PRESENT'],
    ['website origin', (t) => (((distributionConfig(t).Origins as Json[])[0] as Json).CustomOriginConfig = {}), 'ORIGIN_NOT_S3'],
    ['only 404 mapped', (t) => (distributionConfig(t).CustomErrorResponses = (distributionConfig(t).CustomErrorResponses as Json[]).slice(1)), 'ERROR_RESPONSES_NOT_EXACT'],
    ['extra status mapped', (t) => (distributionConfig(t).CustomErrorResponses as Json[]).push({ ErrorCode: 500, ResponseCode: 200, ResponsePagePath: '/index.html', ErrorCachingMinTTL: 10 }), 'ERROR_RESPONSES_NOT_EXACT'],
    ['wrong error status', (t) => (((distributionConfig(t).CustomErrorResponses as Json[])[0] as Json).ResponseCode = 404), 'ERROR_RESPONSES_NOT_EXACT'],
    ['wrong error TTL', (t) => (((distributionConfig(t).CustomErrorResponses as Json[])[0] as Json).ErrorCachingMinTTL = 300), 'ERROR_RESPONSES_NOT_EXACT'],
    ['two OACs', (t) => ((t.Resources as Json).SiteOac2 = clone(resource(t, 'SiteOac'))), 'OAC_MISSING'],
    ['OAC signing off', (t) => ((properties(t, 'SiteOac').OriginAccessControlConfig as Json).SigningBehavior = 'never'), 'OAC_CONFIG_UNEXPECTED'],
    ['an identity resource', (t) => ((t.Resources as Json).Oai = { Type: 'AWS::CloudFront::CloudFrontOriginAccessIdentity', Properties: {} }), 'OAI_PRESENT'],
    ['two distributions', (t) => ((t.Resources as Json).Dist2 = clone(resource(t, 'SiteDistribution'))), 'DISTRIBUTION_COUNT_NOT_ONE'],
  ];
  it.each(cases)('reports %s', (_name, mutate, code) => {
    expect(codes(checkDistribution, broken(mutate))).toContain(code);
  });
});

describe('CSP parsing (SEC-SI-05)', () => {
  it('splits directives, lower-cases names and skips empty segments', () => {
    const parsed = parseCsp("Default-Src 'self';; img-src 'self' data:;");
    expect(parsed.directives).toEqual([
      { name: 'default-src', sources: ["'self'"] },
      { name: 'img-src', sources: ["'self'", 'data:'] },
    ]);
    expect(parsed.duplicates).toEqual([]);
  });

  it('accepts the committed CSP', () => {
    expect(cspProblems(cspString())).toEqual([]);
  });

  const problems: [string, (csp: string) => string, string][] = [
    ['a duplicate directive', (c) => `${c}; script-src 'self'`, 'CSP_DIRECTIVE_DUPLICATE'],
    ['an extra directive', (c) => `${c}; worker-src 'self'`, 'CSP_DIRECTIVE_EXTRA'],
    ['a missing directive', (c) => c.replace("; form-action 'none'", ''), 'CSP_DIRECTIVE_MISSING'],
    ['an unexpected token', (c) => c.replace("script-src 'self'", "script-src 'self' blob:"), 'CSP_TOKEN_UNEXPECTED'],
    ['unsafe-eval', (c) => c.replace("script-src 'self'", "script-src 'self' 'unsafe-eval'"), 'CSP_FORBIDDEN_TOKEN'],
    ['a wildcard source', (c) => c.replace("connect-src 'self'", 'connect-src *'), 'CSP_FORBIDDEN_TOKEN'],
    ['an https source', (c) => c.replace("connect-src 'self'", 'connect-src https:'), 'CSP_FORBIDDEN_TOKEN'],
    ['a dropped token', (c) => c.replace("img-src 'self' data: blob:", "img-src 'self' data:"), 'CSP_TOKEN_MISSING'],
  ];
  it.each(problems)('reports %s', (_name, mutate, code) => {
    expect(cspProblems(mutate(cspString())).map((p) => p.code)).toContain(code);
  });
});

describe('checkResponseHeaders (SEC-SI-05)', () => {
  const cases: [string, (t: Json) => void, string][] = [
    ['short HSTS', (t) => ((headersSecurity(t).StrictTransportSecurity as Json).AccessControlMaxAgeSec = 60), 'HSTS_MAX_AGE_UNEXPECTED'],
    ['includeSubDomains', (t) => ((headersSecurity(t).StrictTransportSecurity as Json).IncludeSubdomains = true), 'HSTS_SUBDOMAINS_OR_PRELOAD'],
    ['preload', (t) => ((headersSecurity(t).StrictTransportSecurity as Json).Preload = true), 'HSTS_SUBDOMAINS_OR_PRELOAD'],
    ['no nosniff', (t) => delete headersSecurity(t).ContentTypeOptions, 'NOSNIFF_MISSING'],
    ['SAMEORIGIN frames', (t) => ((headersSecurity(t).FrameOptions as Json).FrameOption = 'SAMEORIGIN'), 'FRAME_OPTIONS_UNEXPECTED'],
    ['referrer leaks', (t) => ((headersSecurity(t).ReferrerPolicy as Json).ReferrerPolicy = 'origin'), 'REFERRER_POLICY_UNEXPECTED'],
    ['override off', (t) => ((headersSecurity(t).FrameOptions as Json).Override = false), 'HEADER_OVERRIDE_NOT_TRUE'],
    ['XSS header', (t) => (headersSecurity(t).XSSProtection = { Protection: true, Override: true }), 'HEADER_CONFIG_UNEXPECTED'],
    ['CORS', (t) => ((properties(t, 'SiteHeaders').ResponseHeadersPolicyConfig as Json).CorsConfig = {}), 'HEADER_CONFIG_UNEXPECTED'],
    ['custom headers', (t) => ((properties(t, 'SiteHeaders').ResponseHeadersPolicyConfig as Json).CustomHeadersConfig = {}), 'HEADER_CONFIG_UNEXPECTED'],
    ['CSP with unsafe-eval', (t) => ((headersSecurity(t).ContentSecurityPolicy as Json).ContentSecurityPolicy = cspString().replace("script-src 'self'", "script-src 'self' 'unsafe-eval'")), 'CSP_FORBIDDEN_TOKEN'],
    ['CSP as an intrinsic', (t) => ((headersSecurity(t).ContentSecurityPolicy as Json).ContentSecurityPolicy = { Ref: 'Param' }), 'CSP_UNREADABLE'],
    ['second policy', (t) => ((t.Resources as Json).Headers2 = clone(resource(t, 'SiteHeaders'))), 'HEADERS_POLICY_COUNT_NOT_ONE'],
  ];
  it.each(cases)('reports %s', (_name, mutate, code) => {
    expect(codes(checkResponseHeaders, broken(mutate))).toContain(code);
  });
});

describe('checkOutputs (SEC-SI-11)', () => {
  const cases: [string, (t: Json) => void, string][] = [
    ['an extra output', (t) => ((t.Outputs as Json).BucketName = { Value: 'x' }), 'OUTPUT_UNEXPECTED'],
    ['a missing output', (t) => delete (t.Outputs as Json).SiteUrl, 'OUTPUT_MISSING'],
    ['an exported output', (t) => ((((t.Outputs as Json).SiteUrl) as Json).Export = { Name: 'x' }), 'OUTPUT_EXPORTED'],
    [
      'a literal account id inside an ARN',
      (t) => {
        // Built at run time so no tracked file holds the literal (SEC-SI-15 a).
        const account = ['1234', '5678', '9012'].join('');
        ((t.Outputs as Json).DistributionId as Json).Value = `arn:aws:cloudfront::${account}:distribution/X`;
      },
      'ACCOUNT_LITERAL_IN_TEMPLATE',
    ],
  ];
  it.each(cases)('reports %s', (_name, mutate, code) => {
    expect(codes(checkOutputs, broken(mutate))).toContain(code);
  });

  it('does not mistake a hexadecimal asset hash for an account id', () => {
    const t = broken(() => undefined);
    (t.Resources as Json).Extra = {
      Type: 'AWS::S3::Bucket',
      Properties: { Key: `${'a'.repeat(30)}123456789012${'b'.repeat(30)}.zip` },
    };
    expect(codes(checkOutputs, t)).toEqual([]);
  });
});

describe('checkContentDeployment (TSD-SI-09)', () => {
  const deployment = (t: Json) => properties(t, 'SiteContentCustomResource');
  const cases: [string, (t: Json) => void, string][] = [
    ['pruning on', (t) => (deployment(t).Prune = true), 'PRUNE_UNEXPECTED'],
    ['no prune property', (t) => delete deployment(t).Prune, 'PRUNE_UNEXPECTED'],
    ['a narrower invalidation', (t) => (deployment(t).DistributionPaths = ['/index.html']), 'DISTRIBUTION_PATHS_UNEXPECTED'],
    ['no invalidation target', (t) => delete deployment(t).DistributionId, 'DISTRIBUTION_NOT_INVALIDATED'],
  ];
  it.each(cases)('reports %s', (_name, mutate, code) => {
    expect(codes(checkContentDeployment, broken(mutate))).toContain(code);
  });
});

// T-SDSI-11, cache policy id: soft only for a UUID-shaped id with no custom cache policy (DS-SI-06).
describe('seed-gap eligibility of the cache policy id (T-SDSI-11)', () => {
  const withCacheId = (id: unknown, extra?: (t: Json) => void) =>
    broken((t) => {
      (distributionConfig(t).DefaultCacheBehavior as Json).CachePolicyId = id;
      extra?.(t);
    });
  const found = (t: Json) => checkDistribution(t, ctx).violations.find((v) => v.code === 'CACHE_POLICY_NOT_MANAGED');

  it('a different UUID-shaped id is a seed gap', () => {
    expect(found(withCacheId('11111111-2222-3333-4444-555555555555'))?.seedGap).toBe('cacheId');
  });

  it('a non-UUID value, a missing id and a non-string are hard', () => {
    for (const id of ['custom', '', undefined, 7, { Ref: 'MyPolicy' }]) {
      expect(found(withCacheId(id))?.seedGap, String(id)).toBeUndefined();
      expect(found(withCacheId(id)), String(id)).toBeDefined();
    }
  });

  it('a UUID-shaped id is hard when the template defines its own cache policy', () => {
    const t = withCacheId('11111111-2222-3333-4444-555555555555', (x) => {
      (x.Resources as Json).OwnCachePolicy = { Type: 'AWS::CloudFront::CachePolicy', Properties: {} };
    });
    expect(found(t)?.seedGap).toBeUndefined();
  });

  it('the managed id itself raises nothing', () => {
    expect(found(broken(() => undefined))).toBeUndefined();
  });
});
