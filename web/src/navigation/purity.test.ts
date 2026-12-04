// Build-time scans of the navigation sources (SCAN-WN-1 to SCAN-WN-11; requirements SEC-WN-01, 06, 07, 11, 13, 14).
//
// Lint covers only five globals and three properties and a source comment can switch it off, so
// this file parses the sources with the TypeScript compiler API and checks syntax, not text. The
// scan code is one marked block, identical in the two directories of the unit, and a test of
// navigation compares the two copies. There is deliberately no shared helper module: a non-test
// file in this directory would count as product code (rule core-dirs-no-non-test-helper-files).
//
// Fixtures that hold import text, directive tokens or forbidden words are assembled from fragments
// at run time, so this file stays clean under its own scans and under the repository scans.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT_DIR = 'web/src/navigation';
const UNIT_LABEL = 'navigation';
const MIN_MESSAGES = 34;

const PRODUCT_NAMES: readonly string[] = [
  'nav-config',
  'walk-trace',
  'graph',
  'pathfind',
  'flank-enum',
  'flank',
  'hidden',
  'index',
];

// Specifiers allowed besides the files of the unit: the index files of lower units, by relative path.
const ALLOWED_EXTERNAL: readonly string[] = [['.', '.', '/sim-core/index'].join(''), ['.', '.', '/world-collision/index'].join('')];

// >>> scan kit begin
// Scan kit. The text between the markers is identical in world-collision/purity.test.ts and
// navigation/purity.test.ts, and a test of navigation compares the two copies. It parses the
// sources with the TypeScript compiler API and checks syntax, never raw text. Comments are read
// from trivia. Every rule is a pure function of (text, file name): the same function runs on the
// real files and on in-memory fixtures, and every rule has a fixture that must be flagged and one
// that must pass. The real scans assert how many files they evaluated, so a scan of zero files
// fails. The scans guard against accidents by trusted contributors, not against a determined one.

interface Finding {
  readonly rule: string;
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

interface SourceFile {
  readonly relative: string;
  readonly text: string;
}

// Words are assembled from fragments so that this file stays clean under its own scans and under
// the repository term and secret scans.
const j = (...parts: string[]): string => parts.join('');

const FORBIDDEN_IDENTIFIERS: ReadonlySet<string> = new Set([
  j('win', 'dow'), j('docu', 'ment'), j('se', 'lf'), j('global', 'This'), j('glo', 'bal'),
  j('navi', 'gator'), j('local', 'Storage'), j('session', 'Storage'), j('indexed', 'DB'),
  j('fet', 'ch'), j('XMLHttp', 'Request'), j('Web', 'Socket'), j('Event', 'Source'), j('Wor', 'ker'),
  j('Shared', 'Worker'), j('import', 'Scripts'), j('post', 'Message'), j('Broadcast', 'Channel'),
  j('con', 'sole'), j('pro', 'cess'), j('requ', 'ire'), j('Buf', 'fer'), j('ev', 'al'),
  j('Func', 'tion'), j('set', 'Timeout'), j('set', 'Interval'), j('set', 'Immediate'),
  j('queue', 'Microtask'), j('request', 'AnimationFrame'), j('cancel', 'AnimationFrame'),
  j('request', 'IdleCallback'), j('Da', 'te'), j('perfor', 'mance'), j('cry', 'pto'),
  j('Audio', 'Context'), j('JS', 'ON'), j('Pro', 'xy'), j('Refl', 'ect'), j('In', 'tl'),
  j('Weak', 'Ref'), j('Finalization', 'Registry'), j('SharedArray', 'Buffer'), j('Atom', 'ics'),
  j('Ma', 'p'), j('Se', 't'), j('Weak', 'Map'), j('Weak', 'Set'), j('Sym', 'bol'),
]);

const MEMBER_ALLOWLIST: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['Math', new Set(['abs', 'ceil', 'floor', 'min', 'max', 'sqrt'])],
  ['Number', new Set(['isFinite', 'isInteger', 'isNaN', 'MAX_VALUE', 'EPSILON'])],
  ['Object', new Set(['freeze', 'getOwnPropertyDescriptor'])],
  ['Array', new Set(['isArray'])],
]);

// The directive tokens and the inline-config and coverage-ignore comments, from fragments.
const DIRECTIVE_TOKENS: readonly string[] = [
  j('eslint', '-disable'),
  j('@ts', '-ignore'),
  j('@ts', '-nocheck'),
  j('@ts', '-expect-error'),
];
const INLINE_CONFIG_COMMENT = new RegExp('^(?:\\/\\/+|\\/\\*+)[\\s*]*' + 'eslint' + '(?:[\\s-]|$)');
const COVERAGE_IGNORE_COMMENT = new RegExp('\\b(?:' + 'v8|c8|istan' + 'bul)\\s+ignore\\b');
const SKIP_MEMBERS: ReadonlySet<string> = new Set([j('sk', 'ip'), j('to', 'do'), j('on', 'ly')]);
const SKIP_ROOTS: ReadonlySet<string> = new Set(['it', 'test', 'describe']);
const SKIP_FUNCTIONS: ReadonlySet<string> = new Set([j('x', 'it'), j('f', 'it'), j('x', 'describe')]);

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

// The product name of a unit-local specifier ('./name', a trailing .js or .ts tolerated), or null.
function unitName(spec: string): string | null {
  const match = /^\.\/([a-z0-9-]+?)(?:\.js|\.ts)?$/.exec(spec);
  const name = match === null ? undefined : match[1];
  return name !== undefined && PRODUCT_NAMES.includes(name) ? name : null;
}

// SCAN-WN-1: closed import surface.
function scan1(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    const spec = specifierOf(n);
    if (spec !== null) {
      if (unitName(spec) === null && !ALLOWED_EXTERNAL.includes(spec)) {
        out.push({ rule: 'SCAN-WN-1', file, line: lineOf(sf, n), detail: 'specifier ' + spec });
      }
    } else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      out.push({ rule: 'SCAN-WN-1', file, line: lineOf(sf, n), detail: 'dynamic import' });
    } else if (ts.isMetaProperty(n)) {
      out.push({ rule: 'SCAN-WN-1', file, line: lineOf(sf, n), detail: 'import.meta' });
    }
  });
  return out;
}

// SCAN-WN-2: no cycle among the files. Returns the cycle as a list of names, or null.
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

// True when the identifier sits in a position that names a member and does not refer to a binding.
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

// SCAN-WN-3: no forbidden identifier outside a name position. A shorthand property is a reference.
function scan3(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isIdentifier(n) && FORBIDDEN_IDENTIFIERS.has(n.text) && !isNamePosition(n)) {
      out.push({ rule: 'SCAN-WN-3', file, line: lineOf(sf, n), detail: 'identifier ' + n.text });
    }
  });
  return out;
}

// SCAN-WN-4: Math, Number, Object and Array only through dot access to an allowed member.
function scan4(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isIdentifier(n) || !MEMBER_ALLOWLIST.has(n.text) || isNamePosition(n)) return;
    const p = n.parent;
    const allowed = MEMBER_ALLOWLIST.get(n.text);
    const ok =
      ts.isPropertyAccessExpression(p) && p.expression === n && allowed !== undefined && allowed.has(p.name.text);
    if (!ok) out.push({ rule: 'SCAN-WN-4', file, line: lineOf(sf, n), detail: 'use of ' + n.text });
  });
  return out;
}

// A top-level initialiser that is a literal, a frozen literal, or a function.
function isLiteralInit(e: ts.Expression): boolean {
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isNumericLiteral(e)) return true;
  if (
    e.kind === ts.SyntaxKind.TrueKeyword ||
    e.kind === ts.SyntaxKind.FalseKeyword ||
    e.kind === ts.SyntaxKind.NullKeyword
  ) {
    return true;
  }
  if (ts.isPrefixUnaryExpression(e)) return e.operator === ts.SyntaxKind.MinusToken && isLiteralInit(e.operand);
  if (ts.isArrayLiteralExpression(e)) return e.elements.every((x) => isLiteralInit(x));
  if (ts.isObjectLiteralExpression(e)) {
    return e.properties.every((p) => ts.isPropertyAssignment(p) && isLiteralInit(p.initializer));
  }
  if (ts.isAsExpression(e) || ts.isParenthesizedExpression(e)) return isLiteralInit(e.expression);
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return true;
  if (ts.isCallExpression(e)) {
    const callee = e.expression;
    const first = e.arguments[0];
    return (
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      callee.expression.text === 'Object' &&
      callee.name.text === 'freeze' &&
      e.arguments.length === 1 &&
      first !== undefined &&
      isLiteralInit(first)
    );
  }
  return false;
}

// SCAN-WN-5: only declarations, imports, exports, and const initialisers that are literals.
function scan5(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  for (const s of sf.statements) {
    if (
      ts.isImportDeclaration(s) ||
      ts.isExportDeclaration(s) ||
      ts.isInterfaceDeclaration(s) ||
      ts.isTypeAliasDeclaration(s) ||
      ts.isFunctionDeclaration(s)
    ) {
      continue;
    }
    if (ts.isVariableStatement(s)) {
      const isConst = (s.declarationList.flags & ts.NodeFlags.Const) !== 0;
      const fine =
        isConst && s.declarationList.declarations.every((d) => d.initializer !== undefined && isLiteralInit(d.initializer));
      if (!fine) out.push({ rule: 'SCAN-WN-5', file, line: lineOf(sf, s), detail: 'top-level variable with a computed initialiser' });
      continue;
    }
    out.push({ rule: 'SCAN-WN-5', file, line: lineOf(sf, s), detail: 'top-level statement' });
  }
  return out;
}

// The text of every comment in the file, found through comment trivia and never through string or
// template literal text. Leading and trailing ranges are de-duplicated by start position.
function commentTexts(text: string, file: string): Array<{ text: string; line: number }> {
  const sf = parse(text, file);
  const seen = new Set<number>();
  const out: Array<{ text: string; line: number }> = [];
  const take = (ranges: readonly ts.CommentRange[] | undefined): void => {
    for (const range of ranges ?? []) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      out.push({ text: text.slice(range.pos, range.end), line: sf.getLineAndCharacterOfPosition(range.pos).line + 1 });
    }
  };
  const visit = (node: ts.Node): void => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    take(ts.getLeadingCommentRanges(text, node.pos));
    take(ts.getTrailingCommentRanges(text, node.end));
    for (const child of node.getChildren(sf)) visit(child);
  };
  visit(sf);
  return out;
}

// SCAN-WN-6: no directive token in a comment.
function scan6(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  for (const comment of commentTexts(text, file)) {
    for (const token of DIRECTIVE_TOKENS) {
      if (comment.text.includes(token)) out.push({ rule: 'SCAN-WN-6', file, line: comment.line, detail: 'directive ' + token });
    }
  }
  return out;
}

// SCAN-WN-7: no ESLint inline-config comment and no coverage-ignore comment.
function scan7(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  for (const comment of commentTexts(text, file)) {
    if (INLINE_CONFIG_COMMENT.test(comment.text)) {
      out.push({ rule: 'SCAN-WN-7', file, line: comment.line, detail: 'inline lint configuration' });
    }
    if (COVERAGE_IGNORE_COMMENT.test(comment.text)) {
      out.push({ rule: 'SCAN-WN-7', file, line: comment.line, detail: 'coverage ignore' });
    }
  }
  return out;
}

function enclosingFunctionName(node: ts.Node): string | null {
  for (let p: ts.Node | undefined = node.parent; p !== undefined; p = p.parent) {
    if (ts.isFunctionDeclaration(p)) return p.name === undefined ? null : p.name.text;
    if (ts.isFunctionExpression(p) || ts.isArrowFunction(p) || ts.isMethodDeclaration(p)) return null;
  }
  return null;
}

// A message expression built only from the function's own parameters, literals, binary and
// conditional operators and Number.isInteger.
function isMessageExpression(e: ts.Expression, params: ReadonlySet<string>): boolean {
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isNumericLiteral(e)) return true;
  if (ts.isIdentifier(e)) return params.has(e.text);
  if (ts.isParenthesizedExpression(e)) return isMessageExpression(e.expression, params);
  if (ts.isBinaryExpression(e)) return isMessageExpression(e.left, params) && isMessageExpression(e.right, params);
  if (ts.isConditionalExpression(e)) {
    return (
      isMessageExpression(e.condition, params) &&
      isMessageExpression(e.whenTrue, params) &&
      isMessageExpression(e.whenFalse, params)
    );
  }
  if (ts.isCallExpression(e)) {
    const callee = e.expression;
    return (
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      callee.expression.text === 'Number' &&
      callee.name.text === 'isInteger' &&
      e.arguments.every((a) => isMessageExpression(a, params))
    );
  }
  return false;
}

// SCAN-WN-8: throw only in fail and failAt, every call of them with a literal first argument, try
// only in readOwn, no ** operator, sort with one function argument, no for...in.
function scan8(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const add = (n: ts.Node, detail: string): void => {
    out.push({ rule: 'SCAN-WN-8', file, line: lineOf(sf, n), detail });
  };
  walk(sf, (n) => {
    if (ts.isThrowStatement(n)) {
      const name = enclosingFunctionName(n);
      const fn = ts.findAncestor(n, ts.isFunctionDeclaration);
      const params = new Set<string>();
      if (fn !== undefined) {
        for (const parameter of fn.parameters) params.add(parameter.name.getText(sf));
      }
      const e = n.expression;
      const ok =
        (name === 'fail' || name === 'failAt') &&
        ts.isNewExpression(e) &&
        ts.isIdentifier(e.expression) &&
        e.expression.text === 'InvariantError' &&
        e.arguments !== undefined &&
        e.arguments.length === 1 &&
        e.arguments.every((a) => isMessageExpression(a, params));
      if (!ok) add(n, 'throw outside fail or failAt, or an unexpected form');
    }
    if (ts.isTryStatement(n) && enclosingFunctionName(n) !== 'readOwn') add(n, 'try outside readOwn');
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const callee = n.expression.text;
      if (callee === 'fail' || callee === 'failAt') {
        const first = n.arguments[0];
        const literal = first !== undefined && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first));
        if (!literal) add(n, callee + ' without a string literal');
      }
    }
    if (ts.isBinaryExpression(n)) {
      const kind = n.operatorToken.kind;
      if (kind === ts.SyntaxKind.AsteriskAsteriskToken || kind === ts.SyntaxKind.AsteriskAsteriskEqualsToken) {
        add(n, 'exponent operator');
      }
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'sort') {
      const only = n.arguments.length === 1 ? n.arguments[0] : undefined;
      if (only === undefined || !(ts.isArrowFunction(only) || ts.isFunctionExpression(only))) {
        add(n, 'sort without exactly one function argument');
      }
    }
    if (ts.isForInStatement(n)) add(n, 'for in');
  });
  return out;
}

// SCAN-WN-10 (heuristic): no cycle in the call graph among top-level functions, by plain identifier.
function scan10(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const nodes = new Map<string, ts.Node>();
  for (const s of sf.statements) {
    if (ts.isFunctionDeclaration(s) && s.name !== undefined) nodes.set(s.name.text, s);
    if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer !== undefined && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) {
          nodes.set(d.name.text, d.initializer);
        }
      }
    }
  }
  const graph = new Map<string, string[]>();
  for (const [name, node] of nodes) {
    const calls: string[] = [];
    walk(node, (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && nodes.has(n.expression.text)) calls.push(n.expression.text);
    });
    graph.set(name, calls);
  }
  const cycle = findCycle(graph);
  return cycle === null ? [] : [{ rule: 'SCAN-WN-10', file, line: 0, detail: 'call cycle ' + cycle.join(' > ') }];
}

// SCAN-WN-11: no skipped, todo or focused test.
function scan11(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isPropertyAccessExpression(n) && SKIP_MEMBERS.has(n.name.text)) {
      const root = n.expression;
      const base = ts.isIdentifier(root) ? root.text : ts.isPropertyAccessExpression(root) && ts.isIdentifier(root.expression) ? root.expression.text : '';
      if (SKIP_ROOTS.has(base)) out.push({ rule: 'SCAN-WN-11', file, line: lineOf(sf, n), detail: 'test modifier ' + n.name.text });
    }
    if (ts.isIdentifier(n) && SKIP_FUNCTIONS.has(n.text) && !isNamePosition(n)) {
      out.push({ rule: 'SCAN-WN-11', file, line: lineOf(sf, n), detail: 'test function ' + n.text });
    }
  });
  return out;
}

// SCAN-WN-9: the files of the unit are exactly the product files and any number of *.test.ts files.
// A .gitkeep fails once source exists. Names are relative to the unit directory.
function scan9(names: readonly string[], requireAll: boolean): Finding[] {
  const out: Finding[] = [];
  const product = new Set(PRODUCT_NAMES.map((n) => n + '.ts'));
  for (const name of names) {
    const fine = product.has(name) || (name.endsWith('.test.ts') && !name.includes('/'));
    if (!fine) out.push({ rule: 'SCAN-WN-9', file: name, line: 0, detail: 'file is not allowed here' });
  }
  if (requireAll) {
    for (const name of product) {
      if (!names.includes(name)) out.push({ rule: 'SCAN-WN-9', file: name, line: 0, detail: 'product file is missing' });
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

function readUnit(extensions: readonly string[] | undefined): SourceFile[] {
  const dir = repoRoot() + '/' + UNIT_DIR;
  return ts.sys
    .readDirectory(dir, extensions)
    .map((p) => p.replaceAll('\\', '/'))
    .map((path) => ({ relative: path.slice(dir.length + 1), text: ts.sys.readFile(path) ?? '' }));
}

function productFiles(): SourceFile[] {
  return readUnit(['.ts']).filter((f) => !f.relative.endsWith('.test.ts'));
}

function testFiles(): SourceFile[] {
  return readUnit(['.ts']).filter((f) => f.relative.endsWith('.test.ts'));
}

function allRules(files: readonly SourceFile[], rule: (text: string, file: string) => Finding[]): Finding[] {
  return files.flatMap((f) => rule(f.text, f.relative));
}

// An import statement whose specifier is assembled at run time, so no contiguous specifier text
// stands in this file (the import-graph check reads specifier-shaped text anywhere).
function importOf(...specifier: string[]): string {
  return j('import { a } fr', 'om ', "'", specifier.join(''), "';");
}

describe(UNIT_LABEL + ' scan fixtures: every rule flags its failing sample and passes its good sample', () => {
  it('SCAN-WN-1 closed import set', () => {
    expect(scan1(importOf('no', 'de:', 'fs'), 'f.ts').length).toBe(1);
    expect(scan1(importOf('.', '/', 'not-a-product'), 'f.ts').length).toBe(1);
    expect(scan1(importOf('.', '.', '/sim-core'), 'f.ts').length).toBe(1);
    expect(scan1(j('const m = import', '(', "'x'", ')'), 'f.ts').length).toBe(1);
    expect(scan1(j('const m = import', '.me', 'ta'), 'f.ts').length).toBe(1);
    expect(scan1(j('export * fr', "om 'x';"), 'f.ts').length).toBe(1);
    expect(scan1(importOf('.', '/', PRODUCT_NAMES[0] ?? ''), 'f.ts')).toEqual([]);
    for (const allowed of ALLOWED_EXTERNAL) expect(scan1(importOf(allowed), 'f.ts')).toEqual([]);
    expect(scan1(j('import type { T } fr', 'om ', "'.", '/', PRODUCT_NAMES[0] ?? '', "';"), 'f.ts')).toEqual([]);
  });

  it('SCAN-WN-2 cycles among the files', () => {
    expect(findCycle(new Map([['a', ['b']], ['b', ['a']]]))).toEqual(['a', 'b', 'a']);
    expect(findCycle(new Map([['a', ['a']]]))).toEqual(['a', 'a']);
    expect(findCycle(new Map([['a', ['b']], ['b', ['c']], ['c', []]]))).toBeNull();
    expect(importedNames(importOf('.', '/', PRODUCT_NAMES[0] ?? ''), 'f.ts')).toEqual([PRODUCT_NAMES[0]]);
  });

  it('SCAN-WN-3 forbidden identifiers outside name positions, comments and strings', () => {
    for (const word of FORBIDDEN_IDENTIFIERS) {
      expect(scan3('const x = ' + word + ';', 'f.ts').length, word).toBe(1);
    }
    expect(scan3('const o = { ' + j('Ma', 'p') + ': 1 }; o.' + j('Se', 't') + ';', 'f.ts')).toEqual([]);
    expect(scan3('// ' + j('Da', 'te') + '\nconst s = "' + j('Da', 'te') + '";\nconst t = `' + j('Ma', 'p') + '`;', 'f.ts')).toEqual([]);
    expect(scan3('const { ' + j('Se', 't') + ': renamed } = o;', 'f.ts')).toEqual([]);
  });

  it('SCAN-WN-4 members of Math, Number, Object and Array', () => {
    expect(scan4('Math.abs(1); Math.sqrt(2); Number.isFinite(3); Object.freeze({}); Array.isArray([]);', 'f.ts')).toEqual([]);
    expect(scan4('Math.' + j('ran', 'dom') + '();', 'f.ts').length).toBe(1);
    expect(scan4('Math.round(1);', 'f.ts').length).toBe(1);
    expect(scan4('Math["ab" + "s"](1);', 'f.ts').length).toBe(1);
    expect(scan4('const m = Math;', 'f.ts').length).toBe(1);
    expect(scan4('Object.keys({});', 'f.ts').length).toBe(1);
    expect(scan4('Array.from([]);', 'f.ts').length).toBe(1);
    expect(scan4('Number.parseFloat("1");', 'f.ts').length).toBe(1);
  });

  it('SCAN-WN-5 top-level statements', () => {
    const good = 'export const A = Object.freeze({ a: 1, b: [1, -2] } as const);\nconst B = 5;\nconst C = () => 1;\nexport function f(): void {}\ninterface I { x: number }\nexport type { I };\nconst D: readonly number[] = Object.freeze([]);';
    expect(scan5(good, 'f.ts')).toEqual([]);
    expect(scan5('f();', 'f.ts').length).toBe(1);
    expect(scan5('let x = 1;', 'f.ts').length).toBe(1);
    expect(scan5('var y = 1;', 'f.ts').length).toBe(1);
    expect(scan5('const z = new Uint8Array(4);', 'f.ts').length).toBe(1);
    expect(scan5('const w = g();', 'f.ts').length).toBe(1);
    expect(scan5('const v = A.b;', 'f.ts').length).toBe(1);
    expect(scan5('for (;;) {}', 'f.ts').length).toBe(1);
  });

  it('SCAN-WN-6 and SCAN-WN-7 read comment trivia only', () => {
    for (const token of DIRECTIVE_TOKENS) {
      expect(scan6('// ' + token + '\nconst a = 1;', 'f.ts').length, token).toBe(1);
      expect(scan6('const a = 1; /* ' + token + ' */', 'f.ts').length, token).toBe(1);
      expect(scan6('const a = "' + token + '"; const b = `' + token + '`;', 'f.ts'), token).toEqual([]);
    }
    expect(scan7('/* ' + j('eslint', '-env node') + ' */\nconst a = 1;', 'f.ts').length).toBe(1);
    expect(scan7('// ' + j('v8', ' ignore next') + '\nconst a = 1;', 'f.ts').length).toBe(1);
    expect(scan7('// ' + j('istan', 'bul ignore next') + '\nconst a = 1;', 'f.ts').length).toBe(1);
    expect(scan7('// c8 is a tool\nconst a = "' + j('v8', ' ignore') + '";', 'f.ts')).toEqual([]);
  });

  it('SCAN-WN-8 throw, try, fail literals, exponent, sort and for in (T-WN-57 sort comparator fixture)', () => {
    const helper = 'export function fail(message: string): never {\n  throw new InvariantError(message);\n}\nexport function failAt(message: string, n: number): never {\n  throw new InvariantError(Number.isInteger(n) && n >= 0 ? message + ": " + n : message);\n}\nexport function readOwn(s: unknown): unknown {\n  try { return s; } catch { return undefined; }\n}';
    expect(scan8(helper, 'f.ts')).toEqual([]);
    expect(scan8('fail("a: b"); failAt(`a: b`, 3); const l = [2, 1].sort((a, b) => a - b);', 'f.ts')).toEqual([]);
    expect(scan8('function g(): never { throw new InvariantError("x"); }', 'f.ts').length).toBe(1);
    expect(scan8('function fail(m: string): never { throw new Error(m); }', 'f.ts').length).toBe(1);
    expect(scan8('function fail(m: string): never { throw new InvariantError(m + other()); }', 'f.ts').length).toBe(1);
    expect(scan8('function g(): void { try { f(); } catch { f(); } }', 'f.ts').length).toBe(1);
    expect(scan8('fail(message);', 'f.ts').length).toBe(1);
    expect(scan8('failAt("a" + "b", 1);', 'f.ts').length).toBe(1);
    expect(scan8('const p = 2 ' + '**' + ' 3;', 'f.ts').length).toBe(1);
    expect(scan8('const q = [1].sort();', 'f.ts').length).toBe(1);
    expect(scan8('const q = [1].sort(undefined);', 'f.ts').length).toBe(1);
    expect(scan8('const q = [1].sort((a, b) => a.id - b.id);', 'f.ts')).toEqual([]);
    expect(scan8('const q = [1].sort(cmp);', 'f.ts').length).toBe(1);
    expect(scan8('for (const k in o) { f(k); }', 'f.ts').length).toBe(1);
  });

  it('SCAN-WN-10 recursion among top-level functions', () => {
    expect(scan10('function a(): void { b(); }\nfunction b(): void { a(); }', 'f.ts').length).toBe(1);
    expect(scan10('function a(): void { a(); }', 'f.ts').length).toBe(1);
    expect(scan10('const a = (): void => { b(); };\nconst b = (): void => { a(); };', 'f.ts').length).toBe(1);
    expect(scan10('function a(): void { b(); }\nfunction b(): void { c(); }\nfunction c(): void {}', 'f.ts')).toEqual([]);
  });

  it('SCAN-WN-11 skipped, todo and focused tests', () => {
    const [s, t, o] = [j('sk', 'ip'), j('to', 'do'), j('on', 'ly')];
    for (const m of [s, t, o]) {
      expect(scan11('it.' + m + '("a", () => {});', 'f.ts').length, m).toBe(1);
      expect(scan11('describe.' + m + '("a", () => {});', 'f.ts').length, m).toBe(1);
    }
    expect(scan11(j('x', 'it') + '("a", () => {});', 'f.ts').length).toBe(1);
    expect(scan11(j('f', 'it') + '("a", () => {});', 'f.ts').length).toBe(1);
    expect(scan11('it("a", () => {}); describe("b", () => {}); const o = { ' + s + ': 1 };', 'f.ts')).toEqual([]);
  });

  it('SCAN-WN-9 file inventory', () => {
    const all = PRODUCT_NAMES.map((n) => n + '.ts');
    expect(scan9([...all, 'a.test.ts'], true)).toEqual([]);
    expect(scan9([...all, 'x.js'], true).length).toBe(1);
    expect(scan9([...all, 'x.mjs', 'y.cjs'], true).length).toBe(2);
    expect(scan9([...all, '.gitkeep'], true).length).toBe(1);
    expect(scan9([...all, 'helper.ts'], true).length).toBe(1);
    expect(scan9([...all, 'sub/a.test.ts'], true).length).toBe(1);
    expect(scan9(all.slice(1), true).length).toBe(1);
  });
});

describe(UNIT_LABEL + ' scans of the real files', () => {
  const products = productFiles();

  it('evaluates exactly the expected number of product files (no vacuous pass)', () => {
    expect(products.map((f) => f.relative).sort()).toEqual(PRODUCT_NAMES.map((n) => n + '.ts').sort());
    expect(products.length).toBe(PRODUCT_NAMES.length);
  });

  it('file inventory holds: product files, test files, nothing else (SCAN-WN-9)', () => {
    const names = readUnit(undefined).map((f) => f.relative);
    expect(show(scan9(names, true))).toEqual([]);
    expect(names.length).toBeGreaterThan(PRODUCT_NAMES.length);
  });

  it('SCAN-WN-1 closed import set', () => {
    expect(show(allRules(products, scan1))).toEqual([]);
  });

  it('SCAN-WN-2 no import cycle among the files', () => {
    const graph = new Map<string, string[]>();
    for (const f of products) graph.set(f.relative.replace(/\.ts$/, ''), importedNames(f.text, f.relative));
    expect(graph.size).toBe(PRODUCT_NAMES.length);
    expect(findCycle(graph)).toBeNull();
  });

  it('SCAN-WN-3 no forbidden identifier', () => {
    expect(show(allRules(products, scan3))).toEqual([]);
  });

  it('SCAN-WN-4 only the allowed members of Math, Number, Object and Array', () => {
    expect(show(allRules(products, scan4))).toEqual([]);
  });

  it('SCAN-WN-5 no top-level side effect and no module state', () => {
    expect(show(allRules(products, scan5))).toEqual([]);
  });

  it('SCAN-WN-6 and SCAN-WN-7 no directive, inline-config or coverage-ignore comment (tests included)', () => {
    const all = [...products, ...testFiles()];
    expect(all.length).toBeGreaterThan(PRODUCT_NAMES.length);
    expect(show(allRules(all, scan6))).toEqual([]);
    expect(show(allRules(all, scan7))).toEqual([]);
  });

  it('SCAN-WN-8 throw, try, literal messages, exponent, sort and for in', () => {
    expect(show(allRules(products, scan8))).toEqual([]);
  });

  it('SCAN-WN-8 collects every literal passed to fail and failAt and checks the message pattern (T-WN-70)', () => {
    const messages: string[] = [];
    for (const f of products) {
      walk(parse(f.text, f.relative), (n) => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && (n.expression.text === 'fail' || n.expression.text === 'failAt')) {
          const first = n.arguments[0];
          if (first !== undefined && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) messages.push(first.text);
        }
      });
    }
    expect(messages.length).toBeGreaterThanOrEqual(MIN_MESSAGES);
    // The widened pattern of AM-SDD-WN-3, after removing a final ': <digits>'.
    const pattern = /^[A-Za-z][A-Za-z0-9 ,.:'()_-]*$/;
    for (const m of messages) expect(pattern.test(m.replace(/: [0-9]{1,10}$/, '')), m).toBe(true);
    for (const bad of ['a\nb', '1abc', 'a/b']) expect(pattern.test(bad)).toBe(false);
  });

  it('SCAN-WN-10 no recursion among top-level functions', () => {
    expect(show(allRules(products, scan10))).toEqual([]);
  });

  it('SCAN-WN-11 no skipped, todo or focused test', () => {
    const tests = testFiles();
    expect(tests.length).toBeGreaterThan(3);
    expect(show(allRules(tests, scan11))).toEqual([]);
  });
});
// <<< scan kit end

function between(text: string, begin: string, end: string): string {
  const from = text.indexOf(begin);
  const to = text.indexOf(end);
  expect(from, 'begin marker').toBeGreaterThanOrEqual(0);
  expect(to, 'end marker').toBeGreaterThan(from);
  return text.slice(from, to + end.length);
}

describe('navigation: text shared with world-collision (SCAN-WN-9, SDD-WN-17)', () => {
  const root = (): string => repoRoot() + '/web/src';

  it('the helper blocks of collision-config.ts and nav-config.ts are text-identical (T-WN-62)', () => {
    const begin = j('// >>> ', 'helper block ', 'begin');
    const end = j('// <<< ', 'helper block ', 'end');
    const a = between(ts.sys.readFile(root() + '/world-collision/collision-config.ts') ?? '', begin, end);
    const b = between(ts.sys.readFile(root() + '/navigation/nav-config.ts') ?? '', begin, end);
    expect(a.length).toBeGreaterThan(500);
    expect(b).toBe(a);
    const names: string[] = [];
    for (const s of parse(b, 'block.ts').statements) {
      if (ts.isFunctionDeclaration(s) && s.name !== undefined) names.push(s.name.text);
    }
    expect(names).toEqual(['fail', 'failAt', 'at', 'readOwn', 'isBounded']);
  });

  it('the scan kit blocks of the two purity tests are text-identical', () => {
    const begin = j('// >>> ', 'scan kit ', 'begin');
    const end = j('// <<< ', 'scan kit ', 'end');
    const a = between(ts.sys.readFile(root() + '/world-collision/purity.test.ts') ?? '', begin, end);
    const b = between(ts.sys.readFile(root() + '/navigation/purity.test.ts') ?? '', begin, end);
    expect(a.length).toBeGreaterThan(5000);
    expect(b).toBe(a);
  });

  it('world-collision never imports navigation (SCAN-WN-2, no upward edge inside the unit)', () => {
    const files = ts.sys
      .readDirectory(root() + '/world-collision', ['.ts'])
      .filter((p) => !p.endsWith('.test.ts'));
    expect(files.length).toBe(9);
    for (const p of files) {
      walk(parse(ts.sys.readFile(p) ?? '', p), (n) => {
        const spec = specifierOf(n);
        if (spec !== null) expect(spec.includes('navigation'), p).toBe(false);
      });
    }
  });
});
