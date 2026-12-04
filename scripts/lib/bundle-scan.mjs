// C-6: bundle scan (SEC-WF-08, req-privacy). Looks only at fetchable contexts, so inert URL
// strings inside libraries (comments, XML namespaces, unrelated literals) are not findings.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { filterApproved } from './config.mjs';
import { compilePatterns } from './patterns.mjs';
import { ScanAccount, configFailure, finishScan } from './scan-result.mjs';
import { scanFileBytes } from './stream-scan.mjs';
import { toPosix } from './filelist.mjs';

const ABSOLUTE = /^(?:https?:|wss?:|\/\/)/i;
const URL_ATTRIBUTES = new Set(['src', 'href', 'xlink:href', 'action', 'data', 'poster', 'formaction']);

const HTML_EXT = new Set(['.html', '.htm', '.svg']);
const CSS_EXT = new Set(['.css']);
const SCRIPT_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx']);
const DATA_EXT = new Set(['.json', '.webmanifest', '.txt', '.xml', '.map']);
const MEDIA_EXT = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.otf',
  '.mp3', '.ogg', '.wav', '.wasm', '.glb', '.bin',
]);

export const isAbsoluteRequestUrl = (value) => ABSOLUTE.test(String(value).trim());

/** Cut the query string and fragment: a URL can carry a token. */
export function stripUrl(url) {
  return String(url).trim().replace(/[?#].*$/s, '');
}

function lineColumn(text, index) {
  const before = text.slice(0, index);
  const line = before.split('\n').length;
  return { line, column: index - before.lastIndexOf('\n') };
}

function scanCss(text, base = 0) {
  const out = [];
  const urlRe = /url\(\s*(?:'([^']*)'|"([^"]*)"|([^)'"\s][^)]*))\s*\)/gi;
  let m;
  while ((m = urlRe.exec(text)) !== null) {
    const url = m[1] ?? m[2] ?? m[3] ?? '';
    if (isAbsoluteRequestUrl(url)) out.push({ index: base + m.index, context: 'css-url', url: stripUrl(url) });
  }
  const importRe = /@import\s+(?:url\(\s*)?(?:'([^']*)'|"([^"]*)")/gi;
  while ((m = importRe.exec(text)) !== null) {
    const url = m[1] ?? m[2] ?? '';
    if (isAbsoluteRequestUrl(url)) out.push({ index: base + m.index, context: 'css-import', url: stripUrl(url) });
  }
  return out;
}

/** Read the string literal that starts at `pos` (quote character). Template: up to `${`. */
function literalAt(text, pos) {
  const quote = text[pos];
  if (quote !== '"' && quote !== "'" && quote !== '`') return null;
  let value = '';
  for (let i = pos + 1; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\') {
      value += text[i + 1] ?? '';
      i += 1;
    } else if (ch === quote || (quote === '`' && ch === '$' && text[i + 1] === '{')) {
      return value;
    } else if (ch === '\n' && quote !== '`') {
      return null;
    } else {
      value += ch;
    }
  }
  return null;
}

const CALL_SITES = [
  { re: /\b(fetch|importScripts|sendBeacon)\s*\(\s*(?=['"`])/g, label: (m) => m[1] },
  { re: /\bnew\s+(URL|WebSocket|EventSource)\s*\(\s*(?=['"`])/g, label: (m) => `new ${m[1]}` },
  { re: /\bimport\s*\(\s*(?=['"`])/g, label: () => 'import()' },
  { re: /\.open\s*\(\s*(['"`])[^'"`\n]{0,16}\1\s*,\s*(?=['"`])/g, label: () => 'XMLHttpRequest.open' },
];

function scanScript(text, base = 0) {
  const out = [];
  for (const { re, label } of CALL_SITES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const value = literalAt(text, m.index + m[0].length);
      if (value !== null && isAbsoluteRequestUrl(value)) {
        out.push({ index: base + m.index, context: `call:${label(m)}`, url: stripUrl(value) });
      }
    }
  }
  return out;
}

function skipSpaces(text, p) {
  let i = p;
  while (i < text.length && /[\s/]/.test(text[i])) i += 1;
  return i;
}

/** Tolerant tag scanner (not a regular expression over the whole file). */
function scanHtml(text) {
  const out = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt === -1) break;
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    const head = /^<([A-Za-z][A-Za-z0-9:-]*)/.exec(text.slice(lt, lt + 80));
    if (!head) {
      i = lt + 1;
      continue;
    }
    const tag = head[1].toLowerCase();
    let p = lt + head[0].length;
    const attrs = new Map();
    for (;;) {
      p = skipSpaces(text, p);
      if (p >= n) break;
      if (text[p] === '>') {
        p += 1;
        break;
      }
      const nameStart = p;
      const nm = /^[^\s=>/]+/.exec(text.slice(p, p + 200));
      if (!nm) {
        p += 1;
        continue;
      }
      const name = nm[0].toLowerCase();
      p += nm[0].length;
      let q = p;
      while (q < n && /\s/.test(text[q])) q += 1;
      let value = '';
      if (text[q] === '=') {
        q += 1;
        while (q < n && /\s/.test(text[q])) q += 1;
        if (text[q] === '"' || text[q] === "'") {
          const close = text.indexOf(text[q], q + 1);
          const stop = close === -1 ? n : close;
          value = text.slice(q + 1, stop);
          p = stop + 1;
        } else {
          const um = /^[^\s>]+/.exec(text.slice(q, q + 2000));
          value = um ? um[0] : '';
          p = q + value.length;
        }
      }
      attrs.set(name, value);
      if (/^on/.test(name)) out.push({ index: nameStart, context: 'event-handler-attr', url: name });
      else if (URL_ATTRIBUTES.has(name) && isAbsoluteRequestUrl(value)) {
        out.push({ index: nameStart, context: `attr:${name}`, url: stripUrl(value) });
      } else if (name === 'srcset') {
        for (const candidate of value.split(',')) {
          const url = candidate.trim().split(/\s+/)[0] ?? '';
          if (isAbsoluteRequestUrl(url)) out.push({ index: nameStart, context: 'attr:srcset', url: stripUrl(url) });
        }
      }
    }
    if (tag === 'meta' && /refresh/i.test(attrs.get('http-equiv') ?? '')) {
      const m = /url\s*=\s*['"]?([^'";]+)/i.exec(attrs.get('content') ?? '');
      if (m && isAbsoluteRequestUrl(m[1])) out.push({ index: lt, context: 'meta-refresh', url: stripUrl(m[1]) });
    }
    i = p;
    if (tag === 'script' || tag === 'style') {
      const closeRe = new RegExp(`</${tag}`, 'i');
      const rest = text.slice(p);
      const c = closeRe.exec(rest);
      const content = c ? rest.slice(0, c.index) : rest;
      if (tag === 'style') out.push(...scanCss(content, p));
      else if (!attrs.has('src')) out.push(...scanScript(content, p));
      i = c ? p + c.index : n;
    }
  }
  return out;
}

/** Scan one file's text. `ext` picks the sub-scanner. Unknown extensions get the script scan. */
export function scanBundleText(text, ext) {
  const e = ext.toLowerCase();
  let raw;
  if (HTML_EXT.has(e)) raw = scanHtml(text);
  else if (CSS_EXT.has(e)) raw = scanCss(text);
  else if (DATA_EXT.has(e) || MEDIA_EXT.has(e)) raw = [];
  else raw = scanScript(text);
  return raw.map((f) => ({ ...f, ...lineColumn(text, f.index) }));
}

export const usesSubScanner = (ext) => {
  const e = ext.toLowerCase();
  return !DATA_EXT.has(e) && !MEDIA_EXT.has(e);
};

function globToRegExp(glob) {
  const body = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*');
  return new RegExp(`^${body}$`);
}

export function allowlisted(entries, relPaths, finding) {
  return entries.some(
    (e) =>
      e.context === finding.context &&
      stripUrl(e.url) === finding.url &&
      relPaths.some((p) => globToRegExp(e.file).test(p)),
  );
}

function walkFiles(dirAbs) {
  const out = [];
  for (const entry of readdirSync(dirAbs, { withFileTypes: true })) {
    const abs = join(dirAbs, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(abs));
    else if (entry.isFile()) out.push(abs);
  }
  return out;
}

function loadScanConfigs(ctx) {
  const limits = ctx.configs['scan-limits'];
  const allow = ctx.configs['url-allowlist'];
  if (!limits.ok) return { error: limits.error };
  if (!allow.ok) return { error: allow.error };
  const { valid, ignored } = filterApproved(allow.value, ['file', 'context', 'url', 'reason'], ctx.now);
  return { limits: limits.value, allow: valid, ignored };
}

async function scanOne(ctx, acc, cfg, abs, repoRel, baseRel, { secretPass }) {
  const ext = extname(abs);
  if (usesSubScanner(ext)) {
    if (statSync(abs).size > cfg.limits.maxTextFileBytes) {
      acc.skip(repoRel, 'too-large');
    } else {
      const findings = scanBundleText(readFileSync(abs, 'utf8'), ext);
      acc.evaluate();
      for (const f of findings) {
        if (allowlisted(cfg.allow, [repoRel, baseRel], f)) continue;
        acc.find(repoRel, `${f.context}:${f.url}`, f.line);
      }
    }
  }
  if (secretPass) {
    const hits = await scanFileBytes(abs, compilePatterns(), { onTick: ctx.tick });
    for (const h of hits) acc.find(repoRel, h.id, h.line);
  }
}

/** bundle-scan-source: web/index.html and web/src html, css, ts, tsx files. */
export async function bundleScanSource(ctx) {
  const cfg = loadScanConfigs(ctx);
  if (cfg.error) return configFailure(cfg.error);
  const acc = new ScanAccount();
  const targets = ctx.files.filter((f) => f === 'web/index.html' || /^web\/src\/.+\.(?:html|css|ts|tsx)$/.test(f));
  for (const rel of targets) {
    ctx.tick?.();
    try {
      await scanOne(ctx, acc, cfg, join(ctx.root, rel), rel, rel, { secretPass: false });
    } catch (err) {
      if (err && err.code === 'DEADLINE') throw err;
      acc.skip(rel, 'unreadable');
    }
  }
  for (const i of cfg.ignored) acc.note(`allowlist-entry-ignored: entry ${i.index} (${i.reason})`);
  return finishScan(acc, { skipList: ctx.skipList ?? [], now: ctx.now });
}

/** bundle-scan-dist: every file under web/dist, plus the streamed secret pass. */
export async function bundleScanDist(ctx) {
  const cfg = loadScanConfigs(ctx);
  if (cfg.error) return configFailure(cfg.error);
  const distAbs = join(ctx.root, 'web', 'dist');
  const acc = new ScanAccount();
  const notEvaluated = () => finishScan(acc, { now: ctx.now, emptyDetail: 'web/dist is missing or empty' });
  if (!existsSync(distAbs)) return notEvaluated();
  const files = walkFiles(distAbs);
  if (files.length === 0) return notEvaluated();
  if (!files.some((f) => toPosix(relative(distAbs, f)) === 'index.html')) {
    acc.find('web/dist', 'missing-index-html');
  }
  let maps = 0;
  for (const abs of files) {
    ctx.tick?.();
    const inDist = toPosix(relative(distAbs, abs));
    const repoRel = `web/dist/${inDist}`;
    if (extname(abs).toLowerCase() === '.map') maps += 1;
    try {
      await scanOne(ctx, acc, cfg, abs, repoRel, inDist, { secretPass: true });
    } catch (err) {
      if (err && err.code === 'DEADLINE') throw err;
      acc.skip(repoRel, 'unreadable');
    }
  }
  if (maps > 0) acc.note(`source-maps-present: ${maps}`);
  for (const i of cfg.ignored) acc.note(`allowlist-entry-ignored: entry ${i.index} (${i.reason})`);
  return finishScan(acc, { skipList: ctx.skipList ?? [], now: ctx.now });
}
