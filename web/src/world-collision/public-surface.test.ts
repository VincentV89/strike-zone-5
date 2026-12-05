// Public surface of world-collision seen from outside (SEC-WN-12, T-WN-40, T-WN-58; contract contract-collision-world).
//
// Every other feature may import this unit only through its index file by relative path: the
// barrel names are the contract, and the bare directory form fails the import-graph check. This
// scan reads every first-party source file outside the unit and flags a specifier that reaches
// into the unit by any other path. There is no bypass list. The scan counts the files it
// evaluated, so a scan of zero files fails. Specifier fixtures are assembled from fragments so no
// contiguous specifier text stands in this file.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT = 'world-collision';
const j = (...parts: string[]): string => parts.join('');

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
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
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

describe('world-collision public surface: fixtures', () => {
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
});

describe('world-collision public surface: the real files outside the unit', () => {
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
