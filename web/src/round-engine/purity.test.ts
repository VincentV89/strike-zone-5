// Build-time scans of the round-engine sources (ST-RE-1 to ST-RE-23; requirements SEC-RE-01 to
// SEC-RE-18; decisions SDD-RE-1 to SDD-RE-20; amendments AM-SDD-RE-1 to AM-SDD-RE-13).
//
// Lint covers only five globals and three properties and a source comment can switch it off, so
// this file parses the sources with the TypeScript compiler API and checks syntax, not text. The
// scan code is one marked block, identical in weapons, combat, bot-ai, bot-director, round-engine
// and match-stats, and a test below compares the six copies. There is deliberately no shared
// helper module: a non-test file in this directory would count as product code (rule
// core-dirs-no-non-test-helper-files).
//
// Fixtures that hold import text, directive tokens or forbidden words are assembled from
// fragments at run time, so this file stays clean under its own scans and under the repository
// scans. These scans have never run: no `typescript` package is installed in the build runtime,
// so a rule that misfires at the first real install is repaired in the rule or its fixture, never
// in the scanned source.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT_DIR = 'web/src/round-engine';
const UNIT_LABEL = 'round-engine';
// Literal messages of fail and failAt in the product files of this directory (a floor, so a scan
// that sees none fails; ST-RE-5 asserts the exact set and the exact count): create 5, buildRound 2,
// combatStep 1, resolveEndCondition 1 and the helper block 1.
const MIN_MESSAGES = 10;
// The file that holds the shared helper block.
const HELPER_FILE = 'round-config.ts';

const PRODUCT_NAMES: readonly string[] = [
  'round-config',
  'end-condition',
  'game-view',
  'round-parts',
  'tick-pipeline',
  'round-engine',
  'index',
];

// Specifiers allowed besides the files of the unit: the index files of lower units and of
// match-stats (same layer, no edge back), by relative path.
const ALLOWED_EXTERNAL: readonly string[] = [
  ['.', '.', '/sim-core/index'].join(''),
  ['.', '.', '/player/index'].join(''),
  ['.', '.', '/bot-director/index'].join(''),
  ['.', '.', '/combat/index'].join(''),
  ['.', '.', '/match-stats/index'].join(''),
  ['.', '.', '/match-setup/index'].join(''),
  ['.', '.', '/quality-profile/index'].join(''),
  ['.', '.', '/maps/index'].join(''),
  ['.', '.', '/settings/index'].join(''),
];
// Specifiers that may be imported as types only: none (ST-RE-1 lists the names per file).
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

describe('round-engine: the copies that must stay identical (ST-RE-12, ST-RE-23, T-RE-142, T-RE-144)', () => {
  const read = (path: string): string => ts.sys.readFile(repoRoot() + '/' + path) ?? '';
  const between = (text: string, begin: string, end: string): string =>
    text.slice(text.indexOf(begin), text.indexOf(end) + end.length);

  it('keeps the helper block text-identical in six files (ST-RE-12)', () => {
    const begin = j('// >>> ', 'helper block ', 'begin');
    const end = j('// <<< ', 'helper block ', 'end');
    const paths = [
      'web/src/weapons/weapon-specs.ts',
      'web/src/combat/combat-config.ts',
      'web/src/bot-ai/bot-config.ts',
      'web/src/bot-director/director-config.ts',
      UNIT_DIR + '/' + HELPER_FILE,
      'web/src/match-stats/round-stats.ts',
    ];
    const copies = paths.map(read);
    // A missing copy fails the test, it never skips.
    paths.forEach((path, i) => expect(copies[i]?.split(begin).length, path).toBe(2));
    const first = between(copies[0] ?? '', begin, end);
    expect(first.length).toBeGreaterThan(400);
    paths.forEach((path, i) => expect(between(copies[i] ?? '', begin, end), path).toBe(first));
  });

  it('keeps the scan kit text-identical in six files (ST-RE-12); no literal length is asserted', () => {
    const begin = j('// >>> ', 'scan kit ', 'begin');
    const end = j('// <<< ', 'scan kit ', 'end');
    const paths = [
      'web/src/weapons/purity.test.ts',
      'web/src/combat/purity.test.ts',
      'web/src/bot-ai/purity.test.ts',
      'web/src/bot-director/purity.test.ts',
      UNIT_DIR + '/purity.test.ts',
      'web/src/match-stats/purity.test.ts',
    ];
    const copies = paths.map(read);
    paths.forEach((path, i) => expect(copies[i]?.split(begin).length, path).toBe(2));
    const first = between(copies[0] ?? '', begin, end);
    expect(first.length).toBeGreaterThan(5000);
    paths.forEach((path, i) => expect(between(copies[i] ?? '', begin, end), path).toBe(first));
  });

  it('keeps fixture F1 text-identical in every test file that holds it', () => {
    const begin = j('// >>> ', 'fixture F1 ', 'begin');
    const end = j('// <<< ', 'fixture F1 ', 'end');
    const paths = [
      UNIT_DIR + '/round-parts.test.ts',
      UNIT_DIR + '/round-engine.test.ts',
      UNIT_DIR + '/scenarios.test.ts',
    ];
    const copies = paths.map(read);
    paths.forEach((path, i) => expect(copies[i]?.split(begin).length, path).toBe(2));
    const first = between(copies[0] ?? '', begin, end);
    expect(first.length).toBeGreaterThan(1000);
    paths.forEach((path, i) => expect(between(copies[i] ?? '', begin, end), path).toBe(first));
  });

  it('keeps isCounter, bump, readKey, readIndexed and SATURATION identical in both directories (ST-RE-23)', () => {
    const a = read(UNIT_DIR + '/' + HELPER_FILE);
    const b = read('web/src/match-stats/round-stats.ts');
    const declarations = (text: string, file: string): string[] => {
      const sf = parse(text, file);
      const out: string[] = [];
      for (const s of sf.statements) {
        if (ts.isFunctionDeclaration(s) && s.name !== undefined && ['isCounter', 'bump', 'readIndexed'].includes(s.name.text)) {
          out.push(s.getText(sf));
        }
        if (ts.isVariableStatement(s)) {
          for (const d of s.declarationList.declarations) {
            if (ts.isIdentifier(d.name) && (d.name.text === 'readKey' || d.name.text === 'SATURATION')) out.push(s.getText(sf));
          }
        }
      }
      return out.sort();
    };
    const first = declarations(a, 'a.ts');
    expect(first).toHaveLength(5);
    expect(declarations(b, 'b.ts')).toEqual(first);
    const saturation = j('9_007_199_254', '_740_991');
    expect(a.split(saturation).length).toBe(2);
    expect(b.split(saturation).length).toBe(2);
  });
});

// ---- unit rules outside the shared kit ----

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
const SIM = j('.', './sim-core/index');
const PLAYER = j('.', './player/index');
const BOTS = j('.', './bot-director/index');
const COMBAT = j('.', './combat/index');
const STATS = j('.', './match-stats/index');
const SETUP = j('.', './match-setup/index');
const QUALITY = j('.', './quality-profile/index');
const MAPS = j('.', './maps/index');
const SETTINGS = j('.', './settings/index');

// ST-RE-1 (refined): the per-file value and type lists of the module map.
const EXPECTED_IMPORTS: ReadonlyMap<string, readonly string[]> = new Map([
  ['end-condition.ts', ['value import ./round-config fail', 'value import ./round-config isBoundedNumber', 'value import ./round-config isCounter', 'value import ./round-config readProp']],
  ['game-view.ts', ['type import ' + BOTS + ' BotView', 'type import ' + STATS + ' RoundStats', 'type import ' + STATS + ' SessionCounters', 'type import ' + PLAYER + ' PlayerView', 'type import ./end-condition EndCondition', 'type import ./round-config Phase']],
  ['round-config.ts', ['value import ' + PLAYER + ' PLAYER_CONFIG', 'value import ' + SIM + ' InvariantError', 'value import ' + SIM + ' secondsToTicks']],
  ['index.ts', [
    'type export ' + BOTS + ' BotView', 'type export ' + STATS + ' RoundStats', 'type export ' + STATS + ' SessionCounters',
    'type export ' + PLAYER + ' PlayerView', 'type export ' + PLAYER + ' WeaponView', 'type export ' + SIM + ' SimEvent',
    'type export ' + SIM + ' Vec3', 'type export ./end-condition EndCondition', 'type export ./game-view GameView',
    'type export ./game-view RoundResultView', 'type export ./game-view TimerView', 'type export ./round-config Phase',
    'type export ./round-engine RoundArgs', 'type export ./round-engine RoundDiagnostics',
    'value export ./end-condition resolveEndCondition', 'value export ./round-engine RoundEngine',
  ]],
  ['round-parts.ts', [
    'type import ' + BOTS + ' BotContext', 'type import ' + BOTS + ' ShotRequest', 'type import ' + MAPS + ' MapDefinition',
    'type import ' + MAPS + ' MapRuntime', 'type import ' + MAPS + ' SpawnPoint', 'type import ' + SETUP + ' SessionConfig',
    'type import ' + STATS + ' StatsTracker', 'type import ' + PLAYER + ' PlayerState', 'type import ' + QUALITY + ' QualityProfile',
    'type import ' + SETTINGS + ' Settings', 'type import ' + SIM + ' Rng', 'type import ' + SIM + ' SimEvent', 'type import ' + SIM + ' Vec3',
    'type import ./end-condition EndCondition', 'type import ./round-config Phase',
    'value import ' + BOTS + ' BotDirector', 'value import ' + BOTS + ' spawnBots', 'value import ' + COMBAT + ' DamageLedger',
    'value import ' + SETUP + ' isBotCount', 'value import ' + SETUP + ' isDifficulty', 'value import ' + PLAYER + ' PLAYER_CONFIG',
    'value import ' + PLAYER + ' createPlayer', 'value import ' + QUALITY + ' getQualityProfile', 'value import ' + SIM + ' EventLog',
    'value import ' + SIM + ' createRng', 'value import ./round-config ROUND_CONFIG', 'value import ./round-config at',
    'value import ./round-config fail', 'value import ./round-config readIndexed', 'value import ./round-config readProp',
  ]],
  ['tick-pipeline.ts', [
    'type import ' + BOTS + ' BotView', 'type import ' + MAPS + ' MapRuntime', 'type import ' + PLAYER + ' PlayerView',
    'type import ' + SETTINGS + ' Settings', 'type import ' + SIM + ' SimEvent', 'type import ./end-condition EndCondition',
    'type import ./game-view GameView', 'type import ./game-view RoundResultView', 'type import ./round-config Phase',
    'type import ./round-config Trigger', 'type import ./round-parts NoiseEvent', 'type import ./round-parts RoundParts',
    'value import ' + COMBAT + ' applyShot', 'value import ' + COMBAT + ' resolveShot', 'value import ' + PLAYER + ' playerView',
    'value import ' + PLAYER + ' stepPlayer', 'value import ' + SIM + ' normalizeSimInput', 'value import ./end-condition resolveEndCondition',
    'value import ./game-view buildResult', 'value import ./game-view buildView', 'value import ./round-config ROUND_CONFIG',
    'value import ./round-config at', 'value import ./round-config fail', 'value import ./round-config nextPhase',
    'value import ./round-parts botTargetOf', 'value import ./round-parts emitPlayerShot', 'value import ./round-parts endedEvent',
    'value import ./round-parts phaseEvent',
  ]],
  ['round-engine.ts', [
    'type import ' + MAPS + ' MapDefinition', 'type import ' + MAPS + ' MapRuntime', 'type import ' + SETUP + ' SessionConfig',
    'type import ' + STATS + ' SessionCounters', 'type import ' + QUALITY + ' QualityProfile', 'type import ' + SETTINGS + ' Settings',
    'type import ./game-view GameView', 'type import ./game-view RoundResultView', 'type import ./round-config Phase',
    'type import ./round-parts RoundParts',
    'value import ' + MAPS + ' buildMapRuntime', 'value import ' + STATS + ' StatsTracker', 'value import ' + PLAYER + ' applyPlayerSettings',
    'value import ' + PLAYER + ' playerView', 'value import ' + SETTINGS + ' normalizeSettings', 'value import ' + SIM + ' EventLog',
    'value import ' + SIM + ' secondsToTicks', 'value import ./game-view buildView', 'value import ./round-config ROUND_CONFIG',
    'value import ./round-config bump', 'value import ./round-config fail', 'value import ./round-config isCounter',
    'value import ./round-config isObjectLike', 'value import ./round-config readProp', 'value import ./round-parts buildRound',
    'value import ./round-parts copyConfig', 'value import ./round-parts emitAll', 'value import ./round-parts isMapLike',
    'value import ./round-parts phaseEvent', 'value import ./round-parts resolveProfile', 'value import ./tick-pipeline assembleStep',
    'value import ./tick-pipeline runPhase',
  ]],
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

// The nearest enclosing function declaration or method name, or '' for none.
function methodOrFunctionName(node: ts.Node): string {
  for (let p: ts.Node | undefined = node.parent; p !== undefined; p = p.parent) {
    if (ts.isFunctionDeclaration(p) && p.name !== undefined) return p.name.text;
    if (ts.isMethodDeclaration(p)) return p.name.getText();
  }
  return '';
}

const EXPECTED_MESSAGES: readonly string[] = [
  "RoundEngine.create: args is not an object",
  "RoundEngine.create: config is not usable",
  "RoundEngine.create: map has no player spawn point",
  "RoundEngine.create: map is not an object",
  "RoundEngine.create: roster size differs from the bot count",
  "RoundEngine.create: seed must be an integer",
  "RoundEngine.create: session counters are not usable",
  "RoundEngine.step: bot shot has no ShotFired event",
  "internal: index out of range",
  "resolveEndCondition: input is out of domain",
];
const EXPECTED_CALL_SITES = 10;

// ST-RE-5: the exact set of literals, the call-site count and the pattern, over a list of files.
function scanMessages(files: readonly SourceFile[], expected: readonly string[], sites: number): Finding[] {
  const out: Finding[] = [];
  const all = files.flatMap((f) => failLiterals(f.text, f.relative));
  const distinct = [...new Set(all.map((x) => x.message))].sort();
  const want = [...expected].sort();
  if (JSON.stringify(distinct) !== JSON.stringify(want)) {
    out.push({ rule: 'ST-RE-5', file: UNIT_DIR, line: 0, detail: 'literals ' + JSON.stringify(distinct) });
  }
  if (all.length !== sites) out.push({ rule: 'ST-RE-5', file: UNIT_DIR, line: 0, detail: 'call sites ' + all.length });
  if (all.some((x) => x.callee === 'failAt')) out.push({ rule: 'ST-RE-5', file: UNIT_DIR, line: 0, detail: 'failAt has a call site' });
  const pattern = /^[A-Za-z][A-Za-z0-9 ,.:'()_-]*$/;
  for (const x of all) if (!pattern.test(x.message)) out.push({ rule: 'ST-RE-5', file: UNIT_DIR, line: 0, detail: 'pattern ' + x.message });
  return out;
}

function classMethod(sf: ts.SourceFile, className: string, name: string): ts.MethodDeclaration | null {
  const found: ts.MethodDeclaration[] = [];
  walk(sf, (n) => {
    if (ts.isMethodDeclaration(n) && n.name.getText(sf) === name && ts.isClassDeclaration(n.parent) && n.parent.name?.text === className) found.push(n);
  });
  return found[0] ?? null;
}

const STEP_NEEDLES: readonly string[] = [
  'if (this.inert)', "this.phase === 'Ended'", 'this.tick >= ROUND_CONFIG.MAX_TICK', 'this.inert = true', 'runPhase(',
  'assembleStep(', j('// >>> ', 'commit begin'), j('// <<< ', 'commit end'), 'emitAll(this.log, next.relay)', 'this.inert = false',
];
const RESET_NEEDLES: readonly string[] = [
  'new StatsTracker(', 'buildRound(', 'buildView(', j('// >>> ', 'commit begin'), j('// <<< ', 'commit end'), 'this.log.clear()', 'emitAll(this.log',
];
const APPLY_NEEDLES: readonly string[] = [
  'normalizeSettings(', 'resolveProfile(', 'if (this.inert)', 'this.inert = true', 'applyPlayerSettings(', 'setProfile(', 'playerView(',
  'buildView(', j('// >>> ', 'commit begin'), 'this.inert = false',
];

// ST-RE-6: the statement order of step, reset and applySettings.
function scanOrder(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const add = (n: ts.Node | null, detail: string): void => {
    out.push({ rule: 'ST-RE-6', file, line: n === null ? 0 : lineOf(sf, n), detail });
  };
  const check = (name: string, needles: readonly string[], lastStatement: string | null, once: readonly string[], afterInert: readonly string[]): void => {
    const method = classMethod(sf, 'RoundEngine', name);
    if (method === null || method.body === undefined) {
      add(null, 'no method ' + name);
      return;
    }
    const body = method.body;
    const bodyText = body.getText(sf);
    let last = -1;
    for (const needle of needles) {
      const at = bodyText.indexOf(needle, last + 1);
      if (at <= last) add(method, name + ' statement order: ' + needle);
      else last = at;
    }
    for (const needle of once) if (bodyText.split(needle).length !== 2) add(method, name + ' needs exactly one ' + needle);
    const inert = bodyText.indexOf('this.inert = true');
    for (const needle of afterInert) {
      if (bodyText.indexOf(needle) < inert) add(method, name + ': ' + needle + ' before this.inert = true');
    }
    walk(body, (n) => {
      if (ts.isTryStatement(n)) add(n, name + ' has a try');
      if (ts.isReturnStatement(n) && inert >= 0 && n.getStart(sf) - body.getStart(sf) > inert) add(n, name + ': return after this.inert = true');
    });
    if (lastStatement !== null) {
      const final = body.statements[body.statements.length - 1];
      if (final === undefined || final.getText(sf) !== lastStatement) add(method, name + ': the last statement is not ' + lastStatement);
    }
  };
  check('step', STEP_NEEDLES, 'this.inert = false;', ['this.inert = true', 'runPhase(', 'assembleStep(', 'emitAll(', 'this.inert = false'], ['runPhase(']);
  check('reset', RESET_NEEDLES, null, ['new StatsTracker(', 'buildRound(', 'this.log.clear()'], []);
  check('applySettings', APPLY_NEEDLES, 'this.inert = false;', ['applyPlayerSettings(', 'setProfile(', 'this.inert = true'], ['applyPlayerSettings(', 'setProfile(']);
  return out;
}

interface CallSite {
  readonly receiver: string;
  readonly owner: string;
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

// ST-RE-7: emit sites, drain sites, clear sites and the only object literals with a type key.
function scanEmitDrain(files: readonly SourceFile[]): Finding[] {
  const out: Finding[] = [];
  const add = (detail: string): void => {
    out.push({ rule: 'ST-RE-7', file: UNIT_DIR, line: 0, detail });
  };
  const emits = files.flatMap((f) => memberCalls(f.text, f.relative, 'emit')).map((c) => c.owner + ':' + c.receiver).sort();
  if (JSON.stringify(emits) !== JSON.stringify(['emitAll:log', 'emitPlayerShot:tickLog', 'emitPlayerShot:tickLog'])) add('emit sites ' + JSON.stringify(emits));
  const drains = files.flatMap((f) => memberCalls(f.text, f.relative, 'drain')).map((c) => c.owner + ':' + c.receiver);
  if (JSON.stringify(drains) !== JSON.stringify(['combatStep:tickLog', 'combatStep:tickLog'])) add('drain sites ' + JSON.stringify(drains));
  const clears = files.flatMap((f) => memberCalls(f.text, f.relative, 'clear')).map((c) => c.owner + ':' + c.receiver);
  if (JSON.stringify(clears) !== JSON.stringify(['reset:this.log'])) add('clear sites ' + JSON.stringify(clears));
  const builders = new Set(['phaseEvent', 'endedEvent', 'shotFiredEvent', 'noiseEvent']);
  for (const f of files) {
    const sf = parse(f.text, f.relative);
    walk(sf, (n) => {
      if (!ts.isObjectLiteralExpression(n)) return;
      const hasType = n.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText(sf) === 'type');
      if (!hasType) return;
      const frozen = ts.isCallExpression(n.parent) && n.parent.expression.getText(sf) === 'Object.freeze';
      if (!(frozen && builders.has(methodOrFunctionName(n)))) add('type literal outside a builder: ' + f.relative + ':' + lineOf(sf, n));
    });
  }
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

// ST-RE-18: the call counts and the drain order of combatStep, and the fork labels of round-parts.
function scanCombat(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const found: ts.FunctionDeclaration[] = [];
  walk(sf, (n) => {
    if (ts.isFunctionDeclaration(n) && n.name?.text === 'combatStep') found.push(n);
  });
  const body = found[0]?.body;
  if (body === undefined) return [{ rule: 'ST-RE-18', file, line: 0, detail: 'no combatStep' }];
  const text2 = body.getText(sf);
  const count = (needle: string): number => text2.split(needle).length - 1;
  const expectCount: ReadonlyArray<readonly [string, number]> = [
    ['resolveShot(', 2], ['applyShot(', 2], ['stepPlayer(', 1], ['director.step(', 1], ['.drainShots(', 1], ['findOwner(', 1], ['.drain(', 2],
  ];
  for (const [needle, want] of expectCount) {
    if (count(needle) !== want) out.push({ rule: 'ST-RE-18', file, line: 0, detail: needle + ' appears ' + count(needle) + ' times' });
  }
  const firstDrain = text2.indexOf('.drain(');
  const secondDrain = text2.indexOf('.drain(', firstDrain + 1);
  if (!(firstDrain < text2.indexOf('.drainShots(') && secondDrain > text2.lastIndexOf('applyShot('))) {
    out.push({ rule: 'ST-RE-18', file, line: 0, detail: 'drain order' });
  }
  return out;
}

function scanForkLabels(text: string, file: string): { readonly findings: Finding[]; readonly labels: string[] } {
  const sf = parse(text, file);
  const labels: string[] = [];
  walk(sf, (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'fork') {
      labels.push(n.arguments.map((a) => a.getText(sf)).join(','));
    }
  });
  return { findings: [], labels: labels.sort() };
}

const COMMIT_BEGIN = j('// >>> ', 'commit begin');
const COMMIT_END = j('// <<< ', 'commit end');

function isCommitRhs(e: ts.Expression): boolean {
  if (ts.isStringLiteral(e) || ts.isNumericLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return true;
  if (e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword || e.kind === ts.SyntaxKind.NullKeyword) return true;
  if (ts.isIdentifier(e) || e.kind === ts.SyntaxKind.ThisKeyword) return true;
  if (ts.isPropertyAccessExpression(e)) return isCommitRhs(e.expression);
  return false;
}

// ST-RE-19: the statements between the commit markers are assignments to this.<field> of a literal,
// an identifier or a property-access chain. Returns the findings and the number of blocks.
function scanCommitBlocks(text: string, file: string): { readonly findings: Finding[]; readonly blocks: number } {
  const findings: Finding[] = [];
  let blocks = 0;
  let from = 0;
  for (;;) {
    const b = text.indexOf(COMMIT_BEGIN, from);
    if (b < 0) break;
    const e = text.indexOf(COMMIT_END, b);
    if (e < 0) {
      findings.push({ rule: 'ST-RE-19', file, line: 0, detail: 'a commit block has no end marker' });
      break;
    }
    blocks += 1;
    const inner = text.slice(b + COMMIT_BEGIN.length, e);
    const sf = parse('function commit() {' + inner + '\n}', file);
    const fn = sf.statements[0];
    const statements = fn !== undefined && ts.isFunctionDeclaration(fn) && fn.body !== undefined ? fn.body.statements : [];
    for (const s of statements) {
      const ok =
        ts.isExpressionStatement(s) &&
        ts.isBinaryExpression(s.expression) &&
        s.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(s.expression.left) &&
        s.expression.left.expression.kind === ts.SyntaxKind.ThisKeyword &&
        isCommitRhs(s.expression.right);
      if (!ok) findings.push({ rule: 'ST-RE-19', file, line: blocks, detail: 'commit block statement: ' + s.getText(sf) });
    }
    if (statements.length === 0) findings.push({ rule: 'ST-RE-19', file, line: blocks, detail: 'empty commit block' });
    from = e + COMMIT_END.length;
  }
  return { findings, blocks };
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

// ST-RE-20: the bodies of the four plain queries, the body of diagnostics and no `this` in the pipeline.
function scanQueries(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const fields: ReadonlyArray<readonly [string, string]> = [['view', 'current'], ['previousView', 'previous'], ['result', 'finished'], ['events', 'log']];
  for (const [name, field] of fields) {
    const m = classMethod(sf, 'RoundEngine', name);
    const only = m?.body?.statements;
    const ok = only !== undefined && only.length === 1 && only[0]?.getText(sf) === 'return this.' + field + ';';
    if (!ok) out.push({ rule: 'ST-RE-20', file, line: m === null ? 0 : lineOf(sf, m), detail: name + ' body is not return this.' + field });
  }
  const d = classMethod(sf, 'RoundEngine', 'diagnostics');
  if (d === null || d.body === undefined) out.push({ rule: 'ST-RE-20', file, line: 0, detail: 'no diagnostics' });
  else {
    walk(d.body, (n) => {
      if (ts.isCallExpression(n) && !['this.parts.director.counters', 'Object.freeze'].includes(n.expression.getText(sf))) {
        out.push({ rule: 'ST-RE-20', file, line: lineOf(sf, n), detail: 'diagnostics calls ' + n.expression.getText(sf) });
      }
    });
  }
  return out;
}

function scanNoThis(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (n.kind === ts.SyntaxKind.ThisKeyword) out.push({ rule: 'ST-RE-20', file, line: lineOf(sf, n), detail: 'this in the pipeline' });
  });
  return out;
}

const PHASE_NAMES: ReadonlySet<string> = new Set(['Combat', 'AwaitingLock', 'Ended', 'Countdown']);
const TRIGGER_NAMES: ReadonlySet<string> = new Set(['none', 'countdown-locked', 'countdown-open', 'locked', 'ended']);

// ST-RE-21: phase names outside round-config appear only as an operand of === or !==, a case label,
// the argument of phaseEvent, the second argument of buildView, or the right side of this.phase =.
// Trigger names appear as string literals only in tick-pipeline.ts and round-config.ts.
function scanPhaseNames(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isStringLiteral(n)) return;
    const p = n.parent;
    if (PHASE_NAMES.has(n.text) && file !== HELPER_FILE) {
      const ok =
        (ts.isBinaryExpression(p) && (p.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken || p.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken)) ||
        ts.isCaseClause(p) ||
        (ts.isCallExpression(p) && ((p.expression.getText(sf) === 'phaseEvent' && p.arguments[1] === n) || (p.expression.getText(sf) === 'buildView' && p.arguments[1] === n))) ||
        (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.left.getText(sf) === 'this.phase' && n.text === 'Countdown');
      if (!ok) out.push({ rule: 'ST-RE-21', file, line: lineOf(sf, n), detail: 'phase name ' + n.text });
    }
    if (TRIGGER_NAMES.has(n.text) && file !== HELPER_FILE && file !== 'tick-pipeline.ts' && !ts.isLiteralTypeNode(p)) {
      out.push({ rule: 'ST-RE-21', file, line: lineOf(sf, n), detail: 'trigger name ' + n.text });
    }
  });
  return out;
}

const AFTER_FINISH_CALLS: ReadonlySet<string> = new Set(['buildView', 'buildResult', 'Object.freeze', 'stats.round']);

// ST-RE-22 for tick-pipeline.ts: after the statement with finishRound only pure builders are called.
function scanFinishLast(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const found: ts.FunctionDeclaration[] = [];
  walk(sf, (n) => {
    if (ts.isFunctionDeclaration(n) && n.name?.text === 'assembleStep') found.push(n);
  });
  const body = found[0]?.body;
  if (body === undefined) return [{ rule: 'ST-RE-22', file, line: 0, detail: 'no assembleStep' }];
  let index = -1;
  for (let i = 0; i < body.statements.length; i++) {
    if (body.statements[i]?.getText(sf).includes('finishRound(')) index = i;
  }
  if (index < 0) return [{ rule: 'ST-RE-22', file, line: 0, detail: 'no finishRound in assembleStep' }];
  for (const s of body.statements.slice(index + 1)) {
    walk(s, (n) => {
      if (ts.isCallExpression(n) && !AFTER_FINISH_CALLS.has(n.expression.getText(sf))) {
        out.push({ rule: 'ST-RE-22', file, line: lineOf(sf, n), detail: 'call after finishRound: ' + n.expression.getText(sf) });
      }
      if (ts.isForStatement(n)) out.push({ rule: 'ST-RE-22', file, line: lineOf(sf, n), detail: 'loop after finishRound' });
    });
  }
  return out;
}

// ST-RE-22 for game-view.ts: only Object.freeze and ceilSec are called, no loop.
function scanPureBuilders(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isCallExpression(n) && !['Object.freeze', 'ceilSec'].includes(n.expression.getText(sf))) {
      out.push({ rule: 'ST-RE-22', file, line: lineOf(sf, n), detail: 'call in game-view: ' + n.expression.getText(sf) });
    }
    if (ts.isForStatement(n)) out.push({ rule: 'ST-RE-22', file, line: lineOf(sf, n), detail: 'loop in game-view' });
  });
  return out;
}

const IMPORT_FRAGMENT = j('import { a } fr', "om '", '.', '/x', "';");

describe('round-engine scan fixtures: every unit rule flags its failing sample and passes its good sample (T-RE-143)', () => {
  it('ST-RE-1 per-file import lists', () => {
    const good = EXPECTED_IMPORTS.get('end-condition.ts') ?? [];
    expect(good.length).toBe(4);
    const text = "import { fail, isBoundedNumber, isCounter, readProp } fr" + "om './round-config';";
    expect(scanImportRows(text, 'end-condition.ts')).toEqual([]);
    expect(scanImportRows(text + '\n' + IMPORT_FRAGMENT, 'end-condition.ts').length).toBeGreaterThan(0);
    expect(scanImportRows("import { fail } fr" + "om './round-config';", 'end-condition.ts').length).toBe(3);
    expect(scanImportRows(text, 'unknown.ts').length).toBe(1);
  });

  it('ST-RE-5 literal sets and call sites', () => {
    const file = (text: string): SourceFile[] => [{ relative: 'a.ts', text }];
    const one = "function f(): void { fail('RoundEngine.step: bot shot has no ShotFired event'); }";
    expect(scanMessages(file(one), ['RoundEngine.step: bot shot has no ShotFired event'], 1)).toEqual([]);
    expect(scanMessages(file(one), ['other'], 1).length).toBeGreaterThan(0);
    expect(scanMessages(file(one), ['RoundEngine.step: bot shot has no ShotFired event'], 2).length).toBe(1);
    expect(scanMessages(file("function f(): void { failAt('a b', 1); }"), ['a b'], 1).length).toBe(1);
    expect(scanMessages(file("function f(): void { fail('1 bad'); }"), ['1 bad'], 1).length).toBe(1);
  });

  it('ST-RE-6 statement order', () => {
    const body = (extra: string): string => 'class RoundEngine { step(input: unknown): void {\n' + extra + '\n} reset(): void {} applySettings(): void {} }';
    const good = [
      'if (this.inert) { return; }', "if (this.phase === 'Ended') return;", 'if (this.tick >= ROUND_CONFIG.MAX_TICK) { return; }',
      'this.inert = true;', 'const out = runPhase();', 'const next = assembleStep();', COMMIT_BEGIN, 'this.a = next.a;', COMMIT_END,
      'emitAll(this.log, next.relay);', 'this.inert = false;',
    ].join('\n');
    const findings = scanOrder(body(good), 'round-engine.ts').filter((f) => f.detail.startsWith('step'));
    expect(findings).toEqual([]);
    const swapped = good.replace('this.inert = true;', 'this.inert = true;\nthis.inert = true;');
    expect(scanOrder(body(swapped), 'round-engine.ts').filter((f) => f.detail.startsWith('step')).length).toBeGreaterThan(0);
    const late = good + '\nreturn;';
    expect(scanOrder(body(late), 'round-engine.ts').filter((f) => f.detail.startsWith('step')).length).toBeGreaterThan(0);
    const tried = good.replace('const out = runPhase();', 'try { runPhase(); } catch { return; }');
    expect(scanOrder(body(tried), 'round-engine.ts').filter((f) => f.detail.startsWith('step')).length).toBeGreaterThan(0);
  });

  it('ST-RE-7 emit, drain and clear sites and type literals', () => {
    const good = [
      { relative: 'a.ts', text: 'function emitAll(log: L): void { log.emit(x); }\nfunction emitPlayerShot(tickLog: L): void { tickLog.emit(a); tickLog.emit(b); }' },
      { relative: 'b.ts', text: 'function combatStep(parts: P): void { const a = tickLog.drain(); const b = tickLog.drain(); }\nclass RoundEngine { reset(): void { this.log.clear(); } }' },
      { relative: 'c.ts', text: "function phaseEvent(): E { return Object.freeze({ type: 'X', tick: 1 }); }" },
    ];
    expect(scanEmitDrain(good)).toEqual([]);
    expect(scanEmitDrain([...good, { relative: 'd.ts', text: 'function other(log: L): void { log.emit(x); }' }]).length).toBe(1);
    expect(scanEmitDrain([...good, { relative: 'd.ts', text: 'function events(): E { return this.log.drain(); }' }]).length).toBe(1);
    expect(scanEmitDrain([...good, { relative: 'd.ts', text: "const e = { type: 'X' };" }]).length).toBe(1);
  });

  it('ST-RE-15 no any, non-null, cast, enum, namespace or parameter property', () => {
    expect(scanTypes('const a = { b: 1 } as const; function f(x: number): number { return x; }', 'f.ts')).toEqual([]);
    for (const bad of ['const a: any = 1;', 'const a = b!;', 'const a = b as number;', 'const a = <number>b;', 'enum E { A }', 'namespace N {}', 'class C { constructor(private x: number) {} }']) {
      expect(scanTypes(bad, 'f.ts').length, bad).toBe(1);
    }
  });

  it('ST-RE-16 predicates call only readProp and the Number checks', () => {
    const good = 'function isCounter(v: unknown): v is number { return typeof v === "number" && Number.isSafeInteger(v); }';
    expect(scanPredicates(good, 'f.ts')).toEqual({ findings: [], names: ['isCounter'] });
    expect(scanPredicates('function isX(v: unknown): v is number { return other(v); }', 'f.ts').findings.length).toBe(1);
    expect(scanPredicates('function isX(v: unknown): v is number { return (v as number) > 0; }', 'f.ts').findings.length).toBe(1);
  });

  it('ST-RE-17 readKey is declared once and called only in readIndexed', () => {
    const good = 'const readKey = readProp;\nexport function readIndexed(s: unknown, i: number): unknown { return readKey(s, String(i)); }';
    expect(scanReadKey(good, 'f.ts')).toEqual([]);
    expect(scanReadKey(good + '\nfunction other(): unknown { return readKey(a, "k"); }', 'f.ts').length).toBe(1);
    expect(scanReadKey('function readIndexed(): void {}', 'f.ts').length).toBe(1);
  });

  it('ST-RE-18 combat call counts and drain order', () => {
    const body = 'function combatStep(): void { stepPlayer(); resolveShot(); applyShot(); const a = tickLog.drain(); director.step(); director.drainShots(); findOwner(); resolveShot(); applyShot(); const b = tickLog.drain(); }';
    const good = body.replace('const a = tickLog.drain(); director.step(); director.drainShots();', 'director.step(); const a = tickLog.drain(); director.drainShots();');
    expect(scanCombat(good, 'f.ts')).toEqual([]);
    expect(scanCombat(good.replace('findOwner();', ''), 'f.ts').length).toBe(1);
    expect(scanCombat(good.replace('const b = tickLog.drain();', ''), 'f.ts').length).toBeGreaterThan(0);
    const wrongOrder = good.replace('const a = tickLog.drain(); director.drainShots();', 'director.drainShots(); const a = tickLog.drain();');
    expect(scanCombat(wrongOrder, 'f.ts').length).toBe(1);
  });

  it('ST-RE-19 commit blocks hold only simple assignments', () => {
    const block = (inner: string): string => COMMIT_BEGIN + '\n' + inner + '\n' + COMMIT_END;
    const good = block("this.phase = 'Countdown';\nthis.tick = 0;\nthis.finished = null;\nthis.inert = false;\nthis.current = view;\nthis.countdownTicks = next.countdownTicks;\nthis.k = ROUND_CONFIG.COUNTDOWN_TICKS;");
    expect(scanCommitBlocks(good, 'f.ts')).toEqual({ findings: [], blocks: 1 });
    for (const bad of ['this.a = f();', 'this.a = new X();', 'this.a = b ? c : d;', 'this.a = [...b];', 'this.a = b[0];', 'foo();', 'let a = 1;']) {
      expect(scanCommitBlocks(block(bad), 'f.ts').findings.length, bad).toBe(1);
    }
    expect(scanCommitBlocks(block(''), 'f.ts').findings.length).toBe(1);
    expect(scanCommitBlocks(COMMIT_BEGIN + ' no end', 'f.ts').findings.length).toBe(1);
  });

  it('ST-RE-20 public members, query bodies and no this in the pipeline', () => {
    const cls = 'class RoundEngine { view(): V { return this.current; } previousView(): V { return this.previous; } result(): R { return this.finished; } events(): L { return this.log; } diagnostics(): D { return Object.freeze({ a: this.parts.director.counters() }); } private x(): void {} }';
    expect(scanQueries(cls, 'f.ts')).toEqual([]);
    expect(scanQueries(cls.replace('return this.log;', 'return this.log.drain();'), 'f.ts').length).toBe(1);
    expect(scanQueries(cls.replace('Object.freeze({ a: this.parts.director.counters() })', 'other()'), 'f.ts').length).toBe(1);
    expect(publicMembers(cls, 'f.ts', 'RoundEngine')).toEqual(['diagnostics', 'events', 'previousView', 'result', 'view']);
    expect(scanNoThis('function f(): void {}', 'f.ts')).toEqual([]);
    expect(scanNoThis('const o = { m() { return this; } };', 'f.ts').length).toBe(1);
  });

  it('ST-RE-21 phase and trigger names come from the table', () => {
    expect(scanPhaseNames("if (a === 'Combat') {}\nswitch (p) { case 'Ended': break; }\nphaseEvent(0, 'Countdown');\nbuildView(0, 'Countdown', 1);\nthis.phase = 'Countdown';", 'game-view.ts')).toEqual([]);
    expect(scanPhaseNames("function f(): string { return 'Combat'; }", 'game-view.ts').length).toBe(1);
    expect(scanPhaseNames("const t = 'locked';", 'game-view.ts').length).toBe(1);
    expect(scanPhaseNames("const t = 'locked';", 'tick-pipeline.ts')).toEqual([]);
    expect(scanPhaseNames("this.phase = 'Combat';", 'round-engine.ts').length).toBe(1);
  });

  it('ST-RE-22 finishRound is the last tracker mutation', () => {
    const good = "function assembleStep(): X { const own = f(); const relay = at(a, 1); const session = stats.finishRound(r); const view = buildView(stats.round()); return Object.freeze({ view }); }";
    expect(scanFinishLast(good, 'f.ts')).toEqual([]);
    expect(scanFinishLast(good.replace('const view =', 'const w = at(a, 2); const view ='), 'f.ts').length).toBe(1);
    expect(scanFinishLast(good.replace('const view =', 'for (let i = 0; i < 2; i++) {} const view ='), 'f.ts').length).toBe(1);
    expect(scanFinishLast('function assembleStep(): void {}', 'f.ts').length).toBe(1);
    expect(scanPureBuilders('function a(): void { Object.freeze({}); ceilSec(1); }', 'game-view.ts')).toEqual([]);
    expect(scanPureBuilders('function a(): void { at(x, 1); }', 'game-view.ts').length).toBe(1);
    expect(scanPureBuilders('function a(): void { for (let i = 0; i < 1; i++) {} }', 'game-view.ts').length).toBe(1);
  });
});

describe('round-engine unit rules on the real files', () => {
  const products = productFiles();
  const text = (name: string): string => products.find((f) => f.relative === name + '.ts')?.text ?? '';

  it('ST-RE-1 the import list of every product file is exactly the module map', () => {
    expect(products).toHaveLength(7);
    expect(show(allRules(products, scanImportRows))).toEqual([]);
  });

  it('ST-RE-5 the literal set is the ten messages of the round-engine directory, from ten call sites', () => {
    expect(products.length).toBe(7);
    expect(show(scanMessages(products, EXPECTED_MESSAGES, EXPECTED_CALL_SITES))).toEqual([]);
    expect(MIN_MESSAGES).toBe(EXPECTED_CALL_SITES);
  });

  it('ST-RE-6 the statement order of step, reset and applySettings', () => {
    expect(show(scanOrder(text('round-engine'), 'round-engine.ts'))).toEqual([]);
  });

  it('ST-RE-7 the public log is emitted once, drained never; the tick log is drained twice', () => {
    expect(show(scanEmitDrain(products))).toEqual([]);
  });

  it('ST-RE-15 no any, cast, non-null, enum, namespace or parameter property', () => {
    expect(show(allRules(products, scanTypes))).toEqual([]);
  });

  it('ST-RE-16 the four predicates call only readProp and the Number checks', () => {
    const names: string[] = [];
    for (const f of products) {
      const r = scanPredicates(f.text, f.relative);
      expect(show(r.findings)).toEqual([]);
      names.push(...r.names);
    }
    expect(names.sort()).toEqual(['isCounter', 'isMapLike', 'isProfileLike', 'isSpawnLike']);
  });

  it('ST-RE-17 readKey is declared once and used only by readIndexed', () => {
    expect(show(scanReadKey(text('round-config'), 'round-config.ts'))).toEqual([]);
  });

  it('ST-RE-18 the Combat step calls each port the right number of times, and the streams are the three constants', () => {
    expect(show(scanCombat(text('tick-pipeline'), 'tick-pipeline.ts'))).toEqual([]);
    expect(scanForkLabels(text('round-parts'), 'round-parts.ts').labels).toEqual([
      'ROUND_CONFIG.BOT_STREAM',
      'ROUND_CONFIG.PLAYER_STREAM',
      'ROUND_CONFIG.SPAWN_STREAM',
    ]);
  });

  it('ST-RE-19 the four commit blocks of round-engine.ts are simple assignments', () => {
    const r = scanCommitBlocks(text('round-engine'), 'round-engine.ts');
    expect(show(r.findings)).toEqual([]);
    expect(r.blocks).toBe(4);
  });

  it('ST-RE-20 the public members, the query bodies and no this in the pipeline', () => {
    expect(publicMembers(text('round-engine'), 'round-engine.ts', 'RoundEngine')).toEqual([
      'applySettings', 'create', 'diagnostics', 'events', 'previousView', 'reset', 'result', 'step', 'view',
    ]);
    expect(show(scanQueries(text('round-engine'), 'round-engine.ts'))).toEqual([]);
    expect(show(scanNoThis(text('tick-pipeline'), 'tick-pipeline.ts'))).toEqual([]);
  });

  it('ST-RE-21 phase and trigger names are used only as the design allows', () => {
    expect(show(allRules(products, scanPhaseNames))).toEqual([]);
    expect(text('round-config').split('nextPhase').length).toBeGreaterThan(1);
  });

  it('ST-RE-22 finishRound is called once, last; the view builders are pure', () => {
    expect(show(scanFinishLast(text('tick-pipeline'), 'tick-pipeline.ts'))).toEqual([]);
    expect(show(scanPureBuilders(text('game-view'), 'game-view.ts'))).toEqual([]);
    const calls = products.flatMap((f) => memberCalls(f.text, f.relative, 'finishRound').map((c) => f.relative + ':' + c.owner));
    expect(calls).toEqual(['tick-pipeline.ts:assembleStep']);
  });

  it('the only Math member is min and the Number members are the four of the design (ST-RE-3)', () => {
    for (const f of products) {
      const sf = parse(f.text, f.relative);
      walk(sf, (n) => {
        if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'Math') {
          expect(n.name.text, f.relative).toBe('min');
        }
      });
    }
  });
});
