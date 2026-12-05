// The scan and inventory host of scenario-harness (BR-SH-04 to BR-SH-06, BR-SH-51, BR-SH-82,
// BR-SH-83, BR-SH-86, BR-SH-87; T-SH-04a, 04b, 05a, 06, 14, 51, 82, 86; scan rules ST-SHN-1 to 19
// of the NFR design). It parses the product files with the TypeScript compiler API and reads
// syntax, never raw text, so a comment or a string that holds a forbidden word is not a finding.
//
// Every rule has an in-memory failing fixture and a passing fixture, and every scan asserts how
// many files it evaluated, so a scan over zero files cannot pass. Fixtures with forbidden words are
// built from fragments. There is no bypass list beyond the four named data lists below, and
// adding to one is a reviewed change. Failures print the rule id, the file and the line.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT = 'scenario-harness';
const j = (...parts: string[]): string => parts.join('');
/** Import-looking text for a fixture, built from fragments: the import-graph check reads literal from-text anywhere. */
const imp = (names: string, spec: string): string => j('import ', names, ' fr', 'om ', "'", spec, "';");
const exp = (names: string, spec: string): string => j('export ', names, ' fr', 'om ', "'", spec, "';");

const PRODUCT: readonly string[] = [
  'index', 'harness-config', 'scripted-input', 'player-policy', 'trace-digest', 'stream-checks',
  'roster-monitor', 'run-scenario', 'headless-round', 'determinism', 'test-report', 'manual-scripts',
];
const TEST_FILES: readonly string[] = [...PRODUCT.map((n) => n + '.test.ts'), 'unit-boundary.test.ts'];
const BARRELS: readonly string[] = ['sim-core', 'maps', 'match-setup', 'settings', 'quality-profile', 'round-engine'];
const SIBLINGS: readonly string[] = PRODUCT.map((n) => './' + n);

// Named data lists (the only exemptions).
const FORBIDDEN_IDENTIFIERS: readonly string[] = [
  j('Da', 'te'), 'performance', j('set', 'Timeout'), j('set', 'Interval'), j('set', 'Immediate'), j('queue', 'Microtask'),
  j('fe', 'tch'), 'localStorage', 'sessionStorage', 'indexedDB', 'console', j('ev', 'al'), 'process', 'require',
  'window', 'document', 'navigator', j('JS', 'ON'), j('Reg', 'Exp'), 'XMLHttpRequest', 'WebSocket', 'Worker', 'globalThis', 'Buffer',
];
const MEMBERS: Readonly<Record<string, readonly string[]>> = {
  Math: ['abs', 'max', 'min', 'floor', 'sqrt', 'imul', 'atan2'],
  Object: ['freeze', 'keys', 'getOwnPropertyDescriptor', 'assign', 'prototype', 'is'],
  Number: ['isFinite', 'isInteger', 'isSafeInteger', 'NaN', 'POSITIVE_INFINITY'],
  Reflect: ['get', 'ownKeys'],
  Array: ['isArray'],
  String: ['fromCodePoint'],
};
const LONG_NUMBER_NAMES: readonly string[] = ['FNV_OFFSET_BASIS', 'FNV_PRIME', 'MAX_SEED'];
const TOP_LEVEL_CALLS: readonly string[] = ['Object.freeze', 'script'];
const TRY_FUNCTIONS: readonly string[] = ['attempt', 'describeCaught', 'readOwn', 'isList'];
const COUNTDOWN_FILES: readonly string[] = ['run-scenario.ts', 'headless-round.ts', 'determinism.ts'];

interface Finding {
  readonly rule: string;
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

interface Context {
  /** Value export names of each barrel, by import specifier. */
  readonly values: ReadonlyMap<string, ReadonlySet<string>>;
}

function root(): string {
  const dir = ts.sys.getCurrentDirectory().replaceAll('\\', '/');
  expect(ts.sys.fileExists(dir + '/config/coverage-scope.json'), 'run vitest from the repository root').toBe(true);
  return dir;
}

function parse(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
}

function read(path: string): string {
  const text = ts.sys.readFile(path);
  expect(text, 'cannot read ' + path).toBeDefined();
  return text ?? '';
}

/** Value and type export names of a barrel, from its own export declarations. */
function barrelNames(text: string): { values: string[]; types: string[] } {
  const sf = parse('barrel.ts', text);
  const values: string[] = [];
  const types: string[] = [];
  for (const s of sf.statements) {
    if (!ts.isExportDeclaration(s) || s.exportClause === undefined || !ts.isNamedExports(s.exportClause)) continue;
    for (const e of s.exportClause.elements) (s.isTypeOnly || e.isTypeOnly ? types : values).push(e.name.text);
  }
  return { values, types };
}

function buildContext(): Context {
  const dir = root();
  const values = new Map<string, ReadonlySet<string>>();
  for (const b of BARRELS) values.set('../' + b + '/index', new Set(barrelNames(read(dir + '/web/src/' + b + '/index.ts')).values));
  return { values };
}

function enclosingFunction(node: ts.Node): string {
  for (let n: ts.Node | undefined = node.parent; n !== undefined; n = n.parent) {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name !== undefined) return n.name.getText();
  }
  return '';
}

function calleeText(call: ts.CallExpression): string {
  return call.expression.getText();
}

function ownName(node: ts.Node): string {
  const parent = node.parent;
  if ((ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)) && ts.isIdentifier(parent.name)) return parent.name.text;
  return '';
}

/** All rules over one file. `file` is the base name, `text` the source. */
function scan(file: string, text: string, ctx: Context, literals: string[]): Finding[] {
  const sf = parse(file, text);
  const out: Finding[] = [];
  const add = (rule: string, node: ts.Node, detail: string): void => {
    out.push({ rule, file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, detail });
  };
  let tries = 0;
  const triesByFunction: string[] = [];

  const checkImport = (spec: string, node: ts.Node): void => {
    if (!BARRELS.some((b) => spec === '../' + b + '/index') && !SIBLINGS.includes(spec)) add('ST-SHN-1 imports', node, spec);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      checkImport(spec, node);
      const clause = node.importClause;
      const names = ctx.values.get(spec);
      if (clause !== undefined && !clause.isTypeOnly && names !== undefined) {
        if (clause.name !== undefined) add('BR-SH-87 import type', node, 'default import');
        if (clause.namedBindings !== undefined && ts.isNamedImports(clause.namedBindings)) {
          for (const el of clause.namedBindings.elements) {
            if (!el.isTypeOnly && !names.has((el.propertyName ?? el.name).text)) add('BR-SH-87 import type', node, el.name.text);
          }
        }
      }
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
      checkImport(node.moduleSpecifier.text, node);
    }
    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) add('ST-SHN-1 imports', node, 'dynamic import');
      if (ts.isIdentifier(node.expression) && node.expression.text === 'fail') {
        const arg = node.arguments[0];
        if (arg !== undefined && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))) literals.push(arg.text);
        else add('ST-SHN-6 fail literal', node, 'not a literal');
      }
      if (ts.isIdentifier(node.expression) && node.expression.text === 'invariant') add('R-1 invariant', node, 'invariant call');
    }
    if (ts.isIdentifier(node)) {
      const p = node.parent;
      const isName = (ts.isPropertyAccessExpression(p) && p.name === node) || (ts.isPropertyAssignment(p) && p.name === node)
        || (ts.isPropertySignature(p) && p.name === node) || (ts.isMethodDeclaration(p) && p.name === node)
        || (ts.isPropertyDeclaration(p) && p.name === node) || (ts.isShorthandPropertyAssignment(p) && p.name === node)
        || (ts.isBindingElement(p) && p.propertyName === node);
      if (!isName && FORBIDDEN_IDENTIFIERS.includes(node.text)) add('ST-SHN-2 identifiers', node, node.text);
    }
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const allowed = MEMBERS[node.expression.text];
      if (allowed !== undefined && !allowed.includes(node.name.text)) add('ST-SHN-2 members', node, node.expression.text + '.' + node.name.text);
    }
    if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression) && MEMBERS[node.expression.text] !== undefined) {
      add('ST-SHN-2 members', node, 'element access on ' + node.expression.text);
    }
    if (ts.isThrowStatement(node) && !(file === 'harness-config.ts' && enclosingFunction(node) === 'fail')) {
      add('ST-SHN-15 throw', node, 'throw outside fail');
    }
    if (ts.isTryStatement(node)) {
      tries += 1;
      triesByFunction.push(enclosingFunction(node));
    }
    if (ts.isSpreadAssignment(node)) add('ST-SHN-13 object spread', node, 'object spread');
    if (ts.isRegularExpressionLiteral(node)) add('ST-SHN-14 regular expression', node, 'literal');
    if (ts.isAsExpression(node) && !ts.isConstTypeReference(node.type)) add('ST-SHN-17 cast', node, 'as');
    if (ts.isTypeAssertionExpression(node)) add('ST-SHN-17 cast', node, 'angle cast');
    if (ts.isNonNullExpression(node)) add('ST-SHN-17 cast', node, 'non-null');
    if (node.kind === ts.SyntaxKind.AnyKeyword) add('ST-SHN-17 cast', node, 'any');
    if (ts.isEnumDeclaration(node)) add('BR-SH-87 erasable', node, 'enum');
    if (ts.isModuleDeclaration(node)) add('BR-SH-87 erasable', node, 'namespace');
    if (ts.isImportEqualsDeclaration(node)) add('BR-SH-87 erasable', node, 'import equals');
    if (ts.isExportAssignment(node)) add('BR-SH-87 erasable', node, 'export assignment');
    if (ts.isDecorator(node)) add('BR-SH-87 erasable', node, 'decorator');
    if (ts.isParameter(node) && (node.modifiers ?? []).some((m) => [ts.SyntaxKind.PublicKeyword, ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.ProtectedKeyword, ts.SyntaxKind.ReadonlyKeyword].includes(m.kind))) {
      add('BR-SH-87 erasable', node, 'parameter property');
    }
    if ((ts.isWhileStatement(node) || ts.isDoStatement(node)) && node.expression.kind === ts.SyntaxKind.TrueKeyword) {
      add('BR-SH-82 unbounded loop', node, 'while true');
    }
    if (ts.isForStatement(node) && node.condition === undefined) add('BR-SH-82 unbounded loop', node, 'for without condition');
    if (ts.isNumericLiteral(node)) {
      // The source text, not node.text: the compiler normalises 1e-6 to 0.000001.
      const digits = node.getText(sf).replaceAll('_', '');
      if (digits.length >= 8 && !LONG_NUMBER_NAMES.includes(ownName(node))) add('BR-SH-51 long literal', node, digits);
      if (COUNTDOWN_FILES.includes(file) && (node.text === '3' || node.text === '180')) add('BR-SH-14 countdown literal', node, node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  for (const s of sf.statements) {
    const kindOk = ts.isImportDeclaration(s) || ts.isExportDeclaration(s) || ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)
      || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isVariableStatement(s);
    if (!kindOk) add('BR-SH-83 module state', s, 'top-level statement');
    if (ts.isVariableStatement(s)) {
      if ((s.declarationList.flags & ts.NodeFlags.Const) === 0) add('BR-SH-83 module state', s, 'top-level let or var');
      for (const d of s.declarationList.declarations) {
        const init = d.initializer;
        if (init === undefined) continue;
        const check = (n: ts.Node): void => {
          if (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isClassExpression(n)) return;
          if (ts.isCallExpression(n) && !TOP_LEVEL_CALLS.includes(calleeText(n))) add('BR-SH-83 module state', n, 'top-level call ' + calleeText(n));
          ts.forEachChild(n, check);
        };
        check(init);
      }
    }
  }
  if (file !== 'harness-config.ts' && tries > 0) add('ST-SHN-16 try sites', sf, 'try outside harness-config.ts');
  if (file === 'harness-config.ts') {
    const sorted = [...triesByFunction].sort();
    if (JSON.stringify(sorted) !== JSON.stringify([...TRY_FUNCTIONS].sort())) add('ST-SHN-16 try sites', sf, 'try sites ' + sorted.join(','));
  }
  return out;
}

function show(list: readonly Finding[]): string[] {
  return list.map((f) => f.rule + ' ' + f.file + ':' + f.line + ' ' + f.detail);
}

function messagesOf(text: string): string[] {
  const sf = parse('harness-config.ts', text);
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === 'MESSAGES' && n.initializer !== undefined) {
      const walk = (m: ts.Node): void => {
        if (ts.isStringLiteral(m)) out.push(m.text);
        ts.forEachChild(m, walk);
      };
      walk(n.initializer);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const OK_SOURCE = [
  imp('type { Rng }', '../sim-core/index'),
  imp('{ createRng }', '../sim-core/index'),
  imp('{ fail }', './harness-config'),
  'export const LIMIT = Object.freeze({ a: 1 });',
  'export function pick(rng: Rng, n: number): number {',
  '  if (n < 1) fail(' + JSON.stringify('scenario: id is not usable') + ');',
  '  return Math.floor(rng.next() * n);',
  '}',
  'export const make = (): Rng => createRng(1);',
].join('\n');

describe('the unit files (T-SH-86)', () => {
  it('holds exactly the 12 product files and 13 test files and nothing else', () => {
    const dir = root() + '/web/src/' + UNIT;
    const names = ts.sys.readDirectory(dir, undefined, undefined, undefined, 1).map((p) => p.slice(p.lastIndexOf('/') + 1)).sort();
    const expected = [...PRODUCT.map((n) => n + '.ts'), ...TEST_FILES].sort();
    expect(PRODUCT).toHaveLength(12);
    expect(TEST_FILES).toHaveLength(13);
    expect(names).toEqual(expected);
  });
});

describe('product code scan (T-SH-04a, T-SH-04b, T-SH-06, T-SH-14, T-SH-51, T-SH-82)', () => {
  const ctx = buildContext();
  const base = root() + '/web/src/' + UNIT + '/';

  it('evaluates all 12 files and finds nothing', () => {
    const all: Finding[] = [];
    const literals: string[] = [];
    for (const name of PRODUCT) all.push(...scan(name + '.ts', read(base + name + '.ts'), ctx, literals));
    expect(show(all)).toEqual([]);
    expect(ctx.values.size).toBe(BARRELS.length);
    for (const set of ctx.values.values()) expect(set.size).toBeGreaterThan(2);
  });

  it('the literals of the fail call sites are exactly the closed table of 12 (T-SH-06)', () => {
    const literals: string[] = [];
    for (const name of PRODUCT) scan(name + '.ts', read(base + name + '.ts'), ctx, literals);
    const table = messagesOf(read(base + 'harness-config.ts'));
    expect(table).toHaveLength(12);
    expect(new Set(table).size).toBe(12);
    expect([...new Set(literals)].sort()).toEqual([...table].sort());
    expect(literals.length).toBeGreaterThanOrEqual(12);
  });

  it('keeps the barrel to the 22 values (index.test.ts) and 36 types', () => {
    const names = barrelNames(read(base + 'index.ts'));
    expect(names.values).toHaveLength(22);
    expect(names.types).toHaveLength(36);
    expect(new Set([...names.values, ...names.types]).size).toBe(58);
  });

  const bad = (rule: string, source: string, file = 'fixture.ts'): void => {
    const found = scan(file, source, ctx, []);
    expect(found.map((f) => f.rule), 'fixture for ' + rule).toContain(rule);
  };

  it('passes a clean fixture', () => {
    expect(show(scan('fixture.ts', OK_SOURCE, ctx, []))).toEqual([]);
  });

  it('flags an import outside the closed set, a deep path, a dynamic import', () => {
    bad('ST-SHN-1 imports', imp('{ x }', '../bot-ai/index'));
    bad('ST-SHN-1 imports', imp('{ x }', '../sim-core/rng'));
    bad('ST-SHN-1 imports', imp('{ x }', '../sim-core'));
    bad('ST-SHN-1 imports', exp('{ x }', '../renderer/index'));
    bad('ST-SHN-1 imports', "export const m = () => import('" + '../maps/index' + "');");
  });

  it('flags a value import of a type name and a default import (BR-SH-87)', () => {
    bad('BR-SH-87 import type', imp('{ Rng }', '../sim-core/index'));
    bad('BR-SH-87 import type', imp('Rng', '../sim-core/index'));
    expect(scan('fixture.ts', imp('{ createRng, type Rng }', '../sim-core/index'), ctx, [])).toEqual([]);
  });

  it('flags forbidden identifiers in code but not in comments, strings or property names', () => {
    bad('ST-SHN-2 identifiers', 'export const t = ' + j('Da', 'te') + '.now();');
    bad('ST-SHN-2 identifiers', 'export const t = () => ' + j('perfor', 'mance') + '.now();');
    bad('ST-SHN-2 identifiers', 'export const t = () => ' + j('JS', 'ON') + '.parse("1");');
    bad('ST-SHN-2 identifiers', 'export const t = () => ' + j('set', 'Timeout') + '(() => 1, 5);');
    bad('ST-SHN-2 identifiers', 'export const t = () => ' + j('fe', 'tch') + '("x");');
    expect(scan('fixture.ts', '// ' + j('Da', 'te') + '.now\nexport const s = ' + JSON.stringify(j('Da', 'te')) + ';\nexport const o = { ' + j('Da', 'te') + ': 1 };', ctx, [])).toEqual([]);
  });

  it('flags a Math, Object or Number member outside the list and element access', () => {
    bad('ST-SHN-2 members', 'export const r = () => Math.random();');
    bad('ST-SHN-2 members', 'export const r = () => Math.round(1.5);');
    bad('ST-SHN-2 members', 'export const r = (k: string) => Math[k];');
    bad('ST-SHN-2 members', 'export const r = () => Object.entries({});');
    bad('ST-SHN-2 members', 'export const r = () => Number.parseFloat("1");');
    expect(scan('fixture.ts', 'export const r = () => Math.imul(2, 3) + Math.atan2(1, 1);', ctx, [])).toEqual([]);
  });

  it('flags a throw outside fail, and a try outside the four sites (T-SH-06, ST-SHN-15, ST-SHN-16)', () => {
    bad('ST-SHN-15 throw', 'export function f(): never { throw new Error("x"); }');
    bad('ST-SHN-15 throw', 'export function fail(message: string): never { throw new Error(message); }', 'run-scenario.ts');
    expect(scan('harness-config.ts', 'export function fail(m: string): never { throw new Error(m); }\nfunction attempt() { try { return 1; } catch { return 2; } }\nfunction describeCaught() { try { return 1; } catch { return 2; } }\nfunction readOwn() { try { return 1; } catch { return 2; } }\nfunction isList() { try { return 1; } catch { return 2; } }', ctx, [])).toEqual([]);
    bad('ST-SHN-16 try sites', 'export function f() { try { return 1; } catch { return 2; } }');
    bad('ST-SHN-16 try sites', 'function attempt() { try { return 1; } catch { return 2; } }', 'harness-config.ts');
    bad('ST-SHN-6 fail literal', 'export const g = (m: string) => fail(m);');
    bad('R-1 invariant', 'export const g = () => invariant(true, "x");');
  });

  it('collects the fail literals of a fixture', () => {
    const literals: string[] = [];
    scan('fixture.ts', OK_SOURCE, ctx, literals);
    expect(literals).toEqual(['scenario: id is not usable']);
  });

  it('flags object spread, a regular expression, casts, non-null and any', () => {
    bad('ST-SHN-13 object spread', 'export const o = (a: object) => ({ ...a });');
    expect(scan('fixture.ts', 'export const o = (a: number[]) => [...a];', ctx, [])).toEqual([]);
    bad('ST-SHN-14 regular expression', 'export const r = /abc/;');
    bad('ST-SHN-17 cast', 'export const c = (v: unknown) => v as number;');
    bad('ST-SHN-17 cast', 'export const c = (v: number | null) => v!;');
    bad('ST-SHN-17 cast', 'export const c = (v: any) => v;');
    expect(scan('fixture.ts', 'export const c = ["a"] as const;', ctx, [])).toEqual([]);
  });

  it('flags non-erasable syntax (T-SH-04b)', () => {
    bad('BR-SH-87 erasable', 'export enum E { A }');
    bad('BR-SH-87 erasable', 'export namespace N { export const a = 1; }');
    bad('BR-SH-87 erasable', 'export class C { constructor(private readonly x: number) {} }');
    bad('BR-SH-87 erasable', 'import fs = require(' + "'" + 'fs' + "'" + ');');
    bad('BR-SH-87 erasable', 'const a = 1;\nexport = a;');
    expect(scan('fixture.ts', 'export class C { readonly #x = 1; get(): number { return this.#x; } }', ctx, [])).toEqual([]);
  });

  it('flags an unbounded loop (T-SH-82)', () => {
    bad('BR-SH-82 unbounded loop', 'export function f(): void { while (true) { break; } }');
    bad('BR-SH-82 unbounded loop', 'export function f(): void { for (;;) { break; } }');
    bad('BR-SH-82 unbounded loop', 'export function f(): void { do { break; } while (true); }');
    expect(scan('fixture.ts', 'export function f(n: number): void { for (let i = 0; i < n; i++) { continue; } }', ctx, [])).toEqual([]);
  });

  it('flags a long numeric literal and a copied countdown (T-SH-51, T-SH-14)', () => {
    bad('BR-SH-51 long literal', 'export const big = 12345678;');
    bad('BR-SH-51 long literal', 'export const big = 0x811c9dc5;');
    expect(scan('fixture.ts', 'export const FNV_PRIME = 0x01000193;\nexport const o = { MAX_SEED: 4_294_967_295, tiny: 1e-6 };\nexport const ok = 200_000;', ctx, [])).toEqual([]);
    bad('BR-SH-14 countdown literal', 'export const n = 180;', 'run-scenario.ts');
    bad('BR-SH-14 countdown literal', 'export const n = 3;', 'determinism.ts');
    expect(scan('index.ts', 'export const n = 180;', ctx, [])).toEqual([]);
  });

  it('flags module state (BR-SH-83)', () => {
    bad('BR-SH-83 module state', 'export let counter = 0;');
    bad('BR-SH-83 module state', 'const a = 1;\na + 1;');
    bad('BR-SH-83 module state', 'export const t = compute();');
    bad('BR-SH-83 module state', 'export const t = Object.freeze([make()]);');
    expect(scan('fixture.ts', 'export const t = Object.freeze({ f: () => compute() });', ctx, [])).toEqual([]);
  });
});

describe('nothing outside the unit imports it (T-SH-05a)', () => {
  const dir = root();

  /** The module specifiers of imports, exports and dynamic imports of one file. */
  function specifiers(file: string, text: string): string[] {
    const sf = parse(file, text);
    const out: string[] = [];
    const visit = (n: ts.Node): void => {
      if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier !== undefined && ts.isStringLiteral(n.moduleSpecifier)) {
        out.push(n.moduleSpecifier.text);
      }
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] !== undefined && ts.isStringLiteral(n.arguments[0])) {
        out.push(n.arguments[0].text);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return out;
  }

  const names = (): string[] => ts.sys.readDirectory(dir + '/web/src', ['.ts', '.tsx']).filter((p) => !p.includes('/' + UNIT + '/'));

  it('scans every first-party file outside the unit, and web/src/main.ts, for its specifier', () => {
    const files = names();
    expect(files.length).toBeGreaterThan(150);
    expect(files.some((f) => f.endsWith('/web/src/main.ts'))).toBe(true);
    const hits: string[] = [];
    for (const f of files) {
      for (const spec of specifiers(f, read(f))) if (spec.includes(UNIT)) hits.push(f.slice(dir.length) + ' ' + spec);
    }
    expect(hits).toEqual([]);
  });

  it('flags a fixture that imports the barrel, a deep file and the bare directory', () => {
    const fixture = [imp('{ runScenario }', '../' + UNIT + '/index'), "export const a = () => import('" + '../' + UNIT + '/run-scenario' + "');", exp('{ x }', '../' + UNIT)].join('\n');
    const found = specifiers('fixture.ts', fixture).filter((s) => s.includes(UNIT));
    expect(found).toHaveLength(3);
    expect(specifiers('fixture.ts', imp('{ a }', '../maps/index'))).toEqual(['../maps/index']);
  });
});
