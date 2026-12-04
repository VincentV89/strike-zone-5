// Build-time scans of the match-stats sources (ST-RE-1, 5, 7, 15 to 17, 20, 22; requirements
// SEC-RE-07, SEC-RE-10; decisions SDD-RE-9, SDD-RE-20; amendments AM-SDD-RE-2, AM-SDD-RE-5,
// AM-SDD-RE-11). The six-copy comparisons of the helper block, the kit and the duplicated counter
// declarations live in round-engine/purity.test.ts.
//
// The scan code between the markers is the shared kit, identical in six files. Fixtures that hold
// import text, directive tokens or forbidden words are assembled from fragments at run time. These
// scans have never run: no `typescript` package is installed in the build runtime, so a rule that
// misfires at the first real install is repaired in the rule or its fixture, never in the scanned
// source.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT_DIR = 'web/src/match-stats';
const UNIT_LABEL = 'match-stats';
// Literal messages of fail and failAt in the product files of this directory: the tracker
// constructor 1 and the helper block 1.
const MIN_MESSAGES = 2;
// The file that holds the shared helper block.
const HELPER_FILE = 'round-stats.ts';

const PRODUCT_NAMES: readonly string[] = ['round-stats', 'stats-tracker', 'index'];

// Specifiers allowed besides the files of the unit: sim-core only.
const ALLOWED_EXTERNAL: readonly string[] = [['.', '.', '/sim-core/index'].join('')];
// Specifiers that may be imported as types only: none.
const TYPE_ONLY_EXTERNAL: readonly string[] = [];
// Files that may hold the set type: none.
const SET_FILES: readonly string[] = [];

// >>> scan kit begin
// Scan kit. The text between the markers is identical in weapons/purity.test.ts and
// combat/purity.test.ts, and a test of combat compares the two copies. It parses the sources with
// the TypeScript compiler API and checks syntax, never raw text. Comments are read from trivia.
// Every rule is a pure function of (text, file name): the same function runs on the real files and
// on in-memory fixtures, and every rule has a fixture that must be flagged and one that must pass.
// The real scans assert how many files they evaluated, so a scan of zero files fails. The scans
// guard against accidents by trusted contributors, not against a determined one.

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

const SET_NAME = j('Se', 't');
const REFLECT_NAME = j('Refl', 'ect');

const FORBIDDEN_IDENTIFIERS: ReadonlySet<string> = new Set([
  j('win', 'dow'), j('docu', 'ment'), j('se', 'lf'), j('global', 'This'), j('glo', 'bal'),
  j('navi', 'gator'), j('local', 'Storage'), j('session', 'Storage'), j('indexed', 'DB'),
  j('fet', 'ch'), j('XMLHttp', 'Request'), j('Web', 'Socket'), j('Event', 'Source'), j('Wor', 'ker'),
  j('Shared', 'Worker'), j('import', 'Scripts'), j('post', 'Message'), j('Broadcast', 'Channel'),
  j('con', 'sole'), j('pro', 'cess'), j('requ', 'ire'), j('Buf', 'fer'), j('ev', 'al'),
  j('Func', 'tion'), j('set', 'Timeout'), j('set', 'Interval'), j('set', 'Immediate'),
  j('queue', 'Microtask'), j('request', 'AnimationFrame'), j('cancel', 'AnimationFrame'),
  j('request', 'IdleCallback'), j('Da', 'te'), j('perfor', 'mance'), j('cry', 'pto'),
  j('Audio', 'Context'), j('JS', 'ON'), j('Pro', 'xy'), REFLECT_NAME, j('In', 'tl'),
  j('Weak', 'Ref'), j('Finalization', 'Registry'), j('SharedArray', 'Buffer'), j('Atom', 'ics'),
  j('Ma', 'p'), SET_NAME, j('Weak', 'Map'), j('Weak', 'Set'), j('Sym', 'bol'),
]);

// Members of the global namespaces that product code may use, by dot access only. Array and the
// reflection namespace are allowed inside readProp only.
const MEMBER_ALLOWLIST: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['Math', new Set(['abs', 'max', 'min', 'sqrt'])],
  ['Number', new Set(['isFinite', 'isInteger', 'isSafeInteger', 'MAX_VALUE'])],
  ['Object', new Set(['freeze'])],
  ['Array', new Set(['isArray'])],
  [REFLECT_NAME, new Set(['get'])],
]);
const READ_PROP_ONLY: ReadonlySet<string> = new Set(['Array', REFLECT_NAME]);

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

// True for a declaration whose bindings are all type-only.
function isTypeOnlyDeclaration(n: ts.Node): boolean {
  if (ts.isImportDeclaration(n)) return n.importClause !== undefined && n.importClause.isTypeOnly;
  if (ts.isExportDeclaration(n)) return n.isTypeOnly;
  return false;
}

// The product name of a unit-local specifier ('./name', a trailing .js or .ts tolerated), or null.
function unitName(spec: string): string | null {
  const match = /^\.\/([a-z0-9-]+?)(?:\.js|\.ts)?$/.exec(spec);
  const name = match === null ? undefined : match[1];
  return name !== undefined && PRODUCT_NAMES.includes(name) ? name : null;
}

// ST-WC-1: closed import surface. A specifier in TYPE_ONLY_EXTERNAL must be a type-only import.
function scan1(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    const spec = specifierOf(n);
    if (spec !== null) {
      const local = unitName(spec) !== null;
      const external = ALLOWED_EXTERNAL.includes(spec) || TYPE_ONLY_EXTERNAL.includes(spec);
      if (!local && !external) {
        out.push({ rule: 'ST-WC-1', file, line: lineOf(sf, n), detail: 'specifier ' + spec });
      } else if (TYPE_ONLY_EXTERNAL.includes(spec) && !isTypeOnlyDeclaration(n)) {
        out.push({ rule: 'ST-WC-1', file, line: lineOf(sf, n), detail: 'value import of ' + spec });
      }
    } else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      out.push({ rule: 'ST-WC-1', file, line: lineOf(sf, n), detail: 'dynamic import' });
    } else if (ts.isMetaProperty(n)) {
      out.push({ rule: 'ST-WC-1', file, line: lineOf(sf, n), detail: 'import.meta' });
    }
  });
  return out;
}

// ST-WC-2: no cycle among the files. Returns the cycle as a list of names, or null.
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

// The name of the nearest enclosing function declaration, or null. A function expression, an arrow
// function or a method in between gives null.
function enclosingFunctionName(node: ts.Node): string | null {
  for (let p: ts.Node | undefined = node.parent; p !== undefined; p = p.parent) {
    if (ts.isFunctionDeclaration(p)) return p.name === undefined ? null : p.name.text;
    if (ts.isFunctionExpression(p) || ts.isArrowFunction(p) || ts.isMethodDeclaration(p)) return null;
  }
  return null;
}

// ST-WC-3: no forbidden identifier outside a name position. A shorthand property is a reference.
// The set type is allowed in the ledger file only and the reflection namespace in readProp only.
function scan3(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isIdentifier(n) || !FORBIDDEN_IDENTIFIERS.has(n.text) || isNamePosition(n)) return;
    const allowed =
      (n.text === SET_NAME && SET_FILES.includes(file)) ||
      (n.text === REFLECT_NAME && enclosingFunctionName(n) === 'readProp');
    if (!allowed) out.push({ rule: 'ST-WC-3', file, line: lineOf(sf, n), detail: 'identifier ' + n.text });
  });
  return out;
}

// ST-WC-4: Math, Number, Object, Array and the reflection namespace only through dot access to an
// allowed member. Array and the reflection namespace only inside readProp.
function scan4(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isIdentifier(n) || !MEMBER_ALLOWLIST.has(n.text) || isNamePosition(n)) return;
    const p = n.parent;
    const allowed = MEMBER_ALLOWLIST.get(n.text);
    const ok =
      ts.isPropertyAccessExpression(p) && p.expression === n && allowed !== undefined && allowed.has(p.name.text);
    if (!ok) {
      out.push({ rule: 'ST-WC-4', file, line: lineOf(sf, n), detail: 'use of ' + n.text });
    } else if (READ_PROP_ONLY.has(n.text) && enclosingFunctionName(n) !== 'readProp') {
      out.push({ rule: 'ST-WC-4', file, line: lineOf(sf, n), detail: n.text + ' outside readProp' });
    }
  });
  return out;
}

// A top-level initialiser: a literal, a frozen literal, a function, a reference to an earlier
// name, a property or literal-key element access on such a value, arithmetic on such values, or
// a call of the freeze function or the seconds-to-ticks function on such values (calls may nest).
function isConstExpr(e: ts.Expression): boolean {
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isNumericLiteral(e)) return true;
  if (
    e.kind === ts.SyntaxKind.TrueKeyword ||
    e.kind === ts.SyntaxKind.FalseKeyword ||
    e.kind === ts.SyntaxKind.NullKeyword
  ) {
    return true;
  }
  if (ts.isIdentifier(e)) return true;
  if (ts.isPrefixUnaryExpression(e)) return e.operator === ts.SyntaxKind.MinusToken && isConstExpr(e.operand);
  if (ts.isArrayLiteralExpression(e)) return e.elements.every((x) => isConstExpr(x));
  if (ts.isObjectLiteralExpression(e)) {
    return e.properties.every(
      (p) => ts.isShorthandPropertyAssignment(p) || (ts.isPropertyAssignment(p) && isConstExpr(p.initializer)),
    );
  }
  if (ts.isAsExpression(e) || ts.isParenthesizedExpression(e)) return isConstExpr(e.expression);
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return true;
  if (ts.isPropertyAccessExpression(e)) return isConstExpr(e.expression);
  if (ts.isElementAccessExpression(e)) {
    const key = e.argumentExpression;
    return (ts.isStringLiteral(key) || ts.isNumericLiteral(key)) && isConstExpr(e.expression);
  }
  if (ts.isBinaryExpression(e)) {
    const kind = e.operatorToken.kind;
    const arithmetic =
      kind === ts.SyntaxKind.PlusToken ||
      kind === ts.SyntaxKind.MinusToken ||
      kind === ts.SyntaxKind.AsteriskToken ||
      kind === ts.SyntaxKind.SlashToken;
    return arithmetic && isConstExpr(e.left) && isConstExpr(e.right);
  }
  if (ts.isCallExpression(e)) {
    const callee = e.expression;
    const freeze =
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      callee.expression.text === 'Object' &&
      callee.name.text === 'freeze';
    const ticks = ts.isIdentifier(callee) && callee.text === 'secondsToTicks';
    return (freeze || ticks) && e.arguments.every((x) => isConstExpr(x));
  }
  return false;
}

// ST-WC-5: only declarations, imports, exports and const initialisers of the kinds above.
function scan5(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  for (const s of sf.statements) {
    if (
      ts.isImportDeclaration(s) ||
      ts.isExportDeclaration(s) ||
      ts.isInterfaceDeclaration(s) ||
      ts.isTypeAliasDeclaration(s) ||
      ts.isFunctionDeclaration(s) ||
      ts.isClassDeclaration(s)
    ) {
      continue;
    }
    if (ts.isVariableStatement(s)) {
      const isConst = (s.declarationList.flags & ts.NodeFlags.Const) !== 0;
      const fine =
        isConst && s.declarationList.declarations.every((d) => d.initializer !== undefined && isConstExpr(d.initializer));
      if (!fine) out.push({ rule: 'ST-WC-5', file, line: lineOf(sf, s), detail: 'top-level variable with a computed initialiser' });
      continue;
    }
    out.push({ rule: 'ST-WC-5', file, line: lineOf(sf, s), detail: 'top-level statement' });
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

// ST-WC-6: no directive token, no ESLint inline-config comment and no coverage-ignore comment.
function scan6(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  for (const comment of commentTexts(text, file)) {
    for (const token of DIRECTIVE_TOKENS) {
      if (comment.text.includes(token)) out.push({ rule: 'ST-WC-6', file, line: comment.line, detail: 'directive ' + token });
    }
    if (INLINE_CONFIG_COMMENT.test(comment.text)) {
      out.push({ rule: 'ST-WC-6', file, line: comment.line, detail: 'inline lint configuration' });
    }
    if (COVERAGE_IGNORE_COMMENT.test(comment.text)) {
      out.push({ rule: 'ST-WC-6', file, line: comment.line, detail: 'coverage ignore' });
    }
  }
  return out;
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

// ST-WC-7: throw only in fail and failAt, every call of them with a literal first argument, try
// only in readProp, no ** operator.
function scan7(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const add = (n: ts.Node, detail: string): void => {
    out.push({ rule: 'ST-WC-7', file, line: lineOf(sf, n), detail });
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
    if (ts.isTryStatement(n) && enclosingFunctionName(n) !== 'readProp') add(n, 'try outside readProp');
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
  });
  return out;
}

// A counted loop: for (let i = 0; i < bound; i += 1) or i++.
function isCountedFor(n: ts.ForStatement): boolean {
  const init = n.initializer;
  if (init === undefined || !ts.isVariableDeclarationList(init) || init.declarations.length !== 1) return false;
  const decl = init.declarations[0];
  if (decl === undefined || !ts.isIdentifier(decl.name)) return false;
  if (decl.initializer === undefined || !ts.isNumericLiteral(decl.initializer)) return false;
  const name = decl.name.text;
  const cond = n.condition;
  const condOk =
    cond !== undefined &&
    ts.isBinaryExpression(cond) &&
    cond.operatorToken.kind === ts.SyntaxKind.LessThanToken &&
    ts.isIdentifier(cond.left) &&
    cond.left.text === name;
  const inc = n.incrementor;
  let incOk = false;
  if (inc !== undefined && (ts.isPostfixUnaryExpression(inc) || ts.isPrefixUnaryExpression(inc))) {
    incOk = inc.operator === ts.SyntaxKind.PlusPlusToken && ts.isIdentifier(inc.operand) && inc.operand.text === name;
  } else if (inc !== undefined && ts.isBinaryExpression(inc)) {
    incOk =
      inc.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken &&
      ts.isIdentifier(inc.left) &&
      inc.left.text === name &&
      ts.isNumericLiteral(inc.right) &&
      inc.right.text === '1';
  }
  return condOk && incOk;
}

// ST-WC-8: only counted for loops, and no while, do, for-in, for-of, in operator, object spread,
// array spread or array destructuring.
function scan8(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const add = (n: ts.Node, detail: string): void => {
    out.push({ rule: 'ST-WC-8', file, line: lineOf(sf, n), detail });
  };
  walk(sf, (n) => {
    if (ts.isWhileStatement(n)) add(n, 'while');
    if (ts.isDoStatement(n)) add(n, 'do');
    if (ts.isForInStatement(n)) add(n, 'for in');
    if (ts.isForOfStatement(n)) add(n, 'for of');
    if (ts.isForStatement(n) && !isCountedFor(n)) add(n, 'for loop that is not counted');
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.InKeyword) add(n, 'in operator');
    if (ts.isSpreadAssignment(n)) add(n, 'object spread');
    if (ts.isSpreadElement(n)) add(n, 'array spread');
    if (ts.isArrayBindingPattern(n)) add(n, 'array destructuring');
  });
  return out;
}

// ST-WC-8 (heuristic): no cycle in the call graph among top-level functions, by plain identifier.
function scanRecursion(text: string, file: string): Finding[] {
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
  return cycle === null ? [] : [{ rule: 'ST-WC-8', file, line: 0, detail: 'call cycle ' + cycle.join(' > ') }];
}

// ST-WC-10: no skipped, todo or focused test.
function scan10(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isPropertyAccessExpression(n) && SKIP_MEMBERS.has(n.name.text)) {
      const root = n.expression;
      const base = ts.isIdentifier(root) ? root.text : ts.isPropertyAccessExpression(root) && ts.isIdentifier(root.expression) ? root.expression.text : '';
      if (SKIP_ROOTS.has(base)) out.push({ rule: 'ST-WC-10', file, line: lineOf(sf, n), detail: 'test modifier ' + n.name.text });
    }
    if (ts.isIdentifier(n) && SKIP_FUNCTIONS.has(n.text) && !isNamePosition(n)) {
      out.push({ rule: 'ST-WC-10', file, line: lineOf(sf, n), detail: 'test function ' + n.text });
    }
  });
  return out;
}

// ST-WC-13: every readProp call has exactly two arguments and a string-literal key.
function scan13(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'readProp') {
      const key = n.arguments[1];
      const literal = key !== undefined && (ts.isStringLiteral(key) || ts.isNoSubstitutionTemplateLiteral(key));
      if (n.arguments.length !== 2 || !literal) {
        out.push({ rule: 'ST-WC-13', file, line: lineOf(sf, n), detail: 'readProp without a literal key' });
      }
    }
  });
  return out;
}

// True when an enclosing for statement declares the identifier as its loop variable.
function isLoopVariable(id: ts.Identifier): boolean {
  for (let p: ts.Node | undefined = id.parent; p !== undefined; p = p.parent) {
    if (ts.isForStatement(p) && p.initializer !== undefined && ts.isVariableDeclarationList(p.initializer)) {
      for (const d of p.initializer.declarations) {
        if (ts.isIdentifier(d.name) && d.name.text === id.text) return true;
      }
    }
  }
  return false;
}

// ST-WC-14: an element access has a literal key, a counted-loop variable, or sits inside at.
function scan14(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isElementAccessExpression(n)) return;
    const key = n.argumentExpression;
    const ok =
      ts.isStringLiteral(key) ||
      ts.isNumericLiteral(key) ||
      ts.isNoSubstitutionTemplateLiteral(key) ||
      (ts.isIdentifier(key) && isLoopVariable(key)) ||
      enclosingFunctionName(n) === 'at';
    if (!ok) out.push({ rule: 'ST-WC-14', file, line: lineOf(sf, n), detail: 'element access with a computed key' });
  });
  return out;
}

// ST-WC-9: the files of the unit are exactly the product files and any number of *.test.ts files.
// A .gitkeep fails once source exists. Names are relative to the unit directory.
function scan9(names: readonly string[], requireAll: boolean): Finding[] {
  const out: Finding[] = [];
  const product = new Set(PRODUCT_NAMES.map((n) => n + '.ts'));
  for (const name of names) {
    const fine = product.has(name) || (name.endsWith('.test.ts') && !name.includes('/'));
    if (!fine) out.push({ rule: 'ST-WC-9', file: name, line: 0, detail: 'file is not allowed here' });
  }
  if (requireAll) {
    for (const name of product) {
      if (!names.includes(name)) out.push({ rule: 'ST-WC-9', file: name, line: 0, detail: 'product file is missing' });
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
  it('ST-WC-1 closed import set', () => {
    expect(scan1(importOf('no', 'de:', 'fs'), 'f.ts').length).toBe(1);
    expect(scan1(importOf('.', '/', 'not-a-product'), 'f.ts').length).toBe(1);
    expect(scan1(importOf('.', '.', '/sim-core'), 'f.ts').length).toBe(1);
    expect(scan1(importOf('.', '.', '/sim-core/inde', 'x.js'), 'f.ts').length).toBe(1);
    expect(scan1(j('const m = import', '(', "'x'", ')'), 'f.ts').length).toBe(1);
    expect(scan1(j('const m = import', '.me', 'ta'), 'f.ts').length).toBe(1);
    expect(scan1(j('export * fr', "om 'x';"), 'f.ts').length).toBe(1);
    expect(scan1(importOf('.', '/', PRODUCT_NAMES[0] ?? ''), 'f.ts')).toEqual([]);
    for (const allowed of ALLOWED_EXTERNAL) expect(scan1(importOf(allowed), 'f.ts')).toEqual([]);
    expect(scan1(j('import type { T } fr', 'om ', "'.", '/', PRODUCT_NAMES[0] ?? '', "';"), 'f.ts')).toEqual([]);
    for (const only of TYPE_ONLY_EXTERNAL) {
      expect(scan1(importOf(only), 'f.ts').length).toBe(1);
      expect(scan1(j('import type { T } fr', 'om ', "'", only, "';"), 'f.ts')).toEqual([]);
      expect(scan1(j('export type { T } fr', 'om ', "'", only, "';"), 'f.ts')).toEqual([]);
      expect(scan1(j('export { T } fr', 'om ', "'", only, "';"), 'f.ts').length).toBe(1);
    }
  });

  it('ST-WC-2 cycles among the files', () => {
    expect(findCycle(new Map([['a', ['b']], ['b', ['a']]]))).toEqual(['a', 'b', 'a']);
    expect(findCycle(new Map([['a', ['a']]]))).toEqual(['a', 'a']);
    expect(findCycle(new Map([['a', ['b']], ['b', ['c']], ['c', []]]))).toBeNull();
    expect(importedNames(importOf('.', '/', PRODUCT_NAMES[0] ?? ''), 'f.ts')).toEqual([PRODUCT_NAMES[0]]);
  });

  it('ST-WC-3 forbidden identifiers outside name positions, comments and strings', () => {
    for (const word of FORBIDDEN_IDENTIFIERS) {
      expect(scan3('const x = ' + word + ';', 'f.ts').length, word).toBe(1);
    }
    expect(scan3('const o = { ' + j('Ma', 'p') + ': 1 }; o.' + j('Da', 'te') + ';', 'f.ts')).toEqual([]);
    expect(scan3('// ' + j('Da', 'te') + '\nconst s = "' + j('Da', 'te') + '";\nconst t = `' + j('Ma', 'p') + '`;', 'f.ts')).toEqual([]);
    expect(scan3('const { ' + j('Da', 'te') + ': renamed } = o;', 'f.ts')).toEqual([]);
    // The set type is allowed in the listed files only, the reflection namespace in readProp only.
    const withSet = 'const s = new ' + SET_NAME + '();';
    expect(scan3(withSet, 'other.ts').length).toBe(1);
    for (const file of SET_FILES) expect(scan3(withSet, file)).toEqual([]);
    const inRead = 'function readProp(a: unknown): unknown { return ' + REFLECT_NAME + '.get(a, "k"); }';
    expect(scan3(inRead, 'f.ts')).toEqual([]);
    expect(scan3('function other(a: unknown): unknown { return ' + REFLECT_NAME + '.get(a, "k"); }', 'f.ts').length).toBe(1);
  });

  it('ST-WC-4 members of Math, Number, Object, Array and the reflection namespace', () => {
    expect(scan4('Math.abs(1); Math.sqrt(2); Math.min(1, 2); Math.max(1, 2); Number.isFinite(3); Number.isSafeInteger(3); Object.freeze({});', 'f.ts')).toEqual([]);
    expect(scan4('Math.' + j('ran', 'dom') + '();', 'f.ts').length).toBe(1);
    expect(scan4('Math.round(1);', 'f.ts').length).toBe(1);
    expect(scan4('Math.hypot(1, 2);', 'f.ts').length).toBe(1);
    expect(scan4('Math[\"ab\" + \"s\"](1);', 'f.ts').length).toBe(1);
    expect(scan4('const m = Math;', 'f.ts').length).toBe(1);
    expect(scan4('Object.keys({});', 'f.ts').length).toBe(1);
    expect(scan4('Object.assign({}, {});', 'f.ts').length).toBe(1);
    expect(scan4('Number.parseFloat(\"1\");', 'f.ts').length).toBe(1);
    expect(scan4('Array.from([]);', 'f.ts').length).toBe(1);
    expect(scan4('Array.isArray([]);', 'f.ts').length).toBe(1);
    expect(scan4('function readProp(a: unknown): boolean { return Array.isArray(a); }', 'f.ts')).toEqual([]);
    expect(scan4('function readProp(a: unknown): unknown { return ' + REFLECT_NAME + '.get(a as object, "k"); }', 'f.ts')).toEqual([]);
    expect(scan4('function readProp(a: unknown): unknown { return ' + REFLECT_NAME + '.has(a as object, "k"); }', 'f.ts').length).toBe(1);
  });

  it('ST-WC-5 top-level statements', () => {
    const good =
      'export const A = Object.freeze({ a: 1, b: [1, -2] } as const);\nconst B = 5;\nconst C = () => 1;\nexport function f(): void {}\ninterface I { x: number }\nexport type { I };\nconst D: readonly number[] = Object.freeze([]);\nexport const E = Object.freeze({ B, f: Object.freeze({ g: secondsToTicks(A.a * 2) }), h: A[\'a\'] });\nexport class K { #s = 1; get s(): number { return this.#s; } }\nconst F = B * B + 1;';
    expect(scan5(good, 'f.ts')).toEqual([]);
    expect(scan5('f();', 'f.ts').length).toBe(1);
    expect(scan5('let x = 1;', 'f.ts').length).toBe(1);
    expect(scan5('var y = 1;', 'f.ts').length).toBe(1);
    expect(scan5('const z = new Uint8Array(4);', 'f.ts').length).toBe(1);
    expect(scan5('const w = g();', 'f.ts').length).toBe(1);
    expect(scan5('const v = Object.freeze(g());', 'f.ts').length).toBe(1);
    expect(scan5('const u = A.b();', 'f.ts').length).toBe(1);
    expect(scan5('const t = A[k];', 'f.ts').length).toBe(1);
    expect(scan5('for (;;) {}', 'f.ts').length).toBe(1);
  });

  it('ST-WC-6 reads comment trivia only: directives, inline config, coverage ignore', () => {
    for (const token of DIRECTIVE_TOKENS) {
      expect(scan6('// ' + token + '\nconst a = 1;', 'f.ts').length, token).toBe(1);
      expect(scan6('const a = 1; /* ' + token + ' */', 'f.ts').length, token).toBe(1);
      expect(scan6('const a = "' + token + '"; const b = `' + token + '`;', 'f.ts'), token).toEqual([]);
    }
    expect(scan6('/* ' + j('eslint', '-env node') + ' */\nconst a = 1;', 'f.ts').length).toBe(1);
    expect(scan6('// ' + j('v8', ' ignore next') + '\nconst a = 1;', 'f.ts').length).toBe(1);
    expect(scan6('// ' + j('istan', 'bul ignore next') + '\nconst a = 1;', 'f.ts').length).toBe(1);
    expect(scan6('// c8 is a tool\nconst a = "' + j('v8', ' ignore') + '";', 'f.ts')).toEqual([]);
  });

  it('ST-WC-7 throw, try, literal messages and the exponent operator', () => {
    const helper =
      'export function fail(message: string): never {\n  throw new InvariantError(message);\n}\nexport function failAt(message: string, n: number): never {\n  throw new InvariantError(Number.isInteger(n) && n >= 0 ? message + ": " + n : message);\n}\nexport function readProp(s: unknown): unknown {\n  try { return s; } catch { return undefined; }\n}';
    expect(scan7(helper, 'f.ts')).toEqual([]);
    expect(scan7('fail("a: b"); failAt(`a: b`, 3);', 'f.ts')).toEqual([]);
    expect(scan7('function g(): never { throw new InvariantError("x"); }', 'f.ts').length).toBe(1);
    expect(scan7('function fail(m: string): never { throw new Error(m); }', 'f.ts').length).toBe(1);
    expect(scan7('function fail(m: string): never { throw new InvariantError(m + other()); }', 'f.ts').length).toBe(1);
    expect(scan7('function g(): void { try { f(); } catch { f(); } }', 'f.ts').length).toBe(1);
    expect(scan7('fail(message);', 'f.ts').length).toBe(1);
    expect(scan7('failAt("a" + "b", 1);', 'f.ts').length).toBe(1);
    expect(scan7('const p = 2 ' + '**' + ' 3;', 'f.ts').length).toBe(1);
  });

  it('ST-WC-8 counted loops only, and no while, do, for-in, for-of, in, spread or array destructuring', () => {
    expect(scan8('for (let i = 0; i < n; i += 1) { f(i); } for (let k = 0; k < 3; k++) { f(k); }', 'f.ts')).toEqual([]);
    expect(scan8('while (a) { f(); }', 'f.ts').length).toBe(1);
    expect(scan8('do { f(); } while (a);', 'f.ts').length).toBe(1);
    expect(scan8('for (const k in o) { f(k); }', 'f.ts').length).toBe(1);
    expect(scan8('for (const x of xs) { f(x); }', 'f.ts').length).toBe(1);
    expect(scan8('for (;;) { f(); }', 'f.ts').length).toBe(1);
    expect(scan8('for (let i = 1; i < n; i += 1) { f(i); }', 'f.ts').length).toBe(1);
    expect(scan8('for (let i = 0; i <= n; i += 1) { f(i); }', 'f.ts').length).toBe(1);
    expect(scan8('for (let i = 0; i < n; i += 2) { f(i); }', 'f.ts').length).toBe(1);
    expect(scan8('for (let i = 0; j < n; i += 1) { f(i); }', 'f.ts').length).toBe(1);
    expect(scan8('const b = "a" in o;', 'f.ts').length).toBe(1);
    expect(scan8('const o2 = { ...o };', 'f.ts').length).toBe(1);
    expect(scan8('const a2 = [...a];', 'f.ts').length).toBe(1);
    expect(scan8('f(...a);', 'f.ts').length).toBe(1);
    expect(scan8('const [p, q] = pair;', 'f.ts').length).toBe(1);
    expect(scan8('const { p, q } = pair;', 'f.ts')).toEqual([]);
  });

  it('ST-WC-8 recursion among top-level functions', () => {
    expect(scanRecursion('function a(): void { b(); }\nfunction b(): void { a(); }', 'f.ts').length).toBe(1);
    expect(scanRecursion('function a(): void { a(); }', 'f.ts').length).toBe(1);
    expect(scanRecursion('const a = (): void => { b(); };\nconst b = (): void => { a(); };', 'f.ts').length).toBe(1);
    expect(scanRecursion('function a(): void { b(); }\nfunction b(): void { c(); }\nfunction c(): void {}', 'f.ts')).toEqual([]);
  });

  it('ST-WC-10 skipped, todo and focused tests', () => {
    const [s, t, o] = [j('sk', 'ip'), j('to', 'do'), j('on', 'ly')];
    for (const m of [s, t, o]) {
      expect(scan10('it.' + m + '("a", () => {});', 'f.ts').length, m).toBe(1);
      expect(scan10('describe.' + m + '("a", () => {});', 'f.ts').length, m).toBe(1);
    }
    expect(scan10(j('x', 'it') + '("a", () => {});', 'f.ts').length).toBe(1);
    expect(scan10(j('f', 'it') + '("a", () => {});', 'f.ts').length).toBe(1);
    expect(scan10('it("a", () => {}); describe("b", () => {}); const o = { ' + s + ': 1 };', 'f.ts')).toEqual([]);
  });

  it('ST-WC-13 readProp keys are string literals', () => {
    expect(scan13('readProp(a, "k"); readProp(b, `k`);', 'f.ts')).toEqual([]);
    expect(scan13('readProp(a, key);', 'f.ts').length).toBe(1);
    expect(scan13('readProp(a, "k" + "j");', 'f.ts').length).toBe(1);
    expect(scan13('readProp(a);', 'f.ts').length).toBe(1);
    expect(scan13('readProp(a, "k", 1);', 'f.ts').length).toBe(1);
  });

  it('ST-WC-14 element access has a literal key, a loop variable, or sits inside at', () => {
    expect(scan14('const a = xs[0]; const b = o["k"]; for (let i = 0; i < n; i += 1) { f(xs[i]); }', 'f.ts')).toEqual([]);
    expect(scan14('export function at<T>(items: ArrayLike<T>, index: number): T { return items[index] as T; }', 'f.ts')).toEqual([]);
    expect(scan14('const a = xs[k];', 'f.ts').length).toBe(1);
    expect(scan14('const a = xs[i + 1];', 'f.ts').length).toBe(1);
    expect(scan14('function g(i: number): number { return xs[i]; }', 'f.ts').length).toBe(1);
    expect(scan14('for (let i = 0; i < n; i += 1) { f(xs[j]); }', 'f.ts').length).toBe(1);
  });

  it('ST-WC-9 file inventory', () => {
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

  it('file inventory holds: product files, test files, nothing else (ST-WC-9)', () => {
    const names = readUnit(undefined).map((f) => f.relative);
    expect(show(scan9(names, true))).toEqual([]);
    expect(names.length).toBeGreaterThan(PRODUCT_NAMES.length);
  });

  it('ST-WC-1 closed import set', () => {
    expect(show(allRules(products, scan1))).toEqual([]);
  });

  it('ST-WC-2 no import cycle among the files', () => {
    const graph = new Map<string, string[]>();
    for (const f of products) graph.set(f.relative.replace(/\.ts$/, ''), importedNames(f.text, f.relative));
    expect(graph.size).toBe(PRODUCT_NAMES.length);
    expect(findCycle(graph)).toBeNull();
  });

  it('ST-WC-3 no forbidden identifier', () => {
    expect(show(allRules(products, scan3))).toEqual([]);
  });

  it('ST-WC-4 only the allowed members of the global namespaces', () => {
    expect(show(allRules(products, scan4))).toEqual([]);
  });

  it('ST-WC-5 no top-level side effect and no module state', () => {
    expect(show(allRules(products, scan5))).toEqual([]);
  });

  it('ST-WC-6 no directive, inline-config or coverage-ignore comment (tests included)', () => {
    const all = [...products, ...testFiles()];
    expect(all.length).toBeGreaterThan(PRODUCT_NAMES.length);
    expect(show(allRules(all, scan6))).toEqual([]);
  });

  it('ST-WC-7 throw, try and literal messages', () => {
    expect(show(allRules(products, scan7))).toEqual([]);
  });

  it('ST-WC-7 collects every literal passed to fail and failAt and checks the message pattern', () => {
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
    // The widened pattern, after removing a final ': <digits>'.
    const pattern = /^[A-Za-z][A-Za-z0-9 ,.:'()_-]*$/;
    for (const m of messages) expect(pattern.test(m.replace(/: [0-9]{1,10}$/, '')), m).toBe(true);
    for (const bad of ['a\nb', '1abc', 'a/b']) expect(pattern.test(bad)).toBe(false);
  });

  it('ST-WC-8 counted loops only, no spread or destructuring, and no recursion', () => {
    expect(show(allRules(products, scan8))).toEqual([]);
    expect(show(allRules(products, scanRecursion))).toEqual([]);
  });

  it('ST-WC-10 no skipped, todo or focused test', () => {
    const tests = testFiles();
    expect(tests.length).toBeGreaterThan(3);
    expect(show(allRules(tests, scan10))).toEqual([]);
  });

  it('ST-WC-13 readProp keys are literals', () => {
    expect(show(allRules(products, scan13))).toEqual([]);
  });

  it('ST-WC-14 element access has a literal key or a loop variable', () => {
    expect(show(allRules(products, scan14))).toEqual([]);
  });
});

describe(UNIT_LABEL + ': helper block markers', () => {
  it('holds exactly five functions between its markers, once, in the helper file', () => {
    const text = ts.sys.readFile(repoRoot() + '/' + UNIT_DIR + '/' + HELPER_FILE) ?? '';
    const begin = j('// >>> ', 'helper block ', 'begin');
    const end = j('// <<< ', 'helper block ', 'end');
    expect(text.split(begin).length).toBe(2);
    expect(text.split(end).length).toBe(2);
    const block = text.slice(text.indexOf(begin), text.indexOf(end) + end.length);
    const names: string[] = [];
    for (const s of parse(block, 'block.ts').statements) {
      if (ts.isFunctionDeclaration(s) && s.name !== undefined) names.push(s.name.text);
    }
    expect(names).toEqual(['fail', 'failAt', 'at', 'readProp', 'isBoundedNumber']);
  });
});
// <<< scan kit end

// ---- unit rules outside the shared kit ----

interface CallSite {
  readonly receiver: string;
  readonly owner: string;
}

interface ImportRow {
  readonly kind: 'import' | 'export';
  readonly typeOnly: boolean;
  readonly spec: string;
  readonly name: string;
}

// Every named binding of every import and export declaration with a specifier, one row each.
function importRows(text: string, file: string): ImportRow[] {
  const sf = parse(text, file);
  const out: ImportRow[] = [];
  for (const s of sf.statements) {
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)) {
      const clause = s.importClause;
      const bindings = clause?.namedBindings;
      if (clause !== undefined && bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const e of bindings.elements) {
          out.push({ kind: 'import', typeOnly: clause.isTypeOnly || e.isTypeOnly, spec: s.moduleSpecifier.text, name: e.name.text });
        }
      }
    }
    if (ts.isExportDeclaration(s) && s.moduleSpecifier !== undefined && ts.isStringLiteral(s.moduleSpecifier)) {
      const bindings = s.exportClause;
      if (bindings !== undefined && ts.isNamedExports(bindings)) {
        for (const e of bindings.elements) {
          out.push({ kind: 'export', typeOnly: s.isTypeOnly || e.isTypeOnly, spec: s.moduleSpecifier.text, name: e.name.text });
        }
      }
    }
  }
  return out;
}

const row = (r: ImportRow): string => (r.typeOnly ? 'type ' : 'value ') + r.kind + ' ' + r.spec + ' ' + r.name;

// The nearest enclosing function declaration or method name, or '' for none.
function methodOrFunctionName(node: ts.Node): string {
  for (let p: ts.Node | undefined = node.parent; p !== undefined; p = p.parent) {
    if (ts.isFunctionDeclaration(p) && p.name !== undefined) return p.name.text;
    if (ts.isMethodDeclaration(p)) return p.name.getText();
  }
  return '';
}

// The literal arguments of fail and failAt calls of one file, with the enclosing function name.
function failLiterals(text: string, file: string): Array<{ readonly message: string; readonly owner: string; readonly callee: string }> {
  const sf = parse(text, file);
  const out: Array<{ message: string; owner: string; callee: string }> = [];
  walk(sf, (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && (n.expression.text === 'fail' || n.expression.text === 'failAt')) {
      const first = n.arguments[0];
      if (first !== undefined && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) {
        out.push({ message: first.text, owner: methodOrFunctionName(n), callee: n.expression.text });
      }
    }
  });
  return out;
}

// ST-RE-15: no any, non-null assertion, cast other than as const, angle-bracket cast, enum,
// namespace or parameter property.
function scanTypes(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    const add = (detail: string): void => {
      out.push({ rule: 'ST-RE-15', file, line: lineOf(sf, n), detail });
    };
    if (n.kind === ts.SyntaxKind.AnyKeyword) add('any');
    if (ts.isNonNullExpression(n)) add('non-null assertion');
    if (ts.isTypeAssertionExpression(n)) add('angle-bracket cast');
    if (ts.isAsExpression(n) && !(ts.isTypeReferenceNode(n.type) && n.type.typeName.getText(sf) === 'const')) add('cast');
    if (ts.isEnumDeclaration(n)) add('enum');
    if (ts.isModuleDeclaration(n)) add('namespace');
    if (ts.isParameter(n) && n.modifiers !== undefined && n.modifiers.length > 0) add('parameter property');
  });
  return out;
}

// ST-RE-16: a function with a type-predicate return calls only readProp, Number.isSafeInteger and
// Number.isInteger, and contains no cast. Returns the findings and the names of the predicates.
function scanPredicates(text: string, file: string): { readonly findings: Finding[]; readonly names: string[] } {
  const sf = parse(text, file);
  const findings: Finding[] = [];
  const names: string[] = [];
  walk(sf, (n) => {
    if (!ts.isFunctionDeclaration(n) || n.type === undefined || !ts.isTypePredicateNode(n.type) || n.name === undefined) return;
    names.push(n.name.text);
    walk(n, (m) => {
      if (ts.isCallExpression(m)) {
        const callee = m.expression.getText(sf);
        if (!['readProp', 'Number.isSafeInteger', 'Number.isInteger'].includes(callee)) {
          findings.push({ rule: 'ST-RE-16', file, line: lineOf(sf, m), detail: 'predicate calls ' + callee });
        }
      }
      if (ts.isAsExpression(m) || ts.isTypeAssertionExpression(m)) findings.push({ rule: 'ST-RE-16', file, line: lineOf(sf, m), detail: 'predicate with a cast' });
    });
  });
  return { findings, names: names.sort() };
}

// ST-RE-17: readKey is declared once and called only inside readIndexed.
function scanReadKey(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  let declared = 0;
  walk(sf, (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === 'readKey') declared += 1;
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'readKey' && methodOrFunctionName(n) !== 'readIndexed') {
      out.push({ rule: 'ST-RE-17', file, line: lineOf(sf, n), detail: 'readKey called outside readIndexed' });
    }
  });
  if (declared !== 1) out.push({ rule: 'ST-RE-17', file, line: 0, detail: 'readKey declared ' + declared + ' times' });
  return out;
}

function publicMembers(text: string, file: string, className: string): string[] {
  const sf = parse(text, file);
  const names: string[] = [];
  walk(sf, (n) => {
    if (ts.isClassDeclaration(n) && n.name?.text === className) {
      for (const m of n.members) {
        if (ts.isMethodDeclaration(m) && !(ts.getCombinedModifierFlags(m) & ts.ModifierFlags.Private)) names.push(m.name.getText(sf));
      }
    }
  });
  return names.sort();
}

// The calls of a method name (for example emit) with the receiver text and the enclosing function.
function memberCalls(text: string, file: string, member: string): CallSite[] {
  const sf = parse(text, file);
  const out: CallSite[] = [];
  walk(sf, (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === member) {
      out.push({ receiver: n.expression.expression.getText(sf), owner: methodOrFunctionName(n) });
    }
  });
  return out;
}

const SIM = j('.', './sim-core/index');
const EXPECTED_IMPORTS: ReadonlyMap<string, readonly string[]> = new Map([
  ['round-stats.ts', ['value import ' + SIM + ' InvariantError']],
  ['stats-tracker.ts', [
    'type import ./round-stats RoundStats', 'type import ./round-stats SessionCounters', 'value import ' + SIM + ' isSimEvent',
    'value import ./round-stats STATS_CONFIG', 'value import ./round-stats addDamage', 'value import ./round-stats bump',
    'value import ./round-stats computeAccuracy', 'value import ./round-stats fail', 'value import ./round-stats isCounter',
    'value import ./round-stats readIndexed', 'value import ./round-stats readProp',
  ]],
  ['index.ts', ['type export ./round-stats RoundStats', 'type export ./round-stats SessionCounters', 'value export ./stats-tracker StatsTracker']],
]);

// ST-RE-1: the rows of one file, compared with the expected list (a pure function of text and name).
function scanImportRows(text: string, file: string): Finding[] {
  const expected = EXPECTED_IMPORTS.get(file);
  if (expected === undefined) return [{ rule: 'ST-RE-1', file, line: 0, detail: 'no expected import list for this file' }];
  const got = importRows(text, file).map(row).sort();
  const want = [...expected].sort();
  const out: Finding[] = [];
  for (const g of got) if (!want.includes(g)) out.push({ rule: 'ST-RE-1', file, line: 0, detail: 'unexpected ' + g });
  for (const w of want) if (!got.includes(w)) out.push({ rule: 'ST-RE-1', file, line: 0, detail: 'missing ' + w });
  return out;
}

const EXPECTED_MESSAGES: readonly string[] = ['StatsTracker: session counters are not usable', 'internal: index out of range'];
const EXPECTED_CALL_SITES = 2;

// ST-RE-5: the exact set of literals, the call-site count and the pattern, over a list of files.
function scanMessages(files: readonly SourceFile[], expected: readonly string[], sites: number): Finding[] {
  const out: Finding[] = [];
  const all = files.flatMap((f) => failLiterals(f.text, f.relative));
  const distinct = [...new Set(all.map((x) => x.message))].sort();
  if (JSON.stringify(distinct) !== JSON.stringify([...expected].sort())) {
    out.push({ rule: 'ST-RE-5', file: UNIT_DIR, line: 0, detail: 'literals ' + JSON.stringify(distinct) });
  }
  if (all.length !== sites) out.push({ rule: 'ST-RE-5', file: UNIT_DIR, line: 0, detail: 'call sites ' + all.length });
  if (all.some((x) => x.callee === 'failAt')) out.push({ rule: 'ST-RE-5', file: UNIT_DIR, line: 0, detail: 'failAt has a call site' });
  const pattern = /^[A-Za-z][A-Za-z0-9 ,.:'()_-]*$/;
  for (const x of all) if (!pattern.test(x.message)) out.push({ rule: 'ST-RE-5', file: UNIT_DIR, line: 0, detail: 'pattern ' + x.message });
  return out;
}

// ST-RE-22 (match-stats part): the counting functions contain no fail call and no loop.
function scanNoFail(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const names = new Set(['finishRound', 'round', 'session', 'bump', 'addDamage', 'computeAccuracy']);
  walk(sf, (n) => {
    const named = (ts.isFunctionDeclaration(n) && n.name !== undefined && names.has(n.name.text)) || (ts.isMethodDeclaration(n) && names.has(n.name.getText(sf)));
    if (!named) return;
    walk(n, (m) => {
      if (ts.isCallExpression(m) && ts.isIdentifier(m.expression) && (m.expression.text === 'fail' || m.expression.text === 'failAt')) {
        out.push({ rule: 'ST-RE-22', file, line: lineOf(sf, m), detail: 'fail in a counting function' });
      }
    });
  });
  return out;
}

describe('match-stats scan fixtures: every unit rule flags its failing sample and passes its good sample (T-RE-143)', () => {
  it('ST-RE-1 per-file import lists', () => {
    const text = "import { InvariantError } fr" + "om '" + SIM + "';";
    expect(scanImportRows(text, 'round-stats.ts')).toEqual([]);
    expect(scanImportRows(text + "\nimport { x } fr" + "om './other';", 'round-stats.ts').length).toBe(1);
    expect(scanImportRows('', 'round-stats.ts').length).toBe(1);
    expect(scanImportRows(text, 'unknown.ts').length).toBe(1);
  });

  it('ST-RE-5 literal sets and call sites', () => {
    const file = (text: string): SourceFile[] => [{ relative: 'a.ts', text }];
    const one = "function f(): void { fail('StatsTracker: session counters are not usable'); }";
    expect(scanMessages(file(one), ['StatsTracker: session counters are not usable'], 1)).toEqual([]);
    expect(scanMessages(file(one), ['other'], 1).length).toBeGreaterThan(0);
    expect(scanMessages(file(one), ['StatsTracker: session counters are not usable'], 2).length).toBe(1);
    expect(scanMessages(file("function f(): void { failAt('a b', 1); }"), ['a b'], 1).length).toBe(1);
  });

  it('ST-RE-15, 16, 17 types, predicates and the readKey alias', () => {
    expect(scanTypes('const a = { b: 1 } as const;', 'f.ts')).toEqual([]);
    for (const bad of ['const a: any = 1;', 'const a = b!;', 'const a = b as number;', 'enum E { A }']) expect(scanTypes(bad, 'f.ts').length, bad).toBe(1);
    expect(scanPredicates('function isCounter(v: unknown): v is number { return Number.isSafeInteger(v); }', 'f.ts').names).toEqual(['isCounter']);
    expect(scanPredicates('function isX(v: unknown): v is number { return other(v); }', 'f.ts').findings.length).toBe(1);
    const good = 'const readKey = readProp;\nfunction readIndexed(s: unknown, i: number): unknown { return readKey(s, String(i)); }';
    expect(scanReadKey(good, 'f.ts')).toEqual([]);
    expect(scanReadKey(good + '\nfunction o(): unknown { return readKey(a, "k"); }', 'f.ts').length).toBe(1);
  });

  it('ST-RE-20 and ST-RE-22 members and counting functions', () => {
    const cls = 'class StatsTracker { onEvents(): void {} round(): void {} private fold(): void {} }';
    expect(publicMembers(cls, 'f.ts', 'StatsTracker')).toEqual(['onEvents', 'round']);
    expect(scanNoFail('function bump(n: number): number { return n + 1; }', 'f.ts')).toEqual([]);
    expect(scanNoFail("function bump(n: number): number { fail('x'); return n; }", 'f.ts').length).toBe(1);
    expect(scanNoFail("class T { round(): void { fail('x'); } }", 'f.ts').length).toBe(1);
  });
});

describe('match-stats unit rules on the real files', () => {
  const products = productFiles();
  const text = (name: string): string => products.find((f) => f.relative === name + '.ts')?.text ?? '';

  it('ST-RE-1 the import list of every product file is exactly the module map', () => {
    expect(products).toHaveLength(3);
    expect(show(allRules(products, scanImportRows))).toEqual([]);
  });

  it('ST-RE-5 the literal set is the two messages of the match-stats directory, from two call sites', () => {
    expect(show(scanMessages(products, EXPECTED_MESSAGES, EXPECTED_CALL_SITES))).toEqual([]);
    expect(MIN_MESSAGES).toBe(EXPECTED_CALL_SITES);
  });

  it('ST-RE-7 the directory emits, drains and clears nothing', () => {
    for (const member of ['emit', 'drain', 'clear']) {
      expect(products.flatMap((f) => memberCalls(f.text, f.relative, member))).toEqual([]);
    }
  });

  it('ST-RE-15 no any, cast, non-null, enum, namespace or parameter property', () => {
    expect(show(allRules(products, scanTypes))).toEqual([]);
  });

  it('ST-RE-16 the one predicate calls only Number.isSafeInteger', () => {
    const names: string[] = [];
    for (const f of products) {
      const r = scanPredicates(f.text, f.relative);
      expect(show(r.findings)).toEqual([]);
      names.push(...r.names);
    }
    expect(names).toEqual(['isCounter']);
  });

  it('ST-RE-17 readKey is declared once and used only by readIndexed', () => {
    expect(show(scanReadKey(text('round-stats'), 'round-stats.ts'))).toEqual([]);
  });

  it('ST-RE-20 the public members of StatsTracker', () => {
    expect(publicMembers(text('stats-tracker'), 'stats-tracker.ts', 'StatsTracker')).toEqual([
      'finishRound', 'onEvents', 'resetRound', 'round', 'session',
    ]);
  });

  it('ST-RE-22 the counting functions hold no fail call', () => {
    expect(show(allRules(products, scanNoFail))).toEqual([]);
  });

  it('the only Math member is none: match-stats uses no Math at all (ST-RE-3)', () => {
    for (const f of products) {
      walk(parse(f.text, f.relative), (n) => {
        if (ts.isIdentifier(n) && n.text === 'Math') expect(f.relative).toBe('never');
      });
    }
  });
});
