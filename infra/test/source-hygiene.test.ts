// DD-SI-8, SEC-SI-08, SEC-SI-11, TSD-SI-01: a read-only scan of infra/bin and infra/lib that makes
// the common violations visible: no context lookup, no env literal, process.env only in
// bin/app.ts, no hand-written grant, no clock or random value in synthesis code, and relative
// imports with .js suffixes. The scan is textual and heuristic. It strips comments first, so a
// comment that names a forbidden token is not a finding. A scan that evaluates no file fails.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INFRA_DIR } from './support.js';

interface Rule {
  readonly id: string;
  readonly pattern: RegExp;
  /** Files (relative to infra/) the rule does not apply to. */
  readonly exempt?: readonly string[];
}

const RULES: readonly Rule[] = [
  { id: 'NO_CONTEXT_LOOKUP', pattern: /\bfromLookup\b/ },
  { id: 'NO_ENV_LITERAL', pattern: /\benv\s*:\s*\{/ },
  { id: 'NO_PROCESS_ENV_OUTSIDE_APP', pattern: /\bprocess\.env\b/, exempt: ['bin/app.ts'] },
  { id: 'NO_HAND_WRITTEN_GRANT', pattern: /\bnew\s+(?:iam\.)?PolicyStatement\s*\(|\.addToPolicy\s*\(|\.addToRolePolicy\s*\(/ },
  // The no-publish flag is read through app.node.tryGetContext, never by parsing the CLI's JSON.
  { id: 'NO_CONTEXT_JSON_PARSE', pattern: /\bCDK_CONTEXT_JSON\b/ },
  { id: 'NO_NONDETERMINISM', pattern: /\bDate\.now\s*\(|\bMath\.random\s*\(|\bnew\s+Date\s*\(\s*\)/ },
];

/** Remove block comments and line comments. A `//` that follows a colon (a URL) is kept. */
function stripComments(text: string): string {
  return text.replace(/(^|[^'"`])\/\*[\s\S]*?\*\//g, '$1').replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== 'node_modules' && name !== 'cdk.out' && name !== 'fixtures') out.push(...walk(full));
    } else if (name.endsWith('.ts') && !name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

interface Finding {
  readonly file: string;
  readonly line: number;
  readonly rule: string;
}

function scanText(file: string, text: string, rules: readonly Rule[]): Finding[] {
  const findings: Finding[] = [];
  const lines = stripComments(text).split('\n');
  for (const rule of rules) {
    if (rule.exempt?.includes(file)) continue;
    lines.forEach((content, index) => {
      if (rule.pattern.test(content)) findings.push({ file, line: index + 1, rule: rule.id });
    });
  }
  return findings;
}

function scanImports(file: string, text: string): Finding[] {
  const findings: Finding[] = [];
  const lines = stripComments(text).split('\n');
  lines.forEach((content, index) => {
    // Statement level only: a line that starts an import or export, or closes a multi-line one.
    const match = /^\s*(?:import|export|\})[^'"\n]*\bfrom\s+['"](\.{1,2}\/[^'"]*)['"]/.exec(content);
    if (match && !(match[1] ?? '').endsWith('.js')) findings.push({ file, line: index + 1, rule: 'RELATIVE_IMPORT_NEEDS_JS_SUFFIX' });
  });
  return findings;
}

const productFiles = ['bin', 'lib']
  .flatMap((dir) => walk(join(INFRA_DIR, dir)))
  .filter((file) => !file.endsWith('.test.ts'));
const allFiles = ['bin', 'lib', 'test'].flatMap((dir) => walk(join(INFRA_DIR, dir)));
const rel = (file: string) => relative(INFRA_DIR, file).split('\\').join('/');

describe('source hygiene scan: it evaluates real files', () => {
  it('finds the product modules and the entry point', () => {
    const names = productFiles.map(rel);
    expect(names).toContain('bin/app.ts');
    expect(names).toContain('lib/policy.ts');
    expect(names).toContain('lib/strikezone-site-stack.ts');
    expect(names.length).toBeGreaterThanOrEqual(8);
  });
});

describe('source hygiene scan: the product code is clean', () => {
  it('has no finding for any rule', () => {
    const findings = productFiles.flatMap((file) => scanText(rel(file), readFileSync(file, 'utf8'), RULES));
    // File, line and rule only. The matched text is never printed.
    expect(findings.map((f) => `${f.file}:${f.line} ${f.rule}`)).toEqual([]);
  });

  it('uses relative imports with .js suffixes in every infra source and test', () => {
    const findings = allFiles.flatMap((file) => scanImports(rel(file), readFileSync(file, 'utf8')));
    expect(findings.map((f) => `${f.file}:${f.line} ${f.rule}`)).toEqual([]);
  });

  it('reads process.env in bin/app.ts, and only there', () => {
    const app = readFileSync(join(INFRA_DIR, 'bin', 'app.ts'), 'utf8');
    expect(/\bprocess\.env\b/.test(stripComments(app))).toBe(true);
  });

  it('reads only the two seam variables, and the no-publish flag through tryGetContext', () => {
    const app = stripComments(readFileSync(join(INFRA_DIR, 'bin', 'app.ts'), 'utf8'));
    const reads = [...app.matchAll(/process\.env\.([A-Z_]+)/g)].map((m) => m[1]).sort();
    expect(reads).toEqual(['SZ_SITE_ASSET_PATH', 'SZ_SKIP_WEB_BUILD']);
    expect(app).toContain('tryGetContext');
    expect(/process\.env\s*[,)]/.test(app)).toBe(false);
  });
});

describe('source hygiene scan: each rule fires on a crafted source (DP-3)', () => {
  const crafted: [string, string][] = [
    ['NO_CONTEXT_LOOKUP', 'const vpc = ec2.Vpc.fromLookup(this, "v", {});'],
    ['NO_ENV_LITERAL', 'new Stack(app, "S", { env: { account: "1" } });'],
    ['NO_PROCESS_ENV_OUTSIDE_APP', 'const x = process.env.HOME;'],
    ['NO_HAND_WRITTEN_GRANT', 'role.addToPolicy(new iam.PolicyStatement({ actions: ["s3:*"] }));'],
    ['NO_HAND_WRITTEN_GRANT', 'fn.addToRolePolicy(statement);'],
    ['NO_CONTEXT_JSON_PARSE', 'const raw = JSON.parse(CDK_CONTEXT_' + 'JSON);'],
    ['NO_NONDETERMINISM', 'const stamp = Date.now();'],
    ['NO_NONDETERMINISM', 'const r = Math.random();'],
  ];
  it.each(crafted)('%s', (rule, source) => {
    expect(scanText('lib/x.ts', source, RULES).map((f) => f.rule)).toContain(rule);
  });

  it('does not flag a token inside a comment', () => {
    const source = '// process.env is read in bin/app.ts\n/* fromLookup is never used */\nconst a = 1;';
    expect(scanText('lib/x.ts', source, RULES)).toEqual([]);
  });

  it('exempts process.env in bin/app.ts only', () => {
    expect(scanText('bin/app.ts', 'const a = process.env.X;', RULES)).toEqual([]);
    expect(scanText('bin/other.ts', 'const a = process.env.X;', RULES)).toHaveLength(1);
  });

  it('reports a relative import without the .js suffix, and accepts one with it', () => {
    expect(scanImports('lib/x.ts', "import { a } from './a';")).toHaveLength(1);
    expect(scanImports('lib/x.ts', "import type { a } from '../lib/a.ts';")).toHaveLength(1);
    expect(scanImports('lib/x.ts', "import { a } from './a.js';")).toEqual([]);
    expect(scanImports('lib/x.ts', "import { a } from 'aws-cdk-lib';")).toEqual([]);
  });
});

// NO_TEST_SKIP (SEC-SI-20, DS-SI-07, T-SDSI-14). The `test` row of verify is one `vitest run` with no
// skip handling, so a skipped test exits 0 and reads as passed. This rule keeps every infra test
// file free of skip, skipIf, runIf, todo, fails, only and the x-prefixed forms. It covers infra/
// only; another unit's tests are that lane's rule.
//
// Every needle is joined from fragments at run time, so no tracked file holds one as a token and
// the scan cannot match its own source.
const REGISTRARS = ['it', 'test', 'describe'];
const MODIFIERS = ['sk' + 'ip', 'sk' + 'ipIf', 'run' + 'If', 'to' + 'do', 'fa' + 'ils', 'on' + 'ly'];
const PREFIXED = ['x' + 'it', 'x' + 'test', 'x' + 'describe'];
const NO_TEST_SKIP: Rule = {
  id: 'NO_TEST_SKIP',
  pattern: new RegExp(`\\b(?:${REGISTRARS.join('|')})\\s*\\.\\s*(?:${MODIFIERS.join('|')})\\b|\\b(?:${PREFIXED.join('|')})\\s*\\(`),
};

const testFiles = ['lib', 'test'].flatMap((dir) => walk(join(INFRA_DIR, dir))).filter((file) => file.endsWith('.test.ts'));

describe('NO_TEST_SKIP: no infra test is skipped, todo or focused (T-SDSI-14)', () => {
  it('scans the real test files and finds none', () => {
    const names = testFiles.map(rel);
    // Count assertions: the scan evaluated the files it should, including this one and the CSP guard.
    expect(names).toContain('test/source-hygiene.test.ts');
    expect(names).toContain('test/csp-source-guard.test.ts');
    expect(names).toContain('lib/site-asset-path.test.ts');
    expect(names.length).toBeGreaterThanOrEqual(10);
    const findings = testFiles.flatMap((file) => scanText(rel(file), readFileSync(file, 'utf8'), [NO_TEST_SKIP]));
    expect(findings.map((f) => `${f.file}:${f.line} ${f.rule}`)).toEqual([]);
  });

  const crafted: [string, string][] = [
    ['it with the skip modifier', 'it.' + 'sk' + 'ip("a", () => {});'],
    ['it with a conditional skip', 'it.' + 'sk' + 'ipIf(cond)("a", () => {});'],
    ['it with a conditional run', 'it.' + 'run' + 'If(cond)("a", () => {});'],
    ['it with todo', 'it.' + 'to' + 'do("a");'],
    ['it with fails', 'it.' + 'fa' + 'ils("a", () => {});'],
    ['describe with only', 'describe.' + 'on' + 'ly("a", () => {});'],
    ['test with skip', 'test.' + 'sk' + 'ip("a", () => {});'],
    ['whitespace around the dot', 'it . ' + 'sk' + 'ip("a", () => {});'],
    ['x-prefixed it', 'x' + 'it("a", () => {});'],
    ['x-prefixed describe', 'x' + 'describe("a", () => {});'],
  ];
  it.each(crafted)('fires on %s', (_name, source) => {
    expect(scanText('test/x.test.ts', source, [NO_TEST_SKIP]).map((f) => f.rule)).toEqual(['NO_TEST_SKIP']);
  });

  it('does not fire on a clean test, on identifiers that contain the words, or on a comment', () => {
    const clean = [
      'it("a", () => {});',
      'describe("b", () => { it.each([1])("c", () => {}); });',
      'const skipped = 1; const onlyOne = 2; const todoList = [];',
      'expect(env.SZ_' + 'SKIP' + '_WEB_BUILD).toBe("1");',
      '// it.' + 'sk' + 'ip is banned here\nconst a = 1;',
    ];
    for (const source of clean) expect(scanText('test/x.test.ts', source, [NO_TEST_SKIP])).toEqual([]);
  });
});
