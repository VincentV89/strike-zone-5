// Shared shapes for the pure template checkers (security-design 5.0, DD-SI-1).
//
// A checker never throws on bad input and never stops at its first violation. It reports how many
// resources of the kind it guards it examined (`evaluated`), so a checker that examined nothing
// can be told apart from one that found nothing wrong (no-vacuous-pass, DP-3).

import {
  type DeprecatedRuntime,
  type HelperMode,
  type RuntimeException,
  DEPRECATED_RUNTIMES,
  ACCEPTED_RUNTIME_EXCEPTIONS,
  ALLOWED_PARTIAL_WILDCARD_ACTION_SETS,
  ALLOWED_WILDCARD_RESOURCE_ACTION_SETS,
  EXPECTED_HELPER_FUNCTIONS,
  HELPER_FUNCTION_ID_PREFIXES,
  HELPER_MODE,
  PROVENANCE,
  type Provenance,
  type SeedGapKey,
} from './policy.js';
import { type JsonRecord, isRecord, prop } from './intrinsics.js';

export type RuleId = `SEC-SI-${string}` | `TSD-SI-${string}`;

export interface Violation {
  readonly rule: RuleId;
  /** Stable, upper snake case, one per failing condition. */
  readonly code: string;
  /** Template logical id, "(template)" or "(manifest)". */
  readonly logicalId: string;
  /** Never a secret, an account id or an environment value. */
  readonly detail: string;
  /**
   * Set by a checker only when the violation is eligible to be soft while the value it depends on
   * is a seed (DS-SI-06). evaluateTemplate decides, from the code map and PROVENANCE, whether it is.
   */
  readonly seedGap?: SeedGapKey;
}

export interface CheckResult {
  /** Resources of the guarded kind that were examined. */
  readonly evaluated: number;
  readonly violations: readonly Violation[];
  /** Evidence lines for the test output (observed runtimes, seed state). */
  readonly notes?: readonly string[];
}

export interface CheckContext {
  readonly mode: HelperMode;
  /** ISO date. Needed only when runtime exceptions exist, so the clock is read only then. */
  readonly asOf?: string;
  /** Overrides for tests. Production callers leave these unset and get the policy constants. */
  readonly deprecatedRuntimes?: readonly DeprecatedRuntime[];
  readonly runtimeExceptions?: readonly RuntimeException[];
  readonly partialWildcardSets?: readonly (readonly string[])[];
  readonly wildcardResourceSets?: readonly (readonly string[])[];
  readonly helperPrefixes?: readonly string[];
  readonly expectedHelpers?: { readonly min: number; readonly max: number };
  /** Test override of PROVENANCE, for example all `observed` to prove seed gaps turn hard. */
  readonly provenance?: Readonly<Record<SeedGapKey, Provenance>>;
}

export type TemplateChecker = (template: unknown, ctx: CheckContext) => CheckResult;

export function defaultContext(overrides: Partial<CheckContext> = {}): CheckContext {
  return { mode: HELPER_MODE, ...overrides };
}

export function effective(ctx: CheckContext) {
  return {
    deprecatedRuntimes: ctx.deprecatedRuntimes ?? DEPRECATED_RUNTIMES,
    runtimeExceptions: ctx.runtimeExceptions ?? ACCEPTED_RUNTIME_EXCEPTIONS,
    partialWildcardSets: ctx.partialWildcardSets ?? ALLOWED_PARTIAL_WILDCARD_ACTION_SETS,
    wildcardResourceSets: ctx.wildcardResourceSets ?? ALLOWED_WILDCARD_RESOURCE_ACTION_SETS,
    helperPrefixes: ctx.helperPrefixes ?? HELPER_FUNCTION_ID_PREFIXES,
    expectedHelpers: ctx.expectedHelpers ?? EXPECTED_HELPER_FUNCTIONS[ctx.mode],
  };
}

export interface TemplateResource {
  readonly logicalId: string;
  readonly type: string;
  readonly properties: JsonRecord;
  readonly raw: JsonRecord;
}

/** All resources of a template, sorted by logical id so results are deterministic. */
export function resourcesOf(template: unknown): readonly TemplateResource[] {
  const resources = prop(template, 'Resources');
  if (!isRecord(resources)) return [];
  const list: TemplateResource[] = [];
  for (const logicalId of Object.keys(resources).sort()) {
    const raw = resources[logicalId];
    if (!isRecord(raw)) continue;
    const type = typeof raw.Type === 'string' ? raw.Type : '';
    const properties = isRecord(raw.Properties) ? raw.Properties : {};
    list.push({ logicalId, type, properties, raw });
  }
  return list;
}

export function ofType(template: unknown, type: string): readonly TemplateResource[] {
  return resourcesOf(template).filter((r) => r.type === type);
}

export function violation(
  rule: RuleId,
  code: string,
  logicalId: string,
  detail: string,
  seedGap?: SeedGapKey,
): Violation {
  return seedGap === undefined ? { rule, code, logicalId, detail } : { rule, code, logicalId, detail, seedGap };
}

/** The provenance in force: the policy constants, or a test override. */
export function provenanceOf(ctx: CheckContext): Readonly<Record<SeedGapKey, Provenance>> {
  return ctx.provenance ?? PROVENANCE;
}

/** Result for a checker that has nothing to say: zero examined, zero violations. */
export const EMPTY_RESULT: CheckResult = { evaluated: 0, violations: [] };
