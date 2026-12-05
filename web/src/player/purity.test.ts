// Build-time scans of the player sources (ST-PL-1 to ST-PL-10, ST-PL-12 to ST-PL-19, T-PL-47,
// T-PL-119, T-PL-131; requirements SEC-PL-01, 02, 05, 06, 07, 09, 11, 12, 13, 15, 16; decisions
// SD-PL-1 to SD-PL-15, SDD-PL-2, 5, 7, 8, 9, 11, 16; amendments AM-SDD-PL-4, 5, 10).
//
// Lint covers only five globals and three properties and a source comment can switch it off, so
// this file parses the sources with the TypeScript compiler API and checks syntax, not text.
// Every rule is a pure function of (text, file name): the same function runs on the real files and
// on in-memory fixtures, and every rule has a sample that must be flagged and one that must pass.
// The real scans assert how many files they evaluated, so a scan of zero files fails. The scans
// guard against accidents by trusted contributors, not against a determined one.
//
// There is deliberately no shared helper module: a non-test file in this directory would count as
// product code (rule core-dirs-no-non-test-helper-files). Fixtures that hold import text, directive
// tokens, markers or forbidden words are assembled from fragments at run time, so this file stays
// clean under its own scans and under the repository scans (the import-graph check reads
// specifier-shaped text anywhere).

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT_DIR = 'web/src/player';
const UNIT_LABEL = 'player';

const PRODUCT_NAMES: readonly string[] = [
  'index',
  'player-config',
  'orientation',
  'stance',
  'motion',
  'vitals',
  'player-state',
  'player-view',
  'step-player',
];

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

const j = (...parts: string[]): string => parts.join('');

// The index files of the lower units, by relative path, assembled from fragments.
const SIM = j('.', '.', '/sim-core/index');
const SETTINGS = j('.', '.', '/settings/index');
const COLLISION = j('.', '.', '/world-collision/index');
const WEAPONS = j('.', '.', '/weapons/index');
const COMBAT = j('.', '.', '/combat/index');

// ST-PL-1: the closed import table. `values` may be imported as values or as types; `types` only as
// types (import type or export type). Deviations from the text of ST-PL-1 are listed in the code
// summary: player-state and vitals import combat types only, player-view reads orientation, and
// step-player reads two more type-only specifiers.
interface ImportRule {
  readonly values: readonly string[];
  readonly types: readonly string[];
}
const IMPORT_TABLE: ReadonlyMap<string, ImportRule> = new Map([
  [
    'index',
    {
      values: ['./player-state', './step-player', './player-view', './orientation', './player-config'],
      types: [],
    },
  ],
  ['player-config', { values: [SIM, SETTINGS, COLLISION], types: [] }],
  ['orientation', { values: [SIM, './player-config'], types: [] }],
  ['stance', { values: [SIM, COLLISION, './player-config'], types: [] }],
  ['motion', { values: [SIM, COLLISION, './orientation', './player-config'], types: [] }],
  ['vitals', { values: ['./player-config'], types: [COMBAT, SIM] }],
  [
    'player-state',
    { values: [WEAPONS, './orientation', './player-config', './vitals'], types: [COMBAT, SIM, SETTINGS] },
  ],
  [
    'player-view',
    { values: [WEAPONS, './orientation', './player-config'], types: [SIM, './player-state'] },
  ],
  [
    'step-player',
    {
      values: [SIM, WEAPONS, './motion', './orientation', './player-config', './stance'],
      types: [SIM, SETTINGS, WEAPONS, COLLISION, './player-state'],
    },
  ],
]);

const SET_NAME = j('Se', 't');
const REFLECT_NAME = j('Refl', 'ect');

// ST-PL-3. Words are assembled from fragments.
const FORBIDDEN_IDENTIFIERS: ReadonlySet<string> = new Set([
  j('win', 'dow'), j('docu', 'ment'), j('se', 'lf'), j('global', 'This'), j('glo', 'bal'),
  j('navi', 'gator'), j('local', 'Storage'), j('session', 'Storage'), j('indexed', 'DB'),
  j('fet', 'ch'), j('XMLHttp', 'Request'), j('Web', 'Socket'), j('Event', 'Source'), j('Wor', 'ker'),
  j('Shared', 'Worker'), j('import', 'Scripts'), j('post', 'Message'), j('Broadcast', 'Channel'),
  j('con', 'sole'), j('pro', 'cess'), j('requ', 'ire'), j('Buf', 'fer'), j('ev', 'al'),
  j('Func', 'tion'), j('set', 'Timeout'), j('set', 'Interval'), j('set', 'Immediate'),
  j('queue', 'Microtask'), j('request', 'AnimationFrame'), j('cancel', 'AnimationFrame'),
  j('request', 'IdleCallback'), j('Da', 'te'), j('perfor', 'mance'), j('cry', 'pto'),
  j('Audio', 'Context'), j('JS', 'ON'), j('Pro', 'xy'), j('In', 'tl'), j('Weak', 'Ref'),
  j('Finalization', 'Registry'), j('SharedArray', 'Buffer'), j('Atom', 'ics'), j('Big', 'Int'),
  j('structured', 'Clone'), j('Ma', 'p'), SET_NAME, j('Weak', 'Map'), j('Weak', 'Set'), j('Sym', 'bol'),
]);

// ST-PL-4: members of the global namespaces by dot access only. Trigonometry is allowed in
// orientation.ts only. The reflection namespace is allowed inside readProp only. Array has no
// allowed member (AM-SDD-PL-4).
const MEMBER_ALLOWLIST: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['Math', new Set(['abs', 'max', 'min', 'sqrt'])],
  ['Number', new Set(['isFinite', 'isSafeInteger'])],
  ['Object', new Set(['freeze'])],
  ['Array', new Set<string>()],
  [REFLECT_NAME, new Set(['get'])],
]);
const TRIG_MEMBERS: ReadonlySet<string> = new Set(['sin', 'cos', 'tan', 'atan2']);
const TRIG_FILE = 'orientation.ts';
const READ_PROP_ONLY: ReadonlySet<string> = new Set([REFLECT_NAME]);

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
const ARRAY_CALLBACKS: ReadonlySet<string> = new Set([
  'forEach', 'map', 'filter', 'reduce', 'reduceRight', 'every', 'some', 'find', 'findIndex', 'flatMap',
]);

// SD-PL-15: the two throw messages. ST-PL-7.
const MESSAGES: readonly string[] = [
  'createPlayer: spawn.pos is not a bounded finite point',
  'stepPlayer: computed state is not finite',
];
const OTHER_EVENT_TYPES: readonly string[] = [
  'ShotFired', 'ShotHit', 'ShotImpact', 'EntityKilled', 'NoiseEmitted', 'BotStateChanged',
  'RoundPhaseChanged', 'RoundEnded',
];

// The markers of the commit block and of the helper block, assembled from fragments so that each
// appears once in a file that holds them and never in this file as contiguous text.
const COMMIT_BEGIN = j('// commit ', 'begin');
const COMMIT_END = j('// commit ', 'end');
const HELPER_BEGIN = j('// >>> ', 'helper block ', 'begin');
const HELPER_END = j('// <<< ', 'helper block ', 'end');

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

function baseName(file: string): string {
  return file.replace(/\.ts$/, '');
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

// ST-PL-1: closed import table, no dynamic import, no import.meta.
function scan1(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const rule = IMPORT_TABLE.get(baseName(file));
  const out: Finding[] = [];
  const add = (n: ts.Node, detail: string): void => {
    out.push({ rule: 'ST-PL-1', file, line: lineOf(sf, n), detail });
  };
  walk(sf, (n) => {
    const spec = specifierOf(n);
    if (spec !== null) {
      if (rule === undefined) add(n, 'file is not in the import table');
      else if (rule.values.includes(spec)) return;
      else if (rule.types.includes(spec)) {
        if (!isTypeOnlyDeclaration(n)) add(n, 'value import of ' + spec);
      } else add(n, 'specifier ' + spec);
    } else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(n, 'dynamic import');
    } else if (ts.isMetaProperty(n)) {
      add(n, 'import.meta');
    }
  });
  return out;
}

// The product names a file imports through unit-local specifiers.
function importedNames(text: string, file: string): string[] {
  const names: string[] = [];
  walk(parse(text, file), (n) => {
    const spec = specifierOf(n);
    const match = spec === null ? null : /^\.\/([a-z0-9-]+)$/.exec(spec);
    const name = match === null ? undefined : match[1];
    if (name !== undefined) names.push(name);
  });
  return names;
}

// ST-PL-2: no cycle among the files. Returns the cycle as a list of names, or null.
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

// ST-PL-3: no forbidden identifier outside a name position. The reflection namespace is allowed
// inside readProp only (it is not in the forbidden list; ST-PL-4 and this rule keep it there).
function scan3(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isIdentifier(n) || isNamePosition(n)) return;
    const forbidden = FORBIDDEN_IDENTIFIERS.has(n.text);
    const outsideRead = READ_PROP_ONLY.has(n.text) && enclosingFunctionName(n) !== 'readProp';
    if (forbidden || outsideRead) {
      out.push({ rule: 'ST-PL-3', file, line: lineOf(sf, n), detail: 'identifier ' + n.text });
    }
  });
  return out;
}

// ST-PL-4: Math, Number, Object, Array and the reflection namespace only through dot access to an
// allowed member; trigonometry in orientation.ts only; the reflection namespace in readProp only.
function scan4(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isIdentifier(n) || !MEMBER_ALLOWLIST.has(n.text) || isNamePosition(n)) return;
    const p = n.parent;
    const allowed = MEMBER_ALLOWLIST.get(n.text);
    const member = ts.isPropertyAccessExpression(p) && p.expression === n ? p.name.text : null;
    const trig = n.text === 'Math' && member !== null && TRIG_MEMBERS.has(member) && file === TRIG_FILE;
    const ok = member !== null && ((allowed !== undefined && allowed.has(member)) || trig);
    if (!ok) {
      out.push({ rule: 'ST-PL-4', file, line: lineOf(sf, n), detail: 'use of ' + n.text + (member === null ? '' : '.' + member) });
    } else if (READ_PROP_ONLY.has(n.text) && enclosingFunctionName(n) !== 'readProp') {
      out.push({ rule: 'ST-PL-4', file, line: lineOf(sf, n), detail: n.text + ' outside readProp' });
    }
  });
  return out;
}

// A top-level initialiser: a literal, a frozen literal, a function, a reference to a name, a
// property read on such a value, arithmetic on such values, or a call of Object.freeze,
// secondsToTicks or Math.sqrt on such values (calls may nest).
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
    const member = (object: string, name: string): boolean =>
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      callee.expression.text === object &&
      callee.name.text === name;
    const allowed = member('Object', 'freeze') || member('Math', 'sqrt') || (ts.isIdentifier(callee) && callee.text === 'secondsToTicks');
    return allowed && e.arguments.every((x) => isConstExpr(x));
  }
  return false;
}

// ST-PL-5: only declarations, imports, exports and const initialisers of the kinds above.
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
      if (!fine) out.push({ rule: 'ST-PL-5', file, line: lineOf(sf, s), detail: 'top-level variable with a computed initialiser' });
      continue;
    }
    out.push({ rule: 'ST-PL-5', file, line: lineOf(sf, s), detail: 'top-level statement' });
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

// ST-PL-6: no directive token, no ESLint inline-config comment and no coverage-ignore comment.
function scan6(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  for (const comment of commentTexts(text, file)) {
    for (const token of DIRECTIVE_TOKENS) {
      if (comment.text.includes(token)) out.push({ rule: 'ST-PL-6', file, line: comment.line, detail: 'directive ' + token });
    }
    if (INLINE_CONFIG_COMMENT.test(comment.text)) out.push({ rule: 'ST-PL-6', file, line: comment.line, detail: 'inline lint configuration' });
    if (COVERAGE_IGNORE_COMMENT.test(comment.text)) out.push({ rule: 'ST-PL-6', file, line: comment.line, detail: 'coverage ignore' });
  }
  return out;
}

// ST-PL-7: throw only in fail with a new InvariantError of the parameter, try only in readProp,
// every call of fail has a string literal first argument, no invariant(cond, message) call, no
// exponent operator.
function scan7(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const add = (n: ts.Node, detail: string): void => {
    out.push({ rule: 'ST-PL-7', file, line: lineOf(sf, n), detail });
  };
  walk(sf, (n) => {
    if (ts.isThrowStatement(n)) {
      const fn = ts.findAncestor(n, ts.isFunctionDeclaration);
      const param = fn !== undefined && fn.parameters[0] !== undefined ? fn.parameters[0].name.getText(sf) : '';
      const e = n.expression;
      const ok =
        enclosingFunctionName(n) === 'fail' &&
        ts.isNewExpression(e) &&
        ts.isIdentifier(e.expression) &&
        e.expression.text === 'InvariantError' &&
        e.arguments !== undefined &&
        e.arguments.length === 1 &&
        e.arguments.every((a) => ts.isIdentifier(a) && a.text === param);
      if (!ok) add(n, 'throw outside fail, or an unexpected form');
    }
    if (ts.isTryStatement(n) && enclosingFunctionName(n) !== 'readProp') add(n, 'try outside readProp');
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const callee = n.expression.text;
      if (callee === 'invariant') add(n, 'invariant call');
      if (callee === 'fail') {
        const first = n.arguments[0];
        const literal = first !== undefined && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first));
        if (!literal) add(n, 'fail without a string literal');
      }
    }
    if (ts.isBinaryExpression(n)) {
      const kind = n.operatorToken.kind;
      if (kind === ts.SyntaxKind.AsteriskAsteriskToken || kind === ts.SyntaxKind.AsteriskAsteriskEqualsToken) add(n, 'exponent operator');
    }
  });
  return out;
}

// The string literals passed to fail, with the file they stand in.
function failMessages(text: string, file: string): string[] {
  const out: string[] = [];
  walk(parse(text, file), (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'fail') {
      const first = n.arguments[0];
      if (first !== undefined && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) out.push(first.text);
    }
  });
  return out;
}

// ST-PL-8: no loop of any kind, no array callback method, no in operator, no spread, no array
// destructuring (AM-SDD-PL-5).
function scan8(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const add = (n: ts.Node, detail: string): void => {
    out.push({ rule: 'ST-PL-8', file, line: lineOf(sf, n), detail });
  };
  walk(sf, (n) => {
    if (ts.isWhileStatement(n)) add(n, 'while');
    if (ts.isDoStatement(n)) add(n, 'do');
    if (ts.isForInStatement(n)) add(n, 'for in');
    if (ts.isForOfStatement(n)) add(n, 'for of');
    if (ts.isForStatement(n)) add(n, 'for');
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.InKeyword) add(n, 'in operator');
    if (ts.isSpreadAssignment(n)) add(n, 'object spread');
    if (ts.isSpreadElement(n)) add(n, 'array spread');
    if (ts.isArrayBindingPattern(n)) add(n, 'array destructuring');
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ARRAY_CALLBACKS.has(n.expression.name.text)) {
      add(n, 'array callback ' + n.expression.name.text);
    }
  });
  return out;
}

// ST-PL-8 (heuristic): no cycle in the call graph among top-level functions, by plain identifier.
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
  return cycle === null ? [] : [{ rule: 'ST-PL-8', file, line: 0, detail: 'call cycle ' + cycle.join(' > ') }];
}

// ST-PL-9: the files of the unit are exactly the product files and any number of *.test.ts files.
// A .gitkeep fails once source exists. Names are relative to the unit directory.
function scan9(names: readonly string[], requireAll: boolean): Finding[] {
  const out: Finding[] = [];
  const product = new Set(PRODUCT_NAMES.map((n) => n + '.ts'));
  for (const name of names) {
    const fine = product.has(name) || (name.endsWith('.test.ts') && !name.includes('/'));
    if (!fine) out.push({ rule: 'ST-PL-9', file: name, line: 0, detail: 'file is not allowed here' });
  }
  if (requireAll) {
    for (const name of product) {
      if (!names.includes(name)) out.push({ rule: 'ST-PL-9', file: name, line: 0, detail: 'product file is missing' });
    }
  }
  return out;
}

// ST-PL-10: no skipped, todo or focused test.
function scan10(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isPropertyAccessExpression(n) && SKIP_MEMBERS.has(n.name.text)) {
      const root = n.expression;
      const base = ts.isIdentifier(root) ? root.text : ts.isPropertyAccessExpression(root) && ts.isIdentifier(root.expression) ? root.expression.text : '';
      if (SKIP_ROOTS.has(base)) out.push({ rule: 'ST-PL-10', file, line: lineOf(sf, n), detail: 'test modifier ' + n.name.text });
    }
    if (ts.isIdentifier(n) && SKIP_FUNCTIONS.has(n.text) && !isNamePosition(n)) {
      out.push({ rule: 'ST-PL-10', file, line: lineOf(sf, n), detail: 'test function ' + n.text });
    }
  });
  return out;
}

// ST-PL-12: every readProp call has exactly two arguments and a string-literal key.
function scan12(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'readProp') {
      const key = n.arguments[1];
      const literal = key !== undefined && (ts.isStringLiteral(key) || ts.isNoSubstitutionTemplateLiteral(key));
      if (n.arguments.length !== 2 || !literal) out.push({ rule: 'ST-PL-12', file, line: lineOf(sf, n), detail: 'readProp without a literal key' });
    }
  });
  return out;
}

// The names of the functions declared between the helper markers of a text, or null when the
// markers do not each appear exactly once.
function helperBlockNames(text: string): string[] | null {
  if (text.split(HELPER_BEGIN).length !== 2 || text.split(HELPER_END).length !== 2) return null;
  const block = text.slice(text.indexOf(HELPER_BEGIN), text.indexOf(HELPER_END) + HELPER_END.length);
  const names: string[] = [];
  for (const s of parse(block, 'block.ts').statements) {
    if (ts.isFunctionDeclaration(s) && s.name !== undefined) names.push(s.name.text);
  }
  return names;
}

// ST-PL-13 and ST-PL-17: the only call of .emit is in emitIf; every object literal with a type
// property is a WeaponEvent or a Footstep; no other event type name appears as a string literal.
// Returns the findings and the number of .emit call sites seen.
// The product writes the type as a string literal followed by as const, which is an as expression
// in the syntax tree, so the initializer is read through as and parenthesised expressions first
// (patch PL-PLD-1). Only the wrapper is skipped: a computed value under as const stays a finding.
function unwrapAsExpression(e: ts.Expression): ts.Expression {
  let current = e;
  while (ts.isAsExpression(current) || ts.isParenthesizedExpression(current)) current = current.expression;
  return current;
}

function scan13(text: string, file: string): { findings: Finding[]; emitCalls: number } {
  const sf = parse(text, file);
  const findings: Finding[] = [];
  let emitCalls = 0;
  walk(sf, (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'emit') {
      emitCalls += 1;
      if (enclosingFunctionName(n) !== 'emitIf') findings.push({ rule: 'ST-PL-13', file, line: lineOf(sf, n), detail: 'emit outside emitIf' });
    }
    if (ts.isObjectLiteralExpression(n)) {
      for (const p of n.properties) {
        if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === 'type') {
          const v = unwrapAsExpression(p.initializer);
          const value = ts.isStringLiteral(v) ? v.text : null;
          if (value !== 'WeaponEvent' && value !== 'Footstep') {
            findings.push({ rule: 'ST-PL-13', file, line: lineOf(sf, p), detail: 'object with an unexpected type' });
          }
        }
      }
    }
    if (ts.isStringLiteral(n) && OTHER_EVENT_TYPES.includes(n.text)) {
      findings.push({ rule: 'ST-PL-13', file, line: lineOf(sf, n), detail: 'event type name ' + n.text });
    }
  });
  return { findings, emitCalls };
}

// ST-PL-14: element access has a literal key; no as cast except as const; no any; no non-null.
function scan14(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const add = (n: ts.Node, detail: string): void => {
    out.push({ rule: 'ST-PL-14', file, line: lineOf(sf, n), detail });
  };
  walk(sf, (n) => {
    if (ts.isElementAccessExpression(n)) {
      const key = n.argumentExpression;
      const ok = ts.isStringLiteral(key) || ts.isNumericLiteral(key) || ts.isNoSubstitutionTemplateLiteral(key);
      if (!ok) add(n, 'element access with a computed key');
    }
    if (ts.isAsExpression(n)) {
      const t = n.type;
      const isConstAssertion = ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName) && t.typeName.text === 'const';
      if (!isConstAssertion) add(n, 'as cast');
    }
    if (n.kind === ts.SyntaxKind.AnyKeyword) add(n, 'any');
    if (ts.isNonNullExpression(n)) add(n, 'non-null assertion');
  });
  return out;
}

// The function declaration with the given name, or undefined.
function functionNamed(sf: ts.SourceFile, name: string): ts.FunctionDeclaration | undefined {
  for (const s of sf.statements) {
    if (ts.isFunctionDeclaration(s) && s.name !== undefined && s.name.text === name) return s;
  }
  return undefined;
}

// Start positions of the calls of a plain identifier inside a node.
function callPositions(sf: ts.SourceFile, node: ts.Node, name: string): number[] {
  const out: number[] = [];
  walk(node, (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name) out.push(n.getStart(sf));
  });
  return out;
}

// ST-PL-15: the order of the calls in stepPlayer. switchWeapon once and before the first
// requireFiniteState; requireFiniteState exactly twice with 11 arguments each, the first before
// stepStance, the second after stepMotion and before stepWeapon; stepWeapon once; the commit-begin
// marker after stepWeapon; every emitIf after the commit-end marker; requireFiniteState not exported.
function scan15(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const add = (detail: string): void => {
    out.push({ rule: 'ST-PL-15', file, line: 0, detail });
  };
  const fn = functionNamed(sf, 'stepPlayer');
  const gate = functionNamed(sf, 'requireFiniteState');
  if (fn === undefined || fn.body === undefined) return [{ rule: 'ST-PL-15', file, line: 0, detail: 'stepPlayer is missing' }];
  if (gate === undefined) add('requireFiniteState is missing');
  else if ((ts.getCombinedModifierFlags(gate) & ts.ModifierFlags.Export) !== 0) add('requireFiniteState is exported');
  const once = (name: string): number => {
    const at = callPositions(sf, fn.body as ts.Node, name);
    if (at.length !== 1) add(name + ' is called ' + at.length + ' times, expected 1');
    return at[0] ?? -1;
  };
  const sw = once('switchWeapon');
  const stance = once('stepStance');
  const motion = once('stepMotion');
  const weapon = once('stepWeapon');
  const gates = callPositions(sf, fn.body, 'requireFiniteState');
  if (gates.length !== 2) add('requireFiniteState is called ' + gates.length + ' times, expected 2');
  walk(fn.body, (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'requireFiniteState' && n.arguments.length !== 11) {
      add('requireFiniteState call with ' + n.arguments.length + ' arguments');
    }
  });
  const begin = text.indexOf(COMMIT_BEGIN);
  const end = text.indexOf(COMMIT_END);
  if (text.split(COMMIT_BEGIN).length !== 2 || text.split(COMMIT_END).length !== 2) add('commit markers are not present exactly once');
  const [g1, g2] = [gates[0] ?? -1, gates[1] ?? -1];
  if (!(sw >= 0 && g1 > sw)) add('switchWeapon must come before the first gate');
  if (!(g1 >= 0 && stance > g1)) add('the first gate must come before stepStance');
  if (!(motion > stance && g2 > motion)) add('the second gate must come after stepMotion');
  if (!(weapon > g2)) add('stepWeapon must come after the second gate');
  if (!(begin > weapon && end > begin)) add('the commit block must follow stepWeapon');
  for (const at of callPositions(sf, fn.body, 'emitIf')) {
    if (!(at > end)) add('emitIf before the end of the commit block');
  }
  return out;
}

// ST-PL-16: between the commit markers only statements of the form m.field = value, where the
// value is an identifier, a literal or a member access of an identifier.
function scan16(text: string, file: string): { findings: Finding[]; statements: number } {
  const sf = parse(text, file);
  const findings: Finding[] = [];
  const fn = functionNamed(sf, 'stepPlayer');
  const begin = text.indexOf(COMMIT_BEGIN);
  const end = text.indexOf(COMMIT_END);
  if (fn === undefined || fn.body === undefined || begin < 0 || end < begin) {
    return { findings: [{ rule: 'ST-PL-16', file, line: 0, detail: 'commit block not found' }], statements: 0 };
  }
  let statements = 0;
  const simple = (e: ts.Expression): boolean =>
    ts.isIdentifier(e) ||
    ts.isNumericLiteral(e) ||
    ts.isStringLiteral(e) ||
    e.kind === ts.SyntaxKind.TrueKeyword ||
    e.kind === ts.SyntaxKind.FalseKeyword ||
    (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression));
  for (const s of fn.body.statements) {
    if (!(s.getStart(sf) > begin && s.end < end)) continue;
    statements += 1;
    const ok =
      ts.isExpressionStatement(s) &&
      ts.isBinaryExpression(s.expression) &&
      s.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(s.expression.left) &&
      ts.isIdentifier(s.expression.left.expression) &&
      s.expression.left.expression.text === 'm' &&
      simple(s.expression.right);
    if (!ok) findings.push({ rule: 'ST-PL-16', file, line: lineOf(sf, s), detail: 'statement in the commit block that is not an assignment of a simple value' });
  }
  return { findings, statements };
}

// ST-PL-17: emitIf is called exactly four times in step-player.ts; the event builders are called
// only before the commit block.
function scan17(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const begin = text.indexOf(COMMIT_BEGIN);
  const fn = functionNamed(sf, 'stepPlayer');
  if (fn === undefined || fn.body === undefined) return [{ rule: 'ST-PL-17', file, line: 0, detail: 'stepPlayer is missing' }];
  const emits = callPositions(sf, fn.body, 'emitIf').length;
  if (emits !== 4) out.push({ rule: 'ST-PL-17', file, line: 0, detail: 'emitIf is called ' + emits + ' times, expected 4' });
  for (const name of ['weaponEvent', 'toWeaponEvent', 'footstepEvent']) {
    for (const at of callPositions(sf, fn.body, name)) {
      if (!(begin >= 0 && at < begin)) out.push({ rule: 'ST-PL-17', file, line: 0, detail: name + ' called after the commit block begins' });
    }
  }
  return out;
}

// ST-PL-18: exactly one class, PlayerImpl in player-state.ts, not exported; its members are plain
// fields, the constructor and the two methods volumes and applyDamage; no accessor, static member,
// # name, constructor parameter property or arrow-function field; nothing freezes a player.
function scan18(text: string, file: string): { findings: Finding[]; classes: number } {
  const sf = parse(text, file);
  const findings: Finding[] = [];
  let classes = 0;
  const add = (n: ts.Node, detail: string): void => {
    findings.push({ rule: 'ST-PL-18', file, line: lineOf(sf, n), detail });
  };
  walk(sf, (n) => {
    if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
      classes += 1;
      const name = n.name === undefined ? '' : n.name.text;
      if (name !== 'PlayerImpl' || file !== 'player-state.ts') add(n, 'class ' + name + ' in ' + file);
      if (ts.isClassDeclaration(n) && (ts.getCombinedModifierFlags(n) & ts.ModifierFlags.Export) !== 0) add(n, 'class is exported');
      for (const m of n.members) {
        if (ts.isGetAccessorDeclaration(m) || ts.isSetAccessorDeclaration(m)) add(m, 'accessor');
        if ((ts.getCombinedModifierFlags(m) & ts.ModifierFlags.Static) !== 0) add(m, 'static member');
        if (m.name !== undefined && ts.isPrivateIdentifier(m.name)) add(m, '# name');
        if (ts.isPropertyDeclaration(m) && m.initializer !== undefined && ts.isArrowFunction(m.initializer)) add(m, 'arrow-function field');
        if (ts.isMethodDeclaration(m) && !(ts.isIdentifier(m.name) && (m.name.text === 'volumes' || m.name.text === 'applyDamage'))) add(m, 'unexpected method');
        if (ts.isConstructorDeclaration(m)) {
          for (const p of m.parameters) if (ts.getCombinedModifierFlags(p) !== ts.ModifierFlags.None) add(p, 'parameter property');
        }
      }
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'freeze') {
      const a = n.arguments[0];
      if (a !== undefined && (a.kind === ts.SyntaxKind.ThisKeyword || (ts.isNewExpression(a) && ts.isIdentifier(a.expression) && a.expression.text === 'PlayerImpl'))) {
        add(n, 'a player is frozen');
      }
    }
  });
  return { findings, classes };
}

// ST-PL-19 (Should, heuristic): no === or !== against a number literal with a fractional part.
function scan19(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isBinaryExpression(n)) return;
    const k = n.operatorToken.kind;
    if (k !== ts.SyntaxKind.EqualsEqualsEqualsToken && k !== ts.SyntaxKind.ExclamationEqualsEqualsToken) return;
    for (const side of [n.left, n.right]) {
      if (ts.isNumericLiteral(side) && /[.eE]/.test(side.text)) {
        out.push({ rule: 'ST-PL-19', file, line: lineOf(sf, n), detail: 'float equality with ' + side.text });
      }
    }
  });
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

function fileNamed(files: readonly SourceFile[], name: string): SourceFile {
  const found = files.find((f) => f.relative === name);
  expect(found, name).toBeDefined();
  return found as SourceFile;
}

function allRules(files: readonly SourceFile[], rule: (text: string, file: string) => Finding[]): Finding[] {
  return files.flatMap((f) => rule(f.text, f.relative));
}

// An import statement whose specifier is assembled at run time.
function importOf(...specifier: string[]): string {
  return j('import { a } fr', 'om ', "'", specifier.join(''), "';");
}

// A small stepPlayer in the shape that ST-PL-15 to ST-PL-17 read.
const STEP_SAMPLE = [
  'function requireFiniteState(...a: number[]): void {}',
  'function emitIf(log: unknown, e: unknown): void {}',
  'export function stepPlayer(): void {',
  '  const switched = switchWeapon(1);',
  '  requireFiniteState(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11);',
  '  const h = stepStance(1);',
  '  const mv = stepMotion(1);',
  '  requireFiniteState(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11);',
  '  const step = stepWeapon(1);',
  '  const e0 = weaponEvent(1, 2);',
  '  const m = p;',
  '  ' + COMMIT_BEGIN,
  '  m.a = b;',
  '  m.c = d.e;',
  '  ' + COMMIT_END,
  '  emitIf(log, e0);',
  '  emitIf(log, e1);',
  '  emitIf(log, e2);',
  '  emitIf(log, e3);',
  '}',
].join('\n');

describe(UNIT_LABEL + ' scan fixtures: every rule flags its failing sample and passes its good sample (T-PL-119, T-PL-131)', () => {
  it('ST-PL-1 closed import table', () => {
    expect(scan1(importOf('no', 'de:', 'fs'), 'motion.ts').length).toBe(1);
    expect(scan1(importOf('.', '/', 'not-a-product'), 'motion.ts').length).toBe(1);
    expect(scan1(importOf('.', '.', '/sim-core'), 'motion.ts').length).toBe(1);
    expect(scan1(importOf('.', '.', '/combat/index'), 'motion.ts').length).toBe(1);
    expect(scan1(importOf('.', '/', 'player-state'), 'motion.ts').length).toBe(1);
    expect(scan1(j('const m = import', '(', "'x'", ')'), 'motion.ts').length).toBe(1);
    expect(scan1(j('const m = import', '.me', 'ta'), 'motion.ts').length).toBe(1);
    expect(scan1(importOf(SIM), 'unknown-file.ts').length).toBe(1);
    expect(scan1(importOf(SIM), 'motion.ts')).toEqual([]);
    expect(scan1(importOf('.', '/', 'orientation'), 'motion.ts')).toEqual([]);
    // The combat specifier is allowed as a type only.
    expect(scan1(importOf(COMBAT), 'vitals.ts').length).toBe(1);
    expect(scan1(j('import type { T } fr', 'om ', "'", COMBAT, "';"), 'vitals.ts')).toEqual([]);
    expect(scan1(j('export type { T } fr', 'om ', "'", COMBAT, "';"), 'vitals.ts')).toEqual([]);
    expect(scan1(j('export { T } fr', 'om ', "'", COMBAT, "';"), 'vitals.ts').length).toBe(1);
    expect(scan1(j('import type { T } fr', 'om ', "'./player-state", "';"), 'player-view.ts')).toEqual([]);
    expect(scan1(importOf('.', '/player-state'), 'player-view.ts').length).toBe(1);
  });

  it('ST-PL-2 cycles among the files', () => {
    expect(findCycle(new Map([['a', ['b']], ['b', ['a']]]))).toEqual(['a', 'b', 'a']);
    expect(findCycle(new Map([['a', ['a']]]))).toEqual(['a', 'a']);
    expect(findCycle(new Map([['a', ['b']], ['b', ['c']], ['c', []]]))).toBeNull();
    expect(importedNames(importOf('.', '/', 'orientation'), 'f.ts')).toEqual(['orientation']);
    expect(importedNames(importOf(SIM), 'f.ts')).toEqual([]);
  });

  it('ST-PL-3 forbidden identifiers outside name positions, comments and strings', () => {
    for (const word of FORBIDDEN_IDENTIFIERS) expect(scan3('const x = ' + word + ';', 'f.ts').length, word).toBe(1);
    expect(scan3('const o = { ' + j('Ma', 'p') + ': 1 }; o.' + j('Da', 'te') + ';', 'f.ts')).toEqual([]);
    expect(scan3('// ' + j('Da', 'te') + '\nconst s = "' + j('Da', 'te') + '";\nconst t = `' + j('Ma', 'p') + '`;', 'f.ts')).toEqual([]);
    expect(scan3('const { ' + j('Da', 'te') + ': renamed } = o;', 'f.ts')).toEqual([]);
    const inRead = 'function readProp(a: unknown): unknown { return ' + REFLECT_NAME + '.get(a as object, "k"); }';
    expect(scan3(inRead, 'f.ts')).toEqual([]);
    expect(scan3('function other(a: unknown): unknown { return ' + REFLECT_NAME + '.get(a as object, "k"); }', 'f.ts').length).toBe(1);
  });

  it('ST-PL-4 members of Math, Number, Object, Array and the reflection namespace; trig in orientation only (T-PL-47)', () => {
    expect(scan4('Math.abs(1); Math.sqrt(2); Math.min(1, 2); Math.max(1, 2); Number.isFinite(3); Number.isSafeInteger(3); Object.freeze({});', 'motion.ts')).toEqual([]);
    for (const member of ['sin', 'cos', 'tan', 'atan2']) {
      expect(scan4('Math.' + member + '(1);', 'motion.ts').length, member).toBe(1);
      expect(scan4('Math.' + member + '(1);', 'step-player.ts').length, member).toBe(1);
      expect(scan4('Math.' + member + '(1);', 'orientation.ts'), member).toEqual([]);
    }
    expect(scan4('Math.' + j('ran', 'dom') + '();', 'orientation.ts').length).toBe(1);
    for (const bad of ['round', 'floor', 'ceil', 'pow', 'hypot', 'sign', 'trunc', 'log']) {
      expect(scan4('Math.' + bad + '(1);', 'orientation.ts').length, bad).toBe(1);
    }
    expect(scan4('Math["ab" + "s"](1);', 'f.ts').length).toBe(1);
    expect(scan4('const m = Math;', 'f.ts').length).toBe(1);
    expect(scan4('Object.keys({});', 'f.ts').length).toBe(1);
    expect(scan4('Object.assign({}, {});', 'f.ts').length).toBe(1);
    expect(scan4('Number.parseFloat("1");', 'f.ts').length).toBe(1);
    expect(scan4('Array.isArray([]);', 'f.ts').length).toBe(1);
    expect(scan4('function readProp(a: unknown): unknown { return ' + REFLECT_NAME + '.get(a as object, "k"); }', 'f.ts')).toEqual([]);
    expect(scan4('function other(a: unknown): unknown { return ' + REFLECT_NAME + '.get(a as object, "k"); }', 'f.ts').length).toBe(1);
    expect(scan4('function readProp(a: unknown): unknown { return ' + REFLECT_NAME + '.has(a as object, "k"); }', 'f.ts').length).toBe(1);
  });

  it('ST-PL-5 top-level statements', () => {
    const good =
      'export const A = Object.freeze({ a: 1, b: [1, -2], c: Math.sqrt(2 * 20) } as const);\nconst B = 5;\nconst C = () => 1;\nexport function f(): void {}\ninterface I { x: number }\nexport type { I };\nconst D: readonly number[] = Object.freeze([]);\nexport const E = Object.freeze({ B, f: Object.freeze({ g: secondsToTicks(A.a * 2) }) });\nexport class K { s = 1; }\nconst F = (B - 1) / A.a;';
    expect(scan5(good, 'f.ts')).toEqual([]);
    expect(scan5('f();', 'f.ts').length).toBe(1);
    expect(scan5('let x = 1;', 'f.ts').length).toBe(1);
    expect(scan5('var y = 1;', 'f.ts').length).toBe(1);
    expect(scan5('const z = new Uint8Array(4);', 'f.ts').length).toBe(1);
    expect(scan5('const w = g();', 'f.ts').length).toBe(1);
    expect(scan5('const v = Object.freeze(g());', 'f.ts').length).toBe(1);
    expect(scan5('const u = A.b();', 'f.ts').length).toBe(1);
    expect(scan5('const t = Math.max(1, 2);', 'f.ts').length).toBe(1);
    expect(scan5('for (;;) {}', 'f.ts').length).toBe(1);
  });

  it('ST-PL-6 reads comment trivia only: directives, inline config, coverage ignore', () => {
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

  it('ST-PL-7 throw, try, literal messages, invariant and the exponent operator', () => {
    const helper =
      'export function fail(message: string): never {\n  throw new InvariantError(message);\n}\nexport function readProp(s: unknown): unknown {\n  try { return s; } catch { return undefined; }\n}';
    expect(scan7(helper, 'f.ts')).toEqual([]);
    expect(scan7('fail("a: b"); fail(`a: b`);', 'f.ts')).toEqual([]);
    expect(scan7('function g(): never { throw new InvariantError("x"); }', 'f.ts').length).toBe(1);
    expect(scan7('function fail(m: string): never { throw new Error(m); }', 'f.ts').length).toBe(1);
    expect(scan7('function fail(m: string): never { throw new InvariantError(m + other()); }', 'f.ts').length).toBe(1);
    expect(scan7('function g(): void { try { f(); } catch { f(); } }', 'f.ts').length).toBe(1);
    expect(scan7('fail(message);', 'f.ts').length).toBe(1);
    expect(scan7('fail("a" + "b");', 'f.ts').length).toBe(1);
    expect(scan7('invariant(ok, "a");', 'f.ts').length).toBe(1);
    expect(scan7('const p = 2 ' + '**' + ' 3;', 'f.ts').length).toBe(1);
    expect(failMessages('fail("a: b"); fail(c); other("x");', 'f.ts')).toEqual(['a: b']);
  });

  it('ST-PL-8 no loop, no array callback, no in, no spread, no array destructuring', () => {
    expect(scan8('const a = f(1) + 2; const { p, q } = pair; const o = { p, q };', 'f.ts')).toEqual([]);
    expect(scan8('for (let i = 0; i < n; i += 1) { f(i); }', 'f.ts').length).toBe(1);
    expect(scan8('while (a) { f(); }', 'f.ts').length).toBe(1);
    expect(scan8('do { f(); } while (a);', 'f.ts').length).toBe(1);
    expect(scan8('for (const k in o) { f(k); }', 'f.ts').length).toBe(1);
    expect(scan8('for (const x of xs) { f(x); }', 'f.ts').length).toBe(1);
    for (const callback of ARRAY_CALLBACKS) expect(scan8('xs.' + callback + '((x) => x);', 'f.ts').length, callback).toBe(1);
    expect(scan8('const b = "a" in o;', 'f.ts').length).toBe(1);
    expect(scan8('const o2 = { ...o };', 'f.ts').length).toBe(1);
    expect(scan8('const a2 = [...a];', 'f.ts').length).toBe(1);
    expect(scan8('f(...a);', 'f.ts').length).toBe(1);
    expect(scan8('const [p, q] = pair;', 'f.ts').length).toBe(1);
    expect(scanRecursion('function a(): void { b(); }\nfunction b(): void { a(); }', 'f.ts').length).toBe(1);
    expect(scanRecursion('function a(): void { a(); }', 'f.ts').length).toBe(1);
    expect(scanRecursion('function a(): void { b(); }\nfunction b(): void { c(); }\nfunction c(): void {}', 'f.ts')).toEqual([]);
  });

  it('ST-PL-9 file inventory', () => {
    const all = PRODUCT_NAMES.map((n) => n + '.ts');
    expect(scan9([...all, 'a.test.ts'], true)).toEqual([]);
    expect(scan9([...all, 'x.js'], true).length).toBe(1);
    expect(scan9([...all, 'x.mjs', 'y.cjs'], true).length).toBe(2);
    expect(scan9([...all, '.gitkeep'], true).length).toBe(1);
    expect(scan9([...all, 'helper.ts'], true).length).toBe(1);
    expect(scan9([...all, 'notes.md'], true).length).toBe(1);
    expect(scan9([...all, 'sub/a.test.ts'], true).length).toBe(1);
    expect(scan9(all.slice(1), true).length).toBe(1);
  });

  it('ST-PL-10 skipped, todo and focused tests', () => {
    const [s, t, o] = [j('sk', 'ip'), j('to', 'do'), j('on', 'ly')];
    for (const m of [s, t, o]) {
      expect(scan10('it.' + m + '("a", () => {});', 'f.ts').length, m).toBe(1);
      expect(scan10('describe.' + m + '("a", () => {});', 'f.ts').length, m).toBe(1);
    }
    expect(scan10(j('x', 'it') + '("a", () => {});', 'f.ts').length).toBe(1);
    expect(scan10(j('f', 'it') + '("a", () => {});', 'f.ts').length).toBe(1);
    expect(scan10('it("a", () => {}); describe("b", () => {}); const o = { ' + s + ': 1 };', 'f.ts')).toEqual([]);
  });

  it('ST-PL-12 readProp keys are string literals and the helper block holds three functions', () => {
    expect(scan12('readProp(a, "k"); readProp(b, `k`);', 'f.ts')).toEqual([]);
    expect(scan12('readProp(a, key);', 'f.ts').length).toBe(1);
    expect(scan12('readProp(a, "k" + "j");', 'f.ts').length).toBe(1);
    expect(scan12('readProp(a);', 'f.ts').length).toBe(1);
    expect(scan12('readProp(a, "k", 1);', 'f.ts').length).toBe(1);
    const block = (names: string[]): string => HELPER_BEGIN + '\n' + names.map((n) => 'export function ' + n + '(): void {}').join('\n') + '\n' + HELPER_END;
    expect(helperBlockNames(block(['fail', 'readProp', 'isBoundedNumber']))).toEqual(['fail', 'readProp', 'isBoundedNumber']);
    expect(helperBlockNames(block(['fail', 'readProp', 'isBoundedNumber', 'extra']))).toEqual(['fail', 'readProp', 'isBoundedNumber', 'extra']);
    expect(helperBlockNames(block(['fail']) + '\n' + block(['fail']))).toBeNull();
    expect(helperBlockNames('export function fail(): void {}')).toBeNull();
  });

  it('ST-PL-13 and ST-PL-17 the only emit call, the event types, the emission list', () => {
    const good = 'function emitIf(l: L, e: E): void { if (e !== undefined) l.emit(e); }\nconst a = { type: "WeaponEvent", tick: 1 }; const b = { type: "Footstep" };';
    expect(scan13(good, 'f.ts')).toEqual({ findings: [], emitCalls: 1 });
    expect(scan13('function other(l: L): void { l.emit(1); }', 'f.ts').findings.length).toBe(1);
    expect(scan13('const a = { type: "' + (OTHER_EVENT_TYPES[0] ?? '') + '" };', 'f.ts').findings.length).toBe(2);
    expect(scan13('const a = "' + (OTHER_EVENT_TYPES[1] ?? '') + '";', 'f.ts').findings.length).toBe(1);
    expect(scan13('const a = { type: kind };', 'f.ts').findings.length).toBe(1);
    expect(scan17(STEP_SAMPLE.replace('const e0 = weaponEvent(1, 2);', 'const e0 = 1;'), 'step-player.ts')).toEqual([]);
    expect(scan17(STEP_SAMPLE.replace('  emitIf(log, e3);\n', ''), 'step-player.ts').length).toBe(1);
    expect(scan17(STEP_SAMPLE.replace('  emitIf(log, e3);\n', '  emitIf(log, e3);\n  emitIf(log, e4);\n'), 'step-player.ts').length).toBe(1);
    expect(scan17(STEP_SAMPLE.replace('  emitIf(log, e3);', '  emitIf(log, e3);\n  footstepEvent(1, 2);'), 'step-player.ts').length).toBe(1);
    expect(scan17(STEP_SAMPLE, 'step-player.ts')).toEqual([]);
  });

  // T-PLD-1 (AM-DSN-PL-1, patch PL-PLD-1): the product writes type: 'WeaponEvent' as const, which
  // is an as expression in the syntax tree. The fixtures use the same form as the product. The
  // names come from fragments so this file does not hold a second spelling of an event type.
  it('T-PLD-1 ST-PL-13 reads through as const and parentheses, and still flags the rest', () => {
    const weapon = 'Weapon' + 'Event';
    const foot = 'Foot' + 'step';
    const other = OTHER_EVENT_TYPES[0] ?? '';
    expect(other.length).toBeGreaterThan(0);
    expect(scan13('const a = { type: "' + weapon + '" as const };', 'f.ts').findings).toEqual([]);
    expect(scan13('const a = { type: ("' + foot + '" as const) };', 'f.ts').findings).toEqual([]);
    expect(scan13('const a = { type: ("' + weapon + '") };', 'f.ts').findings).toEqual([]);
    // an event type that is not one of the two still counts, wrapped or not (two findings each:
    // the object rule and the name rule)
    expect(scan13('const a = { type: ("' + other + '" as const) };', 'f.ts').findings.length).toBe(2);
    // a computed initializer under as const is not a string literal and must still be flagged
    expect(scan13('const a = { type: kind as const };', 'f.ts').findings.length).toBe(1);
    expect(scan13('const a = { type: (kind as const) };', 'f.ts').findings.length).toBe(1);
    // the real file shapes
    const real = 'function emitIf(l: L, e: E): void { if (e !== undefined) l.emit(e); }\n' +
      'function w(): E { return { type: "' + weapon + '" as const, tick: 1 }; }\n' +
      'function f(): E { return { type: "' + foot + '" as const, tick: 1 }; }';
    expect(scan13(real, 'f.ts')).toEqual({ findings: [], emitCalls: 1 });
  });

  it('ST-PL-14 element access, casts, any and non-null', () => {
    expect(scan14('const a = xs[0]; const b = o["k"]; const c = [1] as const;', 'f.ts')).toEqual([]);
    expect(scan14('const a = xs[k];', 'f.ts').length).toBe(1);
    expect(scan14('for (let i = 0; i < n; i += 1) { f(xs[i]); }', 'f.ts').length).toBe(1);
    expect(scan14('const a = x as number;', 'f.ts').length).toBe(1);
    expect(scan14('const a: any = 1;', 'f.ts').length).toBe(1);
    expect(scan14('const a = x!;', 'f.ts').length).toBe(1);
  });

  it('ST-PL-15 the order of the calls in stepPlayer', () => {
    expect(scan15(STEP_SAMPLE, 'step-player.ts')).toEqual([]);
    expect(scan15(STEP_SAMPLE.replace('export function stepPlayer', 'export function other'), 'step-player.ts').length).toBe(1);
    expect(scan15(STEP_SAMPLE.replace('function requireFiniteState', 'export function requireFiniteState'), 'step-player.ts').length).toBe(1);
    expect(scan15(STEP_SAMPLE.replace('  requireFiniteState(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11);\n  const h', '  const h'), 'step-player.ts').length).toBeGreaterThan(0);
    expect(scan15(STEP_SAMPLE.replace('(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11)', '(1, 2, 3)'), 'step-player.ts').length).toBe(1);
    expect(scan15(STEP_SAMPLE.replace('  const switched = switchWeapon(1);\n', '').replace('  const h = stepStance(1);', '  const switched = switchWeapon(1);\n  const h = stepStance(1);'), 'step-player.ts').length).toBeGreaterThan(0);
    expect(scan15(STEP_SAMPLE.replace('  const step = stepWeapon(1);\n', '').replace('  const mv = stepMotion(1);', '  const step = stepWeapon(1);\n  const mv = stepMotion(1);'), 'step-player.ts').length).toBeGreaterThan(0);
    expect(scan15(STEP_SAMPLE.replace('  emitIf(log, e0);\n', '').replace('  const m = p;', '  emitIf(log, e0);\n  const m = p;'), 'step-player.ts').length).toBeGreaterThan(0);
    expect(scan15(STEP_SAMPLE.replace(COMMIT_END, ''), 'step-player.ts').length).toBeGreaterThan(0);
  });

  it('ST-PL-16 the commit block holds only assignments of simple values', () => {
    const good = scan16(STEP_SAMPLE, 'step-player.ts');
    expect(good.findings).toEqual([]);
    expect(good.statements).toBe(2);
    for (const bad of ['m.a = f(b);', 'm.a = b ? c : d;', 'm.a = b + c;', 'm.a = new X();', 'f(b);', 'm.a += b;', 'n.a = b;', 'let z = 1;', 'delete m.a;', 'm.a++;']) {
      const sample = STEP_SAMPLE.replace('  m.c = d.e;', '  ' + bad);
      expect(scan16(sample, 'step-player.ts').findings.length, bad).toBe(1);
    }
    expect(scan16(STEP_SAMPLE.replace(COMMIT_BEGIN, ''), 'step-player.ts').findings.length).toBe(1);
  });

  it('ST-PL-18 one class, its members, nothing frozen', () => {
    const good = 'class PlayerImpl { id = 1; v: number = 2; constructor(a: number) { this.v = a; } volumes(): number { return 1; } applyDamage(): void {} }';
    expect(scan18(good, 'player-state.ts')).toEqual({ findings: [], classes: 1 });
    expect(scan18(good, 'motion.ts').findings.length).toBe(1);
    expect(scan18(good.replace('class PlayerImpl', 'export class PlayerImpl'), 'player-state.ts').findings.length).toBe(1);
    expect(scan18(good.replace('class PlayerImpl', 'class Other'), 'player-state.ts').findings.length).toBe(1);
    expect(scan18(good.replace('id = 1;', 'get id(): number { return 1; }'), 'player-state.ts').findings.length).toBe(1);
    expect(scan18(good.replace('id = 1;', 'static id = 1;'), 'player-state.ts').findings.length).toBe(1);
    expect(scan18(good.replace('id = 1;', '#id = 1;'), 'player-state.ts').findings.length).toBe(1);
    expect(scan18(good.replace('id = 1;', 'id = () => 1;'), 'player-state.ts').findings.length).toBe(1);
    expect(scan18(good.replace('constructor(a: number)', 'constructor(private a: number)'), 'player-state.ts').findings.length).toBe(1);
    expect(scan18(good.replace('volumes()', 'extra()'), 'player-state.ts').findings.length).toBe(1);
    expect(scan18(good + '\nObject.freeze(new PlayerImpl(1));', 'player-state.ts').findings.length).toBe(1);
    expect(scan18(good + '\nclass Second {}', 'player-state.ts').classes).toBe(2);
  });

  it('ST-PL-19 float equality against a fractional literal (Should)', () => {
    expect(scan19('const a = h === STAND; const b = n !== 0; const c = k === 3;', 'f.ts')).toEqual([]);
    expect(scan19('const a = h === 1.8;', 'f.ts').length).toBe(1);
    expect(scan19('const a = 0.5 !== h;', 'f.ts').length).toBe(1);
  });
});

describe(UNIT_LABEL + ' scans of the real files', () => {
  const products = productFiles();

  it('evaluates exactly the expected number of product files (no vacuous pass)', () => {
    expect(products.map((f) => f.relative).sort()).toEqual(PRODUCT_NAMES.map((n) => n + '.ts').sort());
    expect(products.length).toBe(PRODUCT_NAMES.length);
  });

  it('ST-PL-9 file inventory: product files, test files, nothing else; .gitkeep removed', () => {
    const names = readUnit(undefined).map((f) => f.relative);
    expect(show(scan9(names, true))).toEqual([]);
    expect(names.length).toBeGreaterThan(PRODUCT_NAMES.length);
    expect(names).not.toContain('.gitkeep');
  });

  it('ST-PL-1 closed import table', () => {
    expect([...IMPORT_TABLE.keys()].sort()).toEqual([...PRODUCT_NAMES].sort());
    expect(show(allRules(products, scan1))).toEqual([]);
  });

  it('ST-PL-2 no import cycle among the files, and player-config imports no sibling', () => {
    const graph = new Map<string, string[]>();
    for (const f of products) graph.set(baseName(f.relative), importedNames(f.text, f.relative));
    expect(graph.size).toBe(PRODUCT_NAMES.length);
    expect(findCycle(graph)).toBeNull();
    expect(graph.get('player-config')).toEqual([]);
  });

  it('ST-PL-3 no forbidden identifier', () => {
    expect(show(allRules(products, scan3))).toEqual([]);
  });

  it('ST-PL-4 only the allowed members of the global namespaces; trigonometry in orientation.ts only (T-PL-47)', () => {
    expect(show(allRules(products, scan4))).toEqual([]);
    const withTrig = products.filter((f) => /Math\s*\.\s*(?:sin|cos|tan|atan2)\b/.test(f.text)).map((f) => f.relative);
    expect(withTrig).toEqual([TRIG_FILE]);
  });

  it('ST-PL-5 no top-level side effect and no module state', () => {
    expect(show(allRules(products, scan5))).toEqual([]);
  });

  it('ST-PL-6 no directive, inline-config or coverage-ignore comment (tests included)', () => {
    const all = [...products, ...testFiles()];
    expect(all.length).toBeGreaterThan(PRODUCT_NAMES.length);
    expect(show(allRules(all, scan6))).toEqual([]);
  });

  it('ST-PL-7 throw, try and literal messages: exactly the two messages, two call sites', () => {
    expect(show(allRules(products, scan7))).toEqual([]);
    const messages = products.flatMap((f) => failMessages(f.text, f.relative));
    expect([...messages].sort()).toEqual([...MESSAGES].sort());
    const pattern = /^[A-Za-z][A-Za-z0-9 ,.:'()_-]*$/;
    for (const m of messages) expect(pattern.test(m), m).toBe(true);
    const callSites = products.reduce((sum, f) => sum + failMessages(f.text, f.relative).length, 0);
    expect(callSites).toBe(2);
  });

  it('ST-PL-8 no loop, no array callback, no spread, no recursion', () => {
    expect(show(allRules(products, scan8))).toEqual([]);
    expect(show(allRules(products, scanRecursion))).toEqual([]);
  });

  it('ST-PL-10 no skipped, todo or focused test', () => {
    const tests = testFiles();
    expect(tests.length).toBeGreaterThan(8);
    expect(show(allRules(tests, scan10))).toEqual([]);
  });

  it('ST-PL-12 the helper block holds exactly fail, readProp and isBoundedNumber, and readProp keys are literals', () => {
    const config = fileNamed(products, 'player-config.ts');
    expect(helperBlockNames(config.text)).toEqual(['fail', 'readProp', 'isBoundedNumber']);
    for (const f of products) if (f.relative !== 'player-config.ts') expect(f.text.includes(HELPER_BEGIN), f.relative).toBe(false);
    expect(show(allRules(products, scan12))).toEqual([]);
  });

  it('ST-PL-13 and ST-PL-17 one emit call site, in emitIf; four emitIf calls; only the two event types', () => {
    const results = products.map((f) => scan13(f.text, f.relative));
    expect(show(results.flatMap((r) => r.findings))).toEqual([]);
    expect(results.reduce((sum, r) => sum + r.emitCalls, 0)).toBe(1);
    const step = fileNamed(products, 'step-player.ts');
    expect(show(scan17(step.text, step.relative))).toEqual([]);
  });

  it('ST-PL-14 element access with a literal key, no cast but as const, no any, no non-null', () => {
    expect(show(allRules(products, scan14))).toEqual([]);
  });

  it('ST-PL-15 the order of the calls in stepPlayer', () => {
    const step = fileNamed(products, 'step-player.ts');
    expect(show(scan15(step.text, step.relative))).toEqual([]);
  });

  it('ST-PL-16 the commit block holds nine assignments of simple values', () => {
    const step = fileNamed(products, 'step-player.ts');
    const result = scan16(step.text, step.relative);
    expect(show(result.findings)).toEqual([]);
    expect(result.statements).toBe(9);
  });

  it('ST-PL-18 one class, PlayerImpl, with the allowed members', () => {
    const results = products.map((f) => scan18(f.text, f.relative));
    expect(show(results.flatMap((r) => r.findings))).toEqual([]);
    expect(results.reduce((sum, r) => sum + r.classes, 0)).toBe(1);
  });

  it('ST-PL-19 float equality against a fractional literal (Should)', () => {
    expect(show(allRules(products, scan19))).toEqual([]);
  });
});
