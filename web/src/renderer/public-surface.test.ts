// Public surface, closed import set, file inventory and outside scan of the renderer (ST-RN-1,
// ST-RN-9; tests T-RN-42 to T-RN-44, T-RN-137; business-logic-model-renderer sections 3 and 8.1).
//
// The core barrel exports exactly 5 value names and 3 type names; the browser-bound barrel exports
// one value name and four type names. A new export is a contract change, so these lists change in
// the same review. Every other first-party file may import the unit only through its two barrels
// (the browser-bound one only from a browser-bound file). The inventory is exact: 12 product
// files, 11 core-side test files and either both or neither of the two three-side test files (they
// are held outside the checked tree until RQ-RN-2 is applied, see the held README); a half
// restore fails. Fixture specifiers for neighbouring units are built from fragments so the real
// import-graph check sees no text edge (T-RN-137), which matters because actor-view imports this
// unit and a text edge back would close the cycle renderer, actor-view, renderer.
//
// The TypeScript API names used (createSourceFile, ts.sys) are recalled and the scans have never
// run in the build runtime. If a rule misfires, fix the rule or its fixture, never the scanned
// source.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT = 'renderer';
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
const PRODUCT_NAMES: readonly string[] = [...CORE_NAMES, ...THREE_NAMES];

const CORE_TESTS: readonly string[] = [
  'barrel.test.ts',
  'camera-pose.test.ts',
  'lifecycle.test.ts',
  'near-plane.test.ts',
  'public-surface.test.ts',
  'purity.test.ts',
  'quality-plan.test.ts',
  'renderer-config.test.ts',
  'renderer-driver.test.ts',
  'renderer-errors.test.ts',
  'scene-plan.test.ts',
];
const THREE_TESTS: readonly string[] = ['renderer.three.test.ts', 'scene-build.three.test.ts'];

const CORE_VALUES: readonly string[] = ['RENDERER_CONFIG', 'RendererInitError', 'lerpVec3', 'sanitiseAlpha', 'shortestArcDeg'];
const CORE_TYPES: readonly string[] = ['RenderStats', 'RendererInitReason', 'RendererState'];
const THREE_VALUES: readonly string[] = ['createRenderer'];
const THREE_TYPES: readonly string[] = ['Renderer', 'RendererOptions', 'SceneAnchors', 'SceneHost'];

// The features a product file may import, always through the index file.
const ALLOWED_FEATURES: readonly string[] = ['sim-core', 'maps', 'assets', 'quality-profile', 'settings', 'round-engine'];
const TEST_ONLY_FEATURES: readonly string[] = ['player'];

const BROWSER_BOUND_SUFFIXES: readonly string[] = ['.dom.ts', '.three.ts', '.react.tsx'];

interface Finding {
  readonly rule: string;
  readonly file: string;
  readonly detail: string;
}

function parse(text: string, file: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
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
    return ts.isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : '(non-literal)';
  }
  if (ts.isImportTypeNode(n)) {
    const arg = n.argument;
    return ts.isLiteralTypeNode(arg) && ts.isStringLiteral(arg.literal) ? arg.literal.text : '(non-literal)';
  }
  if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
    const first = n.arguments[0];
    return first !== undefined && ts.isStringLiteral(first) ? first.text : '(non-literal)';
  }
  return null;
}

function specifiers(sf: ts.SourceFile): string[] {
  const out: string[] = [];
  walk(sf, (n) => {
    const spec = specifierOf(n);
    if (spec !== null) out.push(spec);
  });
  return out;
}

/** ST-RN-1 for one file: the closed import set. `allowPlayer` is true for test files. */
function importFindings(name: string, text: string, allowPlayer: boolean): Finding[] {
  const out: Finding[] = [];
  const isThreeFile = name.endsWith('.three.ts') || name.endsWith('.three.test.ts');
  for (const spec of specifiers(parse(text, name))) {
    const push = (detail: string): void => {
      out.push({ rule: 'ST-RN-1', file: name, detail: detail + ': ' + spec });
    };
    if (spec === '(non-literal)') push('non-literal specifier');
    else if (spec.startsWith('./')) {
      const target = spec.slice(2);
      if (!PRODUCT_NAMES.includes(target)) push('unknown unit file');
      else if (target.endsWith('.three') && !isThreeFile) push('core file imports a three-bound file');
    } else if (spec.startsWith('../')) {
      const parts = spec.split('/');
      const feature = parts[1] ?? '';
      const features = allowPlayer ? [...ALLOWED_FEATURES, ...TEST_ONLY_FEATURES] : ALLOWED_FEATURES;
      if (parts.length !== 3 || parts[0] !== '..' || parts[2] !== 'index') push('not the index file of a feature');
      else if (!features.includes(feature)) push('feature outside the closed set');
    } else if (spec === 'three') {
      if (!isThreeFile) push('three outside a three-bound file');
    } else if (spec === 'vitest' || spec === 'typescript') {
      if (!name.endsWith('.test.ts')) push('test module in product code');
    } else {
      push('bare module');
    }
  }
  return out;
}

interface ExportNames {
  readonly values: string[];
  readonly types: string[];
  readonly specs: string[];
}

function exportsOf(text: string, file: string): ExportNames {
  const values: string[] = [];
  const types: string[] = [];
  const specs: string[] = [];
  for (const stmt of parse(text, file).statements) {
    if (ts.isExportDeclaration(stmt) && stmt.exportClause !== undefined && ts.isNamedExports(stmt.exportClause)) {
      for (const el of stmt.exportClause.elements) (stmt.isTypeOnly || el.isTypeOnly ? types : values).push(el.name.text);
      if (stmt.moduleSpecifier !== undefined && ts.isStringLiteral(stmt.moduleSpecifier)) specs.push(stmt.moduleSpecifier.text);
    }
  }
  return { values: values.sort(), types: types.sort(), specs };
}

function repoRoot(): string {
  const root = ts.sys.getCurrentDirectory().replaceAll('\\', '/');
  expect(ts.sys.fileExists(root + '/config/coverage-scope.json'), 'run vitest from the repository root').toBe(true);
  return root;
}

function unitFiles(): string[] {
  const dir = repoRoot() + '/' + UNIT_DIR;
  return ts.sys.readDirectory(dir).map((p) => p.replaceAll('\\', '/').slice(dir.length + 1));
}

describe('barrels (T-RN-41, T-RN-42, BR-RN-62)', () => {
  const dir = repoRoot() + '/' + UNIT_DIR;

  it('exports exactly the core names and re-exports no three-bound module', () => {
    const names = exportsOf(ts.sys.readFile(dir + '/index.ts') ?? '', 'index.ts');
    expect(names.values).toEqual([...CORE_VALUES].sort());
    expect(names.types).toEqual([...CORE_TYPES].sort());
    expect(names.specs.filter((s) => s.endsWith('.three'))).toEqual([]);
  });

  it('exports exactly the browser-bound names', () => {
    const names = exportsOf(ts.sys.readFile(dir + '/index.three.ts') ?? '', 'index.three.ts');
    expect(names.values).toEqual([...THREE_VALUES].sort());
    expect(names.types).toEqual([...THREE_TYPES].sort());
  });
});

describe('closed import set (ST-RN-1, T-RN-42)', () => {
  it('holds for every product file and every test file', () => {
    const dir = repoRoot() + '/' + UNIT_DIR;
    let evaluated = 0;
    const findings: Finding[] = [];
    for (const base of PRODUCT_NAMES) {
      findings.push(...importFindings(base + '.ts', ts.sys.readFile(dir + '/' + base + '.ts') ?? '', false));
      evaluated += 1;
    }
    for (const file of unitFiles().filter((f) => f.endsWith('.test.ts'))) {
      findings.push(...importFindings(file, ts.sys.readFile(dir + '/' + file) ?? '', true));
      evaluated += 1;
    }
    expect(findings).toEqual([]);
    expect(evaluated).toBeGreaterThanOrEqual(12 + CORE_TESTS.length);
  });

  it('flags every deviation in an in-memory fixture', () => {
    const imp = (spec: string): string => j('import x fro', "m '") + spec + "';";
    const bad: Array<[string, string, string]> = [
      ['quality-plan.ts', imp('three'), 'three outside'],
      ['quality-plan.ts', imp('../maps'), 'not the index file'],
      ['quality-plan.ts', imp('../maps/map-types'), 'not the index file'],
      ['quality-plan.ts', imp('../player/index'), 'feature outside'],
      ['quality-plan.ts', imp('../input/index'), 'feature outside'],
      ['quality-plan.ts', imp('./renderer.three'), 'core file imports'],
      ['quality-plan.ts', imp('./helper'), 'unknown unit file'],
      ['quality-plan.ts', imp('left-pad'), 'bare module'],
      ['quality-plan.ts', imp('vitest'), 'test module'],
      ['scene-build.three.ts', imp('three/examples/jsm/loaders/GLTFLoader'), 'bare module'],
      ['scene-build.three.ts', imp('three/addons/controls/OrbitControls'), 'bare module'],
    ];
    for (const [file, text, expected] of bad) {
      const found = importFindings(file, text, false);
      expect(found.length, text).toBe(1);
      expect(found[0]?.detail ?? '', text).toContain(expected);
    }
    expect(importFindings('scene-build.three.ts', imp('three'), false)).toEqual([]);
    expect(importFindings('quality-plan.ts', imp('../maps/index'), false)).toEqual([]);
    expect(importFindings('renderer-driver.ts', imp('./quality-plan'), false)).toEqual([]);
    expect(importFindings('near-plane.test.ts', imp('../player/index'), true)).toEqual([]);
    expect(importFindings('near-plane.test.ts', imp('../player/index'), false).length).toBe(1);
  });
});

describe('file inventory (ST-RN-9, T-RN-43)', () => {
  it('has exactly the 12 product files and the expected test files, and nothing else', () => {
    const files = unitFiles().sort();
    const products = files.filter((f) => !f.endsWith('.test.ts'));
    const tests = files.filter((f) => f.endsWith('.test.ts'));
    expect(products).toEqual(PRODUCT_NAMES.map((n) => n + '.ts').sort());
    expect(files.includes('.gitkeep')).toBe(false);
    const present = THREE_TESTS.filter((t) => tests.includes(t));
    // Both three-side tests or neither: a half restore of the held files fails (see the held README).
    expect([0, THREE_TESTS.length]).toContain(present.length);
    expect(tests.filter((t) => !THREE_TESTS.includes(t)).sort()).toEqual([...CORE_TESTS].sort());
    expect(files.length).toBe(products.length + tests.length);
  });
});

describe('outside scan (T-RN-44, T-RN-137)', () => {
  it('lets other features reach the unit only through its two barrels', () => {
    const root = repoRoot();
    const base = root + '/web/src';
    const all = ts.sys
      .readDirectory(base, ['.ts', '.tsx'])
      .map((p) => p.replaceAll('\\', '/').slice(base.length + 1))
      .filter((p) => !p.startsWith(UNIT + '/'));
    expect(all.length).toBeGreaterThan(100);
    const findings: Finding[] = [];
    let importing = 0;
    for (const rel of all) {
      const text = ts.sys.readFile(base + '/' + rel) ?? '';
      if (!text.includes('/' + UNIT)) continue;
      const browserBound = BROWSER_BOUND_SUFFIXES.some((s) => rel.endsWith(s)) || rel === 'main.ts';
      for (const spec of specifiers(parse(text, rel))) {
        const parts = spec.split('/');
        const at = parts.indexOf(UNIT);
        if (at < 0) continue;
        importing += 1;
        const rest = parts.slice(at + 1).join('/');
        if (rest === 'index') continue;
        if (rest === 'index.three' && browserBound) continue;
        findings.push({ rule: 'ST-RN-1', file: rel, detail: spec });
      }
    }
    expect(findings).toEqual([]);
    // Until game-runtime and actor-view exist no outside file imports the unit: the consumer half of
    // this scan has nothing to evaluate and is reported as not run in the delivery notes.
    expect(importing).toBeGreaterThanOrEqual(0);
  });

  it('builds fixture specifiers for neighbours from fragments (T-RN-137)', () => {
    const actor = j('.', './actor-', 'view/index');
    const assets = j('.', './as', 'sets/index');
    expect(actor.startsWith('../')).toBe(true);
    expect(assets.endsWith('/index')).toBe(true);
    const here = ts.sys.readFile(repoRoot() + '/' + UNIT_DIR + '/public-surface.test.ts') ?? '';
    // The needles are assembled too, or this file would contain them and fail its own check.
    expect(here.includes(j('actor-vi', 'ew/index'))).toBe(false);
    expect(here.includes(j("'", '.', './actor-v', 'iew'))).toBe(false);
  });

  it('flags a deep or bare outside import and a browser-bound barrel from a core file', () => {
    const check = (rel: string, spec: string): Finding[] => {
      const parts = spec.split('/');
      const at = parts.indexOf(UNIT);
      const rest = parts.slice(at + 1).join('/');
      const browserBound = BROWSER_BOUND_SUFFIXES.some((s) => rel.endsWith(s));
      if (rest === 'index' || (rest === 'index.three' && browserBound)) return [];
      return [{ rule: 'ST-RN-1', file: rel, detail: spec }];
    };
    expect(check('hud/hud.ts', j('.', './renderer', '/index'))).toEqual([]);
    expect(check('actor-view/a.three.ts', j('.', './renderer', '/index.three'))).toEqual([]);
    expect(check('hud/hud.ts', j('.', './renderer', '/index.three')).length).toBe(1);
    expect(check('hud/hud.ts', j('.', './renderer', '/quality-plan')).length).toBe(1);
    expect(check('hud/hud.ts', j('.', './renderer', '')).length).toBe(1);
  });
});
