/// <reference types="node" />
// Build-time boundary scan for session-config (SDD-SC-13, SEC-SC-03/04/05/07/08/14).
//
// The lint rules of contract-lint-and-verify ban only five globals and three properties, and a
// source comment can switch them off. This test closes the gap for the 12 non-test files of the
// settings, match-setup and quality-profile directories. It parses each file with the TypeScript
// compiler API, walks the syntax tree (so a banned word inside a string or a comment is not a
// finding), and applies 13 rules. Every rule has a failing and a passing sample, so a rule that
// stops matching fails here. A scan that evaluates zero files fails.
//
// STATUS: written without a TypeScript install (registry HTTP 403), so this file has never run.
// If the typescript API calls need a change at the first real install, the fall-back is the same
// test as a scripts/ .mjs file (O-NFR-3).

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC_DIR = fileURLToPath(new URL('..', import.meta.url));

const INVENTORY: readonly { readonly dir: string; readonly files: readonly string[] }[] = [
  {
    dir: 'settings',
    files: [
      'index.ts',
      'settings-errors.ts',
      'settings-normalize.ts',
      'settings-schema.ts',
      'settings-service.ts',
      'settings-store.dom.ts',
      'settings-store.ts',
    ],
  },
  { dir: 'match-setup', files: ['index.ts', 'session-config.ts'] },
  { dir: 'quality-profile', files: ['frame-telemetry.ts', 'index.ts', 'quality-profiles.ts'] },
];

const RULES = [
  'BS-01',
  'BS-02',
  'BS-03',
  'BS-04',
  'BS-05',
  'BS-06',
  'BS-07',
  'BS-08',
  'BS-09',
  'BS-10',
  'BS-11',
  'BS-12',
  'BS-13',
] as const;
type RuleId = (typeof RULES)[number];

interface Finding {
  readonly file: string;
  readonly rule: RuleId;
  readonly line: number;
}

interface SourceInfo {
  readonly dir: string;
  readonly name: string;
}

type AddFinding = (rule: RuleId, node: ts.Node) => void;

// BS-01: identifiers that reach the outside world, real time or dynamic code.
const BANNED_IDENTIFIERS: ReadonlySet<string> = new Set([
  'window',
  'document',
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
  'BroadcastChannel',
  'postMessage',
  'console',
  'eval',
  'Function',
  'setTimeout',
  'setInterval',
  'requestAnimationFrame',
  'queueMicrotask',
  'Date',
  'performance',
  'crypto',
  'globalThis',
  'structuredClone',
  'require',
  'Reflect',
  'Proxy',
]);

// BS-02: a built-in namespace may be used only through these members.
const ALLOWED_MEMBERS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['Math', new Set(['abs', 'ceil', 'floor', 'max', 'min', 'trunc'])],
  ['Object', new Set(['freeze', 'getOwnPropertyDescriptor', 'getPrototypeOf', 'hasOwn', 'prototype'])],
  ['Number', new Set(['isFinite', 'isInteger', 'isSafeInteger', 'MAX_SAFE_INTEGER'])],
  ['JSON', new Set(['parse', 'stringify'])],
  ['Array', new Set(['isArray'])],
]);

const HTML_SINKS: ReadonlySet<string> = new Set(['innerHTML', 'outerHTML', 'insertAdjacentHTML']);
const STORAGE_EXTRAS: ReadonlySet<string> = new Set([
  'clear',
  'removeItem',
  'key',
  'length',
  'addEventListener',
]);
const COMMENT_DIRECTIVES: readonly string[] = [
  '@ts-ignore',
  '@ts-expect-error',
  '@ts-nocheck',
  'eslint-disable',
];
const COPIED_HELPERS: readonly string[] = ['isPlainObject', 'readOwnData'];

function isNamePosition(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node;
  if (ts.isQualifiedName(parent)) return parent.right === node;
  if (
    ts.isPropertyAssignment(parent) ||
    ts.isPropertySignature(parent) ||
    ts.isMethodSignature(parent) ||
    ts.isMethodDeclaration(parent) ||
    ts.isPropertyDeclaration(parent) ||
    ts.isGetAccessorDeclaration(parent) ||
    ts.isSetAccessorDeclaration(parent) ||
    ts.isEnumMember(parent)
  ) {
    return parent.name === node;
  }
  if (ts.isBindingElement(parent)) return parent.propertyName === node;
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return parent.propertyName === node;
  return false;
}

function isConstAssertion(node: ts.AsExpression): boolean {
  const type = node.type;
  return ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) && type.typeName.text === 'const';
}

function isObjectFreeze(expression: ts.Expression): boolean {
  return (
    ts.isPropertyAccessExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === 'Object' &&
    expression.name.text === 'freeze'
  );
}

/** The node itself, or the outermost parentheses or `as const` wrapper around it. */
function outermost(node: ts.Node): ts.Node {
  let current: ts.Node = node;
  for (;;) {
    const parent: ts.Node | undefined = current.parent;
    if (parent === undefined) return current;
    const wrapper =
      ts.isParenthesizedExpression(parent) || (ts.isAsExpression(parent) && isConstAssertion(parent));
    if (!wrapper) return current;
    current = parent;
  }
}

function isFreezeArgument(node: ts.Node): boolean {
  const top = outermost(node);
  const parent = top.parent;
  if (parent === undefined || !ts.isCallExpression(parent) || !isObjectFreeze(parent.expression)) {
    return false;
  }
  return parent.arguments.some((argument) => argument === top);
}

/** True when `node` sits inside the try block of a try statement in its own function. */
function insideOwnTry(node: ts.Node): boolean {
  let child: ts.Node = node;
  let current: ts.Node | undefined = node.parent;
  while (current !== undefined) {
    if (ts.isFunctionLike(current)) return false;
    if (ts.isTryStatement(current) && current.tryBlock === child) return true;
    child = current;
    current = current.parent;
  }
  return false;
}

function isAllowedSpecifier(specifier: string, info: SourceInfo): boolean {
  if (/^\.\/[a-z0-9-]+$/.test(specifier)) return true;
  if (info.name.endsWith('.dom.ts') && /^\.\/[a-z0-9-]+\.dom$/.test(specifier)) return true;
  return info.dir === 'quality-profile' && specifier === '../settings/index';
}

// BS-07: only these statements may appear at the top level of a file.
function checkTopLevel(sf: ts.SourceFile, add: AddFinding): void {
  const checkInitializer = (node: ts.Node): void => {
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return; // runs later, not at import
    if (ts.isNewExpression(node)) add('BS-07', node);
    const isLiteral = ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node);
    if (isLiteral && !isFreezeArgument(node)) add('BS-07', node);
    ts.forEachChild(node, checkInitializer);
  };
  for (const statement of sf.statements) {
    const allowed =
      ts.isImportDeclaration(statement) ||
      ts.isExportDeclaration(statement) ||
      ts.isFunctionDeclaration(statement) ||
      ts.isClassDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement);
    if (allowed) continue;
    if (ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.Const) !== 0) {
      for (const declaration of statement.declarationList.declarations) {
        if (declaration.initializer !== undefined) checkInitializer(declaration.initializer);
      }
      continue;
    }
    add('BS-07', statement);
  }
}

// BS-08: the one rule that reads comment text. Comment ranges come from the syntax tree.
function checkComments(sf: ts.SourceFile, text: string, info: SourceInfo, out: Finding[]): void {
  const seen = new Set<number>();
  const note = (ranges: readonly ts.CommentRange[] | undefined): void => {
    for (const range of ranges ?? []) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      const body = text.slice(range.pos, range.end);
      if (COMMENT_DIRECTIVES.some((directive) => body.includes(directive))) {
        const line = sf.getLineAndCharacterOfPosition(range.pos).line + 1;
        out.push({ file: info.name, rule: 'BS-08', line });
      }
    }
  };
  const walk = (node: ts.Node): void => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    note(ts.getLeadingCommentRanges(text, node.getFullStart()));
    note(ts.getTrailingCommentRanges(text, node.getEnd()));
    for (const child of node.getChildren(sf)) walk(child);
  };
  walk(sf);
}

function checkIdentifier(node: ts.Identifier, info: SourceInfo, add: AddFinding): void {
  if (node.text === '__proto__' || node.text === 'hasOwnProperty') add('BS-04', node);
  if (isNamePosition(node)) return;
  const parent = node.parent;
  if (BANNED_IDENTIFIERS.has(node.text)) {
    const isLocalStorageReceiver =
      node.text === 'window' &&
      info.name === 'settings-store.dom.ts' &&
      ts.isPropertyAccessExpression(parent) &&
      parent.expression === node &&
      parent.name.text === 'localStorage';
    if (!isLocalStorageReceiver) add('BS-01', node);
  }
  const members = ALLOWED_MEMBERS.get(node.text);
  if (members !== undefined) {
    const throughMember =
      ts.isPropertyAccessExpression(parent) && parent.expression === node && members.has(parent.name.text);
    const directNumberCall =
      node.text === 'Number' && ts.isCallExpression(parent) && parent.expression === node;
    if (!throughMember && !directNumberCall) add('BS-02', node);
  }
}

function checkNode(node: ts.Node, info: SourceInfo, add: AddFinding): void {
  if (ts.isIdentifier(node)) checkIdentifier(node, info, add);

  // BS-03
  if (ts.isForInStatement(node) || ts.isSpreadAssignment(node)) add('BS-03', node);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InKeyword) {
    add('BS-03', node);
  }

  // BS-04
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    const value = node.text;
    if (value === '__proto__' || value === 'hasOwnProperty' || value === 'constructor') {
      add('BS-04', node);
    }
  }
  if (ts.isPropertyAccessExpression(node) && node.name.text === 'constructor') add('BS-04', node);

  // BS-05
  if (node.kind === ts.SyntaxKind.AnyKeyword) add('BS-05', node);
  if (ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node)) add('BS-05', node);
  if (ts.isAsExpression(node) && !isConstAssertion(node)) {
    const sf = node.getSourceFile();
    const allowed = info.name === 'session-config.ts' && node.getText(sf) === 'DEFAULT_MAP_ID as I';
    if (!allowed) add('BS-05', node);
  }

  // BS-06
  if (ts.isPropertyAccessExpression(node) && HTML_SINKS.has(node.name.text)) add('BS-06', node);
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (callee.kind === ts.SyntaxKind.ImportKeyword) add('BS-06', node);
    if (ts.isIdentifier(callee) && (callee.text === 'Function' || callee.text === 'eval')) {
      add('BS-06', node);
    }
  }

  // BS-09
  if (ts.isImportEqualsDeclaration(node)) add('BS-09', node);
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    const specifier = node.moduleSpecifier;
    if (specifier !== undefined) {
      if (!ts.isStringLiteral(specifier) || !isAllowedSpecifier(specifier.text, info)) {
        add('BS-09', node);
      }
    }
  }

  // BS-10
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === 'JSON' &&
    node.expression.name.text === 'parse' &&
    !insideOwnTry(node)
  ) {
    add('BS-10', node);
  }

  // BS-11 and BS-12
  const isStoreFile = info.name === 'settings-store.ts' || info.name === 'settings-store.dom.ts';
  if (isStoreFile) {
    if (ts.isPropertyAccessExpression(node) && STORAGE_EXTRAS.has(node.name.text)) add('BS-11', node);
    if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression)) {
      if (STORAGE_EXTRAS.has(node.argumentExpression.text)) add('BS-11', node);
    }
    if (
      (ts.isPropertySignature(node) || ts.isMethodSignature(node)) &&
      ts.isIdentifier(node.name) &&
      STORAGE_EXTRAS.has(node.name.text)
    ) {
      add('BS-11', node);
    }
  }
  if (info.name === 'settings-store.dom.ts') {
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'localStorage' && !insideOwnTry(node)) {
      add('BS-12', node);
    }
  }
}

/** Rules BS-01 to BS-12 for one file. BS-13 compares copies across files (compareCopies). */
function scanSource(info: SourceInfo, text: string): Finding[] {
  const sf = ts.createSourceFile(info.name, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const findings: Finding[] = [];
  const add: AddFinding = (rule, node) => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
    findings.push({ file: info.name, rule, line });
  };
  checkTopLevel(sf, add);
  const visit = (node: ts.Node): void => {
    checkNode(node, info, add);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  checkComments(sf, text, info, findings);
  return findings;
}

/** The whitespace-normalised text of a top-level function declaration, or null. */
function helperText(text: string, name: string): string | null {
  const sf = ts.createSourceFile('copy.ts', text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  for (const statement of sf.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) {
      return statement.getText(sf).replace(/\s+/g, ' ');
    }
  }
  return null;
}

/** BS-13: every private copy of a shared helper must be text-identical. */
function compareCopies(files: ReadonlyMap<string, string>): Finding[] {
  const findings: Finding[] = [];
  for (const helper of COPIED_HELPERS) {
    const copies: { readonly file: string; readonly text: string }[] = [];
    for (const [file, text] of files) {
      const copy = helperText(text, helper);
      if (copy !== null) copies.push({ file, text: copy });
    }
    const first = copies[0];
    if (first === undefined) continue;
    for (const other of copies) {
      if (other.text !== first.text) findings.push({ file: other.file, rule: 'BS-13', line: 1 });
    }
  }
  return findings;
}

function syntaxErrors(name: string, text: string): number {
  const result = ts.transpileModule(text, {
    fileName: name,
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  });
  return (result.diagnostics ?? []).length;
}

function listSourceFiles(dir: string): string[] {
  return readdirSync(join(SRC_DIR, dir), { withFileTypes: true })
    .filter((entry) => entry.isFile() && !/\.test\.tsx?$/.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

function inventoryProblems(actual: readonly string[], expected: readonly string[]): string[] {
  const missing = expected.filter((name) => !actual.includes(name)).map((name) => `missing:${name}`);
  const extra = actual.filter((name) => !expected.includes(name)).map((name) => `extra:${name}`);
  return [...missing, ...extra];
}

const label = (findings: readonly Finding[]): string[] =>
  findings.map((f) => `${f.file}:${f.rule}:${f.line}`);
const rulesOf = (findings: readonly Finding[]): RuleId[] => findings.map((f) => f.rule);

// Import lines are built from parts so this file holds no literal import statement that the
// repository's own import-graph check would read as a real edge.
const importOf = (specifier: string, names = 'a'): string =>
  `import { ${names} } from ${JSON.stringify(specifier)};\n`;
const reExportOf = (specifier: string): string =>
  `export { a } from ${JSON.stringify(specifier)};\n`;

const CORE: SourceInfo = { dir: 'settings', name: 'sample.ts' };
const STORE: SourceInfo = { dir: 'settings', name: 'settings-store.ts' };
const SHIM: SourceInfo = { dir: 'settings', name: 'settings-store.dom.ts' };
const MATCH: SourceInfo = { dir: 'match-setup', name: 'session-config.ts' };
const QUALITY: SourceInfo = { dir: 'quality-profile', name: 'sample.ts' };

type Sample =
  | { readonly kind: 'source'; readonly info: SourceInfo; readonly text: string }
  | { readonly kind: 'copies'; readonly files: ReadonlyMap<string, string> };

const source = (info: SourceInfo, text: string): Sample => ({ kind: 'source', info, text });

const SAMPLES: Readonly<Record<RuleId, { readonly fail: readonly Sample[]; readonly pass: readonly Sample[] }>> = {
  'BS-01': {
    fail: [
      source(CORE, 'export function f(): void { console.log(1); }\n'),
      source(CORE, 'export const t = (): number => Date.now();\n'),
      source(CORE, 'export function g(window: number): number { return window; }\n'),
      source(SHIM, 'export function f(): unknown { return document; }\n'),
    ],
    pass: [
      source(CORE, "export const note = 'console and Date appear only in this string';\n"),
      source(CORE, '// window, fetch and console in a comment\nexport const a = 1;\n'),
      source(CORE, 'export const o = Object.freeze({ console: 1, Date: 2 } as const);\n'),
      source(SHIM, 'export function f(): unknown { return window.localStorage; }\n'),
    ],
  },
  'BS-02': {
    fail: [
      source(CORE, 'export const x = (): number => Math.random();\n'),
      source(CORE, "export const y = (): number => Math['floor'](1.5);\n"),
      source(CORE, 'export const z = (): unknown => { const { random } = Math; return random; };\n'),
      source(CORE, 'export const k = (o: object): string[] => Object.keys(o);\n'),
      source(CORE, 'export const n = (v: number): number => Number.parseFloat(String(v));\n'),
    ],
    pass: [
      source(CORE, 'export const f = (): number => Math.floor(Number(2.5)) + Math.min(1, 2);\n'),
      source(CORE, 'export const g = (v: unknown): boolean => Array.isArray(v) || Number.isFinite(v);\n'),
      source(CORE, 'export const h = (s: string): unknown => JSON.parse(JSON.stringify(s));\n'),
    ],
  },
  'BS-03': {
    fail: [
      source(CORE, 'export function f(o: object): void { for (const k in o) { void k; } }\n'),
      source(CORE, "export function g(o: object): boolean { return 'a' in o; }\n"),
      source(CORE, 'export function h(a: object): object { return { ...a }; }\n'),
    ],
    pass: [
      source(
        CORE,
        'export function f(o: readonly number[]): number { let n = 0; for (const v of o) { n += v; } return [...o].length + n; }\n',
      ),
    ],
  },
  'BS-04': {
    fail: [
      source(CORE, "export const k = '__proto__';\n"),
      source(CORE, 'export function f(o: object): unknown { return o.constructor; }\n'),
      source(CORE, 'export function g(o: { hasOwnProperty(k: string): boolean }): boolean { return o.hasOwnProperty(`a`); }\n'),
      source(CORE, "export const c = 'constructor';\n"),
    ],
    pass: [
      source(CORE, "export const k = 'prototype';\n"),
      source(CORE, 'export class A { constructor(readonly a: number) {} }\n'),
    ],
  },
  'BS-05': {
    fail: [
      source(CORE, 'export function f(x: unknown): number { return x as number; }\n'),
      source(CORE, 'export function g(x: number | null): number { return x!; }\n'),
      source(CORE, 'export function h(x: any): void { void x; }\n'),
      source(CORE, 'export function i(x: unknown): number { return <number>x; }\n'),
      source(CORE, 'export function j<I extends string>(): I { return DEFAULT_MAP_ID as I; }\n'),
    ],
    pass: [
      source(CORE, "export const t = Object.freeze(['a'] as const);\n"),
      source(MATCH, 'export function j<I extends string>(): I { return DEFAULT_MAP_ID as I; }\n'),
      // T-SDD-SC-06 (AM-SDD-SC-6): a type predicate is allowed, the cast above is not.
      source(
        MATCH,
        "export function p<I extends string>(v: unknown): v is I { return typeof v === 'string'; }\n",
      ),
    ],
  },
  'BS-06': {
    fail: [
      source(CORE, 'export const el = (n: { innerHTML: string }): string => n.innerHTML;\n'),
      source(CORE, "export const load = (): unknown => import('./other');\n"),
      source(CORE, "export const run = (): unknown => Function('return 1')();\n"),
      source(CORE, "export const ev = (): unknown => eval('1');\n"),
    ],
    pass: [source(CORE, 'export const m = (n: { textContent: string }): string => n.textContent;\n')],
  },
  'BS-07': {
    fail: [
      source(CORE, 'let counter = 0;\nexport const x = 1;\n'),
      source(CORE, 'export function f(): void {}\nf();\n'),
      source(CORE, 'export const t = { a: 1 };\n'),
      source(CORE, 'export const s = new Set<number>();\n'),
      source(CORE, 'export const u = Object.freeze({ inner: { a: 1 } } as const);\n'),
      source(CORE, 'export enum E { A }\n'),
    ],
    pass: [
      source(
        CORE,
        [
          'export const t = Object.freeze({ a: Object.freeze([1] as const) } as const);',
          'export const f = (): number[] => [1, 2];',
          'export function g(): { a: number } { return { a: 1 }; }',
          'export class C { readonly list: number[] = []; }',
          'export interface I { readonly a: number }',
          'export type T = number;',
          '',
        ].join('\n'),
      ),
    ],
  },
  'BS-08': {
    fail: [
      source(CORE, '// @ts-ignore\nexport const a = 1;\n'),
      source(CORE, '/* eslint-disable */\nexport const b = 2;\n'),
      source(CORE, 'export const c = 3; // @ts-expect-error\n'),
      source(CORE, '/** @ts-nocheck */\nexport const d = 4;\n'),
      source(CORE, 'export function f(): void {\n  // eslint-disable-next-line\n}\n'),
    ],
    pass: [
      source(CORE, "export const note = '@ts-ignore and eslint-disable inside a string';\n"),
      source(CORE, '// an ordinary comment\nexport const a = 1; // another\n'),
    ],
  },
  'BS-09': {
    fail: [
      source(CORE, importOf('node:fs')),
      source(CORE, importOf('../maps')),
      source(CORE, importOf('./settings-store.dom')),
      source(CORE, reExportOf('three')),
      source(CORE, importOf('./nested/file')),
      source(QUALITY, importOf('../maps')),
      source(MATCH, importOf('../settings/index')),
    ],
    pass: [
      source(CORE, importOf('./settings-schema')),
      source(CORE, 'export const a = 1;\nexport { a as b };\n'),
      source(QUALITY, importOf('../settings/index')),
      source(SHIM, importOf('./settings-store')),
      source(SHIM, importOf('./settings-store.dom')),
    ],
  },
  'BS-10': {
    fail: [
      source(CORE, 'export function f(s: string): unknown { return JSON.parse(s); }\n'),
      source(
        CORE,
        'export function g(s: string): unknown { try { return 1; } catch { return JSON.parse(s); } }\n',
      ),
      source(
        CORE,
        'export function h(s: string): unknown { try { return () => JSON.parse(s); } catch { return null; } }\n',
      ),
    ],
    pass: [
      source(
        CORE,
        'export function f(s: string): unknown { try { return JSON.parse(s); } catch { return null; } }\n',
      ),
    ],
  },
  'BS-11': {
    fail: [
      source(STORE, 'export function f(s: { clear(): void }): void { s.clear(); }\n'),
      source(STORE, "export function g(s: object): unknown { return s['removeItem']; }\n"),
      source(SHIM, 'export function h(s: { length: number }): number { return s.length; }\n'),
    ],
    pass: [
      source(
        STORE,
        "export function f(s: { getItem(n: string): string | null }): string | null { return s.getItem('a'); }\n",
      ),
      source(CORE, 'export function g(s: { clear(): void }): void { s.clear(); }\n'),
    ],
  },
  'BS-12': {
    fail: [source(SHIM, 'export function f(): unknown { return window.localStorage; }\n')],
    pass: [
      source(
        SHIM,
        'export function f(): unknown { try { return window.localStorage; } catch { return null; } }\n',
      ),
    ],
  },
  'BS-13': {
    fail: [
      {
        kind: 'copies',
        files: new Map([
          ['a.ts', 'function isPlainObject(v: unknown): boolean { return v === null; }\n'],
          ['b.ts', 'function isPlainObject(v: unknown): boolean { return v !== null; }\n'],
        ]),
      },
    ],
    pass: [
      {
        kind: 'copies',
        files: new Map([
          ['a.ts', 'function isPlainObject(v: unknown): boolean {\n  return v === null;\n}\n'],
          ['b.ts', 'function isPlainObject(v: unknown): boolean { return v === null; }\n'],
          ['c.ts', 'export const unrelated = 1;\n'],
        ]),
      },
    ],
  },
};

const run = (sample: Sample): Finding[] =>
  sample.kind === 'source' ? scanSource(sample.info, sample.text) : compareCopies(sample.files);

describe('boundary scan rules (T-ND-10)', () => {
  it('T-ND-10 defines 13 rules and a sample table for exactly those rules', () => {
    expect(RULES).toHaveLength(13);
    expect(Object.keys(SAMPLES).sort()).toEqual([...RULES].sort());
  });

  it('T-ND-10 flags every failing sample and passes every passing sample, for every rule', () => {
    const exercised = new Set<RuleId>();
    for (const rule of RULES) {
      const { fail, pass } = SAMPLES[rule];
      expect(fail.length, `${rule} has failing samples`).toBeGreaterThan(0);
      expect(pass.length, `${rule} has passing samples`).toBeGreaterThan(0);
      for (const [index, sample] of fail.entries()) {
        expect(rulesOf(run(sample)), `${rule} failing sample ${index}`).toContain(rule);
      }
      for (const [index, sample] of pass.entries()) {
        expect(rulesOf(run(sample)), `${rule} passing sample ${index}`).not.toContain(rule);
      }
      exercised.add(rule);
    }
    expect(exercised.size).toBe(RULES.length);
  });

  it('T-ND-10 reports a line number and never any source text', () => {
    const findings = scanSource(CORE, 'export const ok = 1;\nexport const k = { a: 1 };\n');
    expect(findings).toEqual([{ file: 'sample.ts', rule: 'BS-07', line: 2 }]);
  });

  it('T-ND-10 a parse error is counted, clean source is not', () => {
    expect(syntaxErrors('bad.ts', 'export const = ;')).toBeGreaterThan(0);
    expect(syntaxErrors('good.ts', 'export const a = 1;\n')).toBe(0);
  });
});

describe('the three directories (T-ND-11, T-ND-12)', () => {
  it('T-ND-11 lists exactly the 12 expected non-test files', () => {
    const total = INVENTORY.reduce((sum, entry) => sum + entry.files.length, 0);
    expect(total).toBe(12);
    for (const { dir, files } of INVENTORY) {
      expect(inventoryProblems(listSourceFiles(dir), files), dir).toEqual([]);
    }
  });

  it('T-ND-11 a missing, extra or helper file is a problem', () => {
    const expected = ['index.ts', 'a.ts'];
    expect(inventoryProblems(['index.ts', 'a.ts'], expected)).toEqual([]);
    expect(inventoryProblems(['index.ts'], expected)).toEqual(['missing:a.ts']);
    expect(inventoryProblems(['index.ts', 'a.ts', 'fixtures.ts'], expected)).toEqual(['extra:fixtures.ts']);
  });

  it('T-ND-11 scans all 12 files and finds nothing', () => {
    let evaluated = 0;
    const all: Finding[] = [];
    for (const { dir, files } of INVENTORY) {
      for (const name of files) {
        const text = readFileSync(join(SRC_DIR, dir, name), 'utf8');
        expect(syntaxErrors(name, text), `${dir}/${name} parses`).toBe(0);
        all.push(...scanSource({ dir, name }, text));
        evaluated += 1;
      }
    }
    expect(evaluated, 'a scan of zero files is not a pass').toBe(12);
    expect(label(all)).toEqual([]);
  });

  it('T-ND-12 keeps the private copies of the shared helpers text-identical', () => {
    const files = new Map<string, string>();
    for (const [dir, name] of [
      ['settings', 'settings-normalize.ts'],
      ['match-setup', 'session-config.ts'],
      ['quality-profile', 'frame-telemetry.ts'],
    ] as const) {
      files.set(`${dir}/${name}`, readFileSync(join(SRC_DIR, dir, name), 'utf8'));
    }
    expect(label(compareCopies(files))).toEqual([]);
    const withHelper = (helper: string): number =>
      [...files.values()].filter((text) => helperText(text, helper) !== null).length;
    expect(withHelper('isPlainObject')).toBe(2);
    expect(withHelper('readOwnData')).toBe(3);
  });
});
