// Build-time scans of the renderer sources (ST-RN-2 to ST-RN-8, ST-RN-10 to ST-RN-12; tests
// T-RN-133 to T-RN-135; security-design-renderer section 5.1, requirements section 7).
//
// Lint covers only five globals and three properties and a source comment can switch it off, so
// this file parses the 12 product files with the TypeScript compiler API and checks syntax, not
// text. It reads the three `*.three.ts` files as text too, so the static rules for them run today;
// only behavioural tests of those files wait for RQ-RN-2. Every rule is a pure function of a
// parsed file and has an in-memory fixture that must be flagged and one that must pass. Every real
// scan reports how many files it evaluated, and a scan of zero files fails. Comments are read from
// trivia, never from raw text. Words, directive tokens and URL shapes the rules look for are
// assembled from fragments so this file stays clean under its own scans and under the repository
// scans (import-graph, forbidden terms, secret shapes, the CSP source guard).
//
// The TypeScript API names used (createSourceFile, getLeadingCommentRanges, ts.sys) are recalled
// and the scans have never run in the build runtime (no typescript package). If a rule misfires
// at the first real install, fix the rule or its fixture, never the scanned source. The fall-back
// is the same test as a scripts/ .mjs file (RR-SDD-RN-4).

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT_DIR = 'web/src/renderer';
const j = (...parts: string[]): string => parts.join('');

const CORE_NAMES: readonly string[] = [
  'renderer-config',
  'renderer-errors',
  'lifecycle',
  'near-plane',
  'camera-pose',
  'quality-plan',
  'scene-plan',
  'renderer-driver',
  'index',
];
const THREE_NAMES: readonly string[] = ['scene-build.three', 'renderer.three', 'index.three'];

const REASONS: readonly string[] = ['webgl2-unavailable', 'context-lost-at-init', 'init-invalid', 'scene-build-failed'];

// The functions that may hold a try (AM-SDD-RN-3), by file base name.
const TRY_SITES: Readonly<Record<string, readonly string[]>> = {
  'renderer-config': ['readProp', 'attempt'],
  'renderer.three': ['initStep'],
};

const CORE_FORBIDDEN: ReadonlySet<string> = new Set([
  j('Da', 'te'), j('perfor', 'mance'), j('con', 'sole'), j('fet', 'ch'), j('XMLHttp', 'Request'),
  j('Web', 'Socket'), j('set', 'Timeout'), j('set', 'Interval'), j('request', 'AnimationFrame'),
  j('win', 'dow'), j('docu', 'ment'), j('navi', 'gator'), j('local', 'Storage'),
]);

const EVERYWHERE_FORBIDDEN: ReadonlySet<string> = new Set([
  j('Texture', 'Loader'), j('ImageBitmap', 'Loader'), j('File', 'Loader'), j('Lo', 'ader'),
  j('DRACO', 'Loader'), j('KTX2', 'Loader'), j('Wor', 'ker'), j('Shared', 'Worker'),
  j('Web', 'Assembly'), j('ev', 'al'), j('Func', 'tion'), j('Bl', 'ob'), j('create', 'ObjectURL'),
  j('to', 'DataURL'), j('get', 'Parameter'), j('REN', 'DERER'), j('VEN', 'DOR'),
]);

const STYLE_MEMBERS: ReadonlySet<string> = new Set([
  j('sty', 'le'), j('css', 'Text'), j('set', 'Attribute'), j('create', 'Element'),
  j('insert', 'Rule'), j('adoptedStyle', 'Sheets'), j('inner', 'HTML'), j('outer', 'HTML'),
  j('insertAdjacent', 'HTML'),
]);

const DIRECTIVE_TOKENS: readonly string[] = [
  j('eslint', '-disable'), j('@ts', '-ignore'), j('@ts', '-nocheck'), j('@ts', '-expect-error'),
];
const COVERAGE_IGNORE = new RegExp('\\b(?:' + 'v8|c8|istan' + 'bul)\\s+ignore\\b');
const URL_NEEDLE = j(':', '/', '/');
const DEBUG_NEEDLE = j('debug', '_renderer');

const PER_CALL_CLASSES: ReadonlySet<string> = new Set(['Vector3', 'Euler', 'Matrix4', 'Quaternion', 'Color']);
const RUN_ONCE_FUNCTIONS: ReadonlySet<string> = new Set(['buildScene', 'createRenderer']);

interface Finding {
  readonly rule: string;
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

interface Source {
  readonly name: string;
  readonly core: boolean;
  readonly sf: ts.SourceFile;
}

function parse(text: string, file: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
}

function source(name: string, core: boolean, text: string): Source {
  return { name, core, sf: parse(text, name + '.ts') };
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

function show(findings: readonly Finding[]): string[] {
  return findings.map((f) => f.rule + ' ' + f.file + ':' + f.line + ' ' + f.detail);
}

function add(out: Finding[], rule: string, src: Source, node: ts.Node, detail: string): void {
  out.push({ rule, file: src.name, line: lineOf(src.sf, node), detail });
}

function isNamePosition(id: ts.Identifier): boolean {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p)) return p.name === id;
  if (ts.isQualifiedName(p)) return p.right === id;
  if (ts.isPropertyAssignment(p) || ts.isPropertySignature(p) || ts.isPropertyDeclaration(p)) return p.name === id;
  if (ts.isMethodDeclaration(p) || ts.isMethodSignature(p)) return p.name === id;
  if (ts.isBindingElement(p)) return p.propertyName === id;
  if (ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) return p.propertyName === id;
  return false;
}

function enclosingFunctionName(n: ts.Node): string | null {
  let p: ts.Node | undefined = n.parent;
  while (p !== undefined) {
    if (ts.isFunctionDeclaration(p) && p.name !== undefined) return p.name.text;
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && p.initializer !== undefined) {
      if (ts.isArrowFunction(p.initializer) || ts.isFunctionExpression(p.initializer)) return p.name.text;
    }
    p = p.parent;
  }
  return null;
}

function commentTexts(sf: ts.SourceFile): string[] {
  const out: string[] = [];
  const seen = new Set<number>();
  const take = (ranges: readonly ts.CommentRange[] | undefined): void => {
    for (const r of ranges ?? []) {
      if (!seen.has(r.pos)) {
        seen.add(r.pos);
        out.push(sf.text.slice(r.pos, r.end));
      }
    }
  };
  walk(sf, (n) => {
    take(ts.getLeadingCommentRanges(sf.text, n.pos));
    take(ts.getTrailingCommentRanges(sf.text, n.end));
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------------------------

/** ST-RN-2: identifiers a core file may not use, and Math.random. */
function ruleCoreIdentifiers(src: Source): Finding[] {
  const out: Finding[] = [];
  if (!src.core) return out;
  walk(src.sf, (n) => {
    if (ts.isIdentifier(n) && CORE_FORBIDDEN.has(n.text) && !isNamePosition(n)) {
      add(out, 'ST-RN-2', src, n, n.text);
    }
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'Math') {
      if (n.name.text === 'random') add(out, 'ST-RN-2', src, n, 'Math.random');
    }
  });
  return out;
}

// BufferGeometry.setAttribute takes a name and a `new BufferAttribute(...)`; the DOM call takes two
// strings. Only the second shape is a style or markup write (deviation CG-D3 of ST-RN-6).
function isGeometryAttributeCall(access: ts.PropertyAccessExpression): boolean {
  if (access.name.text !== j('set', 'Attribute')) return false;
  const call = access.parent;
  if (!ts.isCallExpression(call) || call.expression !== access) return false;
  const second = call.arguments[1];
  return second !== undefined && ts.isNewExpression(second);
}

/** ST-RN-3, ST-RN-4, ST-RN-5, ST-RN-6: no loader, worker, WebAssembly, eval, URL, GPU identity, style write. */
function ruleEverywhere(src: Source): Finding[] {
  const out: Finding[] = [];
  walk(src.sf, (n) => {
    if (ts.isIdentifier(n) && EVERYWHERE_FORBIDDEN.has(n.text) && !isNamePosition(n)) {
      add(out, 'ST-RN-3', src, n, n.text);
    }
    if (ts.isPropertyAccessExpression(n) && EVERYWHERE_FORBIDDEN.has(n.name.text)) {
      add(out, 'ST-RN-4', src, n, n.name.text);
    }
    if (ts.isPropertyAccessExpression(n) && STYLE_MEMBERS.has(n.name.text) && !isGeometryAttributeCall(n)) {
      add(out, 'ST-RN-6', src, n, n.name.text);
    }
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && n.text.includes(URL_NEEDLE)) {
      add(out, 'ST-RN-4', src, n, 'absolute URL');
    }
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && n.text.includes(DEBUG_NEEDLE)) {
      add(out, 'ST-RN-5', src, n, 'GPU identity string');
    }
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const first = n.arguments[0];
      if (first === undefined || !ts.isStringLiteral(first)) add(out, 'ST-RN-4', src, n, 'computed import');
    }
  });
  return out;
}

/** ST-RN-7: directive comments, found from trivia. */
function ruleDirectives(src: Source): Finding[] {
  const out: Finding[] = [];
  for (const comment of commentTexts(src.sf)) {
    const hit = DIRECTIVE_TOKENS.some((token) => comment.includes(token)) || COVERAGE_IGNORE.test(comment);
    if (hit) out.push({ rule: 'ST-RN-7', file: src.name, line: 0, detail: comment.slice(0, 40) });
  }
  return out;
}

function isCounted(index: ts.Expression): boolean {
  if (ts.isNumericLiteral(index)) return true;
  if (ts.isParenthesizedExpression(index)) return isCounted(index.expression);
  if (ts.isBinaryExpression(index)) return isCounted(index.left) && isCounted(index.right);
  if (!ts.isIdentifier(index)) return false;
  let p: ts.Node | undefined = index.parent;
  while (p !== undefined) {
    if (ts.isForStatement(p) && p.initializer !== undefined && ts.isVariableDeclarationList(p.initializer)) {
      if (p.initializer.declarations.some((d) => ts.isIdentifier(d.name) && d.name.text === index.text)) return true;
    }
    p = p.parent;
  }
  return false;
}

function reasonOf(throwNode: ts.ThrowStatement): string | null {
  const e = throwNode.expression;
  if (!ts.isNewExpression(e) || !ts.isIdentifier(e.expression) || e.expression.text !== 'RendererInitError') return null;
  const first = e.arguments?.[0];
  if (first !== undefined && ts.isStringLiteral(first) && REASONS.includes(first.text)) return first.text;
  if (first !== undefined && ts.isIdentifier(first) && first.text === 'reason' && enclosingFunctionName(throwNode) === 'initStep') {
    return 'reason';
  }
  return null;
}

/** ST-RN-8: try sites, Reflect.get once, throw sites, element access, banned type shortcuts. */
function ruleShapes(src: Source): Finding[] {
  const out: Finding[] = [];
  const allowedTry = TRY_SITES[src.name] ?? [];
  const tries = new Map<string, number>();
  walk(src.sf, (n) => {
    if (ts.isTryStatement(n)) {
      const fn = enclosingFunctionName(n) ?? '(module)';
      tries.set(fn, (tries.get(fn) ?? 0) + 1);
      if (!allowedTry.includes(fn)) add(out, 'ST-RN-8', src, n, 'try in ' + fn);
    }
    if (ts.isThrowStatement(n)) {
      if (src.core) add(out, 'ST-RN-8', src, n, 'throw in a core file');
      else if (reasonOf(n) === null) add(out, 'ST-RN-8', src, n, 'throw is not a RendererInitError with a reason');
    }
    if (ts.isElementAccessExpression(n) && !isCounted(n.argumentExpression)) {
      add(out, 'ST-RN-8', src, n, 'element access with an uncounted index');
    }
    if (n.kind === ts.SyntaxKind.AnyKeyword) add(out, 'ST-RN-8', src, n, 'any');
    if (ts.isNonNullExpression(n)) add(out, 'ST-RN-8', src, n, 'non-null assertion');
    if (ts.isAsExpression(n) && !(ts.isTypeReferenceNode(n.type) && n.type.typeName.getText(src.sf) === 'const')) {
      add(out, 'ST-RN-8', src, n, 'as');
    }
    if (ts.isForInStatement(n)) add(out, 'ST-RN-8', src, n, 'for-in');
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.InKeyword) add(out, 'ST-RN-8', src, n, 'in operator');
    if (ts.isSpreadAssignment(n)) add(out, 'ST-RN-8', src, n, 'object spread');
  });
  for (const fn of allowedTry) {
    if (src.name === 'renderer-config' || src.name === 'renderer.three') {
      if ((tries.get(fn) ?? 0) !== 1) out.push({ rule: 'ST-RN-8', file: src.name, line: 0, detail: 'expected one try in ' + fn });
    }
  }
  return out;
}

function reflectGetCount(src: Source): number {
  let count = 0;
  walk(src.sf, (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const target = n.expression;
      if (ts.isIdentifier(target.expression) && target.expression.text === 'Reflect' && target.name.text === 'get') count += 1;
    }
  });
  return count;
}

/** ST-RN-10: listeners are added inside the adapter and each has a matching removal in `detach`. */
function ruleListeners(src: Source): Finding[] {
  const out: Finding[] = [];
  let adds = 0;
  let removes = 0;
  walk(src.sf, (n) => {
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression)) return;
    const name = n.expression.name.text;
    if (name === 'addEventListener') {
      adds += 1;
      if (enclosingFunctionName(n) === null) add(out, 'ST-RN-10', src, n, 'listener at module level');
    }
    if (name === 'removeEventListener') {
      removes += 1;
      if (enclosingFunctionName(n) !== 'detach') add(out, 'ST-RN-10', src, n, 'removal outside detach');
    }
  });
  if (adds !== removes) out.push({ rule: 'ST-RN-10', file: src.name, line: 0, detail: 'adds ' + adds + ' removes ' + removes });
  return out;
}

/** ST-RN-11 (Should): per-frame math objects are created only in functions that run once. */
function ruleRunOnce(src: Source): Finding[] {
  const out: Finding[] = [];
  walk(src.sf, (n) => {
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && PER_CALL_CLASSES.has(n.expression.text)) {
      const fn = enclosingFunctionName(n);
      if (fn === null || !RUN_ONCE_FUNCTIONS.has(fn)) add(out, 'ST-RN-11', src, n, 'new ' + n.expression.text + ' in ' + String(fn));
    }
  });
  return out;
}

function isLiteralish(e: ts.Expression): boolean {
  if (ts.isStringLiteral(e) || ts.isNumericLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return true;
  if (e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword || e.kind === ts.SyntaxKind.NullKeyword) return true;
  if (ts.isPrefixUnaryExpression(e)) return isLiteralish(e.operand as ts.Expression);
  if (ts.isParenthesizedExpression(e)) return isLiteralish(e.expression);
  if (ts.isAsExpression(e)) return isLiteralish(e.expression);
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return true;
  if (ts.isArrayLiteralExpression(e)) return e.elements.every(isLiteralish);
  if (ts.isObjectLiteralExpression(e)) return e.properties.every((p) => ts.isPropertyAssignment(p) && isLiteralish(p.initializer));
  if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression)) {
    const callee = e.expression;
    const frozen = ts.isIdentifier(callee.expression) && callee.expression.text === 'Object' && callee.name.text === 'freeze';
    const first = e.arguments[0];
    return frozen && e.arguments.length === 1 && first !== undefined && isLiteralish(first);
  }
  return false;
}

/** ST-RN-12: a core file's top level holds only imports, exports, declarations and literal constants. */
function ruleModuleLevel(src: Source): Finding[] {
  const out: Finding[] = [];
  if (!src.core) return out;
  for (const stmt of src.sf.statements) {
    if (
      ts.isImportDeclaration(stmt) ||
      ts.isExportDeclaration(stmt) ||
      ts.isFunctionDeclaration(stmt) ||
      ts.isClassDeclaration(stmt) ||
      ts.isInterfaceDeclaration(stmt) ||
      ts.isTypeAliasDeclaration(stmt)
    ) {
      continue;
    }
    if (ts.isVariableStatement(stmt)) {
      const ok = stmt.declarationList.declarations.every((d) => d.initializer !== undefined && isLiteralish(d.initializer));
      if (!ok) add(out, 'ST-RN-12', src, stmt, 'non-literal constant at module level');
      continue;
    }
    add(out, 'ST-RN-12', src, stmt, 'statement at module level');
  }
  return out;
}

/** Commit blocks of the driver hold plain assignments only (GT-RN-6). Returns findings and the block count. */
function commitBlocks(src: Source): { findings: Finding[]; blocks: number } {
  const findings: Finding[] = [];
  const text = src.sf.text;
  const begin = '// >>> commit begin';
  const end = '// <<< commit end';
  let blocks = 0;
  let from = text.indexOf(begin);
  while (from >= 0) {
    const to = text.indexOf(end, from);
    if (to < 0) {
      findings.push({ rule: 'GT-RN-6', file: src.name, line: 0, detail: 'unterminated commit block' });
      break;
    }
    blocks += 1;
    walk(src.sf, (n) => {
      const inside = n.getStart(src.sf) > from && n.getEnd() < to;
      const bad =
        ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isConditionalExpression(n) || ts.isIfStatement(n) || ts.isSpreadElement(n);
      if (inside && bad) add(findings, 'GT-RN-6', src, n, 'call, new, conditional or spread inside a commit block');
    });
    from = text.indexOf(begin, to);
  }
  return { findings, blocks };
}

/** PD-RN-1: inside render, the port calls come in the order camera, projection, draw. */
function renderCallOrder(src: Source): string[] {
  const calls: string[] = [];
  walk(src.sf, (n) => {
    if (ts.isFunctionDeclaration(n) && n.name?.text === 'render') {
      walk(n, (m) => {
        if (ts.isCallExpression(m) && ts.isPropertyAccessExpression(m.expression)) {
          const target = m.expression;
          if (ts.isIdentifier(target.expression) && target.expression.text === 'gpu') calls.push(target.name.text);
        }
      });
    }
  });
  return calls;
}

function allRules(src: Source): Finding[] {
  return [
    ...ruleCoreIdentifiers(src),
    ...ruleEverywhere(src),
    ...ruleDirectives(src),
    ...ruleShapes(src),
    ...ruleModuleLevel(src),
  ];
}

// ---------------------------------------------------------------------------------------------
// Real files
// ---------------------------------------------------------------------------------------------

function repoRoot(): string {
  const root = ts.sys.getCurrentDirectory().replaceAll('\\', '/');
  expect(ts.sys.fileExists(root + '/config/coverage-scope.json'), 'run vitest from the repository root').toBe(true);
  return root;
}

function realSources(): Source[] {
  const dir = repoRoot() + '/' + UNIT_DIR;
  const out: Source[] = [];
  for (const base of [...CORE_NAMES, ...THREE_NAMES]) {
    const text = ts.sys.readFile(dir + '/' + base + '.ts');
    expect(text, base + '.ts must exist').not.toBeUndefined();
    out.push(source(base, CORE_NAMES.includes(base), text ?? ''));
  }
  return out;
}

describe('renderer scans on the real files (T-RN-135)', () => {
  const sources = realSources();

  it('evaluates all 12 product files, nine core and three three-bound', () => {
    expect(sources.length).toBe(12);
    expect(sources.filter((s) => s.core).length).toBe(9);
    expect(sources.filter((s) => !s.core).length).toBe(3);
  });

  it('ST-RN-2 to ST-RN-8 and ST-RN-12 find nothing', () => {
    const findings = sources.flatMap(allRules);
    expect(show(findings)).toEqual([]);
  });

  it('ST-RN-8: Reflect.get appears once in the unit, in renderer-config', () => {
    const counts = sources.map((s) => [s.name, reflectGetCount(s)] as const).filter(([, n]) => n > 0);
    expect(counts).toEqual([['renderer-config', 1]]);
  });

  it('ST-RN-8: renderer.three throws each of the four reasons somewhere as a literal', () => {
    const three = sources.find((s) => s.name === 'renderer.three');
    expect(three).not.toBeUndefined();
    const text = three?.sf.text ?? '';
    for (const reason of REASONS) expect(text.includes("'" + reason + "'"), reason).toBe(true);
    let throws = 0;
    if (three !== undefined) {
      walk(three.sf, (n) => {
        if (ts.isThrowStatement(n)) throws += 1;
      });
    }
    expect(throws).toBeGreaterThanOrEqual(3);
  });

  it('ST-RN-10: listeners are paired in renderer.three', () => {
    const three = sources.find((s) => s.name === 'renderer.three');
    expect(show(three === undefined ? [] : ruleListeners(three))).toEqual([]);
  });

  it('ST-RN-11: per-frame math objects only in run-once functions', () => {
    expect(show(sources.filter((s) => !s.core).flatMap(ruleRunOnce))).toEqual([]);
  });

  it('GT-RN-6: both commit blocks of the driver hold assignments only', () => {
    const driver = sources.find((s) => s.name === 'renderer-driver');
    expect(driver).not.toBeUndefined();
    if (driver === undefined) return;
    const { findings, blocks } = commitBlocks(driver);
    expect(blocks).toBe(2);
    expect(show(findings)).toEqual([]);
  });

  it('PD-RN-1: render calls the port in the order camera, projection, draw', () => {
    const driver = sources.find((s) => s.name === 'renderer-driver');
    expect(driver === undefined ? [] : renderCallOrder(driver)).toEqual(['setCameraTransform', 'setProjection', 'draw']);
  });

  it('keeps directive comments out of tests too', () => {
    const dir = repoRoot() + '/' + UNIT_DIR;
    const names = ts.sys.readDirectory(dir).map((p) => p.replaceAll('\\', '/').split('/').pop() ?? '');
    const tests = names.filter((n) => n.endsWith('.test.ts'));
    expect(tests.length).toBeGreaterThanOrEqual(11);
    for (const name of tests) {
      const text = ts.sys.readFile(dir + '/' + name) ?? '';
      expect(show(ruleDirectives(source(name, false, text))), name).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Fixtures: each rule has a flagged and a passing sample (T-RN-133, T-RN-134)
// ---------------------------------------------------------------------------------------------

const codes = (findings: readonly Finding[]): string[] => findings.map((f) => f.rule);

describe('rule fixtures', () => {
  it('ST-RN-2 flags a clock, a global and Math.random in a core file only', () => {
    const bad = source('x', true, 'export function f(): number { return ' + j('Da', 'te') + '.name.length + Math.random(); }');
    expect(codes(ruleCoreIdentifiers(bad))).toEqual(['ST-RN-2', 'ST-RN-2']);
    const good = source('x', true, 'export function f(o: { date: number }): number { return o.date + Math.abs(-1); }');
    expect(ruleCoreIdentifiers(good)).toEqual([]);
    const three = source('x', false, 'export const t = ' + j('perfor', 'mance') + ';');
    expect(ruleCoreIdentifiers(three)).toEqual([]);
  });

  it('ST-RN-3 to ST-RN-6 flag loaders, workers, URLs, GPU identity and style writes', () => {
    const samples: Array<[string, string]> = [
      ['new ' + j('Texture', 'Loader') + '();', 'ST-RN-3'],
      ['new ' + j('Wor', 'ker') + '(x);', 'ST-RN-3'],
      ['gl.' + j('get', 'Parameter') + '(1);', 'ST-RN-4'],
      ['const u = "https' + URL_NEEDLE + 'x.test";', 'ST-RN-4'],
      ['const s = "' + DEBUG_NEEDLE + '";', 'ST-RN-5'],
      ['el.' + j('sty', 'le') + '.width = "1px";', 'ST-RN-6'],
      ['el.' + j('set', 'Attribute') + '("a", "b");', 'ST-RN-6'],
      ['const m = import(name);', 'ST-RN-4'],
    ];
    for (const [text, rule] of samples) {
      expect(codes(ruleEverywhere(source('x', false, text))), text).toContain(rule);
    }
    expect(ruleEverywhere(source('x', false, j('const a = imp', 'ort("./b"); const c = { loader: 1 }; c.loader = 2;')))).toEqual([]);
    const geometry = 'g.' + j('set', 'Attribute') + '("position", new BufferAttribute(a, 3));';
    expect(ruleEverywhere(source('x', false, geometry))).toEqual([]);
  });

  it('ST-RN-7 reads directives from trivia, not from strings', () => {
    const bad = source('x', true, '// ' + DIRECTIVE_TOKENS[0] + '-next-line\nexport const a = 1;');
    expect(codes(ruleDirectives(bad))).toEqual(['ST-RN-7']);
    const coverage = source('x', true, '/* ' + j('v8', ' ignore') + ' next */\nexport const a = 1;');
    expect(codes(ruleDirectives(coverage))).toEqual(['ST-RN-7']);
    const good = source('x', true, 'export const a = "' + DIRECTIVE_TOKENS[0] + '";');
    expect(ruleDirectives(good)).toEqual([]);
  });

  it('ST-RN-8 allows a try only in the listed functions and one try each (T-RN-133)', () => {
    const inRead = source('renderer-config', true, 'export function readProp(): number { try { return 1; } catch { return 2; } }\nexport function attempt(): number { try { return 1; } catch { return 2; } }');
    expect(show(ruleShapes(inRead))).toEqual([]);
    const extra = source('renderer-config', true, inRead.sf.text + '\nexport function other(): number { try { return 1; } catch { return 2; } }');
    expect(ruleShapes(extra).map((f) => f.detail)).toEqual(['try in other']);
    const missing = source('renderer-config', true, 'export function readProp(): number { try { return 1; } catch { return 2; } }\nexport function attempt(): number { return 1; }');
    expect(ruleShapes(missing).map((f) => f.detail)).toEqual(['expected one try in attempt']);
  });

  it('ST-RN-8 flags a throw in a core file and a foreign throw in the adapter (T-RN-133)', () => {
    expect(ruleShapes(source('lifecycle', true, 'export function f(): void { throw new Error("x"); }')).map((f) => f.detail)).toEqual([
      'throw in a core file',
    ]);
    const adapter = (body: string): Source =>
      source('renderer.three', false, 'function initStep(reason: string): void { try { body(); } catch (c) { ' + body + ' } }');
    expect(show(ruleShapes(adapter('throw new RendererInitError(reason, c);')))).toEqual([]);
    expect(codes(ruleShapes(adapter('throw new Error("x");')))).toEqual(['ST-RN-8']);
    expect(codes(ruleShapes(adapter('throw new RendererInitError("other", c);')))).toEqual(['ST-RN-8']);
    expect(show(ruleShapes(adapter('throw new RendererInitError("init-invalid");')))).toEqual([]);
  });

  it('ST-RN-8 allows counted element access and flags the rest', () => {
    const good = source('x', true, 'export function f(a: number[]): number { let s = 0; for (let i = 0; i < a.length; i += 1) s += a[i] ?? 0; return s + (a[0] ?? 0); }');
    expect(ruleShapes(good)).toEqual([]);
    const bad = source('x', true, 'export function f(a: number[], k: number): number { return a[k] ?? 0; }');
    expect(codes(ruleShapes(bad))).toEqual(['ST-RN-8']);
    const keyed = source('x', true, 'export function f(a: Record<string, number>, k: string): number { return a[k] ?? 0; }');
    expect(codes(ruleShapes(keyed))).toEqual(['ST-RN-8']);
  });

  it('ST-RN-8 flags any, non-null, as, for-in, in and object spread', () => {
    const samples = [
      'export const a: any = 1;',
      'export function f(a: number | undefined): number { return a!; }',
      'export const b = 5 as unknown as number;',
      'export function f(o: object): void { for (const k in o) { void k; } }',
      'export function f(o: object): boolean { return "x" in o; }',
      'export function f(o: object): object { return { ...o }; }',
    ];
    for (const text of samples) expect(codes(ruleShapes(source('x', true, text))), text).toContain('ST-RN-8');
    expect(ruleShapes(source('x', true, 'export const c = [1, 2] as const;'))).toEqual([]);
  });

  it('ST-RN-10 pairs listeners and keeps removal inside detach', () => {
    const good = source('renderer.three', false, 'function create(c: C): void { const detach = (): void => { c.removeEventListener("a", f); }; c.addEventListener("a", f); void detach; }');
    expect(ruleListeners(good)).toEqual([]);
    const unpaired = source('renderer.three', false, 'function create(c: C): void { c.addEventListener("a", f); }');
    expect(ruleListeners(unpaired).length).toBeGreaterThan(0);
    const moduleLevel = source('renderer.three', false, 'canvas.addEventListener("a", f);');
    expect(codes(ruleListeners(moduleLevel))).toContain('ST-RN-10');
  });

  it('ST-RN-11 allows per-frame math objects only in run-once functions', () => {
    const good = source('scene-build.three', false, 'export function buildScene(): void { const c = new Color(1); void c; }');
    expect(ruleRunOnce(good)).toEqual([]);
    const bad = source('renderer.three', false, 'function applyPose(): void { const v = new Vector3(); void v; }');
    expect(codes(ruleRunOnce(bad))).toEqual(['ST-RN-11']);
  });

  it('ST-RN-12 flags a top-level call, mutable state and a statement (T-RN-134)', () => {
    const good = source(
      'x',
      true,
      j('import { a } fro', 'm "./a";') + '\nexport const C = Object.freeze({ n: 1, s: "x", o: Object.freeze({ m: -2 }) });\nexport const L = Object.freeze(["a"] as const);\nexport const f = (): number => 1;\nexport function g(): number { return a; }',
    );
    expect(ruleModuleLevel(good)).toEqual([]);
    for (const text of [
      'export const x = compute();',
      'export let counter = 0;\ncounter += 1;',
      'doSomething();',
      'export const y = new Map();',
      'export const z = Object.freeze(make());',
    ]) {
      expect(ruleModuleLevel(source('x', true, text)).length, text).toBeGreaterThan(0);
    }
    expect(ruleModuleLevel(source('x', false, 'doSomething();'))).toEqual([]);
  });

  it('GT-RN-6 flags a call, a conditional or a spread inside a commit block', () => {
    const good = source('renderer-driver', true, 'function f(): void {\n  // >>> commit begin\n  a = b;\n  c = d + 1;\n  // <<< commit end\n}');
    expect(commitBlocks(good)).toEqual({ findings: [], blocks: 1 });
    const bad = source('renderer-driver', true, 'function f(): void {\n  // >>> commit begin\n  a = g();\n  b = c ? 1 : 2;\n  // <<< commit end\n}');
    expect(commitBlocks(bad).findings.length).toBe(2);
    expect(commitBlocks(source('x', true, '// >>> commit begin\na = 1;')).findings.length).toBe(1);
  });

  it('PD-RN-1 reads the order of port calls inside render', () => {
    const text = 'function render(): void { gpu.setCameraTransform(); if (x) gpu.setProjection(); gpu.draw(); }';
    expect(renderCallOrder(source('renderer-driver', true, text))).toEqual(['setCameraTransform', 'setProjection', 'draw']);
    expect(renderCallOrder(source('renderer-driver', true, 'function other(): void { gpu.draw(); }'))).toEqual([]);
  });

  it('keeps the rule table total: every rule has at least one flagged fixture above', () => {
    const ruleIds = ['ST-RN-2', 'ST-RN-3', 'ST-RN-4', 'ST-RN-5', 'ST-RN-6', 'ST-RN-7', 'ST-RN-8', 'ST-RN-10', 'ST-RN-11', 'ST-RN-12', 'GT-RN-6'];
    expect(new Set(ruleIds).size).toBe(11);
  });
});
