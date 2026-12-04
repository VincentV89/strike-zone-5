// SEC-SI-12: the aspect reports each of the three error classes on a deliberately non-compliant
// stack (a guard that never fires proves nothing), and reports nothing on the real stack while
// visiting at least one bucket. Annotation reads are recalled API names (OI-SD-8).

import { App, Aspects, CfnResource, Lazy, Stack } from 'aws-cdk-lib';
import { Annotations, Match } from 'aws-cdk-lib/assertions';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildFixtureStack, type BuiltStack } from '../test/stack-support.js';
import { makeTempDir, removeTempDirs } from '../test/support.js';
import { SiteComplianceAspect } from './compliance-aspect.js';

afterAll(removeTempDirs);

function appWithAspect(): { app: App; stack: Stack; aspect: SiteComplianceAspect } {
  const app = new App({ outdir: makeTempDir('sz-aspect-') });
  const stack = new Stack(app, 'T');
  const aspect = new SiteComplianceAspect('cdk-helpers');
  Aspects.of(app).add(aspect);
  return { app, stack, aspect };
}

function errorsMatching(stack: Stack, code: string): number {
  return Annotations.fromStack(stack).findError('*', Match.stringLikeRegexp(code)).length;
}

describe('SiteComplianceAspect on a non-compliant stack', () => {
  it('reports a bucket with no public-access block and no encryption', () => {
    const { stack } = appWithAspect();
    new s3.CfnBucket(stack, 'Open');
    expect(errorsMatching(stack, 'BUCKET_PUBLIC_ACCESS_BLOCK_MISSING')).toBe(1);
    expect(errorsMatching(stack, 'BUCKET_ENCRYPTION_MISSING')).toBe(1);
  });

  it('reports a bucket with one public-access flag off', () => {
    const { stack } = appWithAspect();
    new s3.CfnBucket(stack, 'Partial', {
      publicAccessBlockConfiguration: { blockPublicAcls: true, blockPublicPolicy: true, ignorePublicAcls: false, restrictPublicBuckets: true },
      bucketEncryption: { serverSideEncryptionConfiguration: [{ serverSideEncryptionByDefault: { sseAlgorithm: 'AES256' } }] },
    });
    expect(errorsMatching(stack, 'BUCKET_PUBLIC_ACCESS_INCOMPLETE')).toBe(1);
  });

  it('reports a public-access block it cannot read at synth (fail closed)', () => {
    const { stack } = appWithAspect();
    new s3.CfnBucket(stack, 'Lazy', {
      publicAccessBlockConfiguration: Lazy.any({
        produce: () => ({ blockPublicAcls: true, blockPublicPolicy: true, ignorePublicAcls: true, restrictPublicBuckets: true }),
      }),
      bucketEncryption: { serverSideEncryptionConfiguration: [{ serverSideEncryptionByDefault: { sseAlgorithm: 'AES256' } }] },
    });
    expect(errorsMatching(stack, 'BUCKET_PUBLIC_ACCESS_UNRESOLVED')).toBe(1);
  });

  it('reports a security group', () => {
    const { stack } = appWithAspect();
    new CfnResource(stack, 'Sg', { type: 'AWS::EC2::SecurityGroup', properties: { GroupDescription: 'x' } });
    expect(errorsMatching(stack, 'SECURITY_GROUP_PRESENT')).toBe(1);
  });

  it('reports a resource type outside the allowlist', () => {
    const { stack } = appWithAspect();
    new CfnResource(stack, 'Queue', { type: 'AWS::SQS::Queue', properties: {} });
    expect(errorsMatching(stack, 'RESOURCE_TYPE_NOT_ALLOWED')).toBe(1);
  });

  it('reports all three classes in one stack', () => {
    const { stack } = appWithAspect();
    new s3.CfnBucket(stack, 'Open');
    new CfnResource(stack, 'Sg', { type: 'AWS::EC2::SecurityGroup', properties: {} });
    new CfnResource(stack, 'Queue', { type: 'AWS::SQS::Queue', properties: {} });
    expect(errorsMatching(stack, 'BUCKET_PUBLIC_ACCESS_BLOCK_MISSING')).toBe(1);
    expect(errorsMatching(stack, 'SECURITY_GROUP_PRESENT')).toBe(1);
    expect(errorsMatching(stack, 'RESOURCE_TYPE_NOT_ALLOWED')).toBe(1);
  });

  it('accepts a fully compliant bucket', () => {
    const { stack, aspect } = appWithAspect();
    new s3.CfnBucket(stack, 'Closed', {
      publicAccessBlockConfiguration: { blockPublicAcls: true, blockPublicPolicy: true, ignorePublicAcls: true, restrictPublicBuckets: true },
      bucketEncryption: { serverSideEncryptionConfiguration: [{ serverSideEncryptionByDefault: { sseAlgorithm: 'AES256' } }] },
    });
    expect(Annotations.fromStack(stack).findError('*', Match.anyValue())).toHaveLength(0);
    expect(aspect.stats.buckets).toBe(1);
  });
});

describe('SiteComplianceAspect on the real stack', () => {
  let built: BuiltStack;
  beforeAll(() => {
    built = buildFixtureStack();
  });

  it('produces no error, and visited the constructs and at least one bucket (it cannot pass by never running)', () => {
    expect(Annotations.fromStack(built.stack).findError('*', Match.anyValue())).toHaveLength(0);
    expect(built.aspect.stats.visited).toBeGreaterThan(0);
    expect(built.aspect.stats.buckets).toBeGreaterThanOrEqual(1);
  });
});
