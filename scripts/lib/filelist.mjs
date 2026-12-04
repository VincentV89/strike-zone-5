// C-3: the file list every scan works from, plus path safety helpers.

import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

const WALK_EXCLUDED_DIRS = new Set(['.git', 'node_modules', 'coverage', 'reports', 'cdk.out', 'dist']);

export const toPosix = (p) => p.split(sep).join('/');

/** True when `abs` is inside `root` (or is root itself). */
export function isInside(root, abs) {
  const rel = relative(root, abs);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function gitList(root) {
  const res = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: root,
    encoding: 'utf8',
    shell: false,
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (res.error || res.status !== 0 || typeof res.stdout !== 'string') return null;
  // Confirm git's top level is this root; a parent repository must not be scanned by accident.
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: root,
    encoding: 'utf8',
    shell: false,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (top.status !== 0) return null;
  let topReal;
  let rootReal;
  try {
    topReal = realpathSync(top.stdout.trim());
    rootReal = realpathSync(root);
  } catch {
    return null;
  }
  if (topReal !== rootReal) return null;
  return res.stdout.split('\0').filter(Boolean);
}

function simpleIgnorePatterns(root) {
  try {
    return readFileSync(join(root, '.gitignore'), 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && !l.startsWith('!'))
      .map((l) => l.replace(/^\//, '').replace(/\/$/, ''));
  } catch {
    return [];
  }
}

function globToRegExp(pattern) {
  const esc = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*');
  return new RegExp(`(^|/)${esc}$`);
}

function walk(root) {
  const ignores = simpleIgnorePatterns(root).map(globToRegExp);
  const out = [];
  const visit = (dirAbs) => {
    for (const entry of readdirSync(dirAbs, { withFileTypes: true })) {
      const abs = join(dirAbs, entry.name);
      const rel = toPosix(relative(root, abs));
      if (entry.isDirectory()) {
        if (WALK_EXCLUDED_DIRS.has(entry.name)) continue;
        if (ignores.some((re) => re.test(rel))) continue;
        visit(abs);
      } else if (!ignores.some((re) => re.test(rel))) {
        out.push(rel);
      }
    }
  };
  visit(root);
  return out;
}

function reportFiles(root) {
  try {
    return readdirSync(join(root, 'reports'), { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => `reports/${e.name}`);
  } catch {
    return [];
  }
}

/**
 * Build the sorted file list. Uses git when it runs in this root, else walks the directory.
 * `reports/*` is always added. Returns `{ files, source, skipped }`.
 */
export function buildFileList(root, { useGit = true } = {}) {
  const fromGit = useGit ? gitList(root) : null;
  const source = fromGit ? 'git' : 'walk';
  const names = new Set(fromGit ?? walk(root));
  for (const r of reportFiles(root)) names.add(r);
  const files = [];
  const skipped = [];
  for (const name of [...names].sort()) {
    const abs = resolve(root, name);
    if (!isInside(root, abs)) {
      skipped.push({ path: name, reason: 'unreadable' });
      continue;
    }
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      // Listed by git but removed from disk: nothing to scan.
      continue;
    }
    if (st.isSymbolicLink()) {
      try {
        const target = realpathSync(abs);
        if (isInside(realpathSync(root), target) && statSync(target).isFile()) files.push(name);
        else skipped.push({ path: name, reason: 'symlink-unresolved' });
      } catch {
        skipped.push({ path: name, reason: 'symlink-unresolved' });
      }
    } else if (st.isFile()) {
      files.push(name);
    } else if (!st.isDirectory()) {
      // Devices, sockets and pipes cannot be read as repository content.
      skipped.push({ path: name, reason: 'unreadable' });
    }
  }
  return { files, source, skipped };
}
