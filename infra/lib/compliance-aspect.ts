// Synth-time compliance aspect (SEC-SI-12, DD-SI-2). It guards the deploy path: an operator who
// runs `cdk deploy --all` without running the tests still gets a failed synth. It covers only the
// three SEC-SI-12 classes. The finer checks (statement-level IAM, headers, removal, outputs) stay
// in the template checkers, which share the constants in policy.ts.
//
// Errors go through Annotations.addError. The CDK CLI is recalled to fail a synth that holds an
// error annotation (unverified). A value the aspect cannot decide (an unresolved token) is an
// error, never a pass (DP-1). The aspect sees constructs, so it does not see AWS::CDK::Metadata,
// which is added at render time. The template checker allows that type optionally.

import { Annotations, CfnResource, Token, type IAspect } from 'aws-cdk-lib';
import * as s3 from 'aws-cdk-lib/aws-s3';
import type { IConstruct } from 'constructs';
import { HELPER_MODE, effectiveResourceTypes, type HelperMode } from './policy.js';

export interface AspectStats {
  /** Constructs visited. A never-visiting aspect shows 0 here. */
  visited: number;
  /** Buckets visited. The real stack must show at least 1. */
  buckets: number;
}

const PUBLIC_ACCESS_FLAGS = [
  'blockPublicAcls',
  'blockPublicPolicy',
  'ignorePublicAcls',
  'restrictPublicBuckets',
] as const;

export class SiteComplianceAspect implements IAspect {
  readonly stats: AspectStats = { visited: 0, buckets: 0 };
  private readonly allowedTypes: readonly string[];

  constructor(mode: HelperMode = HELPER_MODE) {
    this.allowedTypes = effectiveResourceTypes(mode);
  }

  visit(node: IConstruct): void {
    this.stats.visited += 1;
    if (node instanceof s3.CfnBucket) {
      this.stats.buckets += 1;
      this.checkBucket(node);
    }
    if (CfnResource.isCfnResource(node)) {
      const type = node.cfnResourceType;
      if (type === 'AWS::EC2::SecurityGroup') {
        Annotations.of(node).addError('SEC-SI-12 SECURITY_GROUP_PRESENT: a security group is not allowed in this stack.');
      } else if (!this.allowedTypes.includes(type)) {
        Annotations.of(node).addError(`SEC-SI-12 RESOURCE_TYPE_NOT_ALLOWED: type ${type} is outside the allowlist.`);
      }
    }
  }

  private checkBucket(bucket: s3.CfnBucket): void {
    const block = bucket.publicAccessBlockConfiguration;
    if (block === undefined) {
      Annotations.of(bucket).addError('SEC-SI-12 BUCKET_PUBLIC_ACCESS_BLOCK_MISSING: the bucket has no public-access block.');
    } else if (Token.isUnresolved(block)) {
      Annotations.of(bucket).addError('SEC-SI-12 BUCKET_PUBLIC_ACCESS_UNRESOLVED: the public-access block cannot be read at synth.');
    } else {
      const config = block as s3.CfnBucket.PublicAccessBlockConfigurationProperty;
      for (const flag of PUBLIC_ACCESS_FLAGS) {
        if (config[flag] !== true) {
          Annotations.of(bucket).addError(`SEC-SI-12 BUCKET_PUBLIC_ACCESS_INCOMPLETE: ${flag} is not true.`);
        }
      }
    }
    if (bucket.bucketEncryption === undefined) {
      Annotations.of(bucket).addError('SEC-SI-12 BUCKET_ENCRYPTION_MISSING: the bucket has no default encryption.');
    }
  }
}
