// Template value helpers shared by the pure checkers (security-design 5.0).
//
// CloudFormation values are often intrinsic functions (Ref, Fn::GetAtt, Fn::Join). The checkers
// compare normalised strings, so a value is rendered to text with every intrinsic made visible.
// A shape this module does not understand renders as UNKNOWN_TOKEN, and a check that needed the
// value then fails (fail closed, DP-1). Nothing here reads the environment or the file system.

export type JsonRecord = Record<string, unknown>;

export const UNKNOWN_TOKEN = '{UNKNOWN}';

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asArray(value: unknown): readonly unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

/** Own-property read that never walks the prototype chain. */
export function prop(value: unknown, key: string): unknown {
  if (!isRecord(value)) return undefined;
  return Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}

/** Follow a path of keys; any missing or non-object step gives undefined. */
export function dig(value: unknown, ...keys: string[]): unknown {
  let current: unknown = value;
  for (const key of keys) {
    current = prop(current, key);
    if (current === undefined) return undefined;
  }
  return current;
}

export function isUnknown(text: string): boolean {
  return text.includes(UNKNOWN_TOKEN);
}

/**
 * Render a template value as one string.
 *   "text"                                  -> text
 *   { Ref: "Id" }                           -> {Ref:Id}
 *   { Ref: "AWS::AccountId" }               -> {AWS::AccountId}
 *   { "Fn::GetAtt": ["Id", "Arn"] }         -> {GetAtt:Id.Arn}
 *   { "Fn::Join": ["", [a, b]] }            -> the parts joined
 * Anything else renders as UNKNOWN_TOKEN.
 */
export function normalise(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (!isRecord(value)) return UNKNOWN_TOKEN;
  const keys = Object.keys(value);
  if (keys.length !== 1) return UNKNOWN_TOKEN;
  const key = keys[0];
  const inner = key === undefined ? undefined : value[key];
  if (key === 'Ref' && typeof inner === 'string') {
    return inner.startsWith('AWS::') ? `{${inner}}` : `{Ref:${inner}}`;
  }
  if (key === 'Fn::GetAtt') return normaliseGetAtt(inner);
  if (key === 'Fn::Join') return normaliseJoin(inner);
  return UNKNOWN_TOKEN;
}

function normaliseGetAtt(inner: unknown): string {
  if (typeof inner === 'string') return `{GetAtt:${inner}}`;
  if (Array.isArray(inner) && inner.length === 2) {
    const [id, attribute] = inner;
    if (typeof id === 'string' && typeof attribute === 'string') return `{GetAtt:${id}.${attribute}}`;
  }
  return UNKNOWN_TOKEN;
}

function normaliseJoin(inner: unknown): string {
  if (!Array.isArray(inner) || inner.length !== 2) return UNKNOWN_TOKEN;
  const [separator, parts] = inner;
  if (typeof separator !== 'string' || !Array.isArray(parts)) return UNKNOWN_TOKEN;
  return parts.map((part) => normalise(part)).join(separator);
}

/** The logical id inside a normalised `{Ref:Id}`, or undefined for any other text. */
export function refTarget(text: string): string | undefined {
  const match = /^\{Ref:([^}]+)\}$/.exec(text);
  return match ? match[1] : undefined;
}

/** The logical id inside a normalised `{GetAtt:Id.Attribute}`, or undefined. */
export function getAttTarget(text: string): string | undefined {
  const match = /^\{GetAtt:([^.}]+)\.[^}]+\}$/.exec(text);
  return match ? match[1] : undefined;
}
