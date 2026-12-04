// C-5: dependency-free static scans. Each export is one catalogue row.
// Every function takes a context: { root, files, skippedFromList, now, tick, configs }.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { filterApproved } from './config.mjs';
import { patternById } from './patterns.mjs';
import { compareVersions, isExactVersion, satisfiesRange } from './semver.mjs';
import { ScanAccount, configFailure, finishScan } from './scan-result.mjs';
import { scanFileBytes } from './stream-scan.mjs';

const read = (root, rel) => readFileSync(join(root, rel), 'utf8');

function manifestPaths(ctx) {
  return ctx.files.filter((f) => basename(f) === 'package.json');
}

function parseManifests(ctx, acc) {
  const out = [];
  for (const rel of manifestPaths(ctx)) {
    try {
      out.push({ rel, json: JSON.parse(read(ctx.root, rel)) });
      acc.evaluate();
    } catch {
      acc.skip(rel, 'unreadable');
    }
  }
  return out;
}

const DEP_SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies'];

/** node-engine (TSD-11): never not-run. A mismatch or an unreadable range is failed. */
export function nodeEngine(ctx, nodeVersion = process.version) {
  let range;
  try {
    range = JSON.parse(read(ctx.root, 'package.json'))?.engines?.node;
  } catch {
    range = undefined;
  }
  if (typeof range !== 'string') {
    return { status: 'failed', findings: 1, blocker: null, notes: ['engines.node is missing'], inputsEvaluated: 1 };
  }
  const ok = satisfiesRange(nodeVersion, range);
  if (ok === true) {
    return { status: 'passed', findings: 0, blocker: null, notes: [`node ${nodeVersion} satisfies ${range}`], inputsEvaluated: 1 };
  }
  const why = ok === null ? 'cannot evaluate' : 'does not satisfy';
  return { status: 'failed', findings: 1, blocker: null, notes: [`node ${nodeVersion} ${why} ${range}`], inputsEvaluated: 1 };
}

const REQUIRED_GITIGNORE = ['.env*', '.aws/', '*.pem', 'node_modules/', 'coverage/', 'reports/', 'cdk.out/', 'web/dist/'];

/** ignore-rules (SEC-WF-02). Exact-line matching of the committed policy. */
export function ignoreRules(ctx) {
  const acc = new ScanAccount();
  const authPattern = patternById('npm-auth-line');
  let gitignore = null;
  let npmrc = null;
  try {
    gitignore = read(ctx.root, '.gitignore');
    acc.evaluate();
  } catch {
    acc.find('.gitignore', 'missing-file');
  }
  try {
    npmrc = read(ctx.root, '.npmrc');
    acc.evaluate();
  } catch {
    acc.find('.npmrc', 'missing-file');
  }
  if (gitignore !== null) {
    const lines = new Set(gitignore.split(/\r?\n/).map((l) => l.trim()));
    for (const entry of REQUIRED_GITIGNORE) {
      if (!lines.has(entry)) acc.find('.gitignore', `missing-entry:${entry}`);
    }
  }
  if (npmrc !== null) {
    const lines = npmrc.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^[#;]/.test(l));
    if (!lines.includes('save-exact=true')) acc.find('.npmrc', 'missing-save-exact');
    lines.forEach((line, i) => {
      if (authPattern.test(line)) acc.find('.npmrc', 'npm-auth-line', i + 1);
      const m = /(?:^|:)registry\s*=\s*(\S+)/.exec(line);
      if (m && !m[1].startsWith('https://')) acc.find('.npmrc', 'registry-not-https', i + 1);
    });
  }
  return finishScan(acc, { skipList: [], now: ctx.now });
}

/** manifest-pins (SEC-WF-04): exact versions only, and no pin below a floor. */
export function manifestPins(ctx) {
  const floorsCfg = ctx.configs['version-floors'];
  if (!floorsCfg.ok) return configFailure(floorsCfg.error);
  const acc = new ScanAccount();
  for (const { rel, json } of parseManifests(ctx, acc)) {
    for (const section of DEP_SECTIONS) {
      for (const [name, spec] of Object.entries(json[section] ?? {})) {
        if (typeof spec === 'string' && spec.startsWith('workspace:')) continue;
        if (!isExactVersion(spec)) {
          acc.find(rel, `not-exact-pin:${name}`);
          continue;
        }
        const floor = floorsCfg.value[name];
        if (floor && compareVersions(spec, floor) < 0) acc.find(rel, `below-floor:${name}`);
      }
    }
  }
  return finishScan(acc, { skipList: [], now: ctx.now });
}

const FORBIDDEN_SPEC = /^(git\+|git:|github:|http:|https:|file:)/;
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall'];

/** manifest-specifiers (SEC-WF-06): no git, tarball or file sources; record install scripts. */
export function manifestSpecifiers(ctx) {
  const acc = new ScanAccount();
  for (const { rel, json } of parseManifests(ctx, acc)) {
    for (const section of [...DEP_SECTIONS, 'peerDependencies']) {
      for (const [name, spec] of Object.entries(json[section] ?? {})) {
        if (typeof spec !== 'string') continue;
        if (FORBIDDEN_SPEC.test(spec)) acc.find(rel, `forbidden-specifier:${name}`);
        const alias = /^npm:(@?[^@]+)@/.exec(spec);
        if (alias && alias[1] !== name) acc.find(rel, `npm-alias-to-other-package:${name}`);
      }
    }
    if (json.publishConfig && 'registry' in json.publishConfig) acc.find(rel, 'publishConfig-registry');
    for (const script of INSTALL_SCRIPTS) {
      if (json.scripts && script in json.scripts) acc.note(`install-script: ${rel} ${script}`);
    }
  }
  return finishScan(acc, { skipList: [], now: ctx.now });
}

const FORBIDDEN_KEYS = new Set(['account', 'profile', 'accesskeyid', 'secretaccesskey']);
const JSON_CONFIGS = ['package.json', 'web/package.json', 'infra/package.json', 'cdk.json', 'infra/cdk.json', 'tsconfig.base.json', 'web/tsconfig.json', 'infra/tsconfig.json', '.prettierrc'];
const TEXT_EXT = /\.(?:ts|tsx|js|mjs|cjs|json|html|css)$/;

function forbiddenKeyPaths(value, path = '') {
  const hits = [];
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(key.toLowerCase())) hits.push(`${path}${key}`);
      hits.push(...forbiddenKeyPaths(child, `${path}${key}.`));
    }
  }
  return hits;
}

/** config-scan (SEC-WF-09, SEC-WF-10): no build-time secrets, no account binding in config. */
export function configScan(ctx) {
  const limits = ctx.configs['scan-limits'];
  if (!limits.ok) return configFailure(limits.error);
  const max = limits.value.maxTextFileBytes;
  const acc = new ScanAccount();
  const present = (rel) => ctx.files.includes(rel);
  const viteName = /\bVITE_[A-Z0-9_]+/;
  const twelve = /(?<!\d)\d{12}(?!\d)/;
  const textFiles = ctx.files.filter((f) => {
    const base = basename(f);
    if (/^\.env/.test(base)) return true;
    if (!TEXT_EXT.test(f)) return false;
    return f.startsWith('web/') || f.startsWith('infra/') || !f.includes('/');
  });
  for (const rel of textFiles) {
    if (basename(rel) === 'package-lock.json') continue;
    let text;
    try {
      if (statSync(join(ctx.root, rel)).size > max) {
        acc.skip(rel, 'too-large');
        continue;
      }
      text = read(ctx.root, rel);
    } catch {
      acc.skip(rel, 'unreadable');
      continue;
    }
    acc.evaluate();
    if (viteName.test(text)) acc.find(rel, 'vite-variable');
    if (/^web\/vite\.config\./.test(rel) && /\benvPrefix\s*:/.test(text)) {
      const m = /envPrefix\s*:\s*(['"])(.*?)\1/.exec(text);
      if (!m || m[2] !== 'VITE_') acc.find(rel, 'env-prefix-widened');
    }
    if (JSON_CONFIGS.includes(rel) && present(rel)) {
      try {
        for (const key of forbiddenKeyPaths(JSON.parse(text))) acc.find(rel, `account-binding-key:${key}`);
      } catch {
        acc.find(rel, 'unparseable-json');
      }
      if (twelve.test(text)) acc.find(rel, 'twelve-digit-number');
    }
  }
  return finishScan(acc, { skipList: [], now: ctx.now });
}

export const BUILT_IN_EXCLUDED_PREFIXES = ['.aidlc/', 'aidlc-docs/'];
const SHIPPED_PREFIXES = ['web/', 'infra/', 'scripts/', 'config/'];
export const TERMS_FILE = 'config/forbidden-terms.json';

function termMatcher(entry) {
  const body = entry.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const source = entry.wholeWord ? `(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])` : body;
  return new RegExp(source, 'gi');
}

function exclusionCoversShipped(path) {
  if (path === TERMS_FILE) return false;
  if (SHIPPED_PREFIXES.some((p) => path.startsWith(p))) return true;
  return !path.includes('/');
}

/** forbidden-terms (SEC-WF-11): file names and all file bytes, with a narrow exclusion rule. */
export async function forbiddenTerms(ctx) {
  const termsCfg = ctx.configs['forbidden-terms'];
  const excludeCfg = ctx.configs['forbidden-terms-exclude'];
  if (!termsCfg.ok) return configFailure(termsCfg.error);
  if (!excludeCfg.ok) return configFailure(excludeCfg.error);
  const acc = new ScanAccount();
  const { valid, ignored } = filterApproved(excludeCfg.value, ['path', 'reason'], ctx.now);
  for (const i of ignored) acc.note(`exclusion-ignored: entry ${i.index} (${i.reason})`);
  const exclusions = [];
  for (const entry of valid) {
    if (exclusionCoversShipped(entry.path)) acc.find('config/forbidden-terms-exclude.json', `exclusion-covers-shipped-path:${entry.path}`);
    else exclusions.push(entry.path);
  }
  acc.note('methodology-dirs-excluded');
  const excluded = (rel) =>
    rel === TERMS_FILE ||
    BUILT_IN_EXCLUDED_PREFIXES.some((p) => rel.startsWith(p)) ||
    exclusions.some((p) => (p.endsWith('/') ? rel.startsWith(p) : rel === p));
  const nameMatchers = termsCfg.value.map((t) => termMatcher(t));
  const byteMatchers = termsCfg.value.map((t, i) => ({ id: `forbidden-term-${i}`, re: termMatcher(t) }));
  for (const s of ctx.skippedFromList) if (!excluded(s.path)) acc.skip(s.path, s.reason);
  for (const rel of ctx.files) {
    if (excluded(rel)) continue;
    ctx.tick?.();
    nameMatchers.forEach((re, i) => {
      re.lastIndex = 0;
      if (re.test(rel)) acc.find(rel, `forbidden-term-in-name-${i}`);
    });
    try {
      const hits = await scanFileBytes(join(ctx.root, rel), byteMatchers, { onTick: ctx.tick });
      acc.evaluate();
      for (const h of hits) acc.find(rel, h.id, h.line);
    } catch (err) {
      if (err && err.code === 'DEADLINE') throw err;
      acc.skip(rel, 'unreadable');
    }
  }
  return finishScan(acc, { skipList: ctx.skipList ?? [], now: ctx.now });
}

function hasProductSource(dirAbs) {
  for (const entry of readdirSync(dirAbs, { withFileTypes: true })) {
    const abs = join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      if (hasProductSource(abs)) return true;
    } else if (/\.tsx?$/.test(entry.name) && !/\.(?:test|d)\.tsx?$/.test(entry.name)) {
      return true;
    }
  }
  return false;
}

/** scope-consistency (TSD-08): the scope file, the layer table and the disk must agree. */
export function scopeConsistency(ctx) {
  const scopeCfg = ctx.configs['coverage-scope'];
  const layersCfg = ctx.configs.layers;
  if (!scopeCfg.ok) return configFailure(scopeCfg.error);
  if (!layersCfg.ok) return configFailure(layersCfg.error);
  const acc = new ScanAccount();
  const srcAbs = join(ctx.root, 'web', 'src');
  const entries = scopeCfg.value.entries;
  const layerDirs = new Set(layersCfg.value.layers.flatMap((l) => l.dirs));
  if (!existsSync(srcAbs)) {
    acc.find('web/src', 'missing-directory');
    return finishScan(acc, { now: ctx.now });
  }
  const onDisk = readdirSync(srcAbs, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  const listed = new Set(entries.map((e) => e.dir));
  for (const dir of onDisk) if (!listed.has(dir)) acc.find(`web/src/${dir}`, 'unclassified-directory');
  for (const entry of entries) {
    acc.evaluate();
    const abs = join(srcAbs, entry.dir);
    const exists = existsSync(abs) && statSync(abs).isDirectory();
    if (!exists) acc.find(`web/src/${entry.dir}`, `${entry.status}-directory-missing`);
    else if (entry.status === 'active' && !hasProductSource(abs)) acc.find(`web/src/${entry.dir}`, 'active-without-source');
    if (!layerDirs.has(entry.dir)) acc.find(`web/src/${entry.dir}`, 'no-layer-row');
  }
  for (const dir of layerDirs) if (!listed.has(dir)) acc.find(`web/src/${dir}`, 'no-scope-row');
  return finishScan(acc, { now: ctx.now });
}

