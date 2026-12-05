// Public surface of maps (T-MP-52, ST-MP-11, ST-MPN-1; rule BR-MP-G4; contracts contract-map-definition and
// contract-map-catalog).
//
// The barrel exports exactly the names of domain-entities-maps section 8.2: 13 values and 19 types.
// A new export is a contract change, so this list changes in the same review. Every other feature
// may import the unit only through its index file by relative path, and the name validateMap is
// imported only by test files and by the scenario harness (so the validator stays out of the player
// bundle by construction; the bundle itself is checked by the manual script MS-MP-3). There is no
// bypass list beyond the one data list below. The scan counts the files it evaluated.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT = 'maps';
const j = (...parts: string[]): string => parts.join('');

const VALUE_NAMES: readonly string[] = [
  'MAP_IDS',
  'MATERIAL_IDS',
  'SOLID_TAGS',
  'VIOLATION_CODES',
  'MAP_CATALOG',
  'mapCount',
  'getMap',
  'isMapId',
  'buildWorld',
  'buildMapNavGraph',
  'buildMapRuntime',
  'validateMap',
  'MapUnavailableError',
];

const TYPE_NAMES: readonly string[] = [
  'MapId',
  'MaterialId',
  'SolidTag',
  'SolidDef',
  'SpawnPoint',
  'FogDef',
  'LightingDef',
  'LandmarkKind',
  'MapLandmark',
  'MapDefinition',
  'MapRuntime',
  'MapAvailability',
  'MapCatalogEntry',
  'MapUnavailableReason',
  'ViolationCode',
  'MapViolation',
  'MapStats',
  'GroupName',
  'MapIntegrityReport',
];

// Directories whose files may import validateMap besides test files (ST-MP-11). Adding to this list
// is a reviewed change. The harness directory does not exist yet.
const VALIDATE_MAP_ALLOWED_DIRS: readonly string[] = ['scenario-harness'];
const VALIDATOR_NAME = j('validate', 'Map');

// ST-MPN-1: the three builders are called once per round creation by round-engine. A first-party
// file elsewhere that names one of them is a finding, except a test file. The directory list is a
// reviewed list.
const BUILDER_NAMES: readonly string[] = [j('build', 'World'), j('build', 'MapNavGraph'), j('build', 'MapRuntime')];
const BUILDER_ALLOWED_DIRS: readonly string[] = ['round-engine'];

describe('T-MP-52: the barrel', () => {
  it('exports exactly the 13 value names and 19 type names in its source', () => {
    expect(TYPE_NAMES.length).toBe(19);
    const root = ts.sys.getCurrentDirectory().replaceAll('\\', '/');
    expect(ts.sys.fileExists(root + '/config/coverage-scope.json'), 'run vitest from the repository root').toBe(true);
    const path = root + '/web/src/' + UNIT + '/index.ts';
    const sf = ts.createSourceFile(path, ts.sys.readFile(path) ?? '', ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
    const values: string[] = [];
    const types: string[] = [];
    for (const s of sf.statements) {
      if (!ts.isExportDeclaration(s) || s.exportClause === undefined || !ts.isNamedExports(s.exportClause)) continue;
      for (const element of s.exportClause.elements) (s.isTypeOnly || element.isTypeOnly ? types : values).push(element.name.text);
    }
    expect(values.sort()).toEqual([...VALUE_NAMES].sort());
    expect(types.sort()).toEqual([...TYPE_NAMES].sort());
  });
});

interface Finding {
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => {
    walk(child, visit);
  });
}

// The specifier of an import, export-from, import type or dynamic import, else null.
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

// The names an import declaration of the unit brings in (named imports and re-exports).
function importedNamesOf(n: ts.Node): string[] {
  const names: string[] = [];
  if (ts.isImportDeclaration(n) && n.importClause?.namedBindings !== undefined && ts.isNamedImports(n.importClause.namedBindings)) {
    for (const el of n.importClause.namedBindings.elements) names.push((el.propertyName ?? el.name).text);
  }
  if (ts.isExportDeclaration(n) && n.exportClause !== undefined && ts.isNamedExports(n.exportClause)) {
    for (const el of n.exportClause.elements) names.push((el.propertyName ?? el.name).text);
  }
  return names;
}

function allowedToImportValidator(file: string): boolean {
  if (file.endsWith('.test.ts') || file.endsWith('.test.tsx')) return true;
  return VALIDATE_MAP_ALLOWED_DIRS.some((dir) => file.includes('/' + dir + '/'));
}

function allowedToImportBuilders(file: string): boolean {
  if (file.endsWith('.test.ts') || file.endsWith('.test.tsx')) return true;
  return BUILDER_ALLOWED_DIRS.some((dir) => file.includes('/' + dir + '/'));
}

function scan(text: string, file: string): Finding[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const out: Finding[] = [];
  walk(sf, (n) => {
    const spec = specifierOf(n);
    if (spec === null || !spec.split('/').includes(UNIT)) return;
    const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
    if (isDeepImport(spec)) out.push({ file, line, detail: 'deep import ' + spec });
    if (importedNamesOf(n).includes(VALIDATOR_NAME) && !allowedToImportValidator(file)) {
      out.push({ file, line, detail: VALIDATOR_NAME + ' imported by a player-bundle file' });
    }
    const builders = importedNamesOf(n).filter((name) => BUILDER_NAMES.includes(name));
    if (builders.length > 0 && !allowedToImportBuilders(file)) {
      out.push({ file, line, detail: 'builder ' + builders.join(', ') + ' imported outside round-engine' });
    }
  });
  return out;
}

const imp = (names: string, ...specifier: string[]): string =>
  j('import { ', names, ' } fr', 'om ', "'", specifier.join(''), "';");

describe('maps public surface: fixtures', () => {
  it('flags the bare directory, a deep file path, a re-export and a dynamic import', () => {
    expect(scan(imp('a', '.', '.', '/' + UNIT), 'web/src/x/f.ts').length).toBe(1);
    expect(scan(imp('a', '.', '.', '/' + UNIT + '/validate'), 'web/src/x/f.ts').length).toBe(1);
    expect(scan(j('export * fr', 'om ', "'.", '.', '/' + UNIT + '/x', "';"), 'web/src/x/f.ts').length).toBe(1);
    expect(scan(j('const m = import', '(', "'.", '.', '/' + UNIT + '/x', "')"), 'web/src/x/f.ts').length).toBe(1);
    expect(scan(j('type T = import', '(', "'.", '.', '/' + UNIT + '/x', "').T"), 'web/src/x/f.ts').length).toBe(1);
  });

  it('passes the index file and unrelated paths', () => {
    expect(scan(imp('a', '.', '.', '/' + UNIT + '/index'), 'web/src/x/f.ts')).toEqual([]);
    expect(scan(imp('a', '.', '.', '/other/' + UNIT + 'x'), 'web/src/x/f.ts')).toEqual([]);
    expect(scan(imp('a', '.', '/' + UNIT + '-more'), 'web/src/x/f.ts')).toEqual([]);
    expect(scan('const s = "' + UNIT + '";', 'web/src/x/f.ts')).toEqual([]);
  });

  it('the validator name is allowed in test files and under the scenario harness only', () => {
    const source = imp(VALIDATOR_NAME, '.', '.', '/' + UNIT + '/index');
    expect(scan(source, 'web/src/hud/model.ts').length).toBe(1);
    expect(scan(source, 'web/src/game-runtime/main.ts').length).toBe(1);
    expect(scan(source, 'web/src/hud/model.test.ts')).toEqual([]);
    expect(scan(source, 'web/src/scenario-harness/maps.ts')).toEqual([]);
    expect(scan(imp('getMap', '.', '.', '/' + UNIT + '/index'), 'web/src/hud/model.ts')).toEqual([]);
    expect(scan(j('export { ', VALIDATOR_NAME, ' } fr', 'om ', "'.", '.', '/' + UNIT + '/index', "';"), 'web/src/hud/m.ts').length).toBe(1);
  });
});

describe('ST-MPN-1: the builders are imported by round-engine and tests only (SEC-MPN-17)', () => {
  it('flags each builder name outside round-engine, in an import and in a re-export', () => {
    for (const name of BUILDER_NAMES) {
      expect(scan(imp(name, '.', '.', '/' + UNIT + '/index'), 'web/src/hud/model.ts').length, name).toBe(1);
      expect(scan(imp(name, '.', '.', '/' + UNIT + '/index'), 'web/src/game-runtime/main.ts').length, name).toBe(1);
      expect(scan(imp(name, '.', '.', '/' + UNIT + '/index'), 'web/src/scenario-harness/run.ts').length, name).toBe(1);
      expect(
        scan(j('export { ', name, ' } fr', 'om ', "'.", '.', '/' + UNIT + '/index', "';"), 'web/src/hud/m.ts').length,
        name,
      ).toBe(1);
    }
  });

  it('passes round-engine, test files and the names that are not builders', () => {
    for (const name of BUILDER_NAMES) {
      expect(scan(imp(name, '.', '.', '/' + UNIT + '/index'), 'web/src/round-engine/round-engine.ts')).toEqual([]);
      expect(scan(imp(name, '.', '.', '/' + UNIT + '/index'), 'web/src/hud/model.test.ts')).toEqual([]);
    }
    expect(scan(imp('getMap, MAP_CATALOG', '.', '.', '/' + UNIT + '/index'), 'web/src/hud/model.ts')).toEqual([]);
    expect(BUILDER_NAMES.length).toBe(3);
  });
});

describe('maps public surface: the real files outside the unit', () => {
  it('no first-party file reaches into the unit except through its index file, and only tests and the harness import the validator, and only round-engine and tests import a builder', () => {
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
      for (const f of scan(ts.sys.readFile(path) ?? '', path)) findings.push(f.file + ':' + f.line + ' ' + f.detail);
    }
    expect(findings).toEqual([]);
  });
});
