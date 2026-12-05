// Public surface of the app-flow directory (SEC-AF-14, SEC-AF-15; ST-AF-11 and ST-AF-12;
// T-AF-130, T-AF-131; domain-entities-app-flow section 9).
//
// Part 1 pins the barrel: the six value names, the twelve type names read from the syntax of
// index.ts, and the internal names it must not export; no `export *`. Part 2 scans every
// first-party file outside the unit that mentions it and flags a specifier that reaches into the
// unit by any path other than its index file. There is no bypass list. The scan counts the files
// it evaluated, so a scan of zero files fails. Specifier fixtures are assembled from fragments so
// no contiguous specifier text stands in this file.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import * as barrel from './index';

const UNIT = 'app-flow';
const j = (...parts: string[]): string => parts.join('');

const VALUE_NAMES: readonly string[] = [
  'focusTargetFor',
  'initialAppState',
  'isSimulationRunning',
  'loadingPercent',
  'reduce',
  'storageNoticeVisible',
];
const TYPE_NAMES: readonly string[] = [
  'AppEffect',
  'AppEvent',
  'AppState',
  'FocusTarget',
  'GameView',
  'LoadingProgress',
  'PauseReason',
  'PauseState',
  'PauseView',
  'ReduceResult',
  'RoundResultView',
  'Screen',
];
const INTERNAL_NAMES: readonly string[] = [
  'reduceWithCatalog',
  'initialAppStateWith',
  'decodeEvent',
  'readProp',
  'isEmptyList',
  'isStorageStatus',
  'isRoundResult',
  'APP_CONFIG',
  'SCREENS',
  'PAUSE_REASONS',
  'PAUSE_VIEWS',
  'FOCUS_TARGETS',
  'EVENT_NAMES',
  'EFFECT_NAMES',
  'NO_EFFECTS',
  'DecodedEvent',
  'BadRoundEnded',
  'Catalog',
];

function parseFile(text: string, file: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
}

interface Exported {
  readonly values: string[];
  readonly types: string[];
  readonly starExports: number;
}

// Every name an export declaration of the source exports, split into type-only and value names.
function exportedNames(text: string): Exported {
  const values: string[] = [];
  const types: string[] = [];
  let starExports = 0;
  for (const s of parseFile(text, 'index.ts').statements) {
    if (!ts.isExportDeclaration(s)) continue;
    if (s.exportClause === undefined || !ts.isNamedExports(s.exportClause)) {
      starExports += 1;
      continue;
    }
    for (const element of s.exportClause.elements) {
      (s.isTypeOnly || element.isTypeOnly ? types : values).push(element.name.text);
    }
  }
  return { values, types, starExports };
}

describe(UNIT + ' barrel (T-AF-130, ST-AF-11)', () => {
  const source = (): string =>
    ts.sys.readFile(ts.sys.getCurrentDirectory().replaceAll('\\', '/') + '/web/src/' + UNIT + '/index.ts') ?? '';

  it('exports exactly the pinned value names at run time', () => {
    expect(Object.getOwnPropertyNames(barrel).sort()).toEqual([...VALUE_NAMES].sort());
  });

  it('exports exactly the pinned value and type names in its source, and no export star', () => {
    const names = exportedNames(source());
    expect([...names.values].sort()).toEqual([...VALUE_NAMES].sort());
    expect([...names.types].sort()).toEqual([...TYPE_NAMES].sort());
    expect(names.starExports).toBe(0);
    expect(VALUE_NAMES.length).toBe(6);
    expect(TYPE_NAMES.length).toBe(12);
  });

  it('keeps the internal names out of the barrel', () => {
    const all = [...Object.getOwnPropertyNames(barrel), ...exportedNames(source()).types];
    for (const name of INTERNAL_NAMES) expect(all, name).not.toContain(name);
  });
});

interface Finding {
  readonly file: string;
  readonly line: number;
  readonly specifier: string;
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => {
    walk(child, visit);
  });
}

function specifierOf(n: ts.Node): string | null {
  if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier !== undefined) {
    return ts.isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : null;
  }
  if (ts.isImportTypeNode(n)) {
    const arg = n.argument;
    return ts.isLiteralTypeNode(arg) && ts.isStringLiteral(arg.literal) ? arg.literal.text : null;
  }
  if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
    const first = n.arguments[0];
    return first !== undefined && ts.isStringLiteral(first) ? first.text : null;
  }
  return null;
}

// A specifier that names the unit directory is allowed only when it ends in the index file.
function isDeepImport(spec: string): boolean {
  const parts = spec.split('/');
  const at = parts.indexOf(UNIT);
  if (at < 0) return false;
  const rest = parts.slice(at + 1).join('/');
  return !(rest === 'index' || rest === 'index.js' || rest === 'index.ts');
}

// ST-AF-12: a cheap substring pre-filter, then a parse.
function scan(text: string, file: string): Finding[] {
  if (!text.includes(UNIT)) return [];
  const sf = parseFile(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    const spec = specifierOf(n);
    if (spec !== null && isDeepImport(spec)) {
      out.push({ file, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, specifier: spec });
    }
  });
  return out;
}

const imp = (...specifier: string[]): string => j('import { a } fr', 'om ', "'", specifier.join(''), "';");

describe(UNIT + ' public surface: fixtures (T-AF-131)', () => {
  it('flags the bare directory, a deep file path, a re-export and a dynamic import', () => {
    expect(scan(imp('.', '.', '/' + UNIT), 'f.ts').length).toBe(1);
    expect(scan(imp('.', '.', '/' + UNIT + '/' + 'app-reducer'), 'f.ts').length).toBe(1);
    expect(scan(j('export * fr', 'om ', "'.", '.', '/' + UNIT + '/x', "';"), 'f.ts').length).toBe(1);
    expect(scan(j('const m = import', '(', "'.", '.', '/' + UNIT + '/x', "')"), 'f.ts').length).toBe(1);
    expect(scan(j('type T = import', '(', "'.", '.', '/' + UNIT + '/x', "').T"), 'f.ts').length).toBe(1);
  });

  it('passes the index file, unrelated paths and a file that does not mention the unit', () => {
    expect(scan(imp('.', '.', '/' + UNIT + '/index'), 'f.ts')).toEqual([]);
    expect(scan(imp('.', '.', '/other/' + UNIT + 'x'), 'f.ts')).toEqual([]);
    expect(scan(imp('.', '/' + UNIT + '-more'), 'f.ts')).toEqual([]);
    expect(scan('const s = "' + UNIT + '";', 'f.ts')).toEqual([]);
    expect(scan('const a = 1;', 'f.ts')).toEqual([]);
  });

  it('reads the exported names of a source: values, types and stars apart', () => {
    const names = exportedNames(
      'export { a, b } fr' +
        "om './x'; export type { T } fr" +
        "om './y'; export { type U, c } fr" +
        "om './z'; export * fr" +
        "om './w';",
    );
    expect(names.values).toEqual(['a', 'b', 'c']);
    expect(names.types).toEqual(['T', 'U']);
    expect(names.starExports).toBe(1);
  });
});

describe(UNIT + ' public surface: the real files outside the unit (T-AF-131, ST-AF-12)', () => {
  it('no first-party file reaches into the unit except through its index file', () => {
    const root = ts.sys.getCurrentDirectory().replaceAll('\\', '/');
    expect(ts.sys.fileExists(root + '/config/coverage-scope.json'), 'run vitest from the repository root').toBe(true);
    const src = root + '/web/src';
    const files = ts.sys
      .readDirectory(src, ['.ts', '.tsx'])
      .map((p) => p.replaceAll('\\', '/'))
      .filter((p) => !p.startsWith(src + '/' + UNIT + '/'));
    // A scan that evaluated nothing proves nothing: the other units alone have hundreds of files.
    expect(files.length).toBeGreaterThan(10);
    const findings: string[] = [];
    for (const path of files) {
      for (const f of scan(ts.sys.readFile(path) ?? '', path)) findings.push(f.file + ':' + f.line + ' ' + f.specifier);
    }
    expect(findings).toEqual([]);
  });
});
