// Public surface of the hud-extra directory (ST-HX-15, T-HX-122; contract-hud-extra-api;
// requirements SEC-HX-02).
//
// Part 1 pins the barrel: the value names it exports at run time, the value and type names in its
// source (read from the syntax of index.ts), and the internal names it must not export. A new
// export is a contract change, so a change of either list is made in the same review as the change
// of the barrel. Part 2 scans every first-party file outside the unit and flags a specifier that
// reaches into the unit by any path other than its index file, and any import of the unit from a
// production file outside game-runtime. It also checks that hud and hud-extra never import each
// other (the unit can be cut by not mounting it). There is no bypass list. The scan counts the
// files it evaluated, so a scan of zero files fails. Specifier fixtures are assembled from
// fragments so no contiguous specifier text stands in this file.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import * as barrel from './index';

const UNIT = 'hud-extra';
const j = (...parts: string[]): string => parts.join('');

const VALUE_NAMES: readonly string[] = [
  'HUD_EXTRA_CONFIG',
  'HUD_EXTRA_COPY',
  'createIndicatorState',
  'createKillFeed',
  'damageIndicators',
  'formatKillRow',
  'isHudExtraVisible',
  'projectIndicators',
  'reduceIndicators',
  'reduceKillFeed',
  'selectRadarModel',
];

const TYPE_NAMES: readonly string[] = [
  'ActorRef',
  'DamageIndicator',
  'HudExtraCopy',
  'IndicatorState',
  'IndicatorView',
  'KillFeed',
  'KillFeedEntry',
  'KillFeedRow',
  'RadarBlip',
  'RadarModel',
];

const INTERNAL_NAMES: readonly string[] = [
  'HIDDEN_RADAR',
  'EMPTY_ROW',
  'actorRef',
  'readField',
  'readAt',
  'readLength',
  'isTickValue',
  'isFiniteValue',
  'isIdValue',
  'saturatingAdd',
  'readPlayerFrame',
  'offsetInFrame',
  'bearingDegrees',
  'formatDegrees',
  'formatOpacity',
  'formatUnit',
  'PlayerFrame',
  'FrameOffset',
  'FieldName',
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

describe(UNIT + ' barrel (ST-HX-15, T-HX-122)', () => {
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

  it('keeps the helpers, formatters and read primitives out of the barrel', () => {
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

// The part of a specifier after the unit directory, or null when it does not name the unit.
function restOf(spec: string, unit: string): string | null {
  const parts = spec.split('/');
  const at = parts.indexOf(unit);
  return at < 0 ? null : parts.slice(at + 1).join('/');
}

function isIndexFile(rest: string): boolean {
  return (
    rest === 'index' ||
    rest === 'index.js' ||
    rest === 'index.ts' ||
    rest === 'index.react' ||
    rest === 'index.react.js' ||
    rest === 'index.react.tsx'
  );
}

// A specifier that names the unit directory is allowed only when it ends in an index file.
function scan(text: string, file: string, unit: string): Finding[] {
  const sf = parseFile(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    const spec = specifierOf(n);
    if (spec === null) return;
    const rest = restOf(spec, unit);
    if (rest !== null && !isIndexFile(rest)) {
      out.push({ file, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, specifier: spec });
    }
  });
  return out;
}

function importsUnit(text: string, file: string, unit: string): boolean {
  const sf = parseFile(text, file);
  let found = false;
  walk(sf, (n) => {
    const spec = specifierOf(n);
    if (spec !== null && restOf(spec, unit) !== null) found = true;
  });
  return found;
}

const imp = (...specifier: string[]): string => j('import { a } fr', 'om ', "'", specifier.join(''), "';");

describe(UNIT + ' public surface: fixtures (T-HX-120)', () => {
  it('flags the bare directory, a deep file path, a re-export, a dynamic import and an import type', () => {
    expect(scan(imp('.', '.', '/' + UNIT), 'f.ts', UNIT).length).toBe(1);
    expect(scan(imp('.', '.', '/' + UNIT + '/' + 'internal'), 'f.ts', UNIT).length).toBe(1);
    expect(scan(imp('.', '.', '/' + UNIT + '/radar'), 'f.ts', UNIT).length).toBe(1);
    expect(scan(j('export * fr', 'om ', "'.", '.', '/' + UNIT + '/x', "';"), 'f.ts', UNIT).length).toBe(1);
    expect(scan(j('const m = import', '(', "'.", '.', '/' + UNIT + '/x', "')"), 'f.ts', UNIT).length).toBe(1);
    expect(scan(j('type T = import', '(', "'.", '.', '/' + UNIT + '/x', "').T"), 'f.ts', UNIT).length).toBe(1);
  });

  it('passes the two index files and unrelated paths', () => {
    expect(scan(imp('.', '.', '/' + UNIT + '/index'), 'f.ts', UNIT)).toEqual([]);
    expect(scan(imp('.', '.', '/' + UNIT + '/index.react'), 'f.ts', UNIT)).toEqual([]);
    expect(scan(imp('.', '.', '/other/' + UNIT + 'x'), 'f.ts', UNIT)).toEqual([]);
    expect(scan(imp('.', '/' + UNIT + '-more'), 'f.ts', UNIT)).toEqual([]);
    expect(scan('const s = "' + UNIT + '";', 'f.ts', UNIT)).toEqual([]);
  });

  it('detects an import of the unit, even through an index file, for the edge rules', () => {
    expect(importsUnit(imp('.', '.', '/' + UNIT + '/index'), 'f.ts', UNIT)).toBe(true);
    expect(importsUnit(imp('.', '.', '/hud/index'), 'f.ts', UNIT)).toBe(false);
    expect(importsUnit('const s = "x";', 'f.ts', UNIT)).toBe(false);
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
  const root = (): string => ts.sys.getCurrentDirectory().replaceAll('\\', '/');

  function outsideFiles(): { path: string; text: string }[] {
    expect(ts.sys.fileExists(root() + '/config/coverage-scope.json'), 'run vitest from the repository root').toBe(true);
    const src = root() + '/web/src';
    return ts.sys
      .readDirectory(src, ['.ts', '.tsx'])
      .map((p) => p.replaceAll('\\', '/'))
      .filter((p) => !p.startsWith(src + '/' + UNIT + '/'))
      .map((path) => ({ path, text: ts.sys.readFile(path) ?? '' }));
  }

  it('no first-party file reaches into the unit except through an index file', () => {
    const files = outsideFiles();
    // A scan that evaluated nothing proves nothing: the other units hold well over 100 files.
    expect(files.length).toBeGreaterThan(100);
    const findings: string[] = [];
    for (const f of files) {
      for (const hit of scan(f.text, f.path, UNIT)) findings.push(hit.file + ':' + hit.line + ' ' + hit.specifier);
    }
    expect(findings).toEqual([]);
  });

  it('only game-runtime and tests import the unit (production files of other units do not)', () => {
    const src = root() + '/web/src/';
    const importers: string[] = [];
    for (const f of outsideFiles()) {
      const isTestFile = f.path.endsWith('.test.ts') || f.path.endsWith('.test.tsx');
      if (!isTestFile && importsUnit(f.text, f.path, UNIT)) importers.push(f.path.slice(src.length));
    }
    for (const path of importers) expect(path.startsWith('game-runtime/'), path).toBe(true);
  });

  it('hud and hud-extra never import each other', () => {
    const src = root() + '/web/src/';
    const hudFiles = outsideFiles().filter((f) => f.path.startsWith(src + 'hud/'));
    for (const f of hudFiles) expect(importsUnit(f.text, f.path, UNIT), f.path).toBe(false);
    const own = ts.sys
      .readDirectory(src + UNIT, ['.ts', '.tsx'])
      .map((p) => p.replaceAll('\\', '/'))
      .filter((p) => !p.endsWith('public-surface.test.ts'));
    expect(own.length).toBeGreaterThanOrEqual(8);
    for (const path of own) {
      expect(importsUnit(ts.sys.readFile(path) ?? '', path, 'hud'), path).toBe(false);
    }
  });
});
