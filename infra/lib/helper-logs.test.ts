// manageFunctionLogs on a hand-built stack with two functions (security-design section 6).
// Raw L1 functions are used so the test does not depend on a runtime enum of the pinned library.
// Unverified here: that Lambda honours LoggingConfig.LogGroup at run time (R-SI-2).

import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { afterAll, describe, expect, it } from 'vitest';
import { makeTempDir, removeTempDirs } from '../test/support.js';
import { goodContext } from '../test/good-template.js';
import { checkManagedLogs } from './helper-checks.js';
import { manageFunctionLogs } from './helper-logs.js';
import { LOG_RETENTION_DAYS } from './policy.js';

afterAll(removeTempDirs);

type Json = Record<string, unknown>;

function newStack(): Stack {
  const app = new App({ outdir: makeTempDir('sz-helper-logs-') });
  return new Stack(app, 'T');
}

function addFunction(stack: Stack, id: string): lambda.CfnFunction {
  return new lambda.CfnFunction(stack, id, {
    code: { zipFile: 'exports.handler = async () => {};' },
    handler: 'index.handler',
    role: 'arn:aws:iam::aws:role/placeholder-role',
    runtime: 'nodejs22.x',
  });
}

function templateOf(stack: Stack): Json {
  return Template.fromStack(stack).toJSON() as Json;
}

function resourcesOfType(json: Json, type: string): [string, Json][] {
  return Object.entries(json.Resources as Record<string, Json>).filter(([, r]) => r.Type === type);
}

/** The first resource of a type. A missing one fails loudly instead of defaulting to an empty value. */
function first(json: Json, type: string): [string, Json] {
  const found = resourcesOfType(json, type)[0];
  if (found === undefined) throw new Error(`no ${type} in the template`);
  return found;
}

describe('manageFunctionLogs', () => {
  it('gives every function a declared log group and returns their paths in sorted order', () => {
    const stack = newStack();
    addFunction(stack, 'B');
    addFunction(stack, 'A');
    const paths = manageFunctionLogs(stack);
    expect(paths).toEqual(['T/A', 'T/B']);
    const json = templateOf(stack);
    expect(resourcesOfType(json, 'AWS::Lambda::Function')).toHaveLength(2);
    expect(resourcesOfType(json, 'AWS::Logs::LogGroup')).toHaveLength(2);
  });

  it('points each function at its group, which is destroyed with the stack and kept 7 days', () => {
    const stack = newStack();
    addFunction(stack, 'A');
    manageFunctionLogs(stack);
    const json = templateOf(stack);
    const [groupId, group] = first(json, 'AWS::Logs::LogGroup');
    const [, fn] = first(json, 'AWS::Lambda::Function');
    expect((fn.Properties as Json).LoggingConfig).toEqual({ LogGroup: { Ref: groupId } });
    expect(group.DeletionPolicy).toBe('Delete');
    expect(group.UpdateReplacePolicy).toBe('Delete');
    expect((group.Properties as Json).RetentionInDays).toBe(LOG_RETENTION_DAYS);
  });

  it('gives the group no explicit name, so there is no collision and no account id', () => {
    const stack = newStack();
    addFunction(stack, 'A');
    manageFunctionLogs(stack);
    const [, group] = first(templateOf(stack), 'AWS::Logs::LogGroup');
    expect((group.Properties as Json).LogGroupName).toBeUndefined();
  });

  it('makes the function depend on its group (destroy order is readable in the template)', () => {
    const stack = newStack();
    addFunction(stack, 'A');
    manageFunctionLogs(stack);
    const json = templateOf(stack);
    const [groupId] = first(json, 'AWS::Logs::LogGroup');
    const [, fn] = first(json, 'AWS::Lambda::Function');
    expect(fn.DependsOn).toContain(groupId);
  });

  it('satisfies the managed-logs checker on the result, with both functions evaluated', () => {
    const stack = newStack();
    addFunction(stack, 'A');
    addFunction(stack, 'B');
    manageFunctionLogs(stack);
    const result = checkManagedLogs(templateOf(stack), goodContext());
    expect(result.violations).toEqual([]);
    expect(result.evaluated).toBe(2);
  });

  it('is caught by the template test when a function is created after the call (the safety net)', () => {
    const stack = newStack();
    addFunction(stack, 'A');
    manageFunctionLogs(stack);
    addFunction(stack, 'Late');
    const result = checkManagedLogs(templateOf(stack), goodContext());
    expect(result.violations.map((v) => v.code)).toEqual(['MANAGED_LOG_GROUP_MISSING']);
  });

  it('throws when there is no function in a mode that expects helpers', () => {
    expect(() => manageFunctionLogs(newStack())).toThrow(/no AWS::Lambda::Function/);
    expect(() => manageFunctionLogs(newStack(), 'bucket-deployment-only')).toThrow();
  });

  it('returns an empty list in no-helpers mode', () => {
    expect(manageFunctionLogs(newStack(), 'no-helpers')).toEqual([]);
  });
});
