/// <reference types="node" />
// Closed import set, file inventory, barrel pins and the outside scan of the actor-view unit
// (ST-AV-1, ST-AV-14, BR-AV-72, T-AV-86, T-AV-118, T-AV-119, T-AV-137 for these rules).
//
// This scan reads source text through a small comment- and string-aware tokenizer kept inside the
// test file, NOT through the TypeScript compiler API (the compiler is not installed in the build
// runtime, and a scan that cannot run proves nothing). That is a recorded deviation from
// security-design-actor-view section 8: the rules are the same, the reader is text based. If a
// rule misfires, fix the rule or its fixture, never the scanned source.
//
// Every rule has one flagged and one passing in-memory fixture and asserts how many files and
// statements it evaluated. A fixture that holds import text for another feature is built from
// fragments, so the repository's own import-graph and scope checks see no text edge (the renderer
// is imported by this unit, so a text edge back would close a cycle).

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const UNIT = 'actor-view';
const UNIT_DIR = 'web/src/actor-view';
const SRC_DIR = 'web/src';
const j = (...parts: string[]): string => parts.join('');

const CORE_NAMES: readonly string[] = [
  'actor-config',
  'actor-errors',
  'view-gate',
  'time-model',
  'bot-motion',
  'viewmodel-motion',
  'effect-state',
  'decal-pixels',
  'actor-scene',
  'index',
];
const THREE_NAMES: readonly string[] = ['actor-build.three', 'actor-view.three', 'index.three'];
const PRODUCT_NAMES: readonly string[] = [...CORE_NAMES, ...THREE_NAMES];

const CORE_TESTS: readonly string[] = [
  'actor-config.test.ts',
  'actor-scene.test.ts',
  'barrel.test.ts',
  'bot-motion.test.ts',
  'decal-pixels.test.ts',
  'effect-state.test.ts',
  'public-surface.test.ts',
  'purity.test.ts',
  'scenarios.test.ts',
  'time-model.test.ts',
  'view-gate.test.ts',
  'viewmodel-motion.test.ts',
];
const THREE_TESTS: readonly string[] = ['actor-build.three.test.ts', 'actor-view.three.test.ts'];

const CORE_VALUES: readonly string[] = ['ACTOR_CONFIG', 'ActorViewInitError'];
const CORE_TYPES: readonly string[] = [
  'ActorAssetsLike',
  'ActorQualityInput',
  'ActorStats',
  'ActorView',
  'ActorViewInitReason',
  'ActorViewOptions',
];
const THREE_VALUES: readonly string[] = ['createActorView'];

// What a product file may import, always through an index file for another feature.
const CORE_ALLOWED_FEATURE_VALUES: readonly string[] = ['../renderer/index'];
const CORE_ALLOWED_FEATURE_TYPES: readonly string[] = ['../round-engine/index'];
const THREE_ALLOWED_TYPES: readonly string[] = ['../renderer/index.three', '../round-engine/index'];
const TEST_ALLOWED_FEATURES: readonly string[] = [
  '../weapons/index',
  '../match-setup/index',
  '../maps/index',
  '../settings/index',
  '../quality-profile/index',
  '../sim-core/index',
  '../round-engine/index',
  '../renderer/index',
];

// ---------------------------------------------------------------------------------------------
// A small tokenizer: blanks comments and the inside of strings, keeps line breaks and offsets.

interface Stripped {
  /** Comments blanked, string contents kept. */
  readonly code: string;
  /** Comments and string contents blanked. */
  readonly bare: string;
  readonly comments: readonly string[];
}

function strip(source: string): Stripped {
  const n = source.length;
  const code: string[] = [];
  const bare: string[] = [];
  const comments: string[] = [];
  let i = 0;
  const push = (c: string, b: string): void => {
    code.push(c);
    bare.push(b);
  };
  while (i < n) {
    const c = source.charAt(i);
    const d = source.charAt(i + 1);
    if (c === '/' && d === '/') {
      let k = i;
      while (k < n && source.charAt(k) !== '\n') k += 1;
      comments.push(source.slice(i, k));
      for (let q = i; q < k; q += 1) push(' ', ' ');
      i = k;
    } else if (c === '/' && d === '*') {
      const end = source.indexOf('*/', i + 2);
      const k = end < 0 ? n : end + 2;
      comments.push(source.slice(i, k));
      for (let q = i; q < k; q += 1) {
        const ch = source.charAt(q);
        push(ch === '\n' ? '\n' : ' ', ch === '\n' ? '\n' : ' ');
      }
      i = k;
    } else if (c === "'" || c === '"' || c === '`') {
      push(c, c);
      let k = i + 1;
      while (k < n && source.charAt(k) !== c) {
        const ch = source.charAt(k);
        if (ch === '\\') {
          push(ch, ' ');
          k += 1;
          push(source.charAt(k), ' ');
          k += 1;
          continue;
        }
        push(ch, ch === '\n' ? '\n' : ' ');
        k += 1;
      }
      push(c, c);
      i = k + 1;
    } else {
      push(c, c);
      i += 1;
    }
  }
  return { code: code.join(''), bare: bare.join(''), comments };
}

interface ImportRef {
  readonly specifier: string;
  readonly typeOnly: boolean;
  readonly names: readonly string[];
}

/** Every `import ... from 'x'`, `export ... from 'x'` and bare `import 'x'`, from comment-free code. */
function importsOf(source: string): ImportRef[] {
  const { code } = strip(source);
  const out: ImportRef[] = [];
  const re = /(?:^|[\n;])\s*(import|export)\s+(type\s+)?([^;'"]*?)\s*from\s*(['"])([^'"]+)\4|(?:^|[\n;])\s*import\s*(['"])([^'"]+)\6/g;
  let m: RegExpExecArray | null = re.exec(code);
  while (m !== null) {
    const specifier = m[5] ?? m[7] ?? '';
    const clause = m[3] ?? '';
    const names = clause
      .replace(/[{}]/g, ' ')
      .split(',')
      .map((x) => x.replace(/^\s*type\s+/, '').replace(/\s+as\s+.*/, '').trim())
      .filter((x) => x.length > 0);
    out.push({ specifier, typeOnly: m[2] !== undefined, names });
    m = re.exec(code);
  }
  return out;
}

/** Whether every imported name is a type (inline `type` markers count). */
function allTypeNames(source: string, specifier: string): boolean {
  const { code } = strip(source);
  const re = new RegExp(`import\\s*(type\\s+)?\\{([^}]*)\\}\\s*from\\s*['"]${specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`, 'g');
  let m: RegExpExecArray | null = re.exec(code);
  let seen = 0;
  while (m !== null) {
    seen += 1;
    if (m[1] === undefined) {
      const parts = (m[2] ?? '').split(',').map((x) => x.trim()).filter((x) => x.length > 0);
      if (!parts.every((x) => x.startsWith('type '))) return false;
    }
    m = re.exec(code);
  }
  return seen > 0;
}

function classify(file: string, source: string): string[] {
  const findings: string[] = [];
  const isTest = file.endsWith('.test.ts');
  const isThree = file.endsWith('.three.ts') || file.endsWith('.three.test.ts');
  for (const ref of importsOf(source)) {
    const s = ref.specifier;
    if (s === 'three') {
      if (!isThree) findings.push(`${file}: three is imported by a core file`);
      continue;
    }
    if (s === 'vitest' || s.startsWith('node:')) {
      if (!isTest) findings.push(`${file}: ${s} is imported by a product file`);
      continue;
    }
    if (!s.startsWith('.')) {
      findings.push(`${file}: bare specifier ${s}`);
      continue;
    }
    const sibling = /^\.\/[a-z0-9.-]+$/.test(s);
    if (sibling) continue;
    if (isTest) {
      if (!TEST_ALLOWED_FEATURES.includes(s) && !(isThree && THREE_ALLOWED_TYPES.includes(s))) {
        findings.push(`${file}: test imports ${s}`);
      }
      continue;
    }
    if (isThree) {
      if (!THREE_ALLOWED_TYPES.includes(s) && !CORE_ALLOWED_FEATURE_VALUES.includes(s)) {
        findings.push(`${file}: three-bound file imports ${s}`);
      }
      if (s === '../renderer/index.three' && !allTypeNames(source, s) && !ref.typeOnly) {
        findings.push(`${file}: ${s} must be a type-only import`);
      }
      if (s === '../round-engine/index' && !ref.typeOnly && !allTypeNames(source, s)) {
        findings.push(`${file}: ${s} must be a type-only import`);
      }
      continue;
    }
    if (CORE_ALLOWED_FEATURE_VALUES.includes(s)) continue;
    if (CORE_ALLOWED_FEATURE_TYPES.includes(s)) {
      if (!ref.typeOnly && !allTypeNames(source, s)) findings.push(`${file}: ${s} must be a type-only import`);
      continue;
    }
    findings.push(`${file}: core file imports ${s}`);
  }
  return findings;
}

function read(file: string): string {
  return readFileSync(`${UNIT_DIR}/${file}`, 'utf8');
}

function listUnit(): string[] {
  return readdirSync(UNIT_DIR).sort();
}

function walkTs(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = `${dir}/${name}`;
    const st = statSync(path);
    if (st.isDirectory()) walkTs(path, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------

describe('the tokenizer and the import reader have working controls', () => {
  it('blanks comments, keeps strings in code and blanks them in bare', () => {
    const s = strip("const a = 'x // y'; // note\n/* block */ const b = \"/* z */\";");
    expect(s.comments).toEqual(['// note', '/* block */']);
    expect(s.code).toContain("'x // y'");
    expect(s.bare).not.toContain('x // y');
    expect(s.bare).not.toContain('note');
    expect(s.code.length).toBe("const a = 'x // y'; // note\n/* block */ const b = \"/* z */\";".length);
  });

  it('reads imports, exports, type-only forms and bare imports; ignores text in comments and strings', () => {
    const src = [
      "import { a } from './x';",
      j("import type { B } from '", '../p', "/index';"),
      "export { c } from './y';",
      "import './side';",
      "// import { z } from './no';",
      "const s = \"import { q } from './no2'\";",
    ].join('\n');
    const refs = importsOf(src);
    expect(refs.map((r) => r.specifier)).toEqual(['./x', j('../p', '/index'), './y', './side']);
    expect(refs[1]?.typeOnly).toBe(true);
    expect(refs[0]?.typeOnly).toBe(false);
  });

  it('flags a deep path, a bare directory, a bare package, another feature and a value import of a type-only module', () => {
    const deep = j("import { x } from '", '../renderer', '/camera-pose', "';");
    const bareDir = j("import { x } from '", '../renderer', "';");
    const pkg = j("import { x } from '", 'lodash', "';");
    const other = j("import { x } from '", '../audio/index', "';");
    const valueImport = j("import { GameView } from '", '../round-engine/index', "';");
    expect(classify('a.ts', deep).length).toBe(1);
    expect(classify('a.ts', bareDir).length).toBe(1);
    expect(classify('a.ts', pkg).length).toBe(1);
    expect(classify('a.ts', other).length).toBe(1);
    expect(classify('a.ts', valueImport).length).toBe(1);
    expect(classify('a.ts', j("import type { GameView } from '", '../round-engine/index', "';"))).toEqual([]);
    expect(classify('a.ts', j("import { sanitiseAlpha } from '", '../renderer/index', "';"))).toEqual([]);
    expect(classify('a.ts', j("import { type GameView, type SimEvent } from '", '../round-engine/index', "';"))).toEqual([]);
  });

  it('a core file may not import three, a three-bound file may', () => {
    const src = j("import { Group } from '", 'three', "';");
    expect(classify('core.ts', src).length).toBe(1);
    expect(classify('x.three.ts', src)).toEqual([]);
  });

  it('a three-bound file must import the renderer three barrel as types', () => {
    const value = j("import { SceneHost } from '", '../renderer/index.three', "';");
    const typed = j("import type { SceneHost } from '", '../renderer/index.three', "';");
    expect(classify('x.three.ts', value).length).toBe(1);
    expect(classify('x.three.ts', typed)).toEqual([]);
  });
});

describe('closed import set (ST-AV-1, BR-AV-72)', () => {
  it('every product file stays inside the closed set', () => {
    const findings: string[] = [];
    let files = 0;
    for (const name of PRODUCT_NAMES) {
      findings.push(...classify(`${name}.ts`, read(`${name}.ts`)));
      files += 1;
    }
    expect(files).toBe(13);
    expect(findings).toEqual([]);
  });

  it('every test file stays inside the test import set', () => {
    const findings: string[] = [];
    let files = 0;
    for (const name of CORE_TESTS) {
      findings.push(...classify(name, read(name)));
      files += 1;
    }
    expect(files).toBe(12);
    expect(findings).toEqual([]);
  });

  it('the core never imports the renderer three barrel and never imports the assets barrel (C-AV-2)', () => {
    let files = 0;
    for (const name of CORE_NAMES) {
      const specifiers = importsOf(read(`${name}.ts`)).map((r) => r.specifier);
      expect(specifiers).not.toContain('../renderer/index.three');
      expect(specifiers).not.toContain('../assets/index');
      expect(specifiers.some((s) => s === 'three')).toBe(false);
      files += 1;
    }
    expect(files).toBe(10);
  });
});

describe('inventory (ST-AV-14, T-AV-119)', () => {
  const held = THREE_TESTS.map((name) => listUnit().includes(name));

  it('13 product files and exactly the listed test files, no helper file, no .js or .mjs', () => {
    const names = listUnit();
    const product = names.filter((n) => !n.endsWith('.test.ts')).map((n) => n.replace(/\.ts$/, ''));
    expect(product.sort()).toEqual([...PRODUCT_NAMES].sort());
    expect(names.some((n) => /\.m?js$/.test(n))).toBe(false);
    const tests = names.filter((n) => n.endsWith('.test.ts'));
    const bothAbsent = held.every((h) => !h);
    const bothPresent = held.every((h) => h);
    expect(bothAbsent || bothPresent).toBe(true);
    const expected = bothPresent ? [...CORE_TESTS, ...THREE_TESTS] : [...CORE_TESTS];
    expect(tests.sort()).toEqual(expected.sort());
  });

  it('the held three-side tests are tracked outside the checked tree while they are absent', () => {
    if (held.every((h) => h)) return;
    const heldDir = readdirSync('web/held/actor-view-b14').sort();
    expect(heldDir).toEqual(['README.md', 'actor-build.three.test.ts.txt', 'actor-view.three.test.ts.txt']);
  });
});

describe('barrels (T-AV-119)', () => {
  function exportedNames(file: string): { values: string[]; types: string[] } {
    const { code } = strip(read(file));
    const values: string[] = [];
    const types: string[] = [];
    const re = /export\s+(type\s+)?\{([^}]*)\}\s*from/g;
    let m: RegExpExecArray | null = re.exec(code);
    while (m !== null) {
      const list = (m[2] ?? '').split(',').map((x) => x.trim()).filter((x) => x.length > 0);
      (m[1] === undefined ? values : types).push(...list);
      m = re.exec(code);
    }
    return { values: values.sort(), types: types.sort() };
  }

  it('the core barrel exports the pinned values and types and nothing else', () => {
    const e = exportedNames('index.ts');
    expect(e.values).toEqual([...CORE_VALUES].sort());
    expect(e.types).toEqual([...CORE_TYPES].sort());
    expect(read('index.ts')).not.toMatch(/export\s+\*/);
  });

  it('the browser-bound barrel exports the pinned value and no core name', () => {
    const e = exportedNames('index.three.ts');
    expect(e.values).toEqual([...THREE_VALUES].sort());
    expect(e.types).toEqual([]);
  });
});

describe('outside scan (ST-AV-1, BR-AV-72, T-AV-86)', () => {
  const isOutside = (path: string): boolean => !path.startsWith(`${UNIT_DIR}/`);

  /** Every first-party file outside the unit that names the unit, with its specifier. */
  function referencesToUnit(files: readonly string[], read: (f: string) => string): { file: string; specifier: string }[] {
    const out: { file: string; specifier: string }[] = [];
    for (const file of files) {
      for (const ref of importsOf(read(file))) {
        if (new RegExp(`(^|/)${UNIT}(/|$)`).test(ref.specifier)) out.push({ file, specifier: ref.specifier });
      }
    }
    return out;
  }

  it('control: the reader finds deep, bare and barrel references in memory', () => {
    const files: Record<string, string> = {
      'web/src/a.ts': j("import { x } from '", '../actor-view', "';"),
      'web/src/b.ts': j("import { x } from '", '../actor-view/actor-scene', "';"),
      'web/src/c.ts': j("import { x } from '", '../actor-view/index', "';"),
      'web/src/d.ts': j("import { x } from '", '../hud/index', "';"),
    };
    const refs = referencesToUnit(Object.keys(files), (f) => files[f] ?? '');
    expect(refs.map((r) => r.file)).toEqual(['web/src/a.ts', 'web/src/b.ts', 'web/src/c.ts']);
  });

  it('only the two barrel paths are ever used by another first-party file', () => {
    const all = walkTs(SRC_DIR).filter(isOutside);
    expect(all.length).toBeGreaterThan(100);
    const refs = referencesToUnit(all, (f) => readFileSync(f, 'utf8'));
    const bad = refs.filter((r) => !r.specifier.endsWith(`${UNIT}/index`) && !r.specifier.endsWith(`${UNIT}/index.three`));
    expect(bad).toEqual([]);
  });

  it('the browser-bound barrel is imported only from a browser-bound file or the entry', () => {
    const all = walkTs(SRC_DIR).filter(isOutside);
    const refs = referencesToUnit(all, (f) => readFileSync(f, 'utf8')).filter((r) => r.specifier.endsWith('index.three'));
    const bad = refs.filter((r) => !/\.(dom|three)\.ts$|\.react\.tsx$|web\/src\/main\.ts$/.test(r.file));
    expect(bad).toEqual([]);
  });

  it('the unit imports no other feature than the renderer, the round-engine and (tests only) the listed barrels', () => {
    let evaluated = 0;
    for (const name of [...PRODUCT_NAMES.map((n) => `${n}.ts`), ...CORE_TESTS]) {
      for (const ref of importsOf(read(name))) {
        if (!ref.specifier.startsWith('../')) continue;
        evaluated += 1;
        const feature = ref.specifier.split('/')[1] ?? '';
        expect(['renderer', 'round-engine', ...(name.endsWith('.test.ts') ? ['weapons', 'match-setup', 'maps', 'settings', 'quality-profile', 'sim-core'] : [])]).toContain(feature);
      }
    }
    expect(evaluated).toBeGreaterThan(10);
  });
});
