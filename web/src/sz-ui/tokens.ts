// Token table parsed from tokens.css (LG-SZ-01, LG-SZ-05). Tooling and tests only: no
// production module imports this file (LG-SZ-13), because it carries the stylesheet text.
//
// Scanner design (PF-SZ-17, DT-SZ-01): index loops and character codes, no regular expression
// anywhere, so hostile input cannot cause catastrophic backtracking and the parser is linear.
import tokensCss from './tokens.css?raw';
import { SzUiInvariantError } from './errors';

export type Rgb = readonly [number, number, number];

export type TokenValue =
  | { readonly kind: 'colour'; readonly rgb: Rgb; readonly alpha: number; readonly raw: string }
  | { readonly kind: 'length'; readonly value: number; readonly unit: 'px' | 'rem' | 'ms'; readonly raw: string }
  | { readonly kind: 'raw'; readonly raw: string };

/** Token names are stored without the "--sz-" prefix, for example "bg" or "text-2". */
export interface TokenTable {
  readonly base: ReadonlyMap<string, TokenValue>;
  readonly reducedMotion: ReadonlyMap<string, TokenValue>;
}

export type TokenIssueCode =
  | 'not-a-string'
  | 'unterminated-block'
  | 'unexpected-rule'
  | 'bad-name'
  | 'foreign-property'
  | 'empty-value'
  | 'duplicate-token'
  | 'bad-colour'
  | 'bad-reduced-motion-override';

export interface TokenIssue {
  readonly code: TokenIssueCode;
  readonly line: number;
}

export interface TokenParse {
  readonly ok: boolean;
  readonly issues: readonly TokenIssue[];
  readonly table: TokenTable;
}

const PREFIX = '--sz-';
const MAX_NAME_LENGTH = 64;
const REDUCED_MOTION_PRELUDE = '@media (prefers-reduced-motion: reduce)';
const MOTION_NAMES: readonly string[] = ['t', 't-fast'];

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isLowerAlnum(code: number): boolean {
  return (code >= 97 && code <= 122) || isDigit(code);
}

function isHexDigit(code: number): boolean {
  return isDigit(code) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102);
}

function isWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

/** Collapses every run of whitespace to one space and trims. */
function collapse(text: string): string {
  let out = '';
  let pendingSpace = false;
  for (let i = 0; i < text.length; i++) {
    if (isWhitespace(text.charCodeAt(i))) {
      pendingSpace = out.length > 0;
    } else {
      if (pendingSpace) {
        out += ' ';
        pendingSpace = false;
      }
      out += text.charAt(i);
    }
  }
  return out;
}

/** Blanks every comment with spaces (newlines are kept, so line numbers stay true). Returns null when one is unterminated. */
function stripComments(css: string): string | null {
  let out = '';
  let i = 0;
  while (i < css.length) {
    if (css.charCodeAt(i) === 47 && css.charCodeAt(i + 1) === 42) {
      const end = css.indexOf('*/', i + 2);
      if (end < 0) {
        return null;
      }
      for (let k = i; k < end + 2; k++) {
        out += css.charCodeAt(k) === 10 ? '\n' : ' ';
      }
      i = end + 2;
    } else {
      out += css.charAt(i);
      i++;
    }
  }
  return out;
}

/** Valid name part after the prefix: lower-case letters and digits in groups joined by single hyphens. */
export function isValidTokenName(name: string): boolean {
  if (name.length === 0 || name.length > MAX_NAME_LENGTH) {
    return false;
  }
  let previousHyphen = true;
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (code === 45) {
      if (previousHyphen) {
        return false;
      }
      previousHyphen = true;
    } else if (isLowerAlnum(code)) {
      previousHyphen = false;
    } else {
      return false;
    }
  }
  return !previousHyphen;
}

function parseHex(value: string): TokenValue | null {
  if (value.length !== 7) {
    return null;
  }
  for (let i = 1; i < 7; i++) {
    if (!isHexDigit(value.charCodeAt(i))) {
      return null;
    }
  }
  const upper = value.toUpperCase();
  const rgb: Rgb = [
    parseInt(upper.slice(1, 3), 16),
    parseInt(upper.slice(3, 5), 16),
    parseInt(upper.slice(5, 7), 16),
  ];
  return { kind: 'colour', rgb, alpha: 1, raw: upper };
}

function isPlainNumber(text: string): boolean {
  if (text.length === 0 || text.length > 32) {
    return false;
  }
  let dots = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 46) {
      dots++;
    } else if (!isDigit(code)) {
      return false;
    }
  }
  return dots <= 1 && text !== '.';
}

function parseRgba(value: string): TokenValue | null {
  const paren = value.indexOf('(');
  if (paren < 0 || !value.endsWith(')')) {
    return null;
  }
  const parts = value.slice(paren + 1, value.length - 1).split(',');
  const wanted = value.startsWith('rgba(') ? 4 : value.startsWith('rgb(') ? 3 : 0;
  if (wanted === 0 || parts.length !== wanted) {
    return null;
  }
  const channels: number[] = [];
  for (let i = 0; i < 3; i++) {
    const text = collapse(parts[i] ?? '');
    if (!isPlainNumber(text) || text.indexOf('.') >= 0 || Number(text) > 255) {
      return null;
    }
    channels.push(Number(text));
  }
  let alpha = 1;
  if (wanted === 4) {
    const text = collapse(parts[3] ?? '');
    if (!isPlainNumber(text) || Number(text) > 1) {
      return null;
    }
    alpha = Number(text);
  }
  const [r, g, b] = channels;
  if (r === undefined || g === undefined || b === undefined) {
    return null;
  }
  return { kind: 'colour', rgb: [r, g, b], alpha, raw: value };
}

function looksLikeColour(value: string): boolean {
  return (
    value.startsWith('#') ||
    value.startsWith('rgb(') ||
    value.startsWith('rgba(') ||
    value.startsWith('hsl(') ||
    value.startsWith('hsla(')
  );
}

function parseLength(value: string): TokenValue | null {
  const units: readonly ('px' | 'rem' | 'ms')[] = ['rem', 'px', 'ms'];
  for (const unit of units) {
    if (value.endsWith(unit)) {
      const number = value.slice(0, value.length - unit.length);
      if (isPlainNumber(number)) {
        return { kind: 'length', value: Number(number), unit, raw: value };
      }
    }
  }
  return null;
}

/** Returns the value, or null when the value looks like a colour but does not parse. */
function classify(value: string): TokenValue | null {
  if (looksLikeColour(value)) {
    if (value.startsWith('#')) {
      return parseHex(value);
    }
    return parseRgba(value);
  }
  return parseLength(value) ?? { kind: 'raw', raw: value };
}

interface Block {
  readonly prelude: string;
  readonly body: string;
  readonly line: number;
}

/** Splits text into top-level `prelude { body }` blocks. A statement without a block, or unbalanced braces, is reported. */
function splitBlocks(text: string, issues: TokenIssue[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  let line = 1;
  while (i < text.length) {
    const preludeStart = i;
    while (i < text.length && text.charCodeAt(i) !== 123 && text.charCodeAt(i) !== 125 && text.charCodeAt(i) !== 59) {
      if (text.charCodeAt(i) === 10) {
        line++;
      }
      i++;
    }
    const prelude = text.slice(preludeStart, i);
    if (i >= text.length) {
      if (collapse(prelude).length > 0) {
        issues.push({ code: 'unexpected-rule', line });
      }
      break;
    }
    if (text.charCodeAt(i) !== 123) {
      issues.push({ code: 'unterminated-block', line });
      i++;
      continue;
    }
    const startLine = line;
    let depth = 1;
    let j = i + 1;
    while (j < text.length && depth > 0) {
      const code = text.charCodeAt(j);
      if (code === 123) {
        depth++;
      } else if (code === 125) {
        depth--;
      } else if (code === 10) {
        line++;
      }
      j++;
    }
    if (depth > 0) {
      issues.push({ code: 'unterminated-block', line: startLine });
      break;
    }
    blocks.push({ prelude: collapse(prelude), body: text.slice(i + 1, j - 1), line: startLine });
    i = j;
  }
  return blocks;
}

function readDeclarations(
  body: string,
  firstLine: number,
  into: Map<string, TokenValue>,
  issues: TokenIssue[],
): void {
  let line = firstLine;
  for (const statement of body.split(';')) {
    const leading = statement.length - statement.trimStart().length;
    const statementLine = line + countNewlines(statement.slice(0, leading));
    line += countNewlines(statement);
    const trimmed = collapse(statement);
    if (trimmed.length === 0) {
      continue;
    }
    const colon = trimmed.indexOf(':');
    if (colon < 0) {
      issues.push({ code: 'bad-name', line: statementLine });
      continue;
    }
    const property = trimmed.slice(0, colon).trim();
    const value = trimmed.slice(colon + 1).trim();
    if (!property.startsWith(PREFIX)) {
      issues.push({ code: 'foreign-property', line: statementLine });
      continue;
    }
    const name = property.slice(PREFIX.length);
    if (!isValidTokenName(name)) {
      issues.push({ code: 'bad-name', line: statementLine });
      continue;
    }
    if (value.length === 0) {
      issues.push({ code: 'empty-value', line: statementLine });
      continue;
    }
    if (into.has(name)) {
      issues.push({ code: 'duplicate-token', line: statementLine });
      continue;
    }
    const parsed = classify(value);
    if (parsed === null) {
      issues.push({ code: 'bad-colour', line: statementLine });
      continue;
    }
    into.set(name, parsed);
  }
}

function countNewlines(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      count++;
    }
  }
  return count;
}

/** Pure and total: never throws, returns every issue it finds. */
export function parseTokenCss(css: string): TokenParse {
  const base = new Map<string, TokenValue>();
  const reducedMotion = new Map<string, TokenValue>();
  const issues: TokenIssue[] = [];
  const table: TokenTable = { base, reducedMotion };
  if (typeof css !== 'string') {
    return { ok: false, issues: [{ code: 'not-a-string', line: 0 }], table };
  }
  const text = stripComments(css);
  if (text === null) {
    return { ok: false, issues: [{ code: 'unterminated-block', line: 0 }], table };
  }
  let rootSeen = false;
  let mediaSeen = false;
  for (const block of splitBlocks(text, issues)) {
    if (block.prelude === ':root' && !rootSeen) {
      rootSeen = true;
      readDeclarations(block.body, block.line, base, issues);
    } else if (block.prelude === REDUCED_MOTION_PRELUDE && !mediaSeen) {
      mediaSeen = true;
      const inner = splitBlocks(block.body, issues);
      const only = inner.length === 1 ? inner[0] : undefined;
      if (only === undefined || only.prelude !== ':root') {
        issues.push({ code: 'unexpected-rule', line: block.line });
        continue;
      }
      readDeclarations(only.body, block.line, reducedMotion, issues);
    } else {
      issues.push({ code: 'unexpected-rule', line: block.line });
    }
  }
  if (!rootSeen) {
    issues.push({ code: 'unexpected-rule', line: 0 });
  }
  for (const [name, value] of reducedMotion) {
    const isMotion = MOTION_NAMES.indexOf(name) >= 0;
    const isZero = value.kind === 'length' && value.value === 0 && value.unit === 'ms';
    if (!isMotion || !isZero || !base.has(name)) {
      issues.push({ code: 'bad-reduced-motion-override', line: 0 });
    }
  }
  return { ok: issues.length === 0, issues, table };
}

let cachedParse: TokenParse | undefined;

/** The parsed real tokens.css. Parsed on the first call, not at module load, and memoised. */
export function getTokens(): TokenParse {
  if (cachedParse === undefined) {
    cachedParse = parseTokenCss(tokensCss);
  }
  return cachedParse;
}

/** Tooling only. Throws SzUiInvariantError for an unknown or non-colour name; the error carries no received text. */
export function getColour(
  table: TokenTable,
  name: string,
): { readonly rgb: Rgb; readonly alpha: number } {
  const value = typeof name === 'string' ? table.base.get(name) : undefined;
  if (value === undefined) {
    throw new SzUiInvariantError('unknown-token');
  }
  if (value.kind !== 'colour') {
    throw new SzUiInvariantError('not-a-colour-token', name);
  }
  return { rgb: value.rgb, alpha: value.alpha };
}

export interface TokenFinding {
  readonly rule: string;
  readonly detail: string;
}

function lengthOf(table: TokenTable, name: string): { value: number; unit: string } | undefined {
  const token = table.base.get(name);
  return token !== undefined && token.kind === 'length' ? { value: token.value, unit: token.unit } : undefined;
}

function rawNumber(table: TokenTable, name: string): number | undefined {
  const token = table.base.get(name);
  if (token === undefined || token.kind !== 'raw' || !isPlainNumber(token.raw)) {
    return undefined;
  }
  return Number(token.raw);
}

const FORBIDDEN_VALUE_FUNCTIONS: readonly string[] = [
  'image-set(',
  '-webkit-image-set(',
  'src(',
  'cross-fade(',
  'element(',
  'paint(',
];

function valueHasNetworkReference(raw: string): boolean {
  const lower = raw.toLowerCase();
  for (const fn of FORBIDDEN_VALUE_FUNCTIONS) {
    if (lower.indexOf(fn) >= 0) {
      return true;
    }
  }
  let from = 0;
  for (;;) {
    const at = lower.indexOf('url(', from);
    if (at < 0) {
      return false;
    }
    if (!lower.startsWith('url(data:image/', at)) {
      return true;
    }
    from = at + 4;
  }
}

/**
 * TR-1 to TR-9. One finding per violation. `requiredColourNames` feeds TR-9 (the names that the
 * contrast matrix uses); when it is not given TR-9 is skipped by the caller, not by this function.
 */
export function checkTokenRules(
  table: TokenTable,
  requiredColourNames?: readonly string[],
): readonly TokenFinding[] {
  const findings: TokenFinding[] = [];
  const add = (rule: string, detail: string): void => {
    findings.push({ rule, detail });
  };

  const target = lengthOf(table, 'target');
  if (target === undefined || target.unit !== 'px' || target.value < 44) {
    add('TR-1', 'target must be a px length of at least 44');
  }
  const focusWidth = lengthOf(table, 'focus-width');
  const focusOffset = lengthOf(table, 'focus-offset');
  if (
    focusWidth === undefined || focusWidth.unit !== 'px' || focusWidth.value < 3 ||
    focusOffset === undefined || focusOffset.unit !== 'px' || focusOffset.value < 3
  ) {
    add('TR-2', 'focus-width and focus-offset must be at least 3px');
  }
  const label = lengthOf(table, 'fs-label');
  const labelPx = label === undefined ? undefined : label.unit === 'rem' ? label.value * 16 : label.unit === 'px' ? label.value : undefined;
  if (labelPx === undefined || labelPx < 14) {
    add('TR-3', 'fs-label must be at least 14 px');
  }
  const tFast = lengthOf(table, 't-fast');
  const t = lengthOf(table, 't');
  if (tFast === undefined || tFast.unit !== 'ms' || tFast.value !== 120 || t === undefined || t.unit !== 'ms' || t.value !== 200) {
    add('TR-4', 't-fast must be 120ms and t must be 200ms');
  }
  let motionTokensInBase = 0;
  for (const name of MOTION_NAMES) {
    if (table.base.has(name)) {
      motionTokensInBase++;
      const override = table.reducedMotion.get(name);
      if (override === undefined || override.kind !== 'length' || override.value !== 0) {
        add('TR-5', 'every motion token needs a 0ms reduced-motion entry');
      }
    }
  }
  if (motionTokensInBase === 0) {
    add('TR-5', 'motion tokens are missing');
  }
  for (const name of table.reducedMotion.keys()) {
    if (MOTION_NAMES.indexOf(name) < 0) {
      add('TR-5', 'only motion tokens may be overridden');
    }
  }
  const medium = lengthOf(table, 'bp-medium');
  const large = lengthOf(table, 'bp-large');
  if (medium === undefined || medium.unit !== 'px' || medium.value !== 768 || large === undefined || large.unit !== 'px' || large.value !== 1280) {
    add('TR-6', 'bp-medium must be 768px and bp-large must be 1280px');
  }
  const layers = ['z-canvas', 'z-hud', 'z-scrim', 'z-dialog', 'z-banner'].map((name) => rawNumber(table, name));
  for (let i = 0; i < layers.length; i++) {
    const current = layers[i];
    const previous = i > 0 ? layers[i - 1] : undefined;
    if (current === undefined || (i > 0 && (previous === undefined || current <= previous))) {
      add('TR-7', 'layers must increase in the order canvas, hud, scrim, dialog, banner');
      break;
    }
  }
  const font = table.base.get('font');
  if (font === undefined || font.kind !== 'raw') {
    add('TR-8', 'font must be a plain font stack');
  }
  for (const value of table.base.values()) {
    if (valueHasNetworkReference(value.raw)) {
      add('TR-8', 'a token value must not reference a network resource');
      break;
    }
  }
  if (requiredColourNames !== undefined) {
    for (const name of requiredColourNames) {
      const token = table.base.get(name);
      if (token === undefined || token.kind !== 'colour') {
        add('TR-9', 'a colour token named by the contrast matrix is missing');
      }
    }
  }
  return findings;
}
