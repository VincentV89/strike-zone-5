// Public surface of the bot-director directory (T-BD-117, ST-BD-9; requirements SEC-BD-14;
// contract contract-bot-roster).
//
// Part 1 pins the barrel: the value names it exports at run time, the value and type names in its
// source (read from the syntax of index.ts), and the internal names it must not export. A new
// export is a contract change, so a change of either list is made in the same review as the
// change of the barrel. Part 2 scans every first-party file outside the unit and flags a specifier
// that reaches into the unit by any path other than its index file. There is no bypass list. The
// scan counts the files it evaluated, so a scan of zero files fails. Specifier fixtures are
// assembled from fragments so no contiguous specifier text stands in this file.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import * as barrel from './index';

const UNIT = 'bot-director';
const j = (...parts: string[]): string => parts.join('');

const VALUE_NAMES: readonly string[] = ['BotDirector', 'scheduleFor', 'spawnBots'];
const TYPE_NAMES: readonly string[] = [
  'BotContext',
  'BotInstance',
  'BotTarget',
  'BotView',
  'DirectorCounters',
  'Schedule',
  'ShotRequest',
  'SpawnBotsArgs',
];
const INTERNAL_NAMES: readonly string[] = [
  'DIRECTOR_CONFIG',
  'planSpawns',
  'modeFor',
  'periodOf',
  'resolvePeriods',
  'resolveSchedule',
  'snapshotCandidates',
  'buildOthers',
  'readIndexed',
  'limitLength',
  'pickIndex',
  'isRosterId',
  'fail',
  'failAt',
  'at',
  'readProp',
  'isBoundedNumber',
  'directorCounters',
  'MODE_NONE',
  'MODE_PERCEIVE',
  'MODE_REPLAN',
  'MODE_BOTH',
];

function parseFile(text: string, file: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
}

// Every name an export declaration of the source exports, split into type-only and value names.
function exportedNames(text: string): { readonly values: string[]; readonly types: string[] } {
  const values: string[] = [];
  const types: string[] = [];
  for (const s of parseFile(text, 'index.ts').statements) {
    if (!ts.isExportDeclaration(s) || s.exportClause === undefined || !ts.isNamedExports(s.exportClause)) {
      continue;
    }
    for (const element of s.exportClause.elements) {
      (s.isTypeOnly || element.isTypeOnly ? types : values).push(element.name.text);
    }
  }
  return { values, types };
}

describe(UNIT + ' barrel (T-BD-117)', () => {
  const source = (): string =>
    ts.sys.readFile(ts.sys.getCurrentDirectory().replaceAll('\\', '/') + '/web/src/' + UNIT + '/index.ts') ?? '';

  it('exports exactly the pinned value names at run time', () => {
    expect(Object.getOwnPropertyNames(barrel).sort()).toEqual([...VALUE_NAMES].sort());
  });

  it('exports exactly the pinned value and type names in its source', () => {
    const names = exportedNames(source());
    expect([...names.values].sort()).toEqual([...VALUE_NAMES].sort());
    expect([...names.types].sort()).toEqual([...TYPE_NAMES].sort());
  });

  it('keeps the helper block and the other internal names out of the barrel', () => {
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

function scan(text: string, file: string): Finding[] {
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

describe(UNIT + ' public surface: fixtures', () => {
  it('flags the bare directory, a deep file path, a re-export and a dynamic import', () => {
    expect(scan(imp('.', '.', '/' + UNIT), 'f.ts').length).toBe(1);
    expect(scan(imp('.', '.', '/' + UNIT + '/' + 'internal'), 'f.ts').length).toBe(1);
    expect(scan(j('export * fr', 'om ', "'.", '.', '/' + UNIT + '/x', "';"), 'f.ts').length).toBe(1);
    expect(scan(j('const m = import', '(', "'.", '.', '/' + UNIT + '/x', "')"), 'f.ts').length).toBe(1);
    expect(scan(j('type T = import', '(', "'.", '.', '/' + UNIT + '/x', "').T"), 'f.ts').length).toBe(1);
  });

  it('passes the index file and unrelated paths', () => {
    expect(scan(imp('.', '.', '/' + UNIT + '/index'), 'f.ts')).toEqual([]);
    expect(scan(imp('.', '.', '/other/' + UNIT + 'x'), 'f.ts')).toEqual([]);
    expect(scan(imp('.', '/' + UNIT + '-more'), 'f.ts')).toEqual([]);
    expect(scan('const s = "' + UNIT + '";', 'f.ts')).toEqual([]);
  });

  it('reads the exported names of a source: values and types apart', () => {
    const names = exportedNames(
      'export { a, b } fr' + "om './x'; export type { T } fr" + "om './y'; export { type U, c } fr" + "om './z';",
    );
    expect(names.values).toEqual(['a', 'b', 'c']);
    expect(names.types).toEqual(['T', 'U']);
  });
});

describe(UNIT + ' public surface: the real files outside the unit', () => {
  it('no first-party file reaches into the unit except through its index file', () => {
    const root = ts.sys.getCurrentDirectory().replaceAll('\\', '/');
    expect(ts.sys.fileExists(root + '/config/coverage-scope.json'), 'run vitest from the repository root').toBe(true);
    const src = root + '/web/src';
    const files = ts.sys
      .readDirectory(src, ['.ts', '.tsx'])
      .map((p) => p.replaceAll('\\', '/'))
      .filter((p) => !p.startsWith(src + '/' + UNIT + '/'));
    // A scan that evaluated nothing proves nothing: sim-core alone has dozens of files.
    expect(files.length).toBeGreaterThan(10);
    const findings: string[] = [];
    for (const path of files) {
      for (const f of scan(ts.sys.readFile(path) ?? '', path)) findings.push(f.file + ':' + f.line + ' ' + f.specifier);
    }
    expect(findings).toEqual([]);
  });
});

// T-BDD-7 (AM-DSN-BD-3): the importers of the barrel are a closed list that follows the approved
// unit graph and contract-bot-roster: round-engine and scenario-harness. Any other directory, and
// web/src/main.ts, is a finding. import-graph cannot see this (a lower or same-layer importer
// passes it), so this scan is the only guard. A harness outside web/src is not scanned.
const ALLOWED_IMPORTERS: readonly string[] = ['round-engine', 'scenario-harness'];

function namesTheUnit(text: string, file: string): boolean {
  const sf = parseFile(text, file);
  let found = false;
  walk(sf, (n) => {
    const spec = specifierOf(n);
    if (spec !== null && spec.split('/').indexOf(UNIT) >= 0) found = true;
  });
  return found;
}

// The first path segment under web/src, or '(root)' for a file directly under it (main.ts).
function importerDirectory(path: string, src: string): string {
  const rest = path.slice(src.length + 1);
  const at = rest.indexOf('/');
  return at < 0 ? '(root)' : rest.slice(0, at);
}

interface SourceFile {
  readonly path: string;
  readonly text: string;
}

// Directories that import the unit, never counting the unit itself.
function importerDirectories(files: readonly SourceFile[], src: string): string[] {
  const out = new Set<string>();
  for (const f of files) {
    const dir = importerDirectory(f.path, src);
    if (dir !== UNIT && namesTheUnit(f.text, f.path)) out.add(dir);
  }
  return [...out].sort();
}

const violations = (dirs: readonly string[]): string[] => dirs.filter((d) => !ALLOWED_IMPORTERS.includes(d));

describe(UNIT + ' public surface: the closed list of importers (T-BDD-7, AM-DSN-BD-3)', () => {
  const SRC = '/r/web/src';
  const barrel = imp('.', '.', '/' + UNIT + '/index');
  const file = (dir: string, name: string, text: string): SourceFile => ({ path: SRC + '/' + dir + '/' + name, text });

  it('the allowed directories pass and any other directory, a root file or a test file is a finding', () => {
    expect(violations(importerDirectories([file('round-engine', 'a.ts', barrel), file('scenario-harness', 'b.ts', barrel)], SRC))).toEqual([]);
    expect(violations(importerDirectories([file('hud', 'a.ts', barrel)], SRC))).toEqual(['hud']);
    expect(violations(importerDirectories([file('game-runtime', 'a.ts', barrel)], SRC))).toEqual(['game-runtime']);
    expect(violations(importerDirectories([{ path: SRC + '/main.ts', text: barrel }], SRC))).toEqual(['(root)']);
    expect(violations(importerDirectories([file('renderer', 'a.test.ts', barrel)], SRC))).toEqual(['renderer']);
    expect(violations(importerDirectories([file('hud', 'a.ts', 'const s = "' + UNIT + '";')], SRC))).toEqual([]);
    expect(importerDirectories([file(UNIT, 'a.ts', barrel)], SRC)).toEqual([]);
  });

  it('the real files: every importing directory is on the list, and the scan evaluated more than 10 files', () => {
    const root = ts.sys.getCurrentDirectory().replaceAll('\\', '/');
    expect(ts.sys.fileExists(root + '/config/coverage-scope.json'), 'run vitest from the repository root').toBe(true);
    const src = root + '/web/src';
    const files = ts.sys
      .readDirectory(src, ['.ts', '.tsx'])
      .map((p) => p.replaceAll('\\', '/'))
      .filter((p) => !p.startsWith(src + '/' + UNIT + '/'))
      .map((path) => ({ path, text: ts.sys.readFile(path) ?? '' }));
    expect(files.length).toBeGreaterThan(10);
    expect(violations(importerDirectories(files, src))).toEqual([]);
  });
});
