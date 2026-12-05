// IS-SI-9: the automated guard for the CSP obligations CSP-C1 to CSP-C8 of the contract record in
// the shared-infrastructure artifact (CSP-C9 is a manual review item). It scans web/index.html and
// the non-test first-party sources under web/src read-only, inside `npm test` in every Bolt.
//
// Limits, stated so a pass is not over-read: the scan is textual, with no AST. Dynamic URL
// construction and minified dependencies are not seen. A pass does not prove the CSP holds;
// MS-SITE-CSP, a browser run against the deployed site, is the real test and is not run.
//
// A guard that evaluates no file FAILS (SEC-SI-20, DS-SI-07). It is never skipped: a skipped test
// exits 0, and the `test` row of verify has no skip handling, so a skip would read as passed.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanCspSource, stripCodeComments, type CspRuleId } from './csp-rules.js';
import { REPO_ROOT } from './support.js';

const WEB_DIR = join(REPO_ROOT, 'web');
const SCANNED_SUFFIXES = ['.ts', '.tsx', '.js', '.mjs', '.jsx', '.css', '.html', '.htm'];

function isTest(name: string): boolean {
  return /\.test\.(ts|tsx|js|mjs|jsx)$/.test(name) || name.endsWith('.d.ts');
}

function collect(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== 'node_modules' && name !== 'dist') out.push(...collect(full));
    } else if (SCANNED_SUFFIXES.some((s) => name.toLowerCase().endsWith(s)) && !isTest(name)) {
      out.push(full);
    }
  }
  return out;
}

const indexHtml = join(WEB_DIR, 'index.html');
const files = [...(existsSync(indexHtml) ? [indexHtml] : []), ...collect(join(WEB_DIR, 'src'))];
const rel = (file: string) => relative(REPO_ROOT, file).split('\\').join('/');

describe('CSP source guard over the real web sources', () => {
  it('has no finding in web/index.html and web/src', () => {
    expect(files.length).toBeGreaterThan(0);
    const findings = files.flatMap((file) => scanCspSource(rel(file), readFileSync(file, 'utf8')));
    // File, line and rule id only. The matched text is never printed.
    expect(findings.map((f) => `${f.file}:${f.line} ${f.rule}`)).toEqual([]);
  });

  it('evaluated at least web/index.html', () => {
    expect(files.map(rel)).toContain('web/index.html');
  });
});

function ruleIds(file: string, text: string): CspRuleId[] {
  return scanCspSource(file, text).map((f) => f.rule);
}

describe('CSP source guard: each rule fires on a crafted source (DP-3)', () => {
  // Fragments are joined at run time so no tracked file holds a forbidden construct as one token.
  const blob = ['bl', 'ob:'].join('');
  const data = ['da', 'ta:'].join('');
  const crafted: [CspRuleId, string, string][] = [
    ['CSP-C1', 'a.html', '<script>var x = 1;</script>'],
    ['CSP-C1', 'a.html', '<button onclick="go()">x</button>'],
    ['CSP-C1', 'a.ts', 'const v = ev' + 'al("1");'],
    ['CSP-C1', 'a.ts', 'const f = new Fun' + 'ction("return 1");'],
    ['CSP-C1', 'a.ts', 'setTimeout("run()", 10);'],
    ['CSP-C2', 'a.ts', 'const m = await WebAssembly.instantiate(bytes);'],
    ['CSP-C2', 'a.ts', 'import wasm from "./decoder.wasm";'],
    ['CSP-C3', 'a.ts', `const w = new Worker(\`${blob}https-like\`);`],
    ['CSP-C3', 'a.ts', 'const w = new Worker(URL.createObjectURL(blobValue));'],
    ['CSP-C3', 'a.ts', `await ctx.audioWorklet.addModule("${data}text/javascript,1");`],
    ['CSP-C4', 'a.css', `@font-face { src: url(${data}font/woff2;base64,AAAA); }`],
    ['CSP-C4', 'a.ts', `const clip = "${data}audio/ogg;base64,AAAA";`],
    ['CSP-C5', 'a.ts', `const r = await fetch("${data}image/png;base64,AAAA");`],
    ['CSP-C5', 'a.ts', 'const r = await fetch(URL.createObjectURL(b));'],
    ['CSP-C5', 'a.ts', 'const r = await fetch(canvas.toDataURL());'],
    ['CSP-C5', 'a.ts', `const s = new WebSocket("${blob}x");`],
    ['CSP-C5', 'a.ts', 'const loader = new ImageBitmapLoader();\nconst u = URL.createObjectURL(b);'],
    ['CSP-C6', 'a.ts', 'const r = await fetch("https://cdn.example.test/a.json");'],
    ['CSP-C6', 'a.ts', 'const s = new WebSocket("//host.example.test/ws");'],
    ['CSP-C6', 'a.html', '<script src="https://cdn.example.test/a.js"></script>'],
    ['CSP-C6', 'a.css', '@import url("https://fonts.example.test/x.css");'],
    ['CSP-C7', 'a.html', '<form action="/save" method="post"></form>'],
    ['CSP-C7', 'a.tsx', 'const f = <form action="/x"></form>;'],
    ['CSP-C8', 'a.ts', 'navigator.serviceWorker.register("/sw.js");'],
    ['CSP-C8', 'a.html', '<link rel="manifest" href="/m.json">'],
  ];
  it.each(crafted)('%s on %s', (rule, file, source) => {
    expect(ruleIds(file, source)).toContain(rule);
  });

  it('allows what the CSP allows', () => {
    const allowed: [string, string][] = [
      ['a.html', '<script type="module" src="/src/main.ts"></script>'],
      ['a.html', '<style>body { margin: 0 }</style>'],
      ['a.ts', 'const img = new Image(); img.src = canvas.toDataURL();'],
      ['a.ts', 'const bitmap = await createImageBitmap(blobValue);'],
      ['a.ts', 'const r = await fetch("/assets/level.json");'],
      ['a.ts', 'const w = new Worker(new URL("./worker.js", import.meta.url));'],
      ['a.tsx', 'const b = <button onClick={() => go()}>x</button>;'],
      ['a.css', 'body { font-family: system-ui, sans-serif; }'],
      ['a.ts', 'const loader = new TextureLoader();'],
    ];
    for (const [file, source] of allowed) expect(ruleIds(file, source)).toEqual([]);
  });

  it('does not flag a forbidden token inside a comment', () => {
    expect(ruleIds('a.ts', '// never use ev' + 'al(x) here\n/* new WebSocket("https://x.test") */\nconst a = 1;')).toEqual([]);
  });

  it('keeps a slash-star inside a string from hiding the code after it', () => {
    const source = 'const glob = "/*";\nconst r = ev' + 'al("1");\n/* real comment */';
    expect(ruleIds('a.ts', source)).toContain('CSP-C1');
    expect(stripCodeComments(source)).toContain('glob');
  });

  it('never prints the matched text, only file, line and rule', () => {
    const [finding] = scanCspSource('a.ts', 'const secret = fetch("https://cdn.example.test/token-123");');
    expect(finding).toEqual({ file: 'a.ts', line: 1, rule: 'CSP-C6' });
    expect(JSON.stringify(finding)).not.toContain('token-123');
  });
});
