// Public-surface lock and consumer message rule (ST-11, ST-12; SCAN-10, SCAN-11; requirements
// SEC-SC-12, SEC-SC-07, amendment AM-5).
//
// Other features may reach sim-core only through its barrel. A deep import such as
// ../sim-core/rng passes the layer lint rule, because that rule only blocks imports of higher
// layers, so this test scans every .ts and .tsx file under web/src outside the unit.
//
// Specifiers are read from the syntax tree: import and export declarations, import(...) calls,
// require(...) calls, import type nodes, and the first argument of import.meta.glob,
// import.meta.globEager and new URL(..., import.meta.url) when it is a string literal. There is
// no exclusion list. Fixtures are in-memory sources, and the real scan asserts it evaluated at
// least one file.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT = 'web/src/sim-core';

interface Finding {
  readonly rule: string;
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

function show(findings: readonly Finding[]): string[] {
  return findings.map((f) => f.rule + ' ' + f.file + ':' + f.line + ' ' + f.detail);
}

function parse(text: string, file: string): ts.SourceFile {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, kind);
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => {
    walk(child, visit);
  });
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function stringArgument(arg: ts.Expression | undefined): string[] {
  if (arg === undefined) return [];
  if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) return [arg.text];
  if (ts.isArrayLiteralExpression(arg)) {
    return arg.elements.flatMap((e) =>
      ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ? [e.text] : [],
    );
  }
  return [];
}

function isImportMeta(node: ts.Node): boolean {
  return ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword;
}

// Every module specifier string that a node introduces, whatever form it takes.
function specifiersOf(n: ts.Node): string[] {
  if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier !== undefined) {
    return stringArgument(n.moduleSpecifier);
  }
  if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) {
    return stringArgument(n.moduleReference.expression);
  }
  if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument)) {
    return stringArgument(n.argument.literal as ts.Expression);
  }
  if (ts.isCallExpression(n)) {
    const callee = n.expression;
    if (callee.kind === ts.SyntaxKind.ImportKeyword) return stringArgument(n.arguments[0]);
    if (ts.isIdentifier(callee) && callee.text === 'require') return stringArgument(n.arguments[0]);
    if (
      ts.isPropertyAccessExpression(callee) &&
      isImportMeta(callee.expression) &&
      (callee.name.text === 'glob' || callee.name.text === 'globEager')
    ) {
      return stringArgument(n.arguments[0]);
    }
  }
  if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'URL') {
    const second = n.arguments?.[1];
    const usesImportMeta =
      second !== undefined && ts.isPropertyAccessExpression(second) && isImportMeta(second.expression);
    return usesImportMeta ? stringArgument(n.arguments?.[0]) : [];
  }
  return [];
}

// Joins a relative specifier onto the directory of the importing file. Both use forward slashes.
function resolveRelative(fromFile: string, spec: string): string {
  const parts = fromFile.split('/');
  parts.pop();
  for (const segment of spec.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') parts.pop();
    else parts.push(segment);
  }
  return parts.join('/');
}

// SCAN-10: a relative specifier that resolves into the unit must be the index (../sim-core/index,
// with or without an extension). The bare directory and the trailing-slash form are flagged
// because scripts/lib/import-graph.mjs reports them as upward-edge:<from>->web/src (PL-SC-2).
// `root` is the repository root without a trailing slash. `file` is an absolute path under it.
function scan10(text: string, file: string, root: string): Finding[] {
  const sf = parse(text, file);
  const unit = root + '/' + UNIT;
  const out: Finding[] = [];
  // Files inside the unit are exempt: they import each other directly.
  if (file.startsWith(unit + '/')) return out;
  walk(sf, (n) => {
    for (const spec of specifiersOf(n)) {
      if (!spec.startsWith('.')) continue;
      const resolved = resolveRelative(file, spec).replace(/\.(?:tsx?|jsx?|mjs)$/, '');
      const inside = resolved === unit || resolved.startsWith(unit + '/');
      const allowed = resolved === unit + '/index';
      if (inside && !allowed) {
        const bare = resolved === unit;
        const detail = (bare ? 'bare directory import ' : 'deep import ') + spec;
        out.push({ rule: 'SCAN-10', file, line: lineOf(sf, n), detail });
      }
    }
  });
  return out;
}

// SCAN-11: a call to invariant must pass a message that is a string literal or a template literal
// without substitutions. A concatenation or a template with substitutions is flagged. A call with
// no message is fine. assertNever takes only the unexpected value and has no message argument, so
// there is nothing to check for it beyond the name.
function scan11(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isCallExpression(n) || !ts.isIdentifier(n.expression)) return;
    if (n.expression.text !== 'invariant') return;
    const message = n.arguments[1];
    if (message === undefined) return;
    if (!ts.isStringLiteral(message) && !ts.isNoSubstitutionTemplateLiteral(message)) {
      out.push({ rule: 'SCAN-11', file, line: lineOf(sf, n), detail: 'message is not a constant' });
    }
  });
  return out;
}

function repoRoot(): string {
  const root = ts.sys.getCurrentDirectory().replaceAll('\\', '/');
  expect(ts.sys.fileExists(root + '/config/coverage-scope.json'), 'run vitest from the repository root').toBe(true);
  return root;
}

// Every .ts and .tsx file under web/src outside the unit, with its text.
function outsideFiles(): Array<{ path: string; text: string }> {
  const root = repoRoot();
  return ts.sys
    .readDirectory(root + '/web/src', ['.ts', '.tsx'])
    .map((p) => p.replaceAll('\\', '/'))
    .filter((p) => !p.startsWith(root + '/' + UNIT + '/'))
    .map((path) => ({ path, text: ts.sys.readFile(path) ?? '' }));
}

describe('real files: SCAN-10 public-surface lock (ST-11)', () => {
  it('no file outside sim-core imports past the barrel', () => {
    const root = repoRoot();
    const files = outsideFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(files.some((f) => f.path === root + '/web/src/main.ts')).toBe(true);
    const findings = files.flatMap((f) => scan10(f.text, f.path, root));
    expect(show(findings)).toEqual([]);
  });
});

describe('real files: SCAN-11 consumer message rule (ST-12)', () => {
  it('every invariant call outside sim-core passes a constant message', () => {
    const findings = outsideFiles().flatMap((f) => scan11(f.text, f.path));
    expect(show(findings)).toEqual([]);
  });
});

// The repository's own import-graph check reads specifier-looking text anywhere in a source file,
// strings included, so a fixture must not hold a quoted relative path right after a from or an
// import keyword. Each fixture is a template with the word SPEC in the place of the specifier,
// and the specifier arrives as a separate argument.
function fx(template: string, spec: string): string {
  return template.replace('SPEC', "'" + spec + "'");
}

describe('fixtures: SCAN-10', () => {
  const root = '/repo';
  const file = root + '/web/src/maps/catalog.ts';
  const flagged = (text: string, from = file): number => scan10(text, from, root).length;

  const FORMS: readonly string[] = [
    'import { createRng } from SPEC;',
    'export { Sfc32 } from SPEC;',
    'import type { Vec3 } from SPEC;',
    'export * from SPEC;',
    'const m = import(SPEC);',
    'const m = require(SPEC);',
    'import rng = require(SPEC);',
    'type T = import(SPEC).Rng;',
    'const files = import.meta.glob(SPEC);',
    'const files = import.meta.globEager([SPEC]);',
    'const u = new URL(SPEC, import.meta.url);',
  ];

  it('flags a deep import in every syntactic form', () => {
    for (const template of FORMS) {
      expect(flagged(fx(template, '../sim-core/rng.ts')), template).toBeGreaterThan(0);
    }
  });

  it('flags a deep import from a file that is nested deeper', () => {
    const nested = root + '/web/src/game-runtime/wiring/boot.ts';
    expect(flagged(fx('import { a } from SPEC;', '../../sim-core/rng'), nested)).toBe(1);
    expect(flagged(fx('import { a } from SPEC;', '../../sim-core/stepper.ts'), nested)).toBe(1);
  });

  it('passes the index with or without an extension (T-SCD-5)', () => {
    for (const spec of ['../sim-core/index', '../sim-core/index.ts', '../sim-core/index.js']) {
      for (const template of FORMS) {
        expect(flagged(fx(template, spec)), template + ' ' + spec).toBe(0);
      }
    }
  });

  it('flags the bare directory and trailing slash, naming the form (T-SCD-5)', () => {
    for (const spec of ['../sim-core', '../sim-core/']) {
      for (const template of FORMS) {
        expect(flagged(fx(template, spec)), template + ' ' + spec).toBeGreaterThan(0);
      }
      const findings = scan10(fx('import { a } from SPEC;', spec), file, root);
      expect(findings.length, spec).toBe(1);
      expect(findings[0]?.detail, spec).toContain('bare directory import');
    }
    const deep = scan10(fx('import { a } from SPEC;', '../sim-core/rng'), file, root);
    expect(deep.length).toBe(1);
    expect(deep[0]?.detail).toContain('deep import');
  });

  it('ignores packages, other features and names that only look similar', () => {
    for (const spec of ['three', '../settings/index', '../sim-core-extra/rng', '../sim-corex']) {
      expect(flagged(fx('import { a } from SPEC;', spec)), spec).toBe(0);
    }
    expect(flagged(fx('const u = new URL(SPEC, base);', '../sim-core/rng.ts'))).toBe(0);
  });

  it('a file inside the unit is out of scope for this scan', () => {
    const inside = root + '/web/src/sim-core/index.ts';
    expect(flagged(fx('import { a } from SPEC;', './rng'), inside)).toBe(0);
  });
});

describe('fixtures: SCAN-11', () => {
  const flagged = (text: string): number => scan11(text, '/repo/web/src/player/x.ts').length;

  it('flags a concatenation, a template with substitutions and a variable', () => {
    for (const text of [
      "invariant(ok, 'bad value ' + value);",
      'invariant(ok, `bad value ${value}`);',
      'invariant(ok, message);',
      'invariant(ok, String(value));',
    ]) {
      expect(flagged(text), text).toBe(1);
    }
  });

  it('passes a string literal, a template without substitutions, no message and assertNever', () => {
    for (const text of [
      "invariant(ok, 'bad value');",
      'invariant(ok, `bad value`);',
      'invariant(ok);',
      'assertNever(state);',
      "other(ok, 'x' + value);",
    ]) {
      expect(flagged(text), text).toBe(0);
    }
  });
});
