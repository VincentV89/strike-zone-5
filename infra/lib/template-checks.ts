// Pure checkers for the storage, edge and content parts of the template (security-design 5.1 to
// 5.3 and 5.8). Every checker takes the synthesized template as parsed JSON and returns all
// violations with an `evaluated` count. Property names of CloudFormation resources are recalled
// and unverified: the first real synth corrects a wrong name (OI-SD-8).

import {
  ALLOWED_TEMPLATE_PARAMETERS,
  CSP_DIRECTIVES,
  ERROR_CACHE_SECONDS,
  FORBIDDEN_CSP_TOKENS,
  INVALIDATION_PATHS,
  MANAGED_CACHING_OPTIMIZED_ID,
  PRUNE_OLD_FILES,
  REQUIRED_HEADERS,
  SPA_FALLBACK_PATH,
  SPA_FALLBACK_STATUSES,
  effectiveResourceTypes,
} from './policy.js';
import { asArray, dig, getAttTarget, isRecord, isUnknown, normalise, prop, refTarget } from './intrinsics.js';
import {
  type RuleId,
  type TemplateChecker,
  type Violation,
  ofType,
  resourcesOf,
  violation,
} from './check-types.js';
import { actionsOf, isWildcardPrincipal, principalsOf, statementsOf } from './statements.js';

const absent = (value: unknown): boolean => value === undefined;

/** SEC-SI-06: only resource types of the closed allowlist exist. */
export const checkResourceTypes: TemplateChecker = (template, ctx) => {
  const allowed = effectiveResourceTypes(ctx.mode);
  const resources = resourcesOf(template);
  const violations: Violation[] = [];
  for (const r of resources) {
    if (!allowed.includes(r.type)) {
      violations.push(
        violation('SEC-SI-06', 'RESOURCE_TYPE_NOT_ALLOWED', r.logicalId, `type "${r.type}" is not allowed`),
      );
    }
  }
  return { evaluated: resources.length, violations };
};

/** SEC-SI-06 and DD-SI-7: template parameters come only from the allowed list. */
export const checkTemplateParameters: TemplateChecker = (template) => {
  const parameters = prop(template, 'Parameters');
  const names = isRecord(parameters) ? Object.keys(parameters).sort() : [];
  const violations = names
    .filter((name) => !ALLOWED_TEMPLATE_PARAMETERS.includes(name))
    .map((name) => violation('SEC-SI-06', 'TEMPLATE_PARAMETER_NOT_ALLOWED', name, 'parameter is not allowed'));
  return { evaluated: names.length, violations };
};

/** SEC-SI-01, 02, 14: every bucket is private, encrypted with SSE-S3, owner-enforced, unlogged. */
export const checkBuckets: TemplateChecker = (template) => {
  const buckets = ofType(template, 'AWS::S3::Bucket');
  const violations: Violation[] = [];
  const add = (code: string, id: string, detail: string, rule: RuleId = 'SEC-SI-01') =>
    violations.push(violation(rule, code, id, detail));
  for (const b of buckets) {
    const pab = prop(b.properties, 'PublicAccessBlockConfiguration');
    const flags = ['BlockPublicAcls', 'BlockPublicPolicy', 'IgnorePublicAcls', 'RestrictPublicBuckets'];
    for (const flag of flags) {
      if (prop(pab, flag) !== true) add('BUCKET_PUBLIC_ACCESS_INCOMPLETE', b.logicalId, `${flag} is not true`);
    }
    const encryption = asArray(dig(b.properties, 'BucketEncryption', 'ServerSideEncryptionConfiguration'));
    const defaults = encryption.map((e) => prop(e, 'ServerSideEncryptionByDefault'));
    const sseOk = defaults.length > 0 && defaults.every((d) => prop(d, 'SSEAlgorithm') === 'AES256' && absent(prop(d, 'KMSMasterKeyID')));
    if (!sseOk) add('BUCKET_ENCRYPTION_MISSING_OR_KMS', b.logicalId, 'SSE-S3 (AES256) without a KMS key is required', 'SEC-SI-02');
    const rules = asArray(dig(b.properties, 'OwnershipControls', 'Rules'));
    if (!rules.some((r) => prop(r, 'ObjectOwnership') === 'BucketOwnerEnforced')) {
      add('BUCKET_OWNERSHIP_NOT_ENFORCED', b.logicalId, 'object ownership must be BucketOwnerEnforced');
    }
    if (!absent(b.properties.WebsiteConfiguration)) add('BUCKET_WEBSITE_ENABLED', b.logicalId, 'website configuration present');
    if (!absent(b.properties.LoggingConfiguration)) add('BUCKET_LOGGING_PRESENT', b.logicalId, 'access logging present', 'SEC-SI-14');
    if (!absent(b.properties.AccessControl)) add('BUCKET_ACL_PRESENT', b.logicalId, 'AccessControl (ACL) present');
  }
  return { evaluated: buckets.length, violations };
};

function isTlsDeny(statement: Record<string, unknown>): boolean {
  if (statement.Effect !== 'Deny') return false;
  if (!isWildcardPrincipal(principalsOf(statement))) return false;
  if (!actionsOf(statement).includes('s3:*')) return false;
  return normalise(dig(statement, 'Condition', 'Bool', 'aws:SecureTransport')) === 'false';
}

/** SEC-SI-01, 03: the bucket policy holds only the TLS deny, one scoped CloudFront read, and roles of this template. */
export const checkBucketPolicies: TemplateChecker = (template) => {
  const policies = ofType(template, 'AWS::S3::BucketPolicy');
  const buckets = ofType(template, 'AWS::S3::Bucket');
  const roles = new Set(ofType(template, 'AWS::IAM::Role').map((r) => r.logicalId));
  const distributions = ofType(template, 'AWS::CloudFront::Distribution');
  const distributionId = distributions.length === 1 ? distributions[0]?.logicalId : undefined;
  const violations: Violation[] = [];
  const tlsProtected = new Set<string>();
  let evaluated = 0;
  let cloudFrontReads = 0;

  const add = (code: string, id: string, detail: string, rule: RuleId = 'SEC-SI-01') =>
    violations.push(violation(rule, code, id, detail));

  for (const policy of policies) {
    const bucketId = refTarget(normalise(policy.properties.Bucket));
    for (const statement of statementsOf(prop(policy.properties, 'PolicyDocument'))) {
      evaluated += 1;
      const principals = principalsOf(statement);
      if (statement.Effect === 'Deny') {
        if (isTlsDeny(statement) && bucketId !== undefined) tlsProtected.add(bucketId);
        continue;
      }
      if (statement.Effect !== 'Allow') {
        add('POLICY_EFFECT_UNKNOWN', policy.logicalId, 'statement effect is neither Allow nor Deny');
        continue;
      }
      if (isWildcardPrincipal(principals)) {
        add('POLICY_WILDCARD_PRINCIPAL_ALLOW', policy.logicalId, 'an Allow statement has a wildcard principal');
        continue;
      }
      if (principals.includes('Service:cloudfront.amazonaws.com')) {
        cloudFrontReads += 1;
        const actions = actionsOf(statement);
        const sourceArn = normalise(dig(statement, 'Condition', 'StringEquals', 'AWS:SourceArn'));
        const scoped =
          distributionId !== undefined &&
          !isUnknown(sourceArn) &&
          sourceArn.endsWith(`:distribution/{Ref:${distributionId}}`);
        if (principals.length !== 1) add('POLICY_FOREIGN_PRINCIPAL', policy.logicalId, 'the CloudFront statement has more than one principal', 'SEC-SI-03');
        if (actions.length !== 1 || actions[0] !== 's3:GetObject') add('OAC_ACTION_UNEXPECTED', policy.logicalId, 'the CloudFront statement must allow only s3:GetObject', 'SEC-SI-03');
        if (!scoped) add('OAC_SOURCE_ARN_NOT_SCOPED', policy.logicalId, 'AWS:SourceArn must end with the one distribution of this template', 'SEC-SI-03');
        continue;
      }
      const roleOnly =
        principals.length > 0 &&
        principals.every((p) => {
          const target = p.startsWith('AWS:') ? getAttTarget(p.slice(4)) : undefined;
          return target !== undefined && roles.has(target);
        });
      if (!roleOnly) add('POLICY_FOREIGN_PRINCIPAL', policy.logicalId, 'an Allow principal is not a role of this template', 'SEC-SI-03');
    }
  }
  for (const bucket of buckets) {
    if (!tlsProtected.has(bucket.logicalId)) add('TLS_DENY_MISSING', bucket.logicalId, 'no policy denies aws:SecureTransport=false');
  }
  if (buckets.length > 0 && cloudFrontReads === 0) {
    add('OAC_STATEMENT_MISSING', '(template)', 'no policy statement lets CloudFront read the bucket', 'SEC-SI-03');
  }
  return { evaluated, violations };
};

/** SEC-SI-03, 04, 14 and TSD-SI-04: OAC origin, HTTPS only, GET and HEAD, managed cache, no logging. */
export const checkDistribution: TemplateChecker = (template) => {
  const distributions = ofType(template, 'AWS::CloudFront::Distribution');
  const accessControls = ofType(template, 'AWS::CloudFront::OriginAccessControl');
  const identities = ofType(template, 'AWS::CloudFront::CloudFrontOriginAccessIdentity');
  const headerPolicies = ofType(template, 'AWS::CloudFront::ResponseHeadersPolicy');
  const customCachePolicies = ofType(template, 'AWS::CloudFront::CachePolicy');
  const violations: Violation[] = [];
  const add = (code: string, id: string, detail: string, rule: RuleId = 'SEC-SI-04') =>
    violations.push(violation(rule, code, id, detail));

  for (const oai of identities) add('OAI_PRESENT', oai.logicalId, 'an Origin Access Identity exists', 'SEC-SI-03');
  if (accessControls.length !== 1) add('OAC_MISSING', '(template)', `expected exactly one OriginAccessControl, found ${accessControls.length}`, 'SEC-SI-03');
  for (const oac of accessControls) {
    const cfg = prop(oac.properties, 'OriginAccessControlConfig');
    const ok =
      prop(cfg, 'OriginAccessControlOriginType') === 's3' &&
      prop(cfg, 'SigningBehavior') === 'always' &&
      prop(cfg, 'SigningProtocol') === 'sigv4';
    if (!ok) add('OAC_CONFIG_UNEXPECTED', oac.logicalId, 'OAC must be s3, always, sigv4', 'SEC-SI-03');
  }
  if (distributions.length !== 1) add('DISTRIBUTION_COUNT_NOT_ONE', '(template)', `expected exactly one distribution, found ${distributions.length}`);

  const headersId = headerPolicies.length === 1 ? headerPolicies[0]?.logicalId : undefined;
  for (const d of distributions) {
    const cfg = prop(d.properties, 'DistributionConfig');
    const behaviour = prop(cfg, 'DefaultCacheBehavior');
    if (prop(behaviour, 'ViewerProtocolPolicy') !== 'redirect-to-https') add('VIEWER_PROTOCOL_NOT_REDIRECT', d.logicalId, 'viewer protocol must be redirect-to-https');
    const methods = asArray(prop(behaviour, 'AllowedMethods')).map((m) => normalise(m)).sort();
    if (methods.join(',') !== 'GET,HEAD') add('METHODS_NOT_GET_HEAD', d.logicalId, 'allowed methods must be exactly GET and HEAD');
    if (prop(behaviour, 'Compress') !== true) add('COMPRESS_OFF', d.logicalId, 'compression must be on');
    const cacheId = prop(behaviour, 'CachePolicyId');
    if (cacheId !== MANAGED_CACHING_OPTIMIZED_ID) {
      // Eligible to be a seed gap only for a UUID-shaped id with no custom cache policy in the
      // template: a recalled id that is wrong looks like this, a hand-made policy does not (DS-SI-06).
      const uuidShaped = typeof cacheId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cacheId);
      const eligible = uuidShaped && customCachePolicies.length === 0;
      violations.push(
        violation('SEC-SI-14', 'CACHE_POLICY_NOT_MANAGED', d.logicalId, 'cache policy must be the managed CachingOptimized policy', eligible ? 'cacheId' : undefined),
      );
    }
    for (const key of ['OriginRequestPolicyId', 'LambdaFunctionAssociations', 'FunctionAssociations']) {
      if (!absent(prop(behaviour, key))) add('BEHAVIOUR_OPTION_PRESENT', d.logicalId, `${key} must not be set`);
    }
    const attached = refTarget(normalise(prop(behaviour, 'ResponseHeadersPolicyId')));
    if (headersId === undefined || attached !== headersId) add('HEADERS_POLICY_NOT_ATTACHED', d.logicalId, 'the one response headers policy must be attached');
    if (asArray(prop(cfg, 'CacheBehaviors')).length > 0) add('CACHE_BEHAVIORS_UNEXPECTED', d.logicalId, 'only the default behaviour is allowed');
    if (prop(cfg, 'HttpVersion') !== 'http2') add('HTTP_VERSION_NOT_HTTP2', d.logicalId, 'HTTP/2 must be on');
    if (prop(cfg, 'PriceClass') !== 'PriceClass_100') add('PRICE_CLASS_UNEXPECTED', d.logicalId, 'price class must be PriceClass_100');
    if (prop(cfg, 'DefaultRootObject') !== 'index.html') add('ROOT_OBJECT_UNEXPECTED', d.logicalId, 'default root object must be index.html');
    if (prop(cfg, 'Enabled') !== true) add('DISTRIBUTION_DISABLED', d.logicalId, 'distribution must be enabled');
    for (const key of ['Aliases', 'WebACLId', 'Logging', 'Restrictions']) {
      if (!absent(prop(cfg, key))) add('DISTRIBUTION_OPTION_PRESENT', d.logicalId, `${key} must not be set`, key === 'Logging' ? 'SEC-SI-14' : 'SEC-SI-04');
    }
    const certificate = prop(cfg, 'ViewerCertificate');
    const defaultCertOnly = absent(certificate) || (isRecord(certificate) && Object.keys(certificate).join() === 'CloudFrontDefaultCertificate' && certificate.CloudFrontDefaultCertificate === true);
    if (!defaultCertOnly) add('VIEWER_CERTIFICATE_UNEXPECTED', d.logicalId, 'only the default CloudFront certificate is allowed');
    checkOrigins(asArray(prop(cfg, 'Origins')), d.logicalId, add);
    checkErrorResponses(asArray(prop(cfg, 'CustomErrorResponses')), d.logicalId, add);
  }
  return { evaluated: distributions.length, violations };
};

type Adder = (code: string, id: string, detail: string, rule?: RuleId) => unknown;

function checkOrigins(origins: readonly unknown[], id: string, add: Adder): void {
  if (origins.length === 0) add('ORIGIN_MISSING', id, 'the distribution has no origin', 'SEC-SI-03');
  for (const origin of origins) {
    if (absent(prop(origin, 'OriginAccessControlId'))) add('OAC_MISSING', id, 'an origin has no OriginAccessControlId', 'SEC-SI-03');
    const identity = dig(origin, 'S3OriginConfig', 'OriginAccessIdentity');
    if (identity !== undefined && identity !== '') add('OAI_PRESENT', id, 'an origin uses an Origin Access Identity', 'SEC-SI-03');
    if (!absent(prop(origin, 'CustomOriginConfig'))) add('ORIGIN_NOT_S3', id, 'a custom (website) origin is not allowed', 'SEC-SI-03');
  }
}

function checkErrorResponses(responses: readonly unknown[], id: string, add: Adder): void {
  const codes = responses.map((r) => prop(r, 'ErrorCode')).sort();
  const exact =
    codes.length === SPA_FALLBACK_STATUSES.length &&
    SPA_FALLBACK_STATUSES.every((status, i) => codes[i] === status) &&
    responses.every(
      (r) =>
        prop(r, 'ResponseCode') === 200 &&
        prop(r, 'ResponsePagePath') === SPA_FALLBACK_PATH &&
        prop(r, 'ErrorCachingMinTTL') === ERROR_CACHE_SECONDS,
    );
  if (!exact) add('ERROR_RESPONSES_NOT_EXACT', id, 'exactly 403 and 404 map to /index.html with 200 and a 10 s TTL');
}

export interface ParsedCsp {
  readonly directives: readonly { readonly name: string; readonly sources: readonly string[] }[];
  readonly duplicates: readonly string[];
}

/** Split a CSP string into directives. Names are lower-cased, empty segments are skipped. */
export function parseCsp(text: string): ParsedCsp {
  const directives: { name: string; sources: string[] }[] = [];
  const duplicates: string[] = [];
  for (const segment of text.split(';')) {
    const tokens = segment.trim().split(/\s+/).filter((t) => t !== '');
    const name = tokens[0]?.toLowerCase();
    if (name === undefined) continue;
    if (directives.some((d) => d.name === name) && !duplicates.includes(name)) duplicates.push(name);
    directives.push({ name, sources: tokens.slice(1) });
  }
  return { directives, duplicates };
}

/** Problems of a CSP string against CSP_DIRECTIVES, as stable codes with the directive name. */
export function cspProblems(text: string): readonly { code: string; detail: string }[] {
  const parsed = parseCsp(text);
  const problems: { code: string; detail: string }[] = [];
  for (const name of parsed.duplicates) problems.push({ code: 'CSP_DIRECTIVE_DUPLICATE', detail: name });
  for (const expected of CSP_DIRECTIVES) {
    const found = parsed.directives.find((d) => d.name === expected.name);
    if (found === undefined) problems.push({ code: 'CSP_DIRECTIVE_MISSING', detail: expected.name });
    else if (found.sources.some((s) => !expected.sources.includes(s))) problems.push({ code: 'CSP_TOKEN_UNEXPECTED', detail: expected.name });
    else if (expected.sources.some((s) => !found.sources.includes(s))) problems.push({ code: 'CSP_TOKEN_MISSING', detail: expected.name });
  }
  for (const found of parsed.directives) {
    if (!CSP_DIRECTIVES.some((d) => d.name === found.name)) problems.push({ code: 'CSP_DIRECTIVE_EXTRA', detail: found.name });
    if (found.sources.some((s) => FORBIDDEN_CSP_TOKENS.includes(s.toLowerCase()))) problems.push({ code: 'CSP_FORBIDDEN_TOKEN', detail: found.name });
  }
  return problems;
}

/** SEC-SI-05: the one headers policy carries the five headers, all with Override true, and nothing else. */
export const checkResponseHeaders: TemplateChecker = (template) => {
  const policies = ofType(template, 'AWS::CloudFront::ResponseHeadersPolicy');
  const violations: Violation[] = [];
  const add = (code: string, id: string, detail: string) => violations.push(violation('SEC-SI-05', code, id, detail));
  if (policies.length !== 1) add('HEADERS_POLICY_COUNT_NOT_ONE', '(template)', `expected exactly one response headers policy, found ${policies.length}`);
  for (const p of policies) {
    const cfg = prop(p.properties, 'ResponseHeadersPolicyConfig');
    for (const key of ['CustomHeadersConfig', 'CorsConfig', 'RemoveHeadersConfig', 'ServerTimingHeadersConfig']) {
      if (!absent(prop(cfg, key))) add('HEADER_CONFIG_UNEXPECTED', p.logicalId, `${key} must not be set`);
    }
    const security = prop(cfg, 'SecurityHeadersConfig');
    const sts = prop(security, 'StrictTransportSecurity');
    if (prop(sts, 'AccessControlMaxAgeSec') !== REQUIRED_HEADERS.hstsMaxAgeSeconds) add('HSTS_MAX_AGE_UNEXPECTED', p.logicalId, 'HSTS max-age must be 31536000');
    if (prop(sts, 'IncludeSubdomains') === true || prop(sts, 'Preload') === true) add('HSTS_SUBDOMAINS_OR_PRELOAD', p.logicalId, 'HSTS must not set includeSubDomains or preload');
    if (prop(security, 'ContentTypeOptions') === undefined) add('NOSNIFF_MISSING', p.logicalId, 'X-Content-Type-Options is missing');
    if (prop(prop(security, 'FrameOptions'), 'FrameOption') !== REQUIRED_HEADERS.frameOption) add('FRAME_OPTIONS_UNEXPECTED', p.logicalId, 'X-Frame-Options must be DENY');
    if (prop(prop(security, 'ReferrerPolicy'), 'ReferrerPolicy') !== REQUIRED_HEADERS.referrerPolicy) add('REFERRER_POLICY_UNEXPECTED', p.logicalId, 'Referrer-Policy must be no-referrer');
    if (!absent(prop(security, 'XSSProtection'))) add('HEADER_CONFIG_UNEXPECTED', p.logicalId, 'XSSProtection must not be set');
    for (const key of ['StrictTransportSecurity', 'ContentTypeOptions', 'FrameOptions', 'ReferrerPolicy', 'ContentSecurityPolicy']) {
      if (prop(prop(security, key), 'Override') !== true) add('HEADER_OVERRIDE_NOT_TRUE', p.logicalId, `${key} must set Override true`);
    }
    const csp = prop(prop(security, 'ContentSecurityPolicy'), 'ContentSecurityPolicy');
    if (typeof csp !== 'string') add('CSP_UNREADABLE', p.logicalId, 'the CSP value is not a plain string');
    else for (const problem of cspProblems(csp)) add(problem.code, p.logicalId, `directive ${problem.detail}`);
  }
  return { evaluated: policies.length, violations };
};

/** SEC-SI-11: exactly two outputs, no export, no account id inside an ARN. */
export const checkOutputs: TemplateChecker = (template) => {
  const outputs = prop(template, 'Outputs');
  const names = isRecord(outputs) ? Object.keys(outputs).sort() : [];
  const violations: Violation[] = [];
  const add = (code: string, id: string, detail: string) => violations.push(violation('SEC-SI-11', code, id, detail));
  for (const required of ['DistributionId', 'SiteUrl']) {
    if (!names.includes(required)) add('OUTPUT_MISSING', required, 'required output is missing');
  }
  for (const name of names) {
    if (name !== 'DistributionId' && name !== 'SiteUrl') add('OUTPUT_UNEXPECTED', name, 'output is not allowed');
    if (!absent(prop(prop(outputs, name), 'Export'))) add('OUTPUT_EXPORTED', name, 'outputs must not be exported');
  }
  if (/:\d{12}:/.test(JSON.stringify(template ?? null))) add('ACCOUNT_LITERAL_IN_TEMPLATE', '(template)', 'an ARN holds a literal 12-digit account id');
  return { evaluated: names.length, violations };
};

/** TSD-SI-09: the one deployment publishes without pruning and invalidates everything. */
export const checkContentDeployment: TemplateChecker = (template) => {
  const deployments = ofType(template, 'Custom::CDKBucketDeployment');
  const violations: Violation[] = [];
  for (const d of deployments) {
    if (d.properties.Prune !== PRUNE_OLD_FILES) {
      violations.push(violation('TSD-SI-09', 'PRUNE_UNEXPECTED', d.logicalId, `Prune must be ${String(PRUNE_OLD_FILES)}`));
    }
    const paths = asArray(d.properties.DistributionPaths).map((p) => normalise(p));
    if (paths.join(',') !== INVALIDATION_PATHS.join(',')) {
      violations.push(violation('TSD-SI-09', 'DISTRIBUTION_PATHS_UNEXPECTED', d.logicalId, 'the deployment must invalidate /* only'));
    }
    if (absent(d.properties.DistributionId)) {
      violations.push(violation('TSD-SI-09', 'DISTRIBUTION_NOT_INVALIDATED', d.logicalId, 'the deployment has no DistributionId'));
    }
  }
  return { evaluated: deployments.length, violations };
};
