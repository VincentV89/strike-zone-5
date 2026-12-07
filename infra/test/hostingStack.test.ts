import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import { describe, expect, it } from 'vitest';
import { CONTENT_SECURITY_POLICY, StrikeZoneHostingStack } from '../lib/strikezone-hosting-stack';

function synth(): Template {
  const site = mkdtempSync(join(tmpdir(), 'strikezone-site-'));
  writeFileSync(join(site, 'index.html'), '<!doctype html><title>test</title>');
  const app = new App();
  const stack = new StrikeZoneHostingStack(app, 'TestHosting', {
    env: { account: '123456789012', region: 'us-east-1' },
    siteSource: s3deploy.Source.asset(site),
  });
  return Template.fromStack(stack);
}

describe('StrikeZoneHostingStack', () => {
  const template = synth();

  it('creates a private, encrypted, TLS-only bucket that is destroyed with the stack', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      BucketEncryption: Match.anyValue(),
    });
    template.hasResource('AWS::S3::Bucket', { DeletionPolicy: 'Delete', UpdateReplacePolicy: 'Delete' });
    template.resourceCountIs('Custom::S3AutoDeleteObjects', 1);
  });

  it('serves the bucket only through CloudFront with Origin Access Control over HTTPS', () => {
    template.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultRootObject: 'index.html',
        DefaultCacheBehavior: Match.objectLike({ ViewerProtocolPolicy: 'redirect-to-https' }),
      }),
    });
    const policies = template.findResources('AWS::S3::BucketPolicy');
    const statements = Object.values(policies).flatMap(
      (p) => (p as { Properties: { PolicyDocument: { Statement: Array<Record<string, unknown>> } } }).Properties.PolicyDocument.Statement,
    );
    const allows = statements.filter((s) => s.Effect === 'Allow');
    for (const s of allows) {
      const principal = JSON.stringify(s.Principal);
      expect(principal.includes('cloudfront.amazonaws.com') || principal.includes('AWS')).toBe(true);
      expect(principal).not.toBe('"*"');
    }
    expect(statements.some((s) => s.Effect === 'Deny' && JSON.stringify(s.Condition).includes('aws:SecureTransport'))).toBe(true);
  });

  it('sends a strict Content-Security-Policy header', () => {
    template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: Match.objectLike({
        SecurityHeadersConfig: Match.objectLike({
          ContentSecurityPolicy: { ContentSecurityPolicy: CONTENT_SECURITY_POLICY, Override: true },
        }),
      }),
    });
  });

  it('publishes the site with BucketDeployment and a log group that is deleted with the stack', () => {
    template.resourceCountIs('Custom::CDKBucketDeployment', 1);
    template.hasResource('AWS::Logs::LogGroup', { DeletionPolicy: 'Delete' });
  });

  it('contains no compute, NAT, load balancer or database resources', () => {
    const types = Object.values(template.toJSON().Resources as Record<string, { Type: string }>).map((r) => r.Type);
    for (const forbidden of [
      'AWS::EC2::Instance',
      'AWS::EC2::NatGateway',
      'AWS::ElasticLoadBalancingV2::LoadBalancer',
      'AWS::ECS::Service',
      'AWS::EKS::Cluster',
      'AWS::RDS::DBInstance',
      'AWS::DynamoDB::Table',
    ]) {
      expect(types).not.toContain(forbidden);
    }
  });

  it('outputs the public HTTPS game URL', () => {
    template.hasOutput('GameUrl', { Value: Match.objectLike({ 'Fn::Join': Match.anyValue() }) });
  });
});
