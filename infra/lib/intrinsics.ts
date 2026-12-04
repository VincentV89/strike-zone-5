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
 *   { "Fn::Sub": "arn:${AWS::Partition}:x/${Id}" }  -> arn:{AWS::Partition}:x/{Ref:Id}
 *   { "Fn::Sub": ["${a}/x", { a: value }] }         -> the variable replaced by its rendering
 *   { "Fn::Select": [1, ["a", "b"]] }       -> b
 *   { "Fn::Select": [0, { "Fn::Split": [",", "a,b"] }] } -> a
 * Anything else renders as UNKNOWN_TOKEN (Fn::ImportValue, Fn::FindInMap, Fn::If, Fn::GetAZs and
 * a Fn::Sub or Fn::Select whose parts cannot be rendered). A checker that needs the value then
 * reports a violation: an unreadable value is never a pass (DP-1).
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
  if (key === 'Fn::Sub') return normaliseSub(inner);
  if (key === 'Fn::Select') return normaliseSelect(inner);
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

/** `${Name}` is a Ref, `${Id.Attr}` a GetAtt, `${AWS::X}` a pseudo parameter, `${!Literal}` a literal. */
function substituteVariable(name: string, variables: Readonly<Record<string, string>>): string {
  if (name.startsWith('!')) return `\${${name.slice(1)}}`;
  if (Object.prototype.hasOwnProperty.call(variables, name)) return variables[name] ?? UNKNOWN_TOKEN;
  if (name.startsWith('AWS::')) return `{${name}}`;
  const dot = name.indexOf('.');
  return dot === -1 ? `{Ref:${name}}` : `{GetAtt:${name}}`;
}

function normaliseSub(inner: unknown): string {
  let template: unknown = inner;
  const variables: Record<string, string> = {};
  if (Array.isArray(inner)) {
    if (inner.length !== 2 || !isRecord(inner[1])) return UNKNOWN_TOKEN;
    template = inner[0];
    for (const [name, value] of Object.entries(inner[1])) variables[name] = normalise(value);
  }
  if (typeof template !== 'string') return UNKNOWN_TOKEN;
  return template.replace(/\$\{([^}]*)\}/g, (_match, name: string) => substituteVariable(name, variables));
}

/** A list literal, or a Fn::Split of a renderable string by a literal delimiter. Otherwise undefined. */
function listOf(value: unknown): readonly string[] | undefined {
  if (Array.isArray(value)) return value.map((item) => normalise(item));
  if (isRecord(value) && Object.keys(value).join() === 'Fn::Split') {
    const split = value['Fn::Split'];
    if (!Array.isArray(split) || split.length !== 2) return undefined;
    const [delimiter, source] = split;
    const text = normalise(source);
    if (typeof delimiter !== 'string' || delimiter === '' || isUnknown(text)) return undefined;
    return text.split(delimiter);
  }
  return undefined;
}

function normaliseSelect(inner: unknown): string {
  if (!Array.isArray(inner) || inner.length !== 2) return UNKNOWN_TOKEN;
  const [index, list] = inner;
  const position = typeof index === 'string' && /^\d+$/.test(index) ? Number(index) : index;
  const items = listOf(list);
  if (items === undefined || typeof position !== 'number' || !Number.isInteger(position)) return UNKNOWN_TOKEN;
  return items[position] ?? UNKNOWN_TOKEN;
}
