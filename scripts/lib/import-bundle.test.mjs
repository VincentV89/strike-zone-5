import { afterEach, describe, expect, it } from 'vitest';
import { bundleScanDist, bundleScanSource, isAbsoluteRequestUrl, scanBundleText, stripUrl } from './bundle-scan.mjs';
import { importGraph, relativeSpecifiers } from './import-graph.mjs';
import { cleanupRepos, fake, makeRepo, scanContext } from './test-support.mjs';

afterEach(cleanupRepos);

const names = (r) => r.notes.filter((n) => n.startsWith('finding:')).join('\n');
const ctxFor = (files, configs) => {
  const root = makeRepo(files);
  return scanContext(root, Object.keys(files).sort(), configs);
};

describe('import-graph (TSD-05)', () => {
  it('finds relative specifiers in every import form', () => {
    const text = [
      "import a from './a';",
      "import { b } from '../b';",
      "export * from './c';",
      "import './side';",
      "const d = await import('./d');",
      "import e from 'three';",
    ].join('\n');
    expect(relativeSpecifiers(text).map((s) => s.spec).sort()).toEqual(['../b', './a', './c', './d', './side']);
  });

  it('fails an upward edge, including the relative form ../../high/x', () => {
    const r = importGraph(
      ctxFor({ 'web/src/low/deep/a.ts': "import { x } from '../../high/x';", 'web/src/high/x.ts': 'export const x = 1;' }),
    );
    expect(names(r)).toContain('upward-edge:low->high');
  });

  it('allows a downward edge and a same-directory edge', () => {
    const r = importGraph(
      ctxFor({ 'web/src/high/a.ts': "import { x } from '../low/x';\nimport './b';", 'web/src/high/b.ts': '', 'web/src/low/x.ts': 'export const x = 1;' }),
    );
    expect(r.status).toBe('passed');
  });

  it('detects a cycle between two directories in the same layer', () => {
    const layers = { layers: [{ id: 'L0', dirs: ['p', 'q'] }] };
    const r = importGraph(
      ctxFor({ 'web/src/p/a.ts': "import '../q/b';", 'web/src/q/b.ts': "import '../p/a';" }, { layers }),
    );
    expect(names(r)).toContain('cycle:');
  });

  it('flags an import that leaves web/src and an unknown layer', () => {
    const out = importGraph(ctxFor({ 'web/src/low/a.ts': "import '../../../scripts/x';" }));
    expect(names(out)).toContain('import-outside-src');
    const unk = importGraph(ctxFor({ 'web/src/mystery/a.ts': "import '../low/x';", 'web/src/low/x.ts': '' }));
    expect(names(unk)).toContain('unknown-layer:mystery');
  });

  it('does not constrain the entry file web/src/main.ts, and is not-run for 0 sources', () => {
    expect(importGraph(ctxFor({ 'web/src/main.ts': "import '../src/high/a';", 'web/src/high/a.ts': '' })).status).toBe('passed');
    expect(importGraph(ctxFor({ 'a.txt': 'x' })).status).toBe('not-run');
  });
});

const finds = (text, ext) => scanBundleText(text, ext).map((f) => `${f.context}|${f.url}`);

describe('bundle scanner (VT-6)', () => {
  it('flags absolute URLs in HTML attributes, srcset and meta refresh', () => {
    const html = [
      '<!doctype html><html><head>',
      '<script src="https://cdn.example.test/lib.js?token=abc#frag"></script>',
      '<link rel="stylesheet" href="//fonts.example.test/x.css">',
      '<meta http-equiv="refresh" content="0; url=https://example.test/next">',
      '</head><body>',
      '<img srcset="/a.png 1x, https://img.example.test/b.png 2x" src="/a.png">',
      '<form action="http://example.test/post"></form>',
      '</body></html>',
    ].join('\n');
    const out = finds(html, '.html');
    expect(out).toContain('attr:src|https://cdn.example.test/lib.js');
    expect(out).toContain('attr:href|//fonts.example.test/x.css');
    expect(out).toContain('meta-refresh|https://example.test/next');
    expect(out).toContain('attr:srcset|https://img.example.test/b.png');
    expect(out).toContain('attr:action|http://example.test/post');
  });

  it('flags any on* attribute and ignores relative and data URLs', () => {
    expect(finds('<button onclick="go()">x</button>', '.html')).toEqual(['event-handler-attr|onclick']);
    expect(finds('<img src="data:image/png;base64,AAAA"><a href="#top">t</a><script src="/src/main.ts"></script>', '.html')).toEqual([]);
  });

  it('reads unquoted attributes and skips comments', () => {
    expect(finds('<img src=https://x.example.test/a.png>', '.html')).toHaveLength(1);
    expect(finds('<!-- <img src="https://x.example.test/a.png"> -->', '.html')).toHaveLength(0);
  });

  it('scans inline style and script content', () => {
    const html = '<style>body{background:url(https://a.example.test/b.png)}</style><script>fetch("https://api.example.test/x")</script>';
    const out = finds(html, '.html');
    expect(out).toContain('css-url|https://a.example.test/b.png');
    expect(out).toContain('call:fetch|https://api.example.test/x');
  });

  it('flags CSS url() and @import but not data URLs', () => {
    const css = '@import "https://f.example.test/a.css";\na{background:url( "http://x.example.test/i.png" )}\nb{background:url(data:image/png;base64,AA)}';
    expect(finds(css, '.css').sort()).toEqual(['css-import|https://f.example.test/a.css', 'css-url|http://x.example.test/i.png']);
  });

  it('flags each script call site with a literal first argument', () => {
    const js = [
      'fetch("https://a.example.test/1");',
      'new URL("https://b.example.test/2");',
      'import("https://c.example.test/3");',
      'x.open("GET", "https://d.example.test/4");',
      'new WebSocket("wss://e.example.test/5");',
      'new EventSource("https://f.example.test/6");',
      'navigator.sendBeacon("https://g.example.test/7", d);',
      'importScripts("https://h.example.test/8");',
      'fetch(`https://i.example.test/${id}`);',
    ].join('\n');
    expect(finds(js, '.js')).toHaveLength(9);
  });

  it('does not flag inert URL text: comments, namespaces, unrelated literals, non-literal arguments', () => {
    const js = [
      '// see https://example.test/docs',
      'const ns = "http://www.w3.org/2000/svg";',
      'const doc = "https://example.test/not-fetched";',
      'fetch(url);',
      'fetch("/relative/path");',
      'new URL("./x", import.meta.url);',
    ].join('\n');
    expect(finds(js, '.js')).toEqual([]);
  });

  it('strips the query and fragment from reported URLs and gives line and column', () => {
    expect(stripUrl('https://a.example.test/x?t=secret#f')).toBe('https://a.example.test/x');
    const [f] = scanBundleText('\n  fetch("https://a.example.test/x?t=1")', '.js');
    expect(f.line).toBe(2);
    expect(f.column).toBe(3);
  });

  it('gives unknown extensions the script scan and skips data and media', () => {
    expect(finds('fetch("https://a.example.test/x")', '.weird')).toHaveLength(1);
    expect(finds('fetch("https://a.example.test/x")', '.json')).toHaveLength(0);
    expect(finds('fetch("https://a.example.test/x")', '.png')).toHaveLength(0);
    expect(isAbsoluteRequestUrl(' HTTPS://X')).toBe(true);
  });
});

describe('bundle-scan rows (VT-6)', () => {
  it('source: scans index.html and web/src, and is not-run for 0 files', async () => {
    const ok = await bundleScanSource(ctxFor({ 'web/index.html': '<script type="module" src="/src/main.ts"></script>', 'web/src/main.ts': 'export {};' }));
    expect(ok.status).toBe('passed');
    const none = await bundleScanSource(ctxFor({ 'a.txt': 'x' }));
    expect(none.status).toBe('not-run');
  });

  it('source: a finding fails the row', async () => {
    const r = await bundleScanSource(ctxFor({ 'web/src/a.ts': 'fetch("https://a.example.test/x")' }));
    expect(r.status).toBe('failed');
    expect(names(r)).toContain('web/src/a.ts:1 call:fetch:https://a.example.test/x');
  });

  const entry = { file: 'assets/index-*.js', context: 'call:new URL', url: 'https://inert.example.test/doc', reason: 'inert string', approvedBy: 'Reviewer', addedOn: '2026-01-01' };
  const distFiles = (extra = {}) => ({ 'web/dist/index.html': '<html></html>', 'web/dist/assets/index-AB12.js': 'new URL("https://inert.example.test/doc")', ...extra });

  it('dist: a one-segment glob allowlist entry with approvedBy is honoured', async () => {
    const ok = await bundleScanDist({ ...ctxFor(distFiles(), { 'url-allowlist': [entry] }) });
    expect(ok.status).toBe('passed');
    const noApprover = await bundleScanDist(ctxFor(distFiles(), { 'url-allowlist': [{ ...entry, approvedBy: '' }] }));
    expect(noApprover.status).toBe('failed');
    const wrongSegment = await bundleScanDist(ctxFor(distFiles(), { 'url-allowlist': [{ ...entry, file: 'index-*.js' }] }));
    expect(wrongSegment.status).toBe('failed');
  });

  it('dist: a missing or malformed allowlist file fails closed', async () => {
    const ctx = ctxFor(distFiles());
    ctx.configs['url-allowlist'] = { ok: false, error: 'bad' };
    expect((await bundleScanDist(ctx)).status).toBe('failed');
  });

  it('dist: a file over the size limit is a finding, not a pass', async () => {
    const ctx = ctxFor(distFiles());
    ctx.configs['scan-limits'].value.maxTextFileBytes = 20;
    const r = await bundleScanDist(ctx);
    expect(r.status).toBe('failed');
    expect(names(r)).toContain('skipped:too-large');
  });

  it('dist: no index.html is failed, an empty or missing directory is not-run', async () => {
    const noIndex = await bundleScanDist(ctxFor({ 'web/dist/assets/a.js': 'export {};' }));
    expect(names(noIndex)).toContain('missing-index-html');
    expect((await bundleScanDist(ctxFor({ 'a.txt': 'x' }))).status).toBe('not-run');
  });

  it('dist: runs the secret patterns over every file, including media, and notes source maps', async () => {
    const r = await bundleScanDist(ctxFor(distFiles({ 'web/dist/assets/a.png': Buffer.from(`\0${fake.awsKeyId()}`), 'web/dist/assets/a.js.map': '{}' }), {}));
    expect(r.status).toBe('failed');
    expect(r.notes.join('\n')).toContain('source-maps-present: 1');
  });

  it('dist: scans a large main chunk for a literal fetch', async () => {
    const big = `${'a'.repeat(3 * 1024 * 1024)};fetch("https://late.example.test/x")`;
    const r = await bundleScanDist(ctxFor(distFiles({ 'web/dist/assets/index-ZZ99.js': big }), {}));
    expect(names(r)).toContain('call:fetch:https://late.example.test/x');
  });
});
