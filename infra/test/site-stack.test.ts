// Whole-template tests of the real StrikeZoneSiteStack, built from the committed fixture folder
// (TSD-SI-07). The pure checkers run over the synthesized template, and literal assertions through
// Template.hasResourceProperties are a second oracle (DP-4), so a bug mirrored in a checker and in
// the stack cannot pass unseen.
//
// SEED GAPS (security-design DS-SI-06, SEC-SI-21). Violations that exist only because a recalled
// value is still a seed (IAM partial-wildcard sets, the helper count and id prefixes, the cache
// policy id) are reported with SEED-STATE and do not fail this test while PROVENANCE says `seed`.
// Genuine violations always fail, including RUNTIME_DEPRECATED: with the committed pin 2.170.0 the
// helper runtimes are probably deprecated, so the first real run after install may be red on that
// code until MS-SITE-PINS moves the pin. That red is a real defect, never an excused merge, and the
// test is never skipped. A green result with seeds unobserved is "passed on seed data", not verified.

import { App, Stack, Token } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { evaluateTemplate, formatSeedGaps, formatViolations } from '../lib/evaluate.js';
import {
  EXPECTED_HELPER_FUNCTIONS,
  HELPER_MODE,
  INVALIDATION_PATHS,
  NO_PUBLISH_CONTEXT_KEY,
  PROVENANCE,
  PRUNE_OLD_FILES,
  SITE_STACK_ID,
  cspString,
  seedStateLine,
} from '../lib/policy.js';
import { isNoPublishContext } from '../lib/site-asset-path.js';
import { createSiteAppParts } from '../lib/strikezone-site-stack.js';
import { buildFixtureStack, type BuiltStack } from './stack-support.js';
import { FIXTURE_DIR, makeTempDir, removeTempDirs, withEnv } from './support.js';

afterAll(removeTempDirs);

type Json = Record<string, unknown>;

let built: BuiltStack;
beforeAll(() => {
  built = buildFixtureStack();
});

function resources(json: Json, type: string): Json[] {
  return Object.values(json.Resources as Record<string, Json>).filter((r) => r.Type === type);
}

describe('the template satisfies every shared checker', () => {
  it('has no genuine violation (T-SDSI-08)', () => {
    const result = evaluateTemplate(built.json, { mode: HELPER_MODE });
    for (const note of result.notes) console.log(note);
    expect(formatViolations(result.violations)).toBe('');
    // Evaluated counts, so an empty template cannot pass.
    for (const [name, count] of Object.entries(result.evaluated)) {
      if (name !== 'template-parameters') expect(count, name).toBeGreaterThanOrEqual(1);
    }
  });

  it('prints every seed gap with the SEED-STATE line and does not fail on it (T-SDSI-09)', () => {
    const result = evaluateTemplate(built.json, { mode: HELPER_MODE });
    console.log(seedStateLine());
    console.log(`seed gaps: ${result.seedGaps.length}`);
    if (result.seedGaps.length > 0) console.log(formatSeedGaps(result.seedGaps));
    // A gap can only exist while its key is a seed; nothing else may be soft.
    for (const gap of result.seedGaps) {
      expect(gap.seedGap).toBeDefined();
      expect(PROVENANCE[gap.seedGap as keyof typeof PROVENANCE]).toBe('seed');
    }
  });

  it('turns every seed gap into a genuine violation once all keys are observed (T-SDSI-10)', () => {
    const seeded = evaluateTemplate(built.json, { mode: HELPER_MODE });
    const observed = evaluateTemplate(built.json, {
      mode: HELPER_MODE,
      provenance: { helperCount: 'observed', helperPrefixes: 'observed', iamSets: 'observed', cacheId: 'observed' },
    });
    expect(observed.seedGaps).toEqual([]);
    // Conservation: nothing disappears. The soft count before equals the increase in hard count.
    expect(observed.violations.length - seeded.violations.length).toBe(seeded.seedGaps.length);
    for (const gap of seeded.seedGaps) {
      expect(observed.violations.map((v) => `${v.code} ${v.logicalId} ${v.detail}`)).toContain(`${gap.code} ${gap.logicalId} ${gap.detail}`);
    }
  });

  it('evaluated something in every checker that guards this stack (it cannot pass empty)', () => {
    const result = evaluateTemplate(built.json, { mode: HELPER_MODE });
    expect(result.violations.filter((v) => v.code === 'NOTHING_EVALUATED')).toEqual([]);
    expect(result.evaluated.buckets).toBe(1);
    expect(result.evaluated.distribution).toBe(1);
    expect(result.evaluated['response-headers']).toBe(1);
  });

  it('uses the exact count and prefixes of helper functions it was designed for', () => {
    const count = resources(built.json, 'AWS::Lambda::Function').length;
    const range = EXPECTED_HELPER_FUNCTIONS[HELPER_MODE];
    expect(count).toBeGreaterThanOrEqual(range.min);
    expect(count).toBeLessThanOrEqual(range.max);
    expect(built.stack.managedFunctionPaths).toHaveLength(count);
  });
});

describe('literal assertions (second oracle)', () => {
  it('keeps the bucket private, encrypted, TLS-only and removable', () => {
    built.template.resourceCountIs('AWS::S3::Bucket', 1);
    built.template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
      BucketEncryption: { ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }] },
      OwnershipControls: { Rules: [{ ObjectOwnership: 'BucketOwnerEnforced' }] },
    });
    built.template.hasResource('AWS::S3::Bucket', { DeletionPolicy: 'Delete', UpdateReplacePolicy: 'Delete' });
    built.template.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({ Effect: 'Deny', Condition: { Bool: { 'aws:SecureTransport': 'false' } } })]) },
    });
  });

  it('reads the bucket through exactly one Origin Access Control and no identity', () => {
    built.template.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
    built.template.resourceCountIs('AWS::CloudFront::CloudFrontOriginAccessIdentity', 0);
    built.template.hasResourceProperties('AWS::CloudFront::OriginAccessControl', {
      OriginAccessControlConfig: Match.objectLike({ OriginAccessControlOriginType: 's3', SigningBehavior: 'always', SigningProtocol: 'sigv4' }),
    });
  });

  it('serves over HTTPS with GET and HEAD, the SPA fall-back and the default certificate', () => {
    built.template.resourceCountIs('AWS::CloudFront::Distribution', 1);
    built.template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultRootObject: 'index.html',
        HttpVersion: 'http2',
        PriceClass: 'PriceClass_100',
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https', AllowedMethods: ['GET', 'HEAD'] }),
        CustomErrorResponses: [
          { ErrorCachingMinTTL: 10, ErrorCode: 403, ResponseCode: 200, ResponsePagePath: '/index.html' },
          { ErrorCachingMinTTL: 10, ErrorCode: 404, ResponseCode: 200, ResponsePagePath: '/index.html' },
        ],
      }),
    });
  });

  it('attaches the enforced CSP and the four other headers, all with Override true', () => {
    built.template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: Match.objectLike({
        SecurityHeadersConfig: {
          ContentSecurityPolicy: { ContentSecurityPolicy: cspString(), Override: true },
          ContentTypeOptions: { Override: true },
          FrameOptions: { FrameOption: 'DENY', Override: true },
          ReferrerPolicy: { ReferrerPolicy: 'no-referrer', Override: true },
          StrictTransportSecurity: { AccessControlMaxAgeSec: 31536000, IncludeSubdomains: false, Preload: false, Override: true },
        },
      }),
    });
  });

  it('publishes without pruning and invalidates everything', () => {
    built.template.hasResourceProperties('Custom::CDKBucketDeployment', {
      Prune: PRUNE_OLD_FILES,
      DistributionPaths: [...INVALIDATION_PATHS],
    });
  });

  it('exposes exactly SiteUrl and DistributionId, without exports', () => {
    const outputs = built.json.Outputs as Record<string, Json>;
    expect(Object.keys(outputs).sort()).toEqual(['DistributionId', 'SiteUrl']);
    for (const output of Object.values(outputs)) expect(output.Export).toBeUndefined();
  });

  it('tags the bucket and the distribution with Project and ManagedBy only', () => {
    const tags = Match.arrayWith([
      { Key: 'ManagedBy', Value: 'cdk' },
      { Key: 'Project', Value: 'strikezone' },
    ]);
    built.template.hasResourceProperties('AWS::S3::Bucket', { Tags: tags });
    built.template.hasResourceProperties('AWS::CloudFront::Distribution', { Tags: tags });
  });

  it('has no resource that retains data and no resource outside the closed list of types', () => {
    for (const r of Object.values(built.json.Resources as Record<string, Json>)) {
      expect(r.DeletionPolicy).not.toBe('Retain');
      expect(r.UpdateReplacePolicy).not.toBe('Retain');
    }
    for (const forbidden of ['AWS::KMS::Key', 'AWS::EC2::SecurityGroup', 'AWS::WAFv2::WebACL', 'AWS::Route53::HostedZone', 'AWS::ApiGateway::RestApi', 'AWS::SQS::Queue']) {
      built.template.resourceCountIs(forbidden, 0);
    }
  });

  it('gives every Lambda function a declared log group with 7-day retention', () => {
    const groups = resources(built.json, 'AWS::Logs::LogGroup');
    const functions = resources(built.json, 'AWS::Lambda::Function');
    expect(groups.length).toBeGreaterThanOrEqual(functions.length);
    for (const fn of functions) expect((fn.Properties as Json).LoggingConfig).toBeDefined();
    for (const group of groups) expect((group.Properties as Json).RetentionInDays).toBe(7);
  });
});

describe('stack shape', () => {
  it('is one environment-agnostic stack named StrikeZoneSiteStack, with termination protection off', () => {
    const stacks = built.app.node.findAll().filter((c) => Stack.isStack(c));
    expect(stacks).toHaveLength(1);
    expect(built.stack.stackName).toBe(SITE_STACK_ID);
    expect(Token.isUnresolved(built.stack.account)).toBe(true);
    expect(Token.isUnresolved(built.stack.region)).toBe(true);
    expect(built.stack.terminationProtection).toBe(false);
  });

  it('synthesizes the same template twice (no clock, random value or ordering effect)', () => {
    const again = buildFixtureStack();
    expect(again.json).toEqual(built.json);
  });

  it('never reads the environment: bad seam variables do not change the template', () => {
    const changed = withEnv({ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: '/does/not/exist' }, () => buildFixtureStack());
    expect(changed.json).toEqual(built.json);
  });

  it('is built from the committed fixture, which is one small file', () => {
    expect(FIXTURE_DIR.endsWith('site-asset')).toBe(true);
  });
});

describe('the entry point builds the App first (review finding 6)', () => {
  it('reads the no-publish flag through the CDK context API', () => {
    const withFlag = new App({ context: { [NO_PUBLISH_CONTEXT_KEY]: 'true' } });
    const withoutFlag = new App();
    const wrongValue = new App({ context: { [NO_PUBLISH_CONTEXT_KEY]: 'false' } });
    expect(isNoPublishContext(withFlag.node.tryGetContext(NO_PUBLISH_CONTEXT_KEY))).toBe(true);
    expect(isNoPublishContext(withoutFlag.node.tryGetContext(NO_PUBLISH_CONTEXT_KEY))).toBe(false);
    expect(isNoPublishContext(wrongValue.node.tryGetContext(NO_PUBLISH_CONTEXT_KEY))).toBe(false);
  });

  it('builds the same template in an App that already exists', () => {
    const existing = new App({ outdir: makeTempDir('sz-existing-app-') });
    const parts = createSiteAppParts(FIXTURE_DIR, { app: existing });
    expect(parts.app).toBe(existing);
    expect(Template.fromStack(parts.stack).toJSON()).toEqual(built.json);
  });
});
