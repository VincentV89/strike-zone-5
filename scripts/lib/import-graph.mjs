// import-graph (TSD-05): second line of defence behind the ESLint layer rules.
// Resolves relative import specifiers to feature directories, then fails on upward layer edges
// and on cycles between feature directories. Limit: a computed `import(expr)` is not seen.

import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { lineColumn, lineTable } from './bundle-scan.mjs';
import { layerRanks } from './config.mjs';
import { ScanAccount, configFailure, finishScan } from './scan-result.mjs';

const SOURCE = /^web\/src\/.+\.(?:ts|tsx|js|mjs|mts)$/;
const SPECIFIER_PATTERNS = [
  /\bfrom\s*(['"])([^'"\n]+)\1/g,
  /\bimport\s*(['"])([^'"\n]+)\1/g,
  /\bimport\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g,
];

/** Relative specifiers in a source text, with their line numbers. */
export function relativeSpecifiers(text) {
  const found = [];
  let table = null; // one line table per file, built at the first finding (AM-WFD-2)
  for (const re of SPECIFIER_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const spec = m[2];
      if (spec.startsWith('./') || spec.startsWith('../')) {
        table ??= lineTable(text);
        const { line } = lineColumn(table, m.index);
        found.push({ spec, line });
      }
    }
  }
  return found;
}

function featureDir(relPath) {
  const inside = relPath.startsWith('web/src/') ? relPath.slice('web/src/'.length) : null;
  if (inside === null) return { outside: true, dir: null };
  const slash = inside.indexOf('/');
  return { outside: false, dir: slash === -1 ? null : inside.slice(0, slash) };
}

function findCycles(edges) {
  const cycles = new Map();
  const state = new Map();
  const stack = [];
  const visit = (node) => {
    state.set(node, 1);
    stack.push(node);
    for (const next of edges.get(node) ?? []) {
      if (state.get(next) === 1) {
        const loop = stack.slice(stack.indexOf(next));
        cycles.set([...loop].sort().join(','), [...loop, next].join('>'));
      } else if (!state.has(next)) {
        visit(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  };
  for (const node of [...edges.keys()].sort()) if (!state.has(node)) visit(node);
  return [...cycles.values()];
}

export function importGraph(ctx) {
  const layersCfg = ctx.configs.layers;
  if (!layersCfg.ok) return configFailure(layersCfg.error);
  const ranks = layerRanks(layersCfg.value);
  const acc = new ScanAccount();
  const edges = new Map();
  for (const rel of ctx.files.filter((f) => SOURCE.test(f))) {
    let text;
    try {
      text = readFileSync(join(ctx.root, rel), 'utf8');
    } catch {
      acc.skip(rel, 'unreadable');
      continue;
    }
    acc.evaluate();
    const from = featureDir(rel).dir;
    for (const { spec, line } of relativeSpecifiers(text)) {
      const target = posix.normalize(posix.join(posix.dirname(rel), spec));
      const to = featureDir(target);
      if (to.outside) {
        acc.find(rel, `import-outside-src:${spec}`, line);
        continue;
      }
      if (from === null || from === to.dir) continue;
      if (to.dir === null) {
        acc.find(rel, `upward-edge:${from}->web/src`, line);
        continue;
      }
      if (!ranks.has(from) || !ranks.has(to.dir)) {
        acc.find(rel, `unknown-layer:${ranks.has(from) ? to.dir : from}`, line);
        continue;
      }
      if (ranks.get(to.dir) > ranks.get(from)) acc.find(rel, `upward-edge:${from}->${to.dir}`, line);
      if (!edges.has(from)) edges.set(from, new Set());
      edges.get(from).add(to.dir);
    }
  }
  for (const cycle of findCycles(edges)) acc.find('web/src', `cycle:${cycle}`);
  return finishScan(acc, {
    now: ctx.now,
    emptyDetail: '0 source files under web/src; nothing was scanned',
  });
}
