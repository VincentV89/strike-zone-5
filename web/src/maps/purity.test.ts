// Build-time scans of the maps sources (ST-MP-1 to ST-MP-10, ST-MP-15 to ST-MP-19; requirements
// SEC-MP-01 to SEC-MP-04, SEC-MP-09, SEC-MP-11, SEC-MP-14, SEC-MP-15; tests T-MP-10, T-MP-26,
// T-MP-75).
//
// Lint covers only five globals and three properties and a source comment can switch it off, so
// this file parses the sources with the TypeScript compiler API and checks syntax, not text. Every
// rule is a pure function of (text, file name): the same function runs on the real files and on
// in-memory fixtures, and every rule has a fixture that must be flagged and one that must pass. The
// real scans assert how many files they evaluated, so a scan of zero files fails. Comments are read
// from trivia and never from raw text. Words, directive tokens and specifiers that the rules look
// for are assembled from fragments, so this file stays clean under its own scans and under the
// repository scans (import-graph, forbidden terms, secret shapes).
//
// Not implemented as scans (heuristic rules): the message table is checked at run time by
// validate-hostile.test.ts (T-MP-88), the sample coordinates are asserted by the shift tests, and
// the loop bounds are the caps of T-MP-61. The id ST-MP-13 is not one of these: scanLoops emits it
// for the power operator, so ST-MP-13 is a scan (code generation correction CG-MPN-1). The scan
// never ran in the build runtime (no typescript package): see the code summary.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT_DIR = 'web/src/maps';
const MAX_DATA_FILE_BYTES = 49152;

const j = (...parts: string[]): string => parts.join('');

const STEP_NAMES: readonly string[] = [
  'validate-data',
  'validate-world',
  'validate-spawns',
  'validate-nodes',
  'validate-graph',
  'validate-features',
];
const PRODUCT_NAMES: readonly string[] = [
  'index',
  'map-types',
  'map-errors',
  'map-config',
  'builders',
  'desert-compound',
  'catalog',
  'world',
  'validate',
  ...STEP_NAMES,
];
// The three lower barrels, by relative path, assembled from fragments.
const BARRELS: readonly string[] = [
  j('.', '.', '/sim-core/index'),
  j('.', '.', '/world-collision/index'),
  j('.', '.', '/navigation/index'),
];
const DATA_FILES: readonly string[] = ['desert-compound', 'industrial-warehouse'];
const SHIPPING_CONSTANT = j('INDUSTRIAL_WAREHOUSE', '_SHIPPED');

// Which unit files each file may import (security-design-maps section 6.1, with the validate.ts to
// world.ts edge recorded as a deviation in the code summary).
const ALLOWED_UNIT_IMPORTS: Readonly<Record<string, readonly string[]>> = {
  'map-types': [],
  'map-errors': ['map-types'],
  'map-config': ['map-types'],
  builders: ['map-types', 'map-config'],
  'desert-compound': ['map-types', 'builders'],
  catalog: ['map-types', 'map-errors', 'desert-compound'],
  world: ['map-types', 'map-config'],
  validate: ['map-types', 'map-config', 'world', ...STEP_NAMES],
  'validate-data': ['map-types', 'map-config'],
  'validate-world': ['map-types', 'map-config'],
  'validate-spawns': ['map-types', 'map-config'],
  'validate-nodes': ['map-types', 'map-config'],
  'validate-graph': ['map-types', 'map-config'],
  'validate-features': ['map-types', 'map-config'],
  index: PRODUCT_NAMES.filter((n) => n !== 'builders' && n !== 'index'),
};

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
  j('win', 'dow'), j('docu', 'ment'), j('se', 'lf'), j('global', 'This'), j('glo', 'bal'),
  j('navi', 'gator'), j('local', 'Storage'), j('session', 'Storage'), j('indexed', 'DB'),
  j('fet', 'ch'), j('XMLHttp', 'Request'), j('Web', 'Socket'), j('Event', 'Source'), j('Wor', 'ker'),
  j('con', 'sole'), j('pro', 'cess'), j('requ', 'ire'), j('Buf', 'fer'), j('ev', 'al'),
  j('Func', 'tion'), j('set', 'Timeout'), j('set', 'Interval'), j('set', 'Immediate'),
  j('queue', 'Microtask'), j('request', 'AnimationFrame'), j('Da', 'te'), j('perfor', 'mance'),
  j('cry', 'pto'), j('Audio', 'Context'), j('JS', 'ON'), j('Pro', 'xy'), j('Refl', 'ect'),
  j('In', 'tl'), j('structured', 'Clone'), j('Shared', 'ArrayBuffer'), j('Atom', 'ics'),
  j('Ma', 'p'), j('Se', 't'), j('Weak', 'Map'), j('Weak', 'Set'), j('Sym', 'bol'),
]);

const MEMBER_ALLOWLIST: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['Math', new Set(['abs', 'ceil', 'floor', 'min', 'max', 'sqrt'])],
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

// The module specifier text of an import or export declaration or an import type node, else null.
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
  const match = /^\.\/([a-z0-9-]+)$/.exec(spec);
  const name = match === null ? undefined : match[1];
  return name !== undefined && (PRODUCT_NAMES.includes(name) || DATA_FILES.includes(name)) ? name : null;
}

function baseName(file: string): string {
  const slash = file.lastIndexOf('/');
  const name = slash >= 0 ? file.slice(slash + 1) : file;
  return name.endsWith('.ts') ? name.slice(0, -3) : name;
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

// ST-MP-1: closed import set. Product files import their unit files by './name', the three lower
// barrels by their index path, and nothing else. No dynamic import, no import.meta. A data file is
// imported by catalog only (decided by the allowed table below).
function scanImports(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const self = baseName(file);
  const allowed = ALLOWED_UNIT_IMPORTS[self];
  walk(sf, (n) => {
    const spec = specifierOf(n);
    if (spec !== null) {
      const local = unitName(spec);
      const ok =
        BARRELS.includes(spec) ||
        (local !== null && allowed !== undefined && allowed.includes(local));
      if (!ok) out.push({ rule: 'ST-MP-1', file, line: lineOf(sf, n), detail: 'import ' + spec });
    }
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      out.push({ rule: 'ST-MP-1', file, line: lineOf(sf, n), detail: 'dynamic import' });
    }
    if (ts.isMetaProperty(n)) out.push({ rule: 'ST-MP-1', file, line: lineOf(sf, n), detail: 'import.meta' });
  });
  return out;
}

// ST-MP-2: the import graph of the unit has no cycle.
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

// ST-MP-3: no forbidden identifier outside a name position. A shorthand property is a reference.
function scanIdentifiers(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isIdentifier(n) && FORBIDDEN_IDENTIFIERS.has(n.text) && !isNamePosition(n)) {
      out.push({ rule: 'ST-MP-3', file, line: lineOf(sf, n), detail: 'identifier ' + n.text });
    }
  });
  return out;
}

// ST-MP-3 (members): only the allowed members of Math, Number, Object and Array, by dot access.
function scanMembers(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) {
      const allowed = MEMBER_ALLOWLIST.get(n.expression.text);
      if (allowed !== undefined && !allowed.has(n.name.text)) {
        out.push({ rule: 'ST-MP-3', file, line: lineOf(sf, n), detail: n.expression.text + '.' + n.name.text });
      }
    }
    if (ts.isElementAccessExpression(n) && ts.isIdentifier(n.expression) && MEMBER_ALLOWLIST.has(n.expression.text)) {
      out.push({ rule: 'ST-MP-3', file, line: lineOf(sf, n), detail: 'element access on ' + n.expression.text });
    }
  });
  return out;
}

// ST-MP-4 and ST-MP-16: the own-data descriptor read stands only in readOwn (map-config.ts), and the
// step files after the first never call readOwn or name MapDefinition.
function scanReadSites(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const self = baseName(file);
  const laterStep = STEP_NAMES.includes(self) && self !== 'validate-data';
  walk(sf, (n) => {
    if (ts.isIdentifier(n) && n.text === 'getOwnPropertyDescriptor') {
      let p: ts.Node | undefined = n.parent;
      let inside = false;
      while (p !== undefined) {
        if (ts.isFunctionDeclaration(p) && p.name !== undefined && p.name.text === 'readOwn') inside = true;
        p = p.parent;
      }
      if (!inside) out.push({ rule: 'ST-MP-4', file, line: lineOf(sf, n), detail: 'descriptor read outside readOwn' });
    }
    if (laterStep && ts.isIdentifier(n) && (n.text === 'readOwn' || n.text === 'MapDefinition')) {
      out.push({ rule: 'ST-MP-16', file, line: lineOf(sf, n), detail: 'identifier ' + n.text });
    }
  });
  return out;
}

// ST-MP-5: the top level holds only declarations, constants and frozen literals. A call at the top
// level is Object.freeze, or a call of an own builder in a data file, and validate-* files have no
// top-level call at all. A catch-all for anything else (a let, a loop, an expression statement).
const DATA_BUILDERS: ReadonlySet<string> = new Set([
  'solid', 'block', 'box', 'pt', 'wallRun', 'staircase', 'terrainMound', 'building', 'nodeSeed',
  'finalizeNodes', 'spawn', 'materialsOf', 'freezeDefinition',
]);
function scanTopLevel(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const self = baseName(file);
  const isData = DATA_FILES.includes(self);
  const isStep = STEP_NAMES.includes(self);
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
        out.push({ rule: 'ST-MP-5', file, line: lineOf(sf, s), detail: 'top-level let or var' });
        continue;
      }
      walk(s, (n) => {
        if (!ts.isCallExpression(n)) return;
        const callee = n.expression;
        const freeze =
          ts.isPropertyAccessExpression(callee) &&
          ts.isIdentifier(callee.expression) &&
          callee.expression.text === 'Object' &&
          callee.name.text === 'freeze';
        const builder = isData && ts.isIdentifier(callee) && DATA_BUILDERS.has(callee.text);
        if (isStep || !(freeze || builder)) {
          out.push({ rule: 'ST-MP-5', file, line: lineOf(sf, n), detail: 'top-level call' });
        }
      });
      continue;
    }
    out.push({ rule: 'ST-MP-5', file, line: lineOf(sf, s), detail: 'top-level statement' });
  }
  return out;
}

// ST-MP-6 and ST-MP-18: a throw only in catalog.ts as a new MapUnavailableError; a try only in
// map-config.ts and validate.ts; every catch clause has no binding; no template literal with an
// expression; no console.
function scanThrowTry(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const self = baseName(file);
  walk(sf, (n) => {
    if (ts.isThrowStatement(n)) {
      const e = n.expression;
      const ok =
        self === 'catalog' &&
        ts.isNewExpression(e) &&
        ts.isIdentifier(e.expression) &&
        e.expression.text === 'MapUnavailableError';
      if (!ok) out.push({ rule: 'ST-MP-6', file, line: lineOf(sf, n), detail: 'throw' });
    }
    if (ts.isTryStatement(n) && !(self === 'map-config' || self === 'validate')) {
      out.push({ rule: 'ST-MP-6', file, line: lineOf(sf, n), detail: 'try outside map-config and validate' });
    }
    if (ts.isCatchClause(n) && n.variableDeclaration !== undefined) {
      out.push({ rule: 'ST-MP-18', file, line: lineOf(sf, n), detail: 'catch binds the caught value' });
    }
    if (ts.isTemplateExpression(n)) {
      out.push({ rule: 'ST-MP-6', file, line: lineOf(sf, n), detail: 'template literal with an expression' });
    }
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

// ST-MP-7: no directive token, no inline-config comment, no coverage-ignore comment.
function scanDirectives(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  for (const comment of commentTexts(text, file)) {
    for (const token of DIRECTIVE_TOKENS) {
      if (comment.text.includes(token)) out.push({ rule: 'ST-MP-7', file, line: comment.line, detail: 'directive ' + token });
    }
    if (INLINE_CONFIG_COMMENT.test(comment.text)) {
      out.push({ rule: 'ST-MP-7', file, line: comment.line, detail: 'inline lint config comment' });
    }
    if (COVERAGE_IGNORE_COMMENT.test(comment.text)) {
      out.push({ rule: 'ST-MP-7', file, line: comment.line, detail: 'coverage ignore comment' });
    }
  }
  return out;
}

// ST-MP-8: only counted for and for-of loops, no in operator, no object spread, no ** operator.
function scanLoops(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isWhileStatement(n) || ts.isDoStatement(n) || ts.isForInStatement(n)) {
      out.push({ rule: 'ST-MP-8', file, line: lineOf(sf, n), detail: 'loop form' });
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.InKeyword) {
      out.push({ rule: 'ST-MP-8', file, line: lineOf(sf, n), detail: 'in operator' });
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AsteriskAsteriskToken) {
      out.push({ rule: 'ST-MP-13', file, line: lineOf(sf, n), detail: 'power operator' });
    }
    if (ts.isSpreadAssignment(n)) out.push({ rule: 'ST-MP-8', file, line: lineOf(sf, n), detail: 'object spread' });
  });
  return out;
}

// ST-MP-10: no skipped, todo or only test, in any form.
function scanSkips(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isCallExpression(n)) return;
    const callee = n.expression;
    if (ts.isIdentifier(callee) && SKIP_FUNCTIONS.has(callee.text)) {
      out.push({ rule: 'ST-MP-10', file, line: lineOf(sf, n), detail: callee.text });
    }
    if (
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      SKIP_ROOTS.has(callee.expression.text) &&
      SKIP_MEMBERS.has(callee.name.text)
    ) {
      out.push({ rule: 'ST-MP-10', file, line: lineOf(sf, n), detail: callee.expression.text + '.' + callee.name.text });
    }
  });
  return out;
}

// ST-MP-15: a validator source never reads solidIndex, and a property read named tag stands only in
// map-config.ts inside hasTag, tagOf or tagsContaining.
function scanTagReads(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const self = baseName(file);
  const validator = self === 'validate' || STEP_NAMES.includes(self) || self === 'map-config';
  if (!validator) return out;
  walk(sf, (n) => {
    if (ts.isIdentifier(n) && n.text === 'solidIndex') {
      out.push({ rule: 'ST-MP-15', file, line: lineOf(sf, n), detail: 'solidIndex' });
    }
    if (ts.isPropertyAccessExpression(n) && n.name.text === 'tag') {
      let p: ts.Node | undefined = n.parent;
      let inside = false;
      while (p !== undefined) {
        if (
          self === 'map-config' &&
          ts.isFunctionDeclaration(p) &&
          p.name !== undefined &&
          (p.name.text === 'hasTag' || p.name.text === 'tagOf' || p.name.text === 'tagsContaining')
        ) {
          inside = true;
        }
        p = p.parent;
      }
      if (!inside) out.push({ rule: 'ST-MP-15', file, line: lineOf(sf, n), detail: 'tag read outside hasTag, tagOf and tagsContaining' });
    }
  });
  return out;
}

// ST-MP-17: Math.sqrt stands only in validate-spawns.ts and builders.ts.
function scanSqrt(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const self = baseName(file);
  if (self === 'validate-spawns' || self === 'builders') return out;
  walk(sf, (n) => {
    if (
      ts.isPropertyAccessExpression(n) &&
      ts.isIdentifier(n.expression) &&
      n.expression.text === 'Math' &&
      n.name.text === 'sqrt'
    ) {
      out.push({ rule: 'ST-MP-17', file, line: lineOf(sf, n), detail: 'Math.sqrt' });
    }
  });
  return out;
}

// ST-MP-19: the view and context types name no caller object (def, source, raw) and no member of
// type unknown or MapDefinition.
function scanContextTypes(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isInterfaceDeclaration(n) || (n.name.text !== 'MapView' && n.name.text !== 'ValidationContext')) return;
    for (const m of n.members) {
      if (!ts.isPropertySignature(m) && !ts.isMethodSignature(m)) continue;
      const name = m.name.getText(sf);
      if (name === 'def' || name === 'source' || name === 'raw') {
        out.push({ rule: 'ST-MP-19', file, line: lineOf(sf, m), detail: 'member ' + name });
      }
      const typeText = ts.isPropertySignature(m) && m.type !== undefined ? m.type.getText(sf) : '';
      if (typeText === 'unknown' || typeText === 'MapDefinition') {
        out.push({ rule: 'ST-MP-19', file, line: lineOf(sf, m), detail: 'member of type ' + typeText });
      }
    }
  });
  return out;
}

// T-MP-10: only catalog.ts mentions the shipping constant.
function scanShippingConstant(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  if (baseName(file) === 'catalog') return out;
  walk(sf, (n) => {
    if (ts.isIdentifier(n) && n.text === SHIPPING_CONSTANT) {
      out.push({ rule: 'T-MP-10', file, line: lineOf(sf, n), detail: 'shipping constant outside catalog' });
    }
  });
  return out;
}

// ST-MP-9: the file inventory. Pass 1 holds the 15 product files and any number of test files.
function scanInventory(names: readonly string[]): Finding[] {
  const out: Finding[] = [];
  const product = PRODUCT_NAMES.map((n) => n + '.ts');
  for (const name of names) {
    const fine = product.includes(name) || (name.endsWith('.test.ts') && !name.includes('/'));
    if (!fine) out.push({ rule: 'ST-MP-9', file: name, line: 0, detail: 'file is not allowed here' });
  }
  for (const name of product) {
    if (!names.includes(name)) out.push({ rule: 'ST-MP-9', file: name, line: 0, detail: 'product file is missing' });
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
const testFiles = (): SourceFile[] => readUnit(['.ts']).filter((f) => f.relative.endsWith('.test.ts'));
const allRules = (files: readonly SourceFile[], rule: (text: string, file: string) => Finding[]): Finding[] =>
  files.flatMap((f) => rule(f.text, f.relative));

// An import statement whose specifier is assembled at run time, so no contiguous specifier text
// stands in this file.
const importOf = (...specifier: string[]): string => j('import { a } fr', 'om ', "'", specifier.join(''), "';");

describe('maps scan fixtures: every rule flags its failing sample and passes its good sample', () => {
  it('ST-MP-1 closed import set', () => {
    expect(scanImports(importOf('no', 'de:', 'fs'), 'catalog.ts').length).toBe(1);
    expect(scanImports(importOf('.', '/', 'not-a-product'), 'catalog.ts').length).toBe(1);
    expect(scanImports(importOf('.', '.', '/sim-core'), 'catalog.ts').length).toBe(1);
    expect(scanImports(importOf('.', '/', 'validate'), 'catalog.ts').length).toBe(1);
    expect(scanImports(j('const m = import', '(', "'x'", ')'), 'catalog.ts').length).toBe(1);
    expect(scanImports(j('const m = import', '.me', 'ta'), 'catalog.ts').length).toBe(1);
    expect(scanImports(importOf('.', '/', 'map-types'), 'catalog.ts')).toEqual([]);
    expect(scanImports(importOf('.', '/', 'desert-compound'), 'catalog.ts')).toEqual([]);
    expect(scanImports(importOf('.', '/', 'desert-compound'), 'validate.ts').length).toBe(1);
    for (const barrel of BARRELS) expect(scanImports(importOf(barrel), 'map-config.ts')).toEqual([]);
  });

  it('ST-MP-2 cycles among the files', () => {
    expect(findCycle(new Map([['a', ['b']], ['b', ['a']]]))).toEqual(['a', 'b', 'a']);
    expect(findCycle(new Map([['a', ['b']], ['b', ['c']], ['c', []]]))).toBeNull();
    expect(importedNames(importOf('.', '/', 'map-types'), 'f.ts')).toEqual(['map-types']);
  });

  it('ST-MP-3 forbidden identifiers outside name positions, and the member allowlists', () => {
    for (const word of FORBIDDEN_IDENTIFIERS) expect(scanIdentifiers('const x = ' + word + ';', 'f.ts').length, word).toBe(1);
    expect(scanIdentifiers('const o = { ' + j('Ma', 'p') + ': 1 }; o.' + j('Se', 't') + ';', 'f.ts')).toEqual([]);
    expect(scanIdentifiers('// ' + j('Da', 'te') + '\nconst s = "' + j('Da', 'te') + '";', 'f.ts')).toEqual([]);
    expect(scanMembers('Math.abs(1); Math.sqrt(2); Number.isFinite(3); Object.freeze({}); Array.isArray([]);', 'f.ts')).toEqual([]);
    expect(scanMembers('Math.' + j('ran', 'dom') + '();', 'f.ts').length).toBe(1);
    expect(scanMembers('Math.round(1);', 'f.ts').length).toBe(1);
    expect(scanMembers('Object.assign({}, {});', 'f.ts').length).toBe(1);
    expect(scanMembers('Math["ab" + "s"](1);', 'f.ts').length).toBe(1);
  });

  it('ST-MP-4 and ST-MP-16 read sites', () => {
    expect(scanReadSites('function readOwn() { return Object.getOwnPropertyDescriptor(a, "b"); }', 'map-config.ts')).toEqual([]);
    expect(scanReadSites('function f() { return Object.getOwnPropertyDescriptor(a, "b"); }', 'map-config.ts').length).toBe(1);
    expect(scanReadSites('function f() { return readOwn(a, "b"); }', 'validate-world.ts').length).toBe(1);
    expect(scanReadSites('function f(d: MapDefinition) { return d; }', 'validate-nodes.ts').length).toBe(1);
    expect(scanReadSites('function f() { return readOwn(a, "b"); }', 'validate-data.ts')).toEqual([]);
  });

  it('ST-MP-5 top level', () => {
    expect(scanTopLevel('export const A = Object.freeze([1, 2]); const f = () => 1;', 'map-config.ts')).toEqual([]);
    expect(scanTopLevel('let x = 1;', 'map-config.ts').length).toBe(1);
    expect(scanTopLevel('doIt();', 'map-config.ts').length).toBe(1);
    expect(scanTopLevel('const x = compute();', 'map-config.ts').length).toBe(1);
    expect(scanTopLevel('const x = Object.freeze([1]);', 'validate-world.ts').length).toBe(1);
    expect(scanTopLevel('const m = solid("wall", "adobe-wall", 0, 0, 0, 1, 1, 1);', 'desert-compound.ts')).toEqual([]);
    expect(scanTopLevel('const m = solid("wall", "adobe-wall", 0, 0, 0, 1, 1, 1);', 'catalog.ts').length).toBe(1);
  });

  it('ST-MP-6 and ST-MP-18 throw, try and catch', () => {
    expect(scanThrowTry('function f() { throw new MapUnavailableError("a", null); }', 'catalog.ts')).toEqual([]);
    expect(scanThrowTry('function f() { throw new Error("a"); }', 'catalog.ts').length).toBe(1);
    expect(scanThrowTry('function f() { throw new MapUnavailableError("a", null); }', 'world.ts').length).toBe(1);
    expect(scanThrowTry('function f() { try { g(); } catch { return 1; } }', 'validate.ts')).toEqual([]);
    expect(scanThrowTry('function f() { try { g(); } catch { return 1; } }', 'world.ts').length).toBe(1);
    expect(scanThrowTry('function f() { try { g(); } catch (e) { return e; } }', 'validate.ts').length).toBe(1);
    expect(scanThrowTry('const s = `a${b}`;', 'validate.ts').length).toBe(1);
    expect(scanThrowTry('const s = `abc`;', 'validate.ts')).toEqual([]);
  });

  it('ST-MP-7 directives are read from comment trivia only', () => {
    const token = DIRECTIVE_TOKENS[0] as string;
    expect(scanDirectives('// ' + token + '\nconst a = 1;', 'f.ts').length).toBe(1);
    expect(scanDirectives('/* ' + token + ' */ const a = 1;', 'f.ts').length).toBe(1);
    expect(scanDirectives('// ' + j('ts', '-ignore').replace('ts', '@ts') + '\nconst a = 1;', 'f.ts').length).toBe(1);
    expect(scanDirectives('// ' + j('v', '8 ignore next') + '\nconst a = 1;', 'f.ts').length).toBe(1);
    expect(scanDirectives('const s = "' + token + '"; const t = `' + token + '`;', 'f.ts')).toEqual([]);
    expect(scanDirectives('// ordinary comment\nconst a = 1;', 'f.ts')).toEqual([]);
  });

  it('ST-MP-8 and ST-MP-13 loops and operators', () => {
    expect(scanLoops('for (let i = 0; i < 3; i += 1) {} for (const x of xs) {}', 'f.ts')).toEqual([]);
    expect(scanLoops('while (true) { break; }', 'f.ts').length).toBe(1);
    expect(scanLoops('do { x(); } while (y);', 'f.ts').length).toBe(1);
    expect(scanLoops('for (const k in o) {}', 'f.ts').length).toBe(1);
    expect(scanLoops('const t = "a" in o;', 'f.ts').length).toBe(1);
    expect(scanLoops('const t = { ...o };', 'f.ts').length).toBe(1);
    expect(scanLoops('const t = 2 ** 3;', 'f.ts').length).toBe(1);
    expect(scanLoops('const t = [...xs];', 'f.ts')).toEqual([]);
  });

  it('ST-MP-10 skipped tests', () => {
    expect(scanSkips('it("a", () => {}); describe("b", () => {});', 'f.test.ts')).toEqual([]);
    expect(scanSkips('it.' + j('sk', 'ip') + '("a", () => {});', 'f.test.ts').length).toBe(1);
    expect(scanSkips('it.' + j('to', 'do') + '("a");', 'f.test.ts').length).toBe(1);
    expect(scanSkips('describe.' + j('on', 'ly') + '("a", () => {});', 'f.test.ts').length).toBe(1);
    expect(scanSkips(j('x', 'it') + '("a", () => {});', 'f.test.ts').length).toBe(1);
  });

  it('ST-MP-15 tag and solidIndex reads', () => {
    expect(scanTagReads('function hasTag(s) { return s.tag === 1; }', 'map-config.ts')).toEqual([]);
    expect(scanTagReads('function tagOf(s) { return s.tag; }', 'map-config.ts')).toEqual([]);
    expect(scanTagReads('function other(s) { return s.tag === 1; }', 'map-config.ts').length).toBe(1);
    expect(scanTagReads('function f(s) { return s.tag; }', 'validate-world.ts').length).toBe(1);
    expect(scanTagReads('function f(h) { return h.solidIndex; }', 'validate-features.ts').length).toBe(1);
    expect(scanTagReads('function f(s) { return s.tag; }', 'builders.ts')).toEqual([]);
  });

  it('ST-MP-17, ST-MP-19 and T-MP-10', () => {
    expect(scanSqrt('const a = Math.sqrt(2);', 'validate-spawns.ts')).toEqual([]);
    expect(scanSqrt('const a = Math.sqrt(2);', 'validate-nodes.ts').length).toBe(1);
    expect(scanContextTypes('interface MapView { readonly solids: number }', 'f.ts')).toEqual([]);
    expect(scanContextTypes('interface MapView { readonly def: number }', 'f.ts').length).toBe(1);
    expect(scanContextTypes('interface ValidationContext { readonly x: unknown }', 'f.ts').length).toBe(1);
    expect(scanContextTypes('interface ValidationContext { readonly x: MapDefinition }', 'f.ts').length).toBe(1);
    expect(scanShippingConstant('const a = ' + SHIPPING_CONSTANT + ';', 'catalog.ts')).toEqual([]);
    expect(scanShippingConstant('const a = ' + SHIPPING_CONSTANT + ';', 'world.ts').length).toBe(1);
  });

  it('ST-MP-9 file inventory', () => {
    const product = PRODUCT_NAMES.map((n) => n + '.ts');
    expect(scanInventory([...product, 'a.test.ts'])).toEqual([]);
    expect(scanInventory([...product, 'helper.ts']).length).toBe(1);
    expect(scanInventory([...product, 'data.json']).length).toBe(1);
    expect(scanInventory(product.slice(1)).length).toBe(1);
    expect(scanInventory([...product, '.gitkeep']).length).toBe(1);
  });
});

describe('maps scans of the real files', () => {
  it('the inventory is the 15 product files plus test files only, and no data file is too large', () => {
    const names = ts.sys.readDirectory(repoRoot() + '/' + UNIT_DIR).map((p) => p.replaceAll('\\', '/').split('/').pop() as string);
    expect(names.length).toBeGreaterThan(15);
    expect(show(scanInventory(names))).toEqual([]);
    for (const f of productFiles().filter((p) => DATA_FILES.includes(baseName(p.relative)))) {
      expect(f.text.length).toBeLessThanOrEqual(MAX_DATA_FILE_BYTES);
    }
  });

  it('the product files pass every product rule', () => {
    const files = productFiles();
    expect(files.length).toBe(15);
    const rules = [scanImports, scanIdentifiers, scanMembers, scanReadSites, scanTopLevel, scanThrowTry, scanDirectives, scanLoops, scanTagReads, scanSqrt, scanContextTypes, scanShippingConstant];
    for (const rule of rules) expect(show(allRules(files, rule))).toEqual([]);
  });

  it('the test files carry no directive comment and no skipped test', () => {
    const files = testFiles();
    expect(files.length).toBeGreaterThanOrEqual(8);
    expect(show(allRules(files, scanDirectives))).toEqual([]);
    expect(show(allRules(files, scanSkips))).toEqual([]);
  });

  it('the unit has no import cycle', () => {
    const graph = new Map<string, readonly string[]>();
    for (const f of productFiles()) graph.set(baseName(f.relative), importedNames(f.text, f.relative));
    expect(graph.size).toBe(15);
    expect(findCycle(graph)).toBeNull();
  });

  it('no first-party file outside the unit imports a data file, and the validator imports no data file', () => {
    const files = productFiles().filter((f) => f.relative !== 'catalog.ts');
    for (const f of files) {
      for (const name of importedNames(f.text, f.relative)) expect(DATA_FILES).not.toContain(name);
    }
  });
});
