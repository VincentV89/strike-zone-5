// Build-time scans of the sim-core sources (ST-1, ST-2, ST-14; SCAN-1 to SCAN-9; requirements
// SEC-SC-01 to SEC-SC-03, SEC-SC-08, SEC-SC-09).
//
// Lint covers only five globals and three properties and a source comment can switch it off, so
// this file parses the sources with the TypeScript compiler API and checks syntax, not text.
// Every rule is a pure function of (text, fileName). The same function runs on the real files and
// on in-memory fixtures, and every rule has a fixture that must be flagged and one that must
// pass. The real scan asserts how many files it evaluated, so a scan of zero files fails.
//
// The scans guard against accidents by trusted contributors. They do not stop a determined one.
//
// Fixtures that contain a directive token are assembled from fragments at run time, so this file
// stays clean under its own comment scan and under the repository secret and term scans.
// There is deliberately no shared helper module: a non-test file in this directory would count as
// product code.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT_DIR = 'web/src/sim-core';

const PRODUCT_NAMES: readonly string[] = [
  'constants',
  'errors',
  'scalar',
  'vec3',
  'geometry',
  'rng',
  'stepper',
  'clock',
  'sim-input',
  'sim-event',
  'event-log',
  'index',
];

const FORBIDDEN_IDENTIFIERS: ReadonlySet<string> = new Set([
  'window',
  'document',
  'self',
  'globalThis',
  'global',
  'navigator',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'Worker',
  'SharedWorker',
  'importScripts',
  'postMessage',
  'BroadcastChannel',
  'console',
  'process',
  'require',
  'Buffer',
  'eval',
  'Function',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'queueMicrotask',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'Date',
  'performance',
  'crypto',
  'AudioContext',
  'JSON',
  'Proxy',
  'Reflect',
  // Added by the design stage (SDD-SIM-12): locale, collection timing and shared memory.
  'Intl',
  'WeakRef',
  'FinalizationRegistry',
  'SharedArrayBuffer',
  'Atomics',
]);

const MEMBER_ALLOWLIST: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    'Math',
    new Set(['abs', 'ceil', 'floor', 'round', 'trunc', 'min', 'max', 'sqrt', 'imul', 'sign', 'PI']),
  ],
  ['Object', new Set(['freeze', 'getOwnPropertyDescriptor', 'keys'])],
  [
    'Number',
    new Set([
      'isFinite',
      'isInteger',
      'isSafeInteger',
      'isNaN',
      'EPSILON',
      'MAX_SAFE_INTEGER',
      'MAX_VALUE',
      'POSITIVE_INFINITY',
      'NEGATIVE_INFINITY',
    ]),
  ],
]);

const LOCALE_MEMBERS: ReadonlySet<string> = new Set([
  'toLocaleString',
  'toLocaleDateString',
  'toLocaleTimeString',
  'toLocaleLowerCase',
  'toLocaleUpperCase',
  'localeCompare',
]);

// The four directive tokens, assembled from fragments (see the header).
const DIRECTIVE_TOKENS: readonly string[] = [
  'eslint' + '-disable',
  '@ts' + '-ignore',
  '@ts' + '-nocheck',
  '@ts' + '-expect-error',
];

// A comment that is an ESLint inline-config comment, and a coverage-ignore comment.
const INLINE_CONFIG_COMMENT = /^(?:\/\/+|\/\*+)[\s*]*eslint(?:[\s-]|$)/;
const COVERAGE_IGNORE_COMMENT = /\b(?:v8|c8|istanbul)\s+ignore\b/;

interface Finding {
  readonly rule: string;
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

function show(findings: readonly Finding[]): string[] {
  return findings.map((f) => f.rule + ' ' + f.file + ':' + f.line + ' ' + f.detail);
}

function parse(text: string, file: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => {
    walk(child, visit);
  });
}

// The module specifier text of an import or export declaration, an import-equals require, or an
// import type node. Null for every other node.
function specifierOf(n: ts.Node): string | null {
  if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier !== undefined) {
    return ts.isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : '(non-literal)';
  }
  if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) {
    const expr = n.moduleReference.expression;
    return ts.isStringLiteral(expr) ? expr.text : '(non-literal)';
  }
  if (ts.isImportTypeNode(n)) {
    const arg = n.argument;
    return ts.isLiteralTypeNode(arg) && ts.isStringLiteral(arg.literal) ? arg.literal.text : '(non-literal)';
  }
  return null;
}

// The name part of an allowed unit specifier, or null. A trailing .js or .ts is tolerated.
function unitName(spec: string): string | null {
  const match = /^\.\/([a-z0-9-]+?)(?:\.js|\.ts)?$/.exec(spec);
  const name = match === null ? undefined : match[1];
  return name !== undefined && PRODUCT_NAMES.includes(name) ? name : null;
}

// SCAN-1: closed import surface.
function scan1(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    const spec = specifierOf(n);
    if (spec !== null) {
      if (unitName(spec) === null) {
        out.push({ rule: 'SCAN-1', file, line: lineOf(sf, n), detail: 'specifier ' + spec });
      }
    } else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      out.push({ rule: 'SCAN-1', file, line: lineOf(sf, n), detail: 'dynamic import' });
    } else if (ts.isMetaProperty(n)) {
      out.push({ rule: 'SCAN-1', file, line: lineOf(sf, n), detail: 'import.meta' });
    }
  });
  return out;
}

// SCAN-2: no cycle among the files. Returns the cycle as a list of names, or null.
function findCycle(graph: ReadonlyMap<string, readonly string[]>): string[] | null {
  const state = new Map<string, number>();
  const path: string[] = [];
  const visit = (name: string): string[] | null => {
    const s = state.get(name);
    if (s === 2) return null;
    if (s === 1) return [...path.slice(path.indexOf(name)), name];
    state.set(name, 1);
    path.push(name);
    for (const next of graph.get(name) ?? []) {
      const cycle = visit(next);
      if (cycle !== null) return cycle;
    }
    path.pop();
    state.set(name, 2);
    return null;
  };
  for (const name of graph.keys()) {
    const cycle = visit(name);
    if (cycle !== null) return cycle;
  }
  return null;
}

function importedNames(text: string, file: string): string[] {
  const names: string[] = [];
  walk(parse(text, file), (n) => {
    const spec = specifierOf(n);
    const name = spec === null ? null : unitName(spec);
    if (name !== null) names.push(name);
  });
  return names;
}

// True when the identifier sits in a position that names a member and does not refer to a
// binding: a.NAME, A.NAME in a qualified name, { NAME: 1 }, member declarations, enum members,
// and the original-name side of an import, export or destructuring rename.
function isNamePosition(id: ts.Identifier): boolean {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p)) return p.name === id;
  if (ts.isQualifiedName(p)) return p.right === id;
  if (
    ts.isPropertyAssignment(p) ||
    ts.isPropertySignature(p) ||
    ts.isPropertyDeclaration(p) ||
    ts.isMethodDeclaration(p) ||
    ts.isMethodSignature(p) ||
    ts.isGetAccessorDeclaration(p) ||
    ts.isSetAccessorDeclaration(p) ||
    ts.isEnumMember(p)
  ) {
    return p.name === id;
  }
  if (ts.isBindingElement(p)) return p.propertyName === id;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) return p.propertyName === id;
  return false;
}

// SCAN-3: no forbidden identifier outside a name position. A shorthand property is a reference.
function scan3(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isIdentifier(n) && FORBIDDEN_IDENTIFIERS.has(n.text) && !isNamePosition(n)) {
      out.push({ rule: 'SCAN-3', file, line: lineOf(sf, n), detail: 'identifier ' + n.text });
    }
  });
  return out;
}

// SCAN-4: Math, Object and Number only through dot access to an allowed member.
function scan4(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isIdentifier(n) || !MEMBER_ALLOWLIST.has(n.text) || isNamePosition(n)) return;
    const p = n.parent;
    const allowed = MEMBER_ALLOWLIST.get(n.text);
    const ok =
      ts.isPropertyAccessExpression(p) &&
      p.expression === n &&
      allowed !== undefined &&
      allowed.has(p.name.text);
    if (!ok) out.push({ rule: 'SCAN-4', file, line: lineOf(sf, n), detail: 'use of ' + n.text });
  });
  return out;
}

// SCAN-5: no top-level expression statement (no import-time side effect).
function scan5(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  for (const statement of sf.statements) {
    if (ts.isExpressionStatement(statement)) {
      out.push({ rule: 'SCAN-5', file, line: lineOf(sf, statement), detail: 'top-level expression' });
    }
  }
  return out;
}

// SCAN-8: no ** or **= operator, no locale-dependent member.
function scan8(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isBinaryExpression(n)) {
      const kind = n.operatorToken.kind;
      if (kind === ts.SyntaxKind.AsteriskAsteriskToken || kind === ts.SyntaxKind.AsteriskAsteriskEqualsToken) {
        out.push({ rule: 'SCAN-8', file, line: lineOf(sf, n), detail: 'exponent operator' });
      }
    }
    if (ts.isPropertyAccessExpression(n) && LOCALE_MEMBERS.has(n.name.text)) {
      out.push({ rule: 'SCAN-8', file, line: lineOf(sf, n), detail: 'member ' + n.name.text });
    }
  });
  return out;
}

// The text of every comment in the file, found through comment trivia and never through string or
// template literal text. Every node and token from getChildren() is visited. Leading ranges catch
// comments on their own line and before a token. Trailing ranges catch a comment after code on
// the same line. Ranges are de-duplicated by start position.
function commentTexts(text: string, file: string): Array<{ text: string; line: number }> {
  const sf = parse(text, file);
  const seen = new Set<number>();
  const out: Array<{ text: string; line: number }> = [];
  const take = (ranges: readonly ts.CommentRange[] | undefined): void => {
    for (const range of ranges ?? []) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      out.push({
        text: text.slice(range.pos, range.end),
        line: sf.getLineAndCharacterOfPosition(range.pos).line + 1,
      });
    }
  };
  const visit = (node: ts.Node): void => {
    // JSDoc nodes are children too. Their text is already a leading comment of the declaration.
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    take(ts.getLeadingCommentRanges(text, node.pos));
    take(ts.getTrailingCommentRanges(text, node.end));
    for (const child of node.getChildren(sf)) visit(child);
  };
  visit(sf);
  return out;
}

// SCAN-6: no directive token in a comment.
function scan6(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  for (const comment of commentTexts(text, file)) {
    for (const token of DIRECTIVE_TOKENS) {
      if (comment.text.includes(token)) {
        out.push({ rule: 'SCAN-6', file, line: comment.line, detail: 'directive ' + token });
      }
    }
  }
  return out;
}

// SCAN-7: no ESLint inline-config comment and no coverage-ignore comment.
function scan7(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  for (const comment of commentTexts(text, file)) {
    if (INLINE_CONFIG_COMMENT.test(comment.text)) {
      out.push({ rule: 'SCAN-7', file, line: comment.line, detail: 'inline lint configuration' });
    }
    if (COVERAGE_IGNORE_COMMENT.test(comment.text)) {
      out.push({ rule: 'SCAN-7', file, line: comment.line, detail: 'coverage ignore' });
    }
  }
  return out;
}

// SCAN-9: the files of the unit are exactly the product files, any number of *.test.ts files and
// .gitkeep. Names are relative to the unit directory. A nested path never matches.
function scan9(names: readonly string[], requireAll: boolean): Finding[] {
  const out: Finding[] = [];
  const product = new Set(PRODUCT_NAMES.map((n) => n + '.ts'));
  for (const name of names) {
    const fine = product.has(name) || name === '.gitkeep' || (name.endsWith('.test.ts') && !name.includes('/'));
    if (!fine) out.push({ rule: 'SCAN-9', file: name, line: 0, detail: 'file is not allowed here' });
  }
  if (requireAll) {
    for (const name of product) {
      if (!names.includes(name)) {
        out.push({ rule: 'SCAN-9', file: name, line: 0, detail: 'product file is missing' });
      }
    }
  }
  return out;
}

// ---- the real files ----

function repoRoot(): string {
  const root = ts.sys.getCurrentDirectory().replaceAll('\\', '/');
  expect(ts.sys.fileExists(root + '/config/coverage-scope.json'), 'run vitest from the repository root').toBe(true);
  return root;
}

interface SourceFile {
  readonly relative: string;
  readonly path: string;
  readonly text: string;
}

function readUnit(extensions: readonly string[] | undefined): SourceFile[] {
  const root = repoRoot();
  const dir = root + '/' + UNIT_DIR;
  const paths = ts.sys.readDirectory(dir, extensions).map((p) => p.replaceAll('\\', '/'));
  return paths.map((path) => ({
    relative: path.slice(dir.length + 1),
    path,
    text: ts.sys.readFile(path) ?? '',
  }));
}

function productFiles(): SourceFile[] {
  return readUnit(['.ts']).filter((f) => !f.relative.endsWith('.test.ts'));
}

function allRules(files: readonly SourceFile[], rule: (text: string, file: string) => Finding[]): Finding[] {
  return files.flatMap((f) => rule(f.text, f.relative));
}

// The name of the nearest enclosing function-like declaration, or '' at top level.
function enclosingName(node: ts.Node): string {
  for (let p: ts.Node | undefined = node.parent; p !== undefined; p = p.parent) {
    if (ts.isFunctionDeclaration(p) && p.name !== undefined) return p.name.text;
    if (ts.isMethodDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  }
  return '';
}

// SCAN-12 (AM-SDD-SC-4, Should): the closed list of try sites. Each entry is the file, the
// enclosing function and the only call a try block may make.
const TRY_SITES: ReadonlyArray<readonly [string, string, string]> = [
  ['errors.ts', 'isArrayLabel', 'Array.isArray'],
  ['sim-event.ts', 'isSimEvent', 'check'],
  ['sim-input.ts', 'readOwn', 'Object.getOwnPropertyDescriptor'],
];

function scan12(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isTryStatement(n)) return;
    const line = lineOf(sf, n);
    const site = TRY_SITES.find((entry) => entry[0] === file && entry[1] === enclosingName(n));
    if (site === undefined) {
      out.push({ rule: 'SCAN-12', file, line, detail: 'try outside the closed list' });
      return;
    }
    walk(n.tryBlock, (inner) => {
      if (ts.isCallExpression(inner) && inner.expression.getText(sf) !== site[2]) {
        const detail = 'call ' + inner.expression.getText(sf) + ' inside the try of ' + site[1];
        out.push({ rule: 'SCAN-12', file, line: lineOf(sf, inner), detail });
      }
    });
  });
  return out;
}

function countTry(text: string, file: string): number {
  let count = 0;
  walk(parse(text, file), (n) => {
    if (ts.isTryStatement(n)) count += 1;
  });
  return count;
}

// SCAN-13 (AM-SDD-SC-4, Should): a throw is `throw new InvariantError(<message>)` where the
// message is built only from string literals, template literals without substitutions and
// typeLabel(...) calls. The one other call is boundedMessage(message) inside `invariant`.
function isConstantMessage(e: ts.Expression, enclosing: string): boolean {
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return true;
  if (ts.isParenthesizedExpression(e)) return isConstantMessage(e.expression, enclosing);
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return isConstantMessage(e.left, enclosing) && isConstantMessage(e.right, enclosing);
  }
  if (ts.isCallExpression(e) && ts.isIdentifier(e.expression)) {
    if (e.expression.text === 'typeLabel') return true;
    return e.expression.text === 'boundedMessage' && enclosing === 'invariant';
  }
  return false;
}

function scan13(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isThrowStatement(n)) return;
    const e = n.expression;
    const line = lineOf(sf, n);
    const isInvariantNew =
      ts.isNewExpression(e) &&
      ts.isIdentifier(e.expression) &&
      e.expression.text === 'InvariantError' &&
      e.arguments !== undefined &&
      e.arguments.length === 1;
    const arg = ts.isNewExpression(e) ? e.arguments?.[0] : undefined;
    if (!isInvariantNew || arg === undefined) {
      out.push({ rule: 'SCAN-13', file, line, detail: 'throw is not new InvariantError(one argument)' });
    } else if (!isConstantMessage(arg, enclosingName(n))) {
      out.push({ rule: 'SCAN-13', file, line, detail: 'message is not built from constants' });
    }
  });
  return out;
}

function countThrows(text: string, file: string): number {
  let count = 0;
  walk(parse(text, file), (n) => {
    if (ts.isThrowStatement(n)) count += 1;
  });
  return count;
}

// SCAN-14 (AM-SDD-SC-4, Should): no built-in method or global newer than ES2015 reached through
// a property access. The list is recalled, not checked against a compatibility table. A flagged
// name is renamed, never exempted.
const NEWER_METHODS: ReadonlySet<string> = new Set([
  'at',
  'findLast',
  'findLastIndex',
  'replaceAll',
  'matchAll',
  'flat',
  'flatMap',
  'padStart',
  'padEnd',
  'trimStart',
  'trimEnd',
  'toSorted',
  'toReversed',
  'toSpliced',
  'with',
  'groupBy',
  'fromEntries',
]);

function scan14(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isPropertyAccessExpression(n) && NEWER_METHODS.has(n.name.text)) {
      out.push({ rule: 'SCAN-14', file, line: lineOf(sf, n), detail: 'newer built-in ' + n.name.text });
    }
    if (ts.isIdentifier(n) && n.text === 'structuredClone' && !isNamePosition(n)) {
      out.push({ rule: 'SCAN-14', file, line: lineOf(sf, n), detail: 'newer built-in structuredClone' });
    }
  });
  return out;
}

describe('scan harness', () => {
  it('runs from the repository root', () => {
    expect(repoRoot().length).toBeGreaterThan(0);
  });

  it('the unit holds exactly the 12 product files (SCAN-9, ST-14)', () => {
    const files = productFiles();
    expect(files.map((f) => f.relative).sort()).toEqual(PRODUCT_NAMES.map((n) => n + '.ts').sort());
    expect(files).toHaveLength(12);
  });
});

describe('real files: SCAN-1 to SCAN-5 and SCAN-8 on the 12 product files', () => {
  it('SCAN-1: no import outside the unit, no dynamic import, no import.meta', () => {
    expect(show(allRules(productFiles(), scan1))).toEqual([]);
  });

  it('SCAN-2: no import cycle among the files', () => {
    const graph = new Map<string, readonly string[]>();
    for (const f of productFiles()) graph.set(f.relative.replace(/\.ts$/, ''), importedNames(f.text, f.relative));
    expect(graph.size).toBe(12);
    expect(findCycle(graph)).toBeNull();
  });

  it('SCAN-3: no forbidden identifier', () => {
    expect(show(allRules(productFiles(), scan3))).toEqual([]);
  });

  it('SCAN-4: Math, Object and Number only through allowed dot members', () => {
    expect(show(allRules(productFiles(), scan4))).toEqual([]);
  });

  it('SCAN-5: no top-level expression statement', () => {
    expect(show(allRules(productFiles(), scan5))).toEqual([]);
  });

  it('SCAN-8: no exponent operator and no locale member', () => {
    expect(show(allRules(productFiles(), scan8))).toEqual([]);
  });
});

describe('real files: SCAN-6 and SCAN-7 on every file, tests included', () => {
  it('no directive token, no inline lint configuration, no coverage ignore in any comment', () => {
    const files = readUnit(['.ts']);
    expect(files.length).toBeGreaterThanOrEqual(12);
    expect(show(allRules(files, scan6))).toEqual([]);
    expect(show(allRules(files, scan7))).toEqual([]);
  });
});

describe('real files: SCAN-9 inventory', () => {
  it('only product files, test files and .gitkeep exist, and all 12 product files are present', () => {
    const names = readUnit(undefined).map((f) => f.relative);
    expect(names.length).toBeGreaterThanOrEqual(12);
    expect(show(scan9(names, true))).toEqual([]);
  });
});

// ---- fixtures: every rule flags its bad sample and passes its good sample ----

function flagged(rule: (text: string, file: string) => Finding[], text: string): number {
  return rule(text, 'fixture.ts').length;
}

// The repository's own import-graph check reads specifier-looking text anywhere in a source file,
// strings included, so a fixture must not hold a quoted relative path that climbs out of the unit
// right after a from keyword. Such a fixture is a template with the word SPEC in the place of the
// specifier, and the specifier arrives as a separate argument.
function fx(template: string, spec: string): string {
  return template.replace('SPEC', "'" + spec + "'");
}

describe('fixtures: SCAN-1', () => {
  it('flags a package, a path outside the unit, an unknown file, a test file, dynamic import, import.meta', () => {
    for (const text of [
      "import x from 'three';",
      fx('import x from SPEC;', '../maps'),
      "import x from './helper';",
      "import { a } from './vec3.test';",
      fx('export * from SPEC;', '../settings'),
      "export { a } from 'node:fs';",
      "const m = import('./vec3');",
      'export const e = import.meta.env;',
      "type T = import('three').Vector3;",
    ]) {
      expect(flagged(scan1, text), text).toBeGreaterThan(0);
    }
  });

  it('passes unit files, type imports and a tolerated extension', () => {
    for (const text of [
      "import { a } from './vec3';",
      "import type { Vec3 } from './vec3';",
      "export { a } from './sim-input';",
      "import { a } from './errors.js';",
      "import { a } from './index';",
    ]) {
      expect(flagged(scan1, text), text).toBe(0);
    }
  });
});

describe('fixtures: SCAN-2', () => {
  it('finds a cycle and reports its members', () => {
    const cycle = findCycle(new Map([['a', ['b']], ['b', ['c']], ['c', ['a']]]));
    expect(cycle).toEqual(['a', 'b', 'c', 'a']);
    expect(findCycle(new Map([['a', ['a']]]))).toEqual(['a', 'a']);
  });

  it('accepts a chain and a diamond', () => {
    expect(findCycle(new Map([['a', ['b']], ['b', ['c']], ['c', []]]))).toBeNull();
    expect(findCycle(new Map([['a', ['b', 'c']], ['b', ['d']], ['c', ['d']], ['d', []]]))).toBeNull();
  });

  it('reads import names from source text', () => {
    expect(importedNames("import { a } from './vec3';\nexport * from './errors';", 'f.ts')).toEqual(['vec3', 'errors']);
  });
});

describe('fixtures: SCAN-3', () => {
  it('flags forbidden names as calls, constructors, parameters, shorthand and types', () => {
    for (const text of [
      'export const t = Date.now();',
      'export const d = new Date();',
      'export const d = Date();',
      'export function f(performance: number) { return performance; }',
      'const console = 1; export const o = { console };',
      'export const f = Intl.DateTimeFormat;',
      'export type T = Function;',
      'export const j = JSON.parse("1");',
      'export const p = new Proxy({}, {});',
      'export const c = crypto.getRandomValues;',
      'export const w = new WeakRef({});',
    ]) {
      expect(flagged(scan3, text), text).toBeGreaterThan(0);
    }
  });

  it('passes the same names in property-name positions and unrelated names', () => {
    for (const text of [
      'export const o = { console: 1 };',
      'declare const x: { console: number }; export const y = x.console;',
      'export type Rng = { next(): number; console: string };',
      'export class C { performance = 1; Date() { return 1; } }',
    ]) {
      expect(flagged(scan3, text), text).toBe(0);
    }
  });
});

describe('fixtures: SCAN-4', () => {
  it('flags a disallowed member, a destructure, an alias and element access', () => {
    for (const text of [
      'export const r = Math.random();',
      'export const { random } = Math;',
      'export const M = Math;',
      "export const f = Math['floor'](1);",
      'export const a = Object.assign({}, {});',
      "export const n = Number.parseFloat('1');",
      'export const p = Math.pow(2, 3);',
      'export const h = Math.hypot(1, 2);',
      'export const s = Math.sin(1);',
      'export const e = Object.entries({});',
    ]) {
      expect(flagged(scan4, text), text).toBeGreaterThan(0);
    }
  });

  it('passes the allowed members', () => {
    for (const text of [
      'export const f = Math.floor(1.5);',
      'export const o = Object.freeze({});',
      'export const n = Number.isFinite(1);',
      'export const pi = Math.PI;',
      'export const k = Object.keys({});',
      'export const x = { Math: 1 }.Math;',
    ]) {
      expect(flagged(scan4, text), text).toBe(0);
    }
  });
});

describe('fixtures: SCAN-5', () => {
  it('flags a top-level expression statement and a directive string', () => {
    for (const text of ['init();', "'use strict';", 'let a = 1; a = 2;', 'export const x = 1; x;']) {
      expect(flagged(scan5, text), text).toBeGreaterThan(0);
    }
  });

  it('passes declarations, initialisers and calls inside functions', () => {
    for (const text of [
      'export const X = Object.freeze({});',
      'export function f() { init(); }',
      'export class C { static x = 1; }',
      'export const f = () => { init(); };',
    ]) {
      expect(flagged(scan5, text), text).toBe(0);
    }
  });
});

describe('fixtures: SCAN-6 (F-1 to F-6)', () => {
  const [lintOff, tsIgnore, tsNocheck, tsExpect] = DIRECTIVE_TOKENS as [string, string, string, string];

  it('F-1: a line comment with the lint-disable directive is flagged', () => {
    expect(flagged(scan6, '// ' + lintOff + '-next-line\nexport const a = 1;\n')).toBe(1);
  });

  it('F-2: a block comment with a type-suppression directive is flagged', () => {
    expect(flagged(scan6, '/* ' + tsIgnore + ' reason */\nexport const a = 1;\n')).toBe(1);
    expect(flagged(scan6, '/** ' + tsNocheck + ' */\nexport const a = 1;\n')).toBe(1);
    expect(flagged(scan6, '// ' + tsExpect + ': reason\nexport const a: number = "x";\n')).toBe(1);
  });

  it('F-3: a trailing comment after code on the same line is flagged', () => {
    expect(flagged(scan6, 'export const a = 1; // ' + lintOff + '\n')).toBe(1);
  });

  it('F-4: a string literal that contains a token passes', () => {
    expect(flagged(scan6, "export const s = '" + lintOff + "';\n")).toBe(0);
    expect(flagged(scan6, 'export const s = "' + tsIgnore + '";\n')).toBe(0);
  });

  it('F-5: a multi-line template literal with a substitution that contains a token passes', () => {
    const text = 'export const t = `line one\n' + tsNocheck + ' ${1 + 1}\nline three ' + lintOff + '`;\n';
    expect(flagged(scan6, text)).toBe(0);
  });

  it('F-6: an explanatory comment that only names a token is flagged', () => {
    expect(flagged(scan6, '// never use ' + tsIgnore + ' here\nexport const a = 1;\n')).toBe(1);
  });

  it('flags a comment inside a block before its closing brace and one at the end of the file', () => {
    expect(flagged(scan6, 'export function f() {\n  return 1;\n  // ' + lintOff + '\n}\n')).toBe(1);
    expect(flagged(scan6, 'export const a = 1;\n// ' + lintOff + '\n')).toBe(1);
  });

  it('flags a comment inside an object literal, an argument list and after a template literal', () => {
    expect(flagged(scan6, 'export const o = {\n  a: 1,\n  // ' + tsIgnore + '\n};\n')).toBe(1);
    expect(flagged(scan6, 'export const v = f(\n  1, // ' + tsIgnore + '\n  2,\n);\n')).toBe(1);
    expect(flagged(scan6, 'export const t = `a${1}b`; // ' + tsIgnore + '\n')).toBe(1);
  });

  it('does not treat a regular expression with slashes as a comment', () => {
    expect(flagged(scan6, 'export const r = /a\\/\\/b/;\nexport const s = "' + lintOff + '";\n')).toBe(0);
  });

  it('counts a comment once even when two nodes can see it', () => {
    expect(flagged(scan6, 'export const a = 1; /* ' + tsIgnore + ' */ export const b = 2;\n')).toBe(1);
  });
});

describe('fixtures: SCAN-7', () => {
  it('flags an inline lint-configuration comment and a coverage-ignore comment', () => {
    for (const text of [
      '/* ' + 'eslint' + ' no-restricted-globals: off */\nexport const a = 1;\n',
      '/*' + 'eslint' + '-env node*/\nexport const a = 1;\n',
      '// ' + 'v8' + ' ignore next\nexport const a = 1;\n',
      '/* ' + 'istanbul' + ' ignore next */\nexport const a = 1;\n',
      '// ' + 'c8' + ' ignore start\nexport const a = 1;\n',
    ]) {
      expect(flagged(scan7, text), text).toBe(1);
    }
  });

  it('passes prose about lint and the same words inside a string', () => {
    for (const text of [
      '// the lint rule is described in prose\nexport const a = 1;\n',
      "export const s = '" + 'v8' + " ignore next';\n",
      'export const s = `' + 'eslint' + ' no-x: off`;\n',
      '// ignore the engine name v8 in this note\nexport const a = 1;\n',
    ]) {
      expect(flagged(scan7, text), text).toBe(0);
    }
  });
});

describe('fixtures: SCAN-8', () => {
  it('flags the exponent operators and locale members', () => {
    for (const text of [
      'export const a = 2 ** 32;',
      'let x = 1; x **= 2; export { x };',
      'export const c = (a: string, b: string) => a.localeCompare(b);',
      'export const s = (n: number) => n.toLocaleString();',
    ]) {
      expect(flagged(scan8, text), text).toBeGreaterThan(0);
    }
  });

  it('passes a plain product and a named constant', () => {
    for (const text of ['export const a = 4294967296;', 'export const b = (x: number) => x * 2;']) {
      expect(flagged(scan8, text), text).toBe(0);
    }
  });
});

describe('fixtures: SCAN-9 (ST-14)', () => {
  const twelve = PRODUCT_NAMES.map((n) => n + '.ts');

  it('passes the 12 names plus tests and .gitkeep', () => {
    expect(scan9([...twelve, 'rng.test.ts', 'barrel.test.ts', '.gitkeep'], true)).toEqual([]);
  });

  it('flags a script, a helper, a golden file, a bench file, a tsx test, a nested file', () => {
    for (const extra of ['helper.mjs', 'fixtures.ts', 'golden.ts', 'x.bench.ts', 'x.test.tsx', 'sub/a.ts', 'x.d.ts', 'a.json']) {
      const findings = scan9([...twelve, extra], true);
      expect(findings.map((f) => f.file)).toEqual([extra]);
    }
  });

  it('flags a missing product file when all are required', () => {
    expect(scan9(twelve.slice(1), true).map((f) => f.file)).toEqual(['constants.ts']);
    expect(scan9(['.gitkeep'], false)).toEqual([]);
  });
});

describe('real files: SCAN-12 to SCAN-14 (T-SCD-4)', () => {
  it('SCAN-12: exactly the three closed try sites, each calling only its listed member', () => {
    const files = productFiles();
    expect(files).toHaveLength(12);
    expect(show(allRules(files, scan12))).toEqual([]);
    expect(files.reduce((sum, f) => sum + countTry(f.text, f.relative), 0)).toBe(3);
  });

  it('SCAN-13: every one of the 17 throw statements is a constant-message InvariantError', () => {
    const files = productFiles();
    expect(show(allRules(files, scan13))).toEqual([]);
    expect(files.reduce((sum, f) => sum + countThrows(f.text, f.relative), 0)).toBe(17);
  });

  it('SCAN-14: no built-in newer than ES2015 reached through a property access', () => {
    const files = productFiles();
    expect(files).toHaveLength(12);
    expect(show(allRules(files, scan14))).toEqual([]);
  });
});

describe('fixtures: SCAN-12', () => {
  const inFile = (text: string, file: string): number => scan12(text, file).length;

  it('flags a fourth try, a try in a wrong function and a conversion call inside a listed try', () => {
    expect(inFile('export function other(): void { try { void 0; } catch { void 0; } }', 'errors.ts')).toBe(1);
    expect(inFile('export function isArrayLabel(v: object): boolean { try { return Array.isArray(v); } catch { return false; } }', 'rng.ts')).toBe(1);
    const converting =
      'function readOwn(raw: object, key: string): unknown { try { return Number.isFinite(Object.getOwnPropertyDescriptor(raw, key)); } catch { return undefined; } }';
    expect(inFile(converting, 'sim-input.ts')).toBe(1);
  });

  it('passes the three real shapes', () => {
    expect(inFile('function isArrayLabel(v: object): boolean { try { return Array.isArray(v); } catch { return false; } }', 'errors.ts')).toBe(0);
    expect(inFile('function isSimEvent(v: unknown): boolean { try { return check(v); } catch { return false; } }', 'sim-event.ts')).toBe(0);
    expect(inFile('function readOwn(r: object, k: string): unknown { try { return Object.getOwnPropertyDescriptor(r, k); } catch { return undefined; } }', 'sim-input.ts')).toBe(0);
  });
});

describe('fixtures: SCAN-13', () => {
  const found = (text: string, file = 'fixture.ts'): number => scan13(text, file).length;

  it('flags a plain Error, a rethrown value, a concatenated variable and a substitution', () => {
    expect(found("export function a(): never { throw new Error('x'); }")).toBe(1);
    expect(found('export function b(v: unknown): never { throw v; }')).toBe(1);
    expect(found("export function c(v: string): never { throw new InvariantError('x' + v); }")).toBe(1);
    expect(found('export function d(v: string): never { throw new InvariantError(`x ${v}`); }')).toBe(1);
    expect(found('export function e(): never { throw new InvariantError(); }')).toBe(1);
  });

  it('passes literals, a no-substitution template, typeLabel chains and the invariant exception', () => {
    expect(found("export function a(): never { throw new InvariantError('x'); }")).toBe(0);
    expect(found('export function b(): never { throw new InvariantError(`x`); }')).toBe(0);
    expect(found("export function c(v: unknown): never { throw new InvariantError('x: ' + typeLabel(v) + ' and ' + typeLabel(v)); }")).toBe(0);
    expect(found('export function invariant(m: string): never { throw new InvariantError(boundedMessage(m)); }')).toBe(0);
    expect(found('export function other(m: string): never { throw new InvariantError(boundedMessage(m)); }')).toBe(1);
  });
});

describe('fixtures: SCAN-14', () => {
  const found = (text: string): number => scan14(text, 'fixture.ts').length;

  it('flags newer instance methods and structuredClone', () => {
    expect(found('export const a = [1].at(-1);')).toBe(1);
    expect(found("export const b = 'x'.replaceAll('x', 'y');")).toBe(1);
    expect(found('export const c = structuredClone({});')).toBe(1);
    expect(found('export const d = [[1]].flat();')).toBe(1);
  });

  it('passes slice, includes, Object.freeze and a property that merely has a similar name', () => {
    expect(found('export const a = [1].slice(0);')).toBe(0);
    expect(found('export const b = [1].includes(1);')).toBe(0);
    expect(found('export const c = Object.freeze({});')).toBe(0);
    expect(found('export const d = { structuredCloneCount: 1 }.structuredCloneCount;')).toBe(0);
  });
});
