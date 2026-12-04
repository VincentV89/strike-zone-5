// Policy-document helpers shared by the bucket-policy and IAM checkers.

import { asArray, isRecord, normalise, prop, type JsonRecord } from './intrinsics.js';

export function statementsOf(document: unknown): readonly JsonRecord[] {
  return asArray(prop(document, 'Statement')).filter(isRecord);
}

/** Action list of a statement, each action as written (string), never an intrinsic. */
export function actionsOf(statement: JsonRecord): readonly string[] {
  return asArray(statement.Action).map((a) => normalise(a));
}

/** Resource list of a statement, normalised. */
export function resourcesOfStatement(statement: JsonRecord): readonly string[] {
  return asArray(statement.Resource).map((r) => normalise(r));
}

/**
 * Principals as `Kind:value` strings, for example `Service:cloudfront.amazonaws.com` or
 * `AWS:{GetAtt:SomeRole.Arn}`. A bare "*" principal is `AWS:*`.
 */
export function principalsOf(statement: JsonRecord): readonly string[] {
  const principal = statement.Principal;
  if (principal === '*') return ['AWS:*'];
  if (!isRecord(principal)) return [];
  const out: string[] = [];
  for (const kind of Object.keys(principal).sort()) {
    for (const value of asArray(principal[kind])) out.push(`${kind}:${normalise(value)}`);
  }
  return out;
}

export function isWildcardPrincipal(principals: readonly string[]): boolean {
  return principals.some((p) => p === 'AWS:*' || p === '*');
}

/** Lower-cased, sorted, de-duplicated action set key, used for exact-set comparison. */
export function actionSetKey(actions: readonly string[]): string {
  return [...new Set(actions.map((a) => a.toLowerCase()))].sort().join(',');
}

export function setMatches(
  actions: readonly string[],
  allowed: readonly (readonly string[])[],
): boolean {
  const key = actionSetKey(actions);
  return allowed.some((set) => actionSetKey(set) === key);
}
