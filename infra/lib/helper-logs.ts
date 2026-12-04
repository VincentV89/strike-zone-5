// Managed log groups for every Lambda function of the stack (TSD-SI-08, SEC-SI-07 c, SEC-SI-09).
//
// The deploy-time helper functions that aws-cdk-lib creates (BucketDeployment, autoDeleteObjects)
// would otherwise get a log group that Lambda creates on first use, outside CloudFormation, and
// that survives `cdk destroy`. This step gives each function a declared group (DESTROY, 7 days,
// no explicit name) and points the function at it through a raw CloudFormation property override,
// so it does not depend on a log-group property of the pinned library. It must run after every
// construct that can create a function, so the stack constructor calls it last.
//
// Unverified: that Lambda honours LoggingConfig.LogGroup for the helper runtimes and creates no
// group of its own (R-SI-2). A real deploy and destroy is the check.

import { CfnResource, RemovalPolicy, type Stack } from 'aws-cdk-lib';
import * as logs from 'aws-cdk-lib/aws-logs';
import type { IConstruct } from 'constructs';
import { HELPER_MODE, type HelperMode } from './policy.js';

/** Seven days (policy.ts LOG_RETENTION_DAYS). A test asserts the template value equals it. */
export const LOG_RETENTION = logs.RetentionDays.ONE_WEEK;

function isLambdaFunction(node: IConstruct): node is CfnResource {
  return CfnResource.isCfnResource(node) && node.cfnResourceType === 'AWS::Lambda::Function';
}

/** Returns the construct paths of the functions that received a group, in sorted order. */
export function manageFunctionLogs(stack: Stack, mode: HelperMode = HELPER_MODE): readonly string[] {
  // Snapshot first: creating log groups below changes the tree.
  const functions = stack.node
    .findAll()
    .filter(isLambdaFunction)
    .sort((a, b) => a.node.path.localeCompare(b.node.path));

  if (functions.length === 0 && mode !== 'no-helpers') {
    throw new Error(
      'manageFunctionLogs found no AWS::Lambda::Function. A library change removed the helpers, ' +
        'so the managed-log promise would hold for nothing. Check HELPER_MODE and the pinned aws-cdk-lib.',
    );
  }

  for (const fn of functions) {
    const group = new logs.LogGroup(fn, 'ManagedLogGroup', {
      removalPolicy: RemovalPolicy.DESTROY,
      retention: LOG_RETENTION,
    });
    fn.addPropertyOverride('LoggingConfig.LogGroup', group.logGroupName);
    // The Ref above already orders create and delete. The explicit dependency keeps the destroy
    // order readable in the template (DD-SI-10). The construct-level call is used because it does
    // not depend on which CfnResource dependency method the pinned library offers.
    fn.node.addDependency(group);
  }
  return functions.map((fn) => fn.node.path);
}
