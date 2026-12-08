import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, it } from 'vitest';
import { StrikeZoneStack } from '../lib/strikezone-stack';

let template: Template;

beforeAll(() => {
  const site = mkdtempSync(join(tmpdir(), 'sz-site-'));
  mkdirSync(join(site, 'assets'));
  writeFileSync(join(site, 'index.html'), '<!doctype html><title>t</title>');
  writeFileSync(join(site, 'assets', 'index-abc123.js'), 'console.info(1)');
  const app = new cdk.App();
  const stack = new StrikeZoneStack(app, 'TestStack', {
    siteDir: site,
    env: { account: '111111111111', region: 'us-east-1' },
  });
  template = Template.fromStack(stack);
});

describe('S3 bucket', () => {
  it('blocks all public access, encrypts and enforces SSL', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [
          { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
        ],
      },
    });
    template.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        ]),
      },
    });
  });

  it('grants s3:GetObject only to the CloudFront service principal for this distribution', () => {
    const policies = template.findResources('AWS::S3::BucketPolicy');
    const statements = Object.values(policies).flatMap(
      (p) =>
        (p as { Properties: { PolicyDocument: { Statement: Record<string, unknown>[] } } })
          .Properties.PolicyDocument.Statement,
    );
    const allows = statements.filter((s) => s.Effect === 'Allow');
    // Nothing is ever granted to an anonymous / public principal.
    for (const s of allows) expect(JSON.stringify(s.Principal)).not.toContain('"*"');
    const reads = allows.filter((s) => JSON.stringify(s.Action).includes('s3:GetObject'));
    expect(reads).toHaveLength(1);
    const read = reads[0] as Record<string, unknown>;
    expect(read.Action).toBe('s3:GetObject');
    expect(read.Principal).toEqual({ Service: 'cloudfront.amazonaws.com' });
    expect(JSON.stringify(read.Condition)).toContain('AWS:SourceArn');
    // The only other grant is the auto-delete provider role (stack-owned IAM role, delete rights).
    for (const s of allows.filter((x) => x !== read)) {
      expect(JSON.stringify(s.Principal)).toContain(
        'CustomS3AutoDeleteObjectsCustomResourceProvider',
      );
      expect(JSON.stringify(s.Action)).not.toContain('s3:GetObject"');
    }
  });
});

describe('CloudFront', () => {
  it('uses OAC, redirects HTTP to HTTPS, serves index.html for 403/404 and the root', () => {
    template.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultRootObject: 'index.html',
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https' }),
        CustomErrorResponses: [
          {
            ErrorCode: 403,
            ResponseCode: 200,
            ResponsePagePath: '/index.html',
            ErrorCachingMinTTL: 0,
          },
          {
            ErrorCode: 404,
            ResponseCode: 200,
            ResponsePagePath: '/index.html',
            ErrorCachingMinTTL: 0,
          },
        ],
      }),
    });
  });

  it('attaches security response headers (HSTS, CSP, nosniff, frame deny)', () => {
    template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: Match.objectLike({
        SecurityHeadersConfig: Match.objectLike({
          StrictTransportSecurity: Match.objectLike({ Override: true }),
          ContentTypeOptions: { Override: true },
          FrameOptions: { FrameOption: 'DENY', Override: true },
          ContentSecurityPolicy: Match.objectLike({
            ContentSecurityPolicy: Match.stringLikeRegexp("default-src 'self'"),
          }),
        }),
      }),
    });
  });
});

describe('deployment and caching', () => {
  it('publishes hashed assets with immutable caching and index.html with no-cache + invalidation', () => {
    const deployments = Object.values(template.findResources('Custom::CDKBucketDeployment')).map(
      (r) => (r as { Properties: Record<string, unknown> }).Properties,
    );
    expect(deployments).toHaveLength(2);
    const meta = deployments.map((d) => JSON.stringify(d.SystemMetadata ?? {}));
    expect(meta.some((m) => m.includes('immutable'))).toBe(true);
    expect(meta.some((m) => m.includes('no-cache'))).toBe(true);
    expect(deployments.some((d) => Array.isArray(d.DistributionPaths))).toBe(true);
    for (const d of deployments) expect(d.RetainOnDelete).toBe(false);
  });
});

describe('lifecycle and cost', () => {
  it('retains nothing: every resource deletes with the stack, log groups included', () => {
    const resources = template.toJSON().Resources as Record<
      string,
      { Type: string; DeletionPolicy?: string; UpdateReplacePolicy?: string }
    >;
    for (const [id, r] of Object.entries(resources)) {
      expect(r.DeletionPolicy, id).not.toBe('Retain');
      expect(r.UpdateReplacePolicy, id).not.toBe('Retain');
    }
    const buckets = Object.values(resources).filter((r) => r.Type === 'AWS::S3::Bucket');
    expect(buckets.length).toBeGreaterThan(0);
    for (const b of buckets) expect(b.DeletionPolicy).toBe('Delete');
    const logGroups = Object.values(resources).filter((r) => r.Type === 'AWS::Logs::LogGroup');
    expect(logGroups.length).toBeGreaterThan(0);
    for (const lg of logGroups) expect(lg.DeletionPolicy).toBe('Delete');
    // Every Lambda in the stack writes to an explicitly managed log group.
    for (const fn of Object.values(template.findResources('AWS::Lambda::Function'))) {
      expect(JSON.stringify((fn as { Properties: unknown }).Properties)).toContain('LoggingConfig');
    }
  });

  it('empties the bucket on destroy (BucketDeployment skips stack-owned buckets)', () => {
    template.resourceCountIs('Custom::S3AutoDeleteObjects', 1);
    const bucketTags = JSON.stringify(
      Object.values(template.findResources('AWS::S3::Bucket'))[0] as unknown,
    );
    expect(bucketTags).toContain('aws-cdk:auto-delete-objects');
    const logGroupIds = Object.keys(template.findResources('AWS::Logs::LogGroup'));
    const autoDeleteFn = Object.entries(template.findResources('AWS::Lambda::Function')).find(
      ([id]) => id.startsWith('CustomS3AutoDeleteObjectsCustomResourceProviderHandler'),
    );
    expect(autoDeleteFn).toBeDefined();
    const logging = JSON.stringify(
      (autoDeleteFn![1] as { Properties: { LoggingConfig?: unknown } }).Properties.LoggingConfig,
    );
    expect(logGroupIds.some((id) => logging.includes(id))).toBe(true);
  });

  it('contains no always-on or provisioned compute (EC2, ECS, EKS, NAT, ELB, RDS)', () => {
    const types = new Set(
      Object.values(template.toJSON().Resources as Record<string, { Type: string }>).map(
        (r) => r.Type,
      ),
    );
    for (const t of types) {
      expect(t).not.toMatch(
        /^AWS::(EC2|ECS|EKS|ElasticLoadBalancing|ElasticLoadBalancingV2|RDS)::/,
      );
    }
  });
});
