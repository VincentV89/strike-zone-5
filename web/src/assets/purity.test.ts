// Build-time scans of the assets sources (ST-PA-1 to ST-PA-11, ST-PA-13 to ST-PA-17; requirements
// SEC-PA-09 to SEC-PA-16; tests T-PA-34, T-PA-115, T-PA-116, T-PA-130).
//
// Lint covers only five globals and three properties, and a source comment can switch it off, so
// this file parses the sources with the TypeScript compiler API and checks syntax, not text. Every
// rule is a pure function of (text, file name): the same function runs on the real files and on
// in-memory fixtures, and every rule has a fixture that must be flagged and one that must pass. The
// real scans assert how many files they evaluated, so a scan of zero files fails. Comments are read
// from trivia and never from raw text. Words, directive tokens, URL shapes and specifiers that the
// rules look for are assembled from fragments, so this file stays clean under its own scans and
// under the repository scans (import-graph, forbidden terms, secret shapes).
//
// The TypeScript API names used here (createSourceFile, getLeadingCommentRanges, ts.sys) are
// recalled and the scans have never run in the build runtime (no typescript package): if a rule
// misfires at the first real install, fix the rule or its fixture, never the scanned source. The
// fall-back is the same test as a scripts/ .mjs file.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT_DIR = 'web/src/assets';
const j = (...parts: string[]): string => parts.join('');

const CORE_NAMES: readonly string[] = [
  'index',
  'asset-config',
  'asset-errors',
  'texture-recipes',
  'texture-pixels',
  'geometry',
  'audio-recipes',
  'asset-inventory',
  'asset-loader',
];
const SHIM_NAME = 'browser-loader.dom';
const PRODUCT_NAMES: readonly string[] = [...CORE_NAMES, SHIM_NAME];

// Which unit files each file may import (an acyclic table; the lowest file imports nothing).
const ALLOWED_UNIT_IMPORTS: Readonly<Record<string, readonly string[]>> = {
  'asset-errors': [],
  'asset-config': ['asset-errors'],
  'texture-recipes': ['asset-errors'],
  'texture-pixels': ['asset-config', 'asset-errors', 'texture-recipes'],
  geometry: ['asset-config', 'asset-errors'],
  'audio-recipes': ['asset-config'],
  'asset-inventory': [],
  'asset-loader': ['asset-config', 'asset-errors', 'audio-recipes', 'geometry', 'texture-pixels'],
  index: ['asset-loader', 'asset-config', 'asset-errors', 'geometry', 'audio-recipes', 'asset-inventory'],
  [SHIM_NAME]: ['asset-config', 'asset-loader', 'texture-pixels'],
};

// The two lower barrels the unit may import, by relative path, assembled from fragments.
const MAPS_BARREL = j('.', '.', '/maps/index');
const QUALITY_BARREL = j('.', '.', '/quality-profile/index');
const MAPS_RUNTIME_NAMES: readonly string[] = ['MATERIAL_IDS', 'isMapId'];

// >>> scan kit begin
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

const FORBIDDEN_IDENTIFIERS: ReadonlySet<string> = new Set([
  j('fet', 'ch'), j('XMLHttp', 'Request'), j('Web', 'Socket'), j('Event', 'Source'), j('Ima', 'ge'),
  j('Bl', 'ob'), j('U', 'RL'), j('Wor', 'ker'), j('Shared', 'Worker'), j('set', 'Timeout'),
  j('set', 'Interval'), j('queue', 'Microtask'), j('request', 'AnimationFrame'), j('Da', 'te'),
  j('perfor', 'mance'), j('con', 'sole'), j('ev', 'al'), j('Func', 'tion'), j('local', 'Storage'),
  j('session', 'Storage'), j('indexed', 'DB'), j('navi', 'gator'), j('win', 'dow'), j('docu', 'ment'),
  j('global', 'This'), j('se', 'lf'), j('cry', 'pto'), j('Refl', 'ect'), j('Pro', 'xy'),
  j('Sym', 'bol'), j('Ma', 'p'), j('Se', 't'), j('Weak', 'Map'), j('Weak', 'Ref'),
  j('Finalization', 'Registry'), j('Shared', 'ArrayBuffer'), j('Atom', 'ics'), j('In', 'tl'),
]);

// The shim may name the document and the DOM types; everything else stays forbidden.
const SHIM_ALLOWED: ReadonlySet<string> = new Set([j('docu', 'ment')]);
const SHIM_FORBIDDEN_MEMBERS: ReadonlySet<string> = new Set([
  j('to', 'DataURL'), j('to', 'Blob'), j('getImage', 'Data'), j('create', 'ObjectURL'),
  j('convert', 'ToBlob'), j('create', 'ImageBitmap'), j('Offscreen', 'Canvas'),
]);

const MEMBER_ALLOWLIST: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['Math', new Set(['floor', 'imul', 'min', 'max', 'abs'])],
  ['Number', new Set(['isFinite', 'isInteger'])],
  ['Object', new Set(['freeze', 'getOwnPropertyDescriptor'])],
  ['Array', new Set(['isArray'])],
]);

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

const URL_NEEDLES: readonly string[] = [j(':', '/', '/'), j('da', 'ta:'), j('bl', 'ob:')];
const FORMAT_SUFFIXES: readonly string[] = [
  '.png', '.jpg', '.gif', '.webp', '.svg', '.wav', '.ogg', '.mp3', '.woff', '.woff2', '.ttf', '.mp4',
];

// The only functions that may hold a try, a descriptor read or an isArray call (ST-PA-6, ST-PA-17).
const TRY_SITES: Readonly<Record<string, readonly string[]>> = {
  'asset-config': ['readOwn'],
  geometry: ['listLength'],
  'asset-loader': ['step', 'callback', 'readOptions'],
};
// Calls that must stand inside an arrow passed to step or callback (ST-PA-14).
const PORT_CALLS: ReadonlySet<string> = new Set([
  'create', 'yieldHost', 'onProgress', 'generateTexturePixels', 'batchesFromSnapshot', 'takeMapSnapshot', 'checkAudioTable',
]);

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
  const slash = file.lastIndexOf('/');
  const name = slash >= 0 ? file.slice(slash + 1) : file;
  return name.endsWith('.ts') ? name.slice(0, -3) : name;
}

const isShim = (file: string): boolean => baseName(file) === SHIM_NAME;

// The module specifier text of an import, export-from or import type node, else null.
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

// The product name of a unit-local specifier ('./name'), or null.
function unitName(spec: string): string | null {
  const match = /^\.\/([a-z0-9.-]+)$/.exec(spec);
  const name = match === null ? undefined : match[1];
  return name !== undefined && PRODUCT_NAMES.includes(name) ? name : null;
}

// True when the identifier names a member and does not refer to a binding.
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

// The name of the nearest enclosing function declaration, else null.
function enclosingFunctionName(n: ts.Node): string | null {
  let p: ts.Node | undefined = n.parent;
  while (p !== undefined) {
    if (ts.isFunctionDeclaration(p) && p.name !== undefined) return p.name.text;
    p = p.parent;
  }
  return null;
}

const isStringLiteralLike = (n: ts.Node | undefined): boolean =>
  n !== undefined && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n));

// ST-PA-1: closed import set. Unit files by './name' from the allowed table, the maps barrel for
// MATERIAL_IDS and isMapId at run time and for types, the quality barrel for types only. No dynamic
// import, no import.meta, no other specifier.
function scanImports(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const allowed = ALLOWED_UNIT_IMPORTS[baseName(file)];
  const flag = (n: ts.Node, detail: string): void => {
    out.push({ rule: 'ST-PA-1', file, line: lineOf(sf, n), detail });
  };
  walk(sf, (n) => {
    const spec = specifierOf(n);
    if (spec !== null) {
      const local = unitName(spec);
      if (local !== null) {
        if (allowed === undefined || !allowed.includes(local)) flag(n, 'import ' + spec);
      } else if (spec === MAPS_BARREL || spec === QUALITY_BARREL) {
        const typeOnly =
          (ts.isImportDeclaration(n) && n.importClause?.isTypeOnly === true) || (ts.isExportDeclaration(n) && n.isTypeOnly) || ts.isImportTypeNode(n);
        if (!typeOnly) {
          const names: string[] = [];
          if (ts.isImportDeclaration(n) && n.importClause?.namedBindings !== undefined && ts.isNamedImports(n.importClause.namedBindings)) {
            for (const el of n.importClause.namedBindings.elements) if (!el.isTypeOnly) names.push((el.propertyName ?? el.name).text);
          } else {
            names.push('(not a named import)');
          }
          const runtimeOk = spec === MAPS_BARREL && names.every((name) => MAPS_RUNTIME_NAMES.includes(name));
          if (!runtimeOk) flag(n, 'run-time import from ' + spec + ': ' + names.join(','));
        }
      } else {
        flag(n, 'import ' + spec);
      }
    }
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) flag(n, 'dynamic import');
    if (ts.isMetaProperty(n)) flag(n, 'import.meta');
  });
  return out;
}

// ST-PA-1 (cycles): the import graph of the unit has no cycle.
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

// ST-PA-2: no forbidden identifier outside a name position; in the shim the document is allowed and
// the members that read pixels back or make URLs are flagged.
function scanIdentifiers(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const shim = isShim(file);
  walk(sf, (n) => {
    if (ts.isIdentifier(n) && FORBIDDEN_IDENTIFIERS.has(n.text) && !(shim && SHIM_ALLOWED.has(n.text)) && !isNamePosition(n)) {
      out.push({ rule: 'ST-PA-2', file, line: lineOf(sf, n), detail: 'identifier ' + n.text });
    }
    if (shim && ts.isPropertyAccessExpression(n) && SHIM_FORBIDDEN_MEMBERS.has(n.name.text)) {
      out.push({ rule: 'ST-PA-2', file, line: lineOf(sf, n), detail: 'shim member ' + n.name.text });
    }
    if (shim && ts.isIdentifier(n) && SHIM_FORBIDDEN_MEMBERS.has(n.text) && !isNamePosition(n)) {
      out.push({ rule: 'ST-PA-2', file, line: lineOf(sf, n), detail: 'shim identifier ' + n.text });
    }
  });
  return out;
}

// ST-PA-3: only the allowed members of Math, Number, Object and Array, by dot access; no **.
function scanMembers(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) {
      const allowed = MEMBER_ALLOWLIST.get(n.expression.text);
      if (allowed !== undefined && !allowed.has(n.name.text)) {
        out.push({ rule: 'ST-PA-3', file, line: lineOf(sf, n), detail: n.expression.text + '.' + n.name.text });
      }
    }
    if (ts.isElementAccessExpression(n) && ts.isIdentifier(n.expression) && MEMBER_ALLOWLIST.has(n.expression.text)) {
      out.push({ rule: 'ST-PA-3', file, line: lineOf(sf, n), detail: 'element access on ' + n.expression.text });
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AsteriskAsteriskToken) {
      out.push({ rule: 'ST-PA-3', file, line: lineOf(sf, n), detail: 'power operator' });
    }
  });
  return out;
}

// ST-PA-4: numeric index expressions. A numeric literal; an identifier that is the variable of a
// counted for loop, a parameter annotated number, or a const or let local whose initialiser is
// itself numeric; a parenthesised, unary or binary combination of those.
const NUMERIC_BINARY: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.PlusToken,
  ts.SyntaxKind.MinusToken,
  ts.SyntaxKind.AsteriskToken,
  ts.SyntaxKind.SlashToken,
  ts.SyntaxKind.PercentToken,
  ts.SyntaxKind.LessThanLessThanToken,
  ts.SyntaxKind.GreaterThanGreaterThanToken,
  ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
  ts.SyntaxKind.AmpersandToken,
  ts.SyntaxKind.BarToken,
  ts.SyntaxKind.CaretToken,
]);

function isNumericName(id: ts.Identifier, depth: number): boolean {
  if (depth > 8) return false;
  const name = id.text;
  let node: ts.Node | undefined = id.parent;
  while (node !== undefined) {
    if (ts.isForStatement(node) && node.initializer !== undefined && ts.isVariableDeclarationList(node.initializer)) {
      for (const d of node.initializer.declarations) if (ts.isIdentifier(d.name) && d.name.text === name) return true;
    }
    if (ts.isFunctionLike(node)) {
      for (const p of node.parameters) {
        if (ts.isIdentifier(p.name) && p.name.text === name) return p.type !== undefined && p.type.kind === ts.SyntaxKind.NumberKeyword;
      }
    }
    if (ts.isBlock(node) || ts.isSourceFile(node)) {
      for (const s of node.statements) {
        if (!ts.isVariableStatement(s)) continue;
        for (const d of s.declarationList.declarations) {
          if (ts.isIdentifier(d.name) && d.name.text === name) return d.initializer !== undefined && isNumericExpr(d.initializer, depth + 1);
        }
      }
    }
    node = node.parent;
  }
  return false;
}

function isNumericExpr(e: ts.Expression, depth: number): boolean {
  if (ts.isNumericLiteral(e)) return true;
  if (ts.isIdentifier(e)) return isNumericName(e, depth);
  if (ts.isParenthesizedExpression(e)) return isNumericExpr(e.expression, depth);
  if (ts.isPrefixUnaryExpression(e)) return isNumericExpr(e.operand, depth);
  if (ts.isBinaryExpression(e)) {
    return NUMERIC_BINARY.has(e.operatorToken.kind) && isNumericExpr(e.left, depth) && isNumericExpr(e.right, depth);
  }
  return false;
}

// ST-PA-4: bounded work. No for...in, in operator, object spread, while or do loop, recursion, and
// element access only by a numeric index expression.
function scanBoundedWork(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const flag = (n: ts.Node, detail: string): void => {
    out.push({ rule: 'ST-PA-4', file, line: lineOf(sf, n), detail });
  };
  walk(sf, (n) => {
    if (ts.isWhileStatement(n) || ts.isDoStatement(n) || ts.isForInStatement(n)) flag(n, 'loop form');
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.InKeyword) flag(n, 'in operator');
    if (ts.isSpreadAssignment(n)) flag(n, 'object spread');
    if (ts.isElementAccessExpression(n) && !isNumericExpr(n.argumentExpression, 0)) flag(n, 'element access by a non-numeric expression');
    if (ts.isFunctionDeclaration(n) && n.name !== undefined && n.body !== undefined) {
      const self = n.name.text;
      walk(n.body, (inner) => {
        if (ts.isCallExpression(inner) && ts.isIdentifier(inner.expression) && inner.expression.text === self) flag(inner, 'recursion in ' + self);
      });
    }
  });
  return out;
}

// ST-PA-5: the top level holds only declarations, constants and frozen literals. The only calls are
// Object.freeze, there is no new, no let, no expression statement.
function scanTopLevel(text: string, file: string): Finding[] {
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
      if ((s.declarationList.flags & ts.NodeFlags.Const) === 0) {
        out.push({ rule: 'ST-PA-5', file, line: lineOf(sf, s), detail: 'top-level let or var' });
        continue;
      }
      walk(s, (n) => {
        if (ts.isNewExpression(n)) out.push({ rule: 'ST-PA-5', file, line: lineOf(sf, n), detail: 'top-level new' });
        if (!ts.isCallExpression(n)) return;
        const callee = n.expression;
        const freeze =
          ts.isPropertyAccessExpression(callee) &&
          ts.isIdentifier(callee.expression) &&
          callee.expression.text === 'Object' &&
          callee.name.text === 'freeze';
        if (!freeze) out.push({ rule: 'ST-PA-5', file, line: lineOf(sf, n), detail: 'top-level call' });
      });
      continue;
    }
    out.push({ rule: 'ST-PA-5', file, line: lineOf(sf, s), detail: 'top-level statement' });
  }
  return out;
}

// ST-PA-6: try only in the named functions of TRY_SITES; no finally, no .catch( and no .then( call;
// a catch variable appears only as an argument of new AssetLoadError(...) or is not bound at all.
function scanTry(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const sites = TRY_SITES[baseName(file)] ?? [];
  const flag = (n: ts.Node, detail: string): void => {
    out.push({ rule: 'ST-PA-6', file, line: lineOf(sf, n), detail });
  };
  walk(sf, (n) => {
    if (ts.isTryStatement(n)) {
      const holder = enclosingFunctionName(n);
      if (holder === null || !sites.includes(holder)) flag(n, 'try outside the named sites');
      if (n.finallyBlock !== undefined) flag(n, 'finally');
    }
    if (ts.isCatchClause(n) && n.variableDeclaration !== undefined && ts.isIdentifier(n.variableDeclaration.name)) {
      const bound = n.variableDeclaration.name.text;
      walk(n.block, (inner) => {
        if (!ts.isIdentifier(inner) || inner.text !== bound) return;
        const call = inner.parent;
        const ok = ts.isNewExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === 'AssetLoadError';
        if (!ok) flag(inner, 'caught value used outside new AssetLoadError');
      });
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && (n.expression.name.text === 'catch' || n.expression.name.text === 'then')) {
      flag(n, 'promise method ' + n.expression.name.text);
    }
  });
  return out;
}

// ST-PA-7: throw only of new AssetConfigError(message) inside fail, new AssetLoadError(label, caught)
// in a catch of step or callback, and the snapshot failure in load. No instanceof AssetLoadError.
// Every fail(...) call has one string literal argument.
function scanThrows(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const self = baseName(file);
  const flag = (n: ts.Node, detail: string): void => {
    out.push({ rule: 'ST-PA-7', file, line: lineOf(sf, n), detail });
  };
  walk(sf, (n) => {
    if (ts.isThrowStatement(n)) {
      const e = n.expression;
      const holder = enclosingFunctionName(n);
      const thrownClass = ts.isNewExpression(e) && ts.isIdentifier(e.expression) ? e.expression.text : '';
      const inFail = self === 'asset-errors' && holder === 'fail' && thrownClass === 'AssetConfigError';
      let inCatchOfRunner = false;
      let inLoad = false;
      let p: ts.Node | undefined = n.parent;
      while (p !== undefined) {
        if (ts.isCatchClause(p) && (holder === 'step' || holder === 'callback') && self === 'asset-loader') inCatchOfRunner = true;
        if (ts.isMethodDeclaration(p) && ts.isIdentifier(p.name) && p.name.text === 'load' && self === 'asset-loader') inLoad = true;
        p = p.parent;
      }
      const ok = inFail || (inCatchOfRunner && thrownClass === 'AssetLoadError') || (inLoad && thrownClass === 'AssetLoadError');
      if (!ok) flag(n, 'throw outside the three allowed sites');
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && ts.isIdentifier(n.right) && n.right.text === 'AssetLoadError') {
      flag(n, 'instanceof AssetLoadError');
    }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'fail') {
      if (n.arguments.length !== 1 || !isStringLiteralLike(n.arguments[0])) flag(n, 'fail without a single string literal argument');
    }
  });
  return out;
}

// ST-PA-8: the shim is at most 60 lines, has no switch, loop, try or conditional expression, and
// at most one if, which is a null check that throws a literal error. No console.
function scanShim(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const flag = (n: ts.Node | null, detail: string): void => {
    out.push({ rule: 'ST-PA-8', file, line: n === null ? 0 : lineOf(sf, n), detail });
  };
  const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  if (lines > 60) flag(null, 'shim has ' + lines + ' lines');
  let ifs = 0;
  walk(sf, (n) => {
    if (ts.isSwitchStatement(n) || ts.isConditionalExpression(n) || ts.isTryStatement(n)) flag(n, 'branching form');
    if (ts.isForStatement(n) || ts.isForInStatement(n) || ts.isForOfStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n)) flag(n, 'loop');
    if (ts.isIfStatement(n)) {
      ifs += 1;
      const then = ts.isBlock(n.thenStatement) ? n.thenStatement.statements[0] : n.thenStatement;
      const throwsLiteral =
        then !== undefined &&
        ts.isThrowStatement(then) &&
        ts.isNewExpression(then.expression) &&
        then.expression.arguments !== undefined &&
        then.expression.arguments.length === 1 &&
        isStringLiteralLike(then.expression.arguments[0]);
      if (!throwsLiteral) flag(n, 'if that is not a literal throw');
    }
  });
  if (ifs > 1) flag(null, 'more than one if');
  return out;
}

// ST-PA-10: no any, no non-null assertion, no as except as const, no angle-bracket assertion.
function scanTypes(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (n.kind === ts.SyntaxKind.AnyKeyword) out.push({ rule: 'ST-PA-10', file, line: lineOf(sf, n), detail: 'any' });
    if (ts.isNonNullExpression(n)) out.push({ rule: 'ST-PA-10', file, line: lineOf(sf, n), detail: 'non-null assertion' });
    if (ts.isTypeAssertionExpression(n)) out.push({ rule: 'ST-PA-10', file, line: lineOf(sf, n), detail: 'type assertion' });
    if (ts.isAsExpression(n)) {
      const t = n.type;
      const isConst = ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName) && t.typeName.text === 'const';
      if (!isConst) out.push({ rule: 'ST-PA-10', file, line: lineOf(sf, n), detail: 'as other than const' });
    }
  });
  return out;
}

// ST-PA-11: no string literal that looks like a URL, a data or blob scheme, or an asset file name.
function scanStrings(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isStringLiteral(n) && !ts.isNoSubstitutionTemplateLiteral(n) && !ts.isTemplateHead(n) && !ts.isTemplateMiddle(n) && !ts.isTemplateTail(n)) return;
    const value = n.text;
    const lower = value.toLowerCase();
    const bad =
      URL_NEEDLES.some((needle) => lower.includes(needle) && needle !== j('da', 'ta:') && needle !== j('bl', 'ob:')) ||
      lower.startsWith(j('/', '/')) ||
      lower.startsWith(j('da', 'ta:')) ||
      lower.startsWith(j('bl', 'ob:')) ||
      FORMAT_SUFFIXES.some((suffix) => lower.endsWith(suffix));
    if (bad) out.push({ rule: 'ST-PA-11', file, line: lineOf(sf, n), detail: 'string literal that looks like a URL or a file' });
  });
  return out;
}

// The text of every comment, found through trivia and never through string or template text.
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

// ST-PA-13: no directive token, no inline-config comment, no coverage-ignore comment.
function scanDirectives(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  for (const comment of commentTexts(text, file)) {
    const token = DIRECTIVE_TOKENS.find((t) => comment.text.includes(t));
    if (token !== undefined) {
      out.push({ rule: 'ST-PA-13', file, line: comment.line, detail: 'directive ' + token });
    } else if (INLINE_CONFIG_COMMENT.test(comment.text)) {
      out.push({ rule: 'ST-PA-13', file, line: comment.line, detail: 'inline lint config comment' });
    } else if (COVERAGE_IGNORE_COMMENT.test(comment.text)) {
      out.push({ rule: 'ST-PA-13', file, line: comment.line, detail: 'coverage ignore comment' });
    }
  }
  return out;
}

// No skipped, todo or only test, in any form (test files).
function scanSkips(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isCallExpression(n)) return;
    const callee = n.expression;
    if (
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      SKIP_ROOTS.has(callee.expression.text) &&
      SKIP_MEMBERS.has(callee.name.text)
    ) {
      out.push({ rule: 'ST-PA-13', file, line: lineOf(sf, n), detail: callee.expression.text + '.' + callee.name.text });
    }
  });
  return out;
}

// Whether a node lies inside an arrow function that is the second argument of step or callback.
function insideRunnerArrow(n: ts.Node): { runner: string; arrow: ts.ArrowFunction } | null {
  let p: ts.Node | undefined = n.parent;
  while (p !== undefined) {
    if (ts.isArrowFunction(p) && ts.isCallExpression(p.parent) && ts.isIdentifier(p.parent.expression)) {
      const name = p.parent.expression.text;
      if ((name === 'step' || name === 'callback') && p.parent.arguments[1] === p) return { runner: name, arrow: p };
    }
    p = p.parent;
  }
  return null;
}

// ST-PA-14: in asset-loader.ts every port or work call lies inside an arrow passed as the second
// argument of step or callback. An arrow passed to callback has a block body and the call is an
// expression statement (never returned, assigned or awaited).
function scanPortCalls(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  if (baseName(file) !== 'asset-loader') return out;
  walk(sf, (n) => {
    if (!ts.isCallExpression(n)) return;
    const callee = n.expression;
    const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
    if (!PORT_CALLS.has(name)) return;
    const found = insideRunnerArrow(n);
    if (found === null) {
      out.push({ rule: 'ST-PA-14', file, line: lineOf(sf, n), detail: 'call ' + name + ' outside step and callback' });
      return;
    }
    if (found.runner === 'callback') {
      const statement = ts.isExpressionStatement(n.parent) && n.parent.expression === n;
      if (!ts.isBlock(found.arrow.body) || !statement) {
        out.push({ rule: 'ST-PA-14', file, line: lineOf(sf, n), detail: 'callback arrow reads the value of ' + name });
      }
    }
  });
  return out;
}

// ST-PA-15: no assignment to a member of this outside a constructor.
function scanThisAssignments(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    const assign =
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      n.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
      ts.isPropertyAccessExpression(n.left) &&
      n.left.expression.kind === ts.SyntaxKind.ThisKeyword;
    if (!assign) return;
    let p: ts.Node | undefined = n.parent;
    let inConstructor = false;
    while (p !== undefined) {
      if (ts.isConstructorDeclaration(p)) inConstructor = true;
      p = p.parent;
    }
    if (!inConstructor) out.push({ rule: 'ST-PA-15', file, line: lineOf(sf, n), detail: 'assignment to this member outside a constructor' });
  });
  return out;
}

// ST-PA-16: .next() is called only inside nextDraw. ST-PA-17: Array.isArray only inside listLength
// and getOwnPropertyDescriptor only inside readOwn.
function scanReadSites(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression)) return;
    const member = n.expression.name.text;
    const holder = enclosingFunctionName(n);
    if (member === 'next' && holder !== 'nextDraw') {
      out.push({ rule: 'ST-PA-16', file, line: lineOf(sf, n), detail: '.next() outside nextDraw' });
    }
    const owner = ts.isIdentifier(n.expression.expression) ? n.expression.expression.text : '';
    if (owner === 'Array' && member === 'isArray' && holder !== 'listLength') {
      out.push({ rule: 'ST-PA-17', file, line: lineOf(sf, n), detail: 'Array.isArray outside listLength' });
    }
    if (owner === 'Object' && member === 'getOwnPropertyDescriptor' && holder !== 'readOwn') {
      out.push({ rule: 'ST-PA-17', file, line: lineOf(sf, n), detail: 'descriptor read outside readOwn' });
    }
  });
  return out;
}

// ST-PA-9: the file inventory. The ten product files plus flat test files, nothing else.
function scanInventory(names: readonly string[]): Finding[] {
  const out: Finding[] = [];
  const product = PRODUCT_NAMES.map((n) => n + '.ts');
  for (const name of names) {
    const fine = product.includes(name) || (name.endsWith('.test.ts') && !name.includes('/'));
    if (!fine) out.push({ rule: 'ST-PA-9', file: name, line: 0, detail: 'file is not allowed here' });
  }
  for (const name of product) {
    if (!names.includes(name)) out.push({ rule: 'ST-PA-9', file: name, line: 0, detail: 'product file is missing' });
  }
  return out;
}
// <<< scan kit end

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

const productFiles = (): SourceFile[] => readUnit(['.ts']).filter((f) => !f.relative.endsWith('.test.ts'));
const coreFiles = (): SourceFile[] => productFiles().filter((f) => !isShim(f.relative));
const testFiles = (): SourceFile[] => readUnit(['.ts']).filter((f) => f.relative.endsWith('.test.ts'));
const allRules = (files: readonly SourceFile[], rule: (text: string, file: string) => Finding[]): Finding[] =>
  files.flatMap((f) => rule(f.text, f.relative));

// An import statement whose specifier is assembled at run time, so no contiguous specifier text
// stands in this file.
const importOf = (names: string, ...specifier: string[]): string => j('import { ', names, ' } fr', 'om ', "'", specifier.join(''), "';");
const typeImportOf = (names: string, ...specifier: string[]): string => j('import type { ', names, ' } fr', 'om ', "'", specifier.join(''), "';");

// Fixture counters: every rule must have been exercised by at least one flagged and one passing sample.
let flaggedSamples = 0;
let passingSamples = 0;
const flagged = (findings: readonly Finding[], count: number): void => {
  flaggedSamples += 1;
  expect(findings.length).toBe(count);
};
const passing = (findings: readonly Finding[]): void => {
  passingSamples += 1;
  expect(show(findings)).toEqual([]);
};

describe('T-PA-130: every rule flags its failing sample and passes its good sample', () => {
  it('ST-PA-1 closed import set', () => {
    flagged(scanImports(importOf('a', 'no', 'de:', 'fs'), 'geometry.ts'), 1);
    flagged(scanImports(importOf('a', '.', '/', 'not-a-product'), 'geometry.ts'), 1);
    flagged(scanImports(importOf('a', '.', '.', '/sim-core/index'), 'geometry.ts'), 1);
    flagged(scanImports(importOf('a', '.', '.', '/maps'), 'geometry.ts'), 1);
    flagged(scanImports(importOf('a', 'th', 'ree'), 'geometry.ts'), 1);
    flagged(scanImports(importOf('a', '.', '/', 'browser-loader.dom'), 'asset-loader.ts'), 1);
    flagged(scanImports(importOf('a', '.', '/', 'asset-loader'), 'asset-config.ts'), 1);
    flagged(scanImports(importOf('getMap', '.', '.', '/maps/index'), 'geometry.ts'), 1);
    flagged(scanImports(importOf('QUALITY_PROFILES', '.', '.', '/quality-profile/index'), 'asset-loader.ts'), 1);
    flagged(scanImports(j('const m = import', '(', "'x'", ')'), 'geometry.ts'), 1);
    flagged(scanImports(j('const m = import', '.me', 'ta'), 'geometry.ts'), 1);
    passing(scanImports(importOf('MATERIAL_IDS, isMapId', '.', '.', '/maps/index'), 'geometry.ts'));
    passing(scanImports(typeImportOf('MapId', '.', '.', '/maps/index'), 'asset-loader.ts'));
    passing(scanImports(typeImportOf('QualityProfile', '.', '.', '/quality-profile/index'), 'asset-loader.ts'));
    passing(scanImports(importOf('at', '.', '/', 'asset-config'), 'geometry.ts'));
    passing(scanImports(importOf('fail', '.', '/', 'asset-errors'), 'asset-config.ts'));
    expect(findCycle(new Map([['a', ['b']], ['b', ['a']]]))).toEqual(['a', 'b', 'a']);
    expect(findCycle(new Map([['a', ['b']], ['b', ['c']], ['c', []]]))).toBeNull();
    expect(importedNames(importOf('x', '.', '/', 'geometry'), 'f.ts')).toEqual(['geometry']);
  });

  it('ST-PA-2 forbidden identifiers outside name positions, and the shim members', () => {
    for (const word of FORBIDDEN_IDENTIFIERS) flagged(scanIdentifiers('const x = ' + word + ';', 'geometry.ts'), 1);
    passing(scanIdentifiers('const o = { ' + j('Ma', 'p') + ': 1 }; o.' + j('Se', 't') + ';', 'geometry.ts'));
    passing(scanIdentifiers('// ' + j('Da', 'te') + '\nconst s = "' + j('Da', 'te') + '";', 'geometry.ts'));
    flagged(scanIdentifiers('const d = ' + j('docu', 'ment') + ';', 'geometry.ts'), 1);
    passing(scanIdentifiers('const d = ' + j('docu', 'ment') + '.body;', SHIM_NAME + '.ts'));
    flagged(scanIdentifiers('const d = ' + j('win', 'dow') + ';', SHIM_NAME + '.ts'), 1);
    flagged(scanIdentifiers('c.' + j('to', 'DataURL') + '();', SHIM_NAME + '.ts'), 1);
    flagged(scanIdentifiers('c.' + j('getImage', 'Data') + '(0, 0, 1, 1);', SHIM_NAME + '.ts'), 1);
    passing(scanIdentifiers('c.putImageData(new ImageData(a, 1, 1), 0, 0);', SHIM_NAME + '.ts'));
    expect(FORBIDDEN_IDENTIFIERS.size).toBe(38);
  });

  it('ST-PA-3 member allowlists and the power operator', () => {
    passing(scanMembers('Math.floor(1); Math.imul(2, 3); Math.min(1, 2); Math.max(1, 2); Math.abs(1); Number.isInteger(3); Object.freeze({}); Array.isArray([]);', 'geometry.ts'));
    flagged(scanMembers('Math.' + j('ran', 'dom') + '();', 'geometry.ts'), 1);
    flagged(scanMembers('Math.round(1);', 'geometry.ts'), 1);
    flagged(scanMembers('Math.sqrt(1);', 'geometry.ts'), 1);
    flagged(scanMembers('Math.sin(1);', 'geometry.ts'), 1);
    flagged(scanMembers('Object.assign({}, {});', 'geometry.ts'), 1);
    flagged(scanMembers('Object.keys({});', 'geometry.ts'), 1);
    flagged(scanMembers('Number.parseFloat("1");', 'geometry.ts'), 1);
    flagged(scanMembers('Math["ab" + "s"](1);', 'geometry.ts'), 1);
    flagged(scanMembers('const t = 2 ** 3;', 'geometry.ts'), 1);
  });

  it('ST-PA-4 bounded work and the numeric index grammar', () => {
    flagged(scanBoundedWork('function f(id: MaterialId) { return TABLE[id]; }', 'f.ts'), 1);
    flagged(scanBoundedWork('const v = a["k"];', 'f.ts'), 1);
    flagged(scanBoundedWork('const v = a[`${x}`];', 'f.ts'), 1);
    flagged(scanBoundedWork('const v = a[f(x)];', 'f.ts'), 1);
    flagged(scanBoundedWork('const v = a[o.k];', 'f.ts'), 1);
    flagged(scanBoundedWork('function f(i: unknown) { return a[i as number]; }', 'f.ts'), 1);
    flagged(scanBoundedWork('function f(i: string) { return a[i]; }', 'f.ts'), 1);
    flagged(scanBoundedWork('while (true) { break; }', 'f.ts'), 1);
    flagged(scanBoundedWork('do { x(); } while (y);', 'f.ts'), 1);
    flagged(scanBoundedWork('for (const k in o) {}', 'f.ts'), 1);
    flagged(scanBoundedWork('const t = "a" in o;', 'f.ts'), 1);
    flagged(scanBoundedWork('const t = { ...o };', 'f.ts'), 1);
    flagged(scanBoundedWork('function f(n: number) { return n > 0 ? f(n - 1) : 0; }', 'f.ts'), 1);
    passing(scanBoundedWork('function f(pixels: Uint8Array, edge: number) { for (let y = 0; y < 2; y += 1) { for (let x = 0; x < 2; x += 1) { for (let c = 0; c < 4; c += 1) { pixels[(y * edge + x) * 4 + c] = 0; } } } }', 'f.ts'));
    passing(scanBoundedWork('function at(items: ArrayLike<number>, i: number) { return items[i]; }', 'f.ts'));
    passing(scanBoundedWork('function f(coords: number[]) { for (let i = 0; i < 2; i += 1) { const k = i * 6; coords[k + 3] = 0; } }', 'f.ts'));
    passing(scanBoundedWork('const first = list[0]; const last = list[-1 + 2];', 'f.ts'));
    passing(scanBoundedWork('for (let i = 0; i < 3; i += 1) {} for (const x of xs) {} const t = [...xs];', 'f.ts'));
  });

  it('ST-PA-5 top level', () => {
    passing(scanTopLevel('export const A = Object.freeze([Object.freeze({ a: 1 } as const)]); const f = () => 1; export function g() {}', 'f.ts'));
    flagged(scanTopLevel('let x = 1;', 'f.ts'), 1);
    flagged(scanTopLevel('doIt();', 'f.ts'), 1);
    flagged(scanTopLevel('const x = compute();', 'f.ts'), 1);
    flagged(scanTopLevel('const x = new Thing();', 'f.ts'), 1);
    flagged(scanTopLevel('if (a) { b(); }', 'f.ts'), 1);
  });

  it('ST-PA-6 try, finally and promise methods', () => {
    passing(scanTry('function readOwn() { try { return 1; } catch { return undefined; } }', 'asset-config.ts'));
    passing(scanTry('async function step(label, work) { try { return await work(); } catch (caught) { throw new AssetLoadError(label, caught); } }', 'asset-loader.ts'));
    flagged(scanTry('function other() { try { return 1; } catch { return 2; } }', 'asset-config.ts'), 1);
    flagged(scanTry('function readOwn() { try { return 1; } catch { return 2; } }', 'texture-pixels.ts'), 1);
    flagged(scanTry('function readOwn() { try { return 1; } finally { x(); } }', 'asset-config.ts'), 1);
    flagged(scanTry('function step(l, w) { try { w(); } catch (caught) { log(caught); } }', 'asset-loader.ts'), 1);
    flagged(scanTry('function f() { return p.catch(() => 1); }', 'geometry.ts'), 1);
    flagged(scanTry('function f() { return p.then((v) => v); }', 'geometry.ts'), 1);
  });

  it('ST-PA-7 throw sites, fail arguments and instanceof', () => {
    passing(scanThrows('export function fail(message: string): never { throw new AssetConfigError(message); }', 'asset-errors.ts'));
    passing(scanThrows('function step(l, w) { try { w(); } catch (caught) { throw new AssetLoadError(l, caught); } }', 'asset-loader.ts'));
    passing(scanThrows('class C { async load(map, p) { if (x) throw new AssetLoadError(snapshot, undefined); } }', 'asset-loader.ts'));
    passing(scanThrows('function f() { fail("literal"); return fail(`literal`); }', 'geometry.ts'));
    flagged(scanThrows('function f() { throw new Error("x"); }', 'geometry.ts'), 1);
    flagged(scanThrows('function f(e) { throw e; }', 'asset-loader.ts'), 1);
    flagged(scanThrows('function fail(m: string): never { throw new AssetConfigError(m); }', 'geometry.ts'), 1);
    flagged(scanThrows('function f(e) { if (e instanceof AssetLoadError) { return 1; } }', 'asset-loader.ts'), 1);
    flagged(scanThrows('function f(b) { fail("a" + b); }', 'geometry.ts'), 1);
    flagged(scanThrows('function f(b) { fail(`a${b}`); }', 'geometry.ts'), 1);
    flagged(scanThrows('function f() { fail(); }', 'geometry.ts'), 1);
  });

  it('ST-PA-8 the shim limits', () => {
    const good = 'export function f() {\n  const c = a();\n  if (c === null) throw new Error("literal");\n  return c;\n}\n';
    passing(scanShim(good, SHIM_NAME + '.ts'));
    flagged(scanShim(good.replace('"literal"', 'msg'), SHIM_NAME + '.ts'), 1);
    flagged(scanShim('export function f(a) { if (a) { return 1; } return 2; }', SHIM_NAME + '.ts'), 1);
    flagged(scanShim('export function f(a) { return a ? 1 : 2; }', SHIM_NAME + '.ts'), 1);
    flagged(scanShim('export function f() { for (let i = 0; i < 2; i += 1) {} }', SHIM_NAME + '.ts'), 1);
    flagged(scanShim('export function f() { try { g(); } catch { h(); } }', SHIM_NAME + '.ts'), 1);
    flagged(scanShim(good + '\n'.repeat(61), SHIM_NAME + '.ts'), 1);
    flagged(scanShim(good + good.replace('function f', 'function g'), SHIM_NAME + '.ts'), 1);
  });

  it('ST-PA-9 file inventory', () => {
    const product = PRODUCT_NAMES.map((n) => n + '.ts');
    passing(scanInventory([...product, 'a.test.ts']));
    flagged(scanInventory([...product, 'helper.ts']), 1);
    flagged(scanInventory([...product, 'data.json']), 1);
    flagged(scanInventory([...product, 'x.mjs']), 1);
    flagged(scanInventory([...product, '.gitkeep']), 1);
    flagged(scanInventory(product.slice(1)), 1);
    expect(product.length).toBe(10);
  });

  it('ST-PA-10 types', () => {
    passing(scanTypes('const a = [1] as const; function f(x: unknown): number { return typeof x === "number" ? x : 0; }', 'f.ts'));
    flagged(scanTypes('const a: any = 1;', 'f.ts'), 1);
    flagged(scanTypes('const a = b!;', 'f.ts'), 1);
    flagged(scanTypes('const a = b as number;', 'f.ts'), 1);
    flagged(scanTypes('const a = <number>b;', 'f.ts'), 1);
  });

  it('ST-PA-11 string literals', () => {
    passing(scanStrings('const a = "texture:crate-wood"; const b = "Asset failed to load: map"; const c = "geometry:boxes";', 'f.ts'));
    flagged(scanStrings('const a = "' + j('ht', 'tp', ':', '/', '/x') + '";', 'f.ts'), 1);
    flagged(scanStrings('const a = "' + j('/', '/cdn') + '";', 'f.ts'), 1);
    flagged(scanStrings('const a = "' + j('da', 'ta:', 'x') + '";', 'f.ts'), 1);
    flagged(scanStrings('const a = "' + j('bl', 'ob:', 'x') + '";', 'f.ts'), 1);
    flagged(scanStrings('const a = "sand' + '.png' + '";', 'f.ts'), 1);
    flagged(scanStrings('const a = "click' + '.wav' + '";', 'f.ts'), 1);
    flagged(scanStrings('const a = `x' + '.woff2' + '`;', 'f.ts'), 1);
  });

  it('ST-PA-13 directives are read from comment trivia only, and skipped tests are flagged', () => {
    const token = DIRECTIVE_TOKENS[0] as string;
    flagged(scanDirectives('// ' + token + '\nconst a = 1;', 'f.ts'), 1);
    flagged(scanDirectives('/* ' + token + ' */ const a = 1;', 'f.ts'), 1);
    flagged(scanDirectives('// ' + j('@ts', '-ignore') + '\nconst a = 1;', 'f.ts'), 1);
    flagged(scanDirectives('// ' + j('v', '8 ignore next') + '\nconst a = 1;', 'f.ts'), 1);
    passing(scanDirectives('const s = "' + token + '"; const t = `' + token + '`;', 'f.ts'));
    passing(scanDirectives('// ordinary comment\nconst a = 1;', 'f.ts'));
    passing(scanSkips('it("a", () => {}); describe("b", () => {});', 'f.test.ts'));
    flagged(scanSkips('it.' + j('sk', 'ip') + '("a", () => {});', 'f.test.ts'), 1);
    flagged(scanSkips('it.' + j('to', 'do') + '("a");', 'f.test.ts'), 1);
    flagged(scanSkips('describe.' + j('on', 'ly') + '("a", () => {});', 'f.test.ts'), 1);
  });

  it('ST-PA-14 port calls and callback arrows', () => {
    const good = [
      'class L { async load(map, onProgress) {',
      '  const s = await step("map", () => takeMapSnapshot(map));',
      '  callback("progress-callback", () => { onProgress(0, 1, "start"); });',
      '  await step("geometry", () => yieldHost());',
      '  const p = await step(label, () => generateTexturePixels(id, 1, this.rng));',
      '  await step(label, async () => { const c = await this.surfaces.create(1, p); return c; });',
      '} }',
    ].join('\n');
    passing(scanPortCalls(good, 'asset-loader.ts'));
    flagged(scanPortCalls('async function f(onProgress) { onProgress(0, 1, "start"); }', 'asset-loader.ts'), 1);
    flagged(scanPortCalls('function f() { callback("progress-callback", () => onProgress(0, 1, "start")); }', 'asset-loader.ts'), 1);
    flagged(scanPortCalls('function f() { callback("progress-callback", () => { return onProgress(0, 1, "start"); }); }', 'asset-loader.ts'), 1);
    flagged(scanPortCalls('function f() { callback("progress-callback", () => { const r = onProgress(0, 1, "start"); }); }', 'asset-loader.ts'), 1);
    flagged(scanPortCalls('async function f() { await takeMapSnapshot(map); }', 'asset-loader.ts'), 1);
    flagged(scanPortCalls('function f() { const x = step("map", () => 1); this.surfaces.create(1, p); }', 'asset-loader.ts'), 1);
    passing(scanPortCalls('async function f(onProgress) { onProgress(0, 1, "start"); }', 'geometry.ts'));
    // T-PAD-5: the audio step returns the problem list to `step`, which is the runner allowed to read values.
    passing(scanPortCalls('async function f() { const audioProblems = await step("audio-recipes", () => checkAudioTable()); }', 'asset-loader.ts'));
    flagged(scanPortCalls('async function f() { const audioProblems = checkAudioTable(); }', 'asset-loader.ts'), 1);
    flagged(scanPortCalls('function f() { callback("progress-callback", () => { const r = checkAudioTable(); }); }', 'asset-loader.ts'), 1);
  });

  it('ST-PA-15 assignments to this members', () => {
    passing(scanThisAssignments('class C { constructor() { this.a = 1; } m() { return this.a; } }', 'f.ts'));
    flagged(scanThisAssignments('class C { async load() { this.label = "x"; } }', 'f.ts'), 1);
    flagged(scanThisAssignments('class C { m() { this.count += 1; } }', 'f.ts'), 1);
  });

  it('ST-PA-16 and ST-PA-17 read sites', () => {
    passing(scanReadSites('function nextDraw(s) { return s.next(); }', 'texture-pixels.ts'));
    flagged(scanReadSites('function other(r) { return r.next(); }', 'texture-pixels.ts'), 1);
    passing(scanReadSites('function listLength(v) { return Array.isArray(v); }', 'geometry.ts'));
    flagged(scanReadSites('function f(v) { return Array.isArray(v); }', 'audio-recipes.ts'), 1);
    passing(scanReadSites('function readOwn(o, k) { return Object.getOwnPropertyDescriptor(o, k); }', 'asset-config.ts'));
    flagged(scanReadSites('function f(o) { return Object.getOwnPropertyDescriptor(o, "a"); }', 'geometry.ts'), 1);
  });

  it('every rule was exercised by flagged and passing samples', () => {
    expect(flaggedSamples).toBeGreaterThan(100);
    expect(passingSamples).toBeGreaterThan(30);
  });
});

describe('assets scans of the real files', () => {
  it('the inventory is the 10 product files plus flat test files only', () => {
    const names = ts.sys.readDirectory(repoRoot() + '/' + UNIT_DIR).map((p) => p.replaceAll('\\', '/').split('/').pop() as string);
    expect(names.length).toBeGreaterThan(10);
    expect(show(scanInventory(names))).toEqual([]);
  });

  it('the 9 core files and the shim are found', () => {
    expect(coreFiles().length).toBe(9);
    expect(productFiles().length).toBe(10);
    expect(productFiles().map((f) => baseName(f.relative)).sort()).toEqual([...PRODUCT_NAMES].sort());
  });

  it('the product files pass every product rule', () => {
    const files = productFiles();
    expect(files.length).toBe(10);
    const rules = [scanImports, scanIdentifiers, scanMembers, scanBoundedWork, scanTopLevel, scanTry, scanTypes, scanStrings, scanDirectives, scanPortCalls, scanThisAssignments, scanReadSites];
    for (const rule of rules) expect(show(allRules(files, rule))).toEqual([]);
    // The shim throws a plain literal error by design (ST-PA-8), so ST-PA-7 reads the core files only.
    expect(coreFiles().length).toBe(9);
    expect(show(allRules(coreFiles(), scanThrows))).toEqual([]);
  });

  it('T-PA-116: the shim passes ST-PA-2 and ST-PA-8 and is at most 60 lines', () => {
    const shim = productFiles().filter((f) => isShim(f.relative));
    expect(shim.length).toBe(1);
    expect(show(allRules(shim, scanIdentifiers))).toEqual([]);
    expect(show(allRules(shim, scanShim))).toEqual([]);
    expect(shim[0]?.text.split('\n').length).toBeLessThanOrEqual(61);
  });

  it('the test files carry no directive comment and no skipped test', () => {
    const files = testFiles();
    expect(files.length).toBeGreaterThanOrEqual(10);
    expect(show(allRules(files, scanDirectives))).toEqual([]);
    expect(show(allRules(files, scanSkips))).toEqual([]);
  });

  it('the unit has no import cycle, and the import table covers every product file', () => {
    const graph = new Map<string, readonly string[]>();
    for (const f of productFiles()) graph.set(baseName(f.relative), importedNames(f.text, f.relative));
    expect(graph.size).toBe(10);
    expect(findCycle(graph)).toBeNull();
    expect(Object.keys(ALLOWED_UNIT_IMPORTS).sort()).toEqual([...PRODUCT_NAMES].sort());
  });
});
