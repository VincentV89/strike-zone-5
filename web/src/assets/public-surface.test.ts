// Public surface of the assets unit (ST-PA-12; domain-entities-procedural-assets section 4;
// SEC-PA-11).
//
// The barrel exports exactly 10 value names and 15 type names. A new export is a contract change,
// so these lists change in the same review. Every other first-party file may import the unit only
// through its index file by relative path, and may import the browser shim only by its own file
// path. The outside scan counts the files it evaluated. Until a consumer exists, the consumer-side
// half of ST-PA-12 (at least one outside file imports the unit) has nothing to evaluate, and this
// file does not claim it: the delivery notes report it as not run.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT = 'assets';
const SHIM_PATH_END = 'browser-loader.dom';
const j = (...parts: string[]): string => parts.join('');

const VALUE_NAMES: readonly string[] = [
  'AssetLoader',
  'AssetLoadError',
  'AssetConfigError',
  'isAssetLabel',
  'ASSET_CONFIG',
  'ASSET_RNG_SEED',
  'ASSET_INVENTORY',
  'AUDIO_RECIPES',
  'SOUND_IDS',
  'validateAudioRecipes',
];

const TYPE_NAMES: readonly string[] = [
  'AssetRng',
  'SurfacePort',
  'ProgressFn',
  'AssetLoaderOptions',
  'LoadedAssets',
  'TextureAsset',
  'MaterialBatch',
  'AudioRecipe',
  'AudioLayer',
  'SoundId',
  'Waveform',
  'AssetLabel',
  'AssetInventoryRow',
  'AudioProblem',
  'ProgressLabel',
];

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

// A specifier that names the unit directory is allowed only when it ends in the index file, or in
// the browser shim path.
function isDeepImport(spec: string): boolean {
  const parts = spec.split('/');
  const at = parts.indexOf(UNIT);
  if (at < 0) return false;
  const rest = parts.slice(at + 1).join('/');
  return !(rest === 'index' || rest === 'index.js' || rest === 'index.ts' || rest === SHIM_PATH_END);
}

function scan(text: string, file: string): Finding[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const out: Finding[] = [];
  walk(sf, (n) => {
    const spec = specifierOf(n);
    if (spec === null || !spec.split('/').includes(UNIT)) return;
    const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
    if (isDeepImport(spec)) out.push({ file, line, detail: 'deep import ' + spec });
  });
  return out;
}

const imp = (names: string, ...specifier: string[]): string => j('import { ', names, ' } fr', 'om ', "'", specifier.join(''), "';");

describe('ST-PA-12: the barrel', () => {
  it('exports exactly the 10 value names and 15 type names in its source', () => {
    expect(VALUE_NAMES.length).toBe(10);
    expect(TYPE_NAMES.length).toBe(15);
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

  it('does not export the browser shim, the recipe table or the builders', () => {
    const root = ts.sys.getCurrentDirectory().replaceAll('\\', '/');
    const text = ts.sys.readFile(root + '/web/src/' + UNIT + '/index.ts') ?? '';
    const sf = ts.createSourceFile('index.ts', text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
    const specifiers: string[] = [];
    walk(sf, (n) => {
      const spec = specifierOf(n);
      if (spec !== null) specifiers.push(spec);
    });
    expect(specifiers.length).toBeGreaterThan(5);
    for (const spec of specifiers) expect(spec.endsWith('.dom')).toBe(false);
    expect(text.includes('TEXTURE_RECIPES')).toBe(false);
  });
});

describe('ST-PA-12: fixtures', () => {
  it('flags the bare directory, a deep file path, a re-export and a dynamic import', () => {
    expect(scan(imp('a', '.', '.', '/' + UNIT), 'web/src/x/f.ts').length).toBe(1);
    expect(scan(imp('a', '.', '.', '/' + UNIT + '/geometry'), 'web/src/x/f.ts').length).toBe(1);
    expect(scan(j('export * fr', 'om ', "'.", '.', '/' + UNIT + '/x', "';"), 'web/src/x/f.ts').length).toBe(1);
    expect(scan(j('const m = import', '(', "'.", '.', '/' + UNIT + '/x', "')"), 'web/src/x/f.ts').length).toBe(1);
    expect(scan(j('type T = import', '(', "'.", '.', '/' + UNIT + '/x', "').T"), 'web/src/x/f.ts').length).toBe(1);
    expect(scan(imp('a', '.', '.', '/' + UNIT + '/texture-pixels'), 'web/src/x/f.ts').length).toBe(1);
  });

  it('passes the index file, the shim path and unrelated paths', () => {
    expect(scan(imp('a', '.', '.', '/' + UNIT + '/index'), 'web/src/x/f.ts')).toEqual([]);
    expect(scan(imp('a', '.', '.', '/' + UNIT + '/' + SHIM_PATH_END), 'web/src/x/f.dom.ts')).toEqual([]);
    expect(scan(imp('a', '.', '.', '/other/' + UNIT + 'x'), 'web/src/x/f.ts')).toEqual([]);
    expect(scan(imp('a', '.', '/' + UNIT + '-more'), 'web/src/x/f.ts')).toEqual([]);
    expect(scan('const s = "' + UNIT + '";', 'web/src/x/f.ts')).toEqual([]);
  });
});

describe('ST-PA-12: the real files outside the unit', () => {
  it('no first-party file reaches into the unit except through its index file or the shim path', () => {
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
