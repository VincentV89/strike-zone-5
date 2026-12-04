// evaluateTemplate runs every checker and returns the union of their violations (DD-SI-1).
// One run lists every problem. A checker whose guarded kind is expected to exist in this stack
// but examined nothing adds NOTHING_EVALUATED, so an empty or mis-shaped template cannot pass
// (no-vacuous-pass, DP-3).

import { type CheckContext, type RuleId, type TemplateChecker, type Violation, violation } from './check-types.js';
import {
  checkBucketPolicies,
  checkBuckets,
  checkContentDeployment,
  checkDistribution,
  checkOutputs,
  checkResourceTypes,
  checkResponseHeaders,
  checkTemplateParameters,
} from './template-checks.js';
import {
  checkDestroyChain,
  checkHelperFunctions,
  checkIam,
  checkManagedLogs,
  checkRemoval,
  checkRuntimeGate,
} from './helper-checks.js';

export interface CheckerEntry {
  readonly name: string;
  readonly rule: RuleId;
  readonly run: TemplateChecker;
  /** Whether this stack must contain at least one input of the kind the checker guards. */
  readonly expectsInput: (ctx: CheckContext) => boolean;
}

const always = () => true;
const never = () => false;
const usesHelpers = (ctx: CheckContext) => ctx.mode !== 'no-helpers';

export const CHECKERS: readonly CheckerEntry[] = [
  { name: 'resource-types', rule: 'SEC-SI-06', run: checkResourceTypes, expectsInput: always },
  { name: 'template-parameters', rule: 'SEC-SI-06', run: checkTemplateParameters, expectsInput: never },
  { name: 'buckets', rule: 'SEC-SI-01', run: checkBuckets, expectsInput: always },
  { name: 'bucket-policies', rule: 'SEC-SI-03', run: checkBucketPolicies, expectsInput: always },
  { name: 'distribution', rule: 'SEC-SI-04', run: checkDistribution, expectsInput: always },
  { name: 'response-headers', rule: 'SEC-SI-05', run: checkResponseHeaders, expectsInput: always },
  { name: 'outputs', rule: 'SEC-SI-11', run: checkOutputs, expectsInput: always },
  { name: 'content-deployment', rule: 'TSD-SI-09', run: checkContentDeployment, expectsInput: usesHelpers },
  { name: 'helper-functions', rule: 'SEC-SI-07', run: checkHelperFunctions, expectsInput: usesHelpers },
  { name: 'runtime-gate', rule: 'SEC-SI-07', run: checkRuntimeGate, expectsInput: usesHelpers },
  { name: 'managed-logs', rule: 'SEC-SI-07', run: checkManagedLogs, expectsInput: usesHelpers },
  { name: 'destroy-chain', rule: 'SEC-SI-07', run: checkDestroyChain, expectsInput: usesHelpers },
  { name: 'removal', rule: 'SEC-SI-09', run: checkRemoval, expectsInput: always },
  { name: 'iam', rule: 'SEC-SI-08', run: checkIam, expectsInput: always },
];

export interface Evaluation {
  readonly violations: readonly Violation[];
  /** Inputs examined, per checker name. */
  readonly evaluated: Readonly<Record<string, number>>;
  readonly notes: readonly string[];
}

export function evaluateTemplate(template: unknown, ctx: CheckContext): Evaluation {
  const violations: Violation[] = [];
  const evaluated: Record<string, number> = {};
  const notes: string[] = [];
  for (const entry of CHECKERS) {
    const result = entry.run(template, ctx);
    evaluated[entry.name] = result.evaluated;
    violations.push(...result.violations);
    notes.push(...(result.notes ?? []));
    if (entry.expectsInput(ctx) && result.evaluated === 0) {
      violations.push(violation(entry.rule, 'NOTHING_EVALUATED', '(template)', `checker ${entry.name} examined no input`));
    }
  }
  const sorted = [...violations].sort(
    (a, b) => a.rule.localeCompare(b.rule) || a.code.localeCompare(b.code) || a.logicalId.localeCompare(b.logicalId),
  );
  return { violations: sorted, evaluated, notes };
}

/** One readable line per violation, for test failure output. */
export function formatViolations(violations: readonly Violation[]): string {
  return violations.map((v) => `${v.rule} ${v.code} ${v.logicalId}: ${v.detail}`).join('\n');
}
