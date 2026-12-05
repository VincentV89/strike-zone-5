import { describe, expect, it } from 'vitest';
import barrelText from './index.ts?raw';
import kitText from './sources-core.test.ts?raw';
import * as barrel from './index';

function exportedModules(text: string): string[] {
  const modules: string[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('export ') && trimmed.indexOf(" from '") > 0) {
      const from = trimmed.indexOf(" from '") + 7;
      modules.push(trimmed.slice(from, trimmed.indexOf("'", from)));
    }
  }
  return modules;
}

describe('barrels (TC-SZ-12)', () => {
  it('re-exports only the two pure runtime modules from index.ts', () => {
    expect(exportedModules(barrelText)).toEqual(['./format', './choice']);
  });

  it('does not export a tooling module', () => {
    for (const forbidden of ['./tokens', './contrast', './css-rules', './errors', './dialog-logic']) {
      expect(barrelText.indexOf(forbidden)).toBe(-1);
    }
  });

  it('exposes the runtime helpers and nothing from the tooling modules', () => {
    const names = Object.keys(barrel).sort();
    expect(names).toContain('snapToStep');
    expect(names).toContain('resolveChoice');
    expect(names).not.toContain('REQUIRED_PAIRS');
    expect(names).not.toContain('parseTokenCss');
    expect(names).not.toContain('checkComponentCss');
    expect(names).not.toContain('SzUiInvariantError');
  });
});

// ---------------------------------------------------------------------------------------------
// T-SZD-13 held-state test (SEC-SZ-09, AM-SDD-SZ-9) and T-SZD-12 consumer surface test
// (SEC-SZ-07, AM-SDD-SZ-7). Both read files outside this directory through Vite's import.meta.glob
// (AM-SDD-SZ-13: no file under scripts/, no Node import). Unverified under Vitest 2.1.8: if the
// glob form is not supported, MS-SZ-7 is the manual fall-back and both tests are reported not run.
// The pure functions are tested with in-memory fixtures; the glob runs only feed them.
// Fixtures are built from fragments so that no scan reads import-looking text in this file.
// ---------------------------------------------------------------------------------------------

/** The 22 React and DOM files of the unit (the HELD list of the scan kit, copied; see the test below). */
const HELD_NAMES: readonly string[] = [
  'button.react.tsx', 'nav-menu.react.tsx', 'choice-group.react.tsx', 'range-setting.react.tsx',
  'stepper.react.tsx', 'panel.react.tsx', 'dialog.react.tsx', 'notice.react.tsx',
  'progress-bar.react.tsx', 'countdown.react.tsx', 'table.react.tsx', 'key-cap.react.tsx',
  'hud-plate.react.tsx', 'wordmark.react.tsx', 'icon.react.tsx', 'visually-hidden.react.tsx',
  'use-reduced-motion.react.tsx', 'index.react.tsx', 'styles.dom.ts', 'focus.dom.ts',
  'sources.dom.test.ts', 'markup.react.test.tsx',
];
const HELD_README = 'README.md.txt';
const HELD_SUFFIX = '.txt';

function baseName(key: string): string {
  return key.slice(key.lastIndexOf('/') + 1);
}

function has(list: readonly string[], name: string): boolean {
  return list.indexOf(name) >= 0;
}

/** Reads the names inside the HELD array of the kit block, from the source text. */
function parseHeldList(text: string): string[] {
  const head = 'const HELD: readonly string[] = [';
  const start = text.indexOf(head);
  if (start < 0) {
    return [];
  }
  const end = text.indexOf('];', start);
  const body = text.slice(start + head.length, end);
  const names: string[] = [];
  let at = body.indexOf("'");
  while (at >= 0) {
    const close = body.indexOf("'", at + 1);
    names.push(body.slice(at + 1, close));
    at = body.indexOf("'", close + 1);
  }
  return names;
}

type HeldState = 'held' | 'restored' | 'broken';

interface HeldReport {
  readonly state: HeldState;
  readonly findings: readonly string[];
  /** How many names were evaluated; the test fails on 0. */
  readonly evaluated: number;
}

/**
 * Exactly one state must hold. Held: the folder holds the 22 names with .txt added plus the
 * README text file, nothing else, and none of the 22 names exists in the directory. Restored: all
 * 22 names exist in the directory and the folder is empty. Anything else is broken.
 */
function heldState(folder: readonly string[], directory: readonly string[]): HeldReport {
  const folderNames = folder.map(baseName);
  const directoryNames = directory.map(baseName);
  const inDirectory = HELD_NAMES.filter((name) => has(directoryNames, name));
  const findings: string[] = [];
  const expected = [...HELD_NAMES.map((name) => `${name}${HELD_SUFFIX}`), HELD_README];
  const evaluated = HELD_NAMES.length + folderNames.length;
  if (inDirectory.length === HELD_NAMES.length && folderNames.length === 0) {
    return { state: 'restored', findings, evaluated };
  }
  for (const name of expected) {
    if (!has(folderNames, name)) {
      findings.push(`missing:${name}`);
    }
  }
  for (const name of folderNames) {
    if (!has(expected, name)) {
      findings.push(`extra:${name}`);
    }
    if (name.slice(-HELD_SUFFIX.length) !== HELD_SUFFIX) {
      findings.push(`not-txt:${name}`);
    }
  }
  for (const name of inDirectory) {
    findings.push(`mixed:${name}`);
  }
  return { state: findings.length === 0 ? 'held' : 'broken', findings, evaluated };
}

describe('held-state test (T-SZD-13, SEC-SZ-09)', () => {
  const ALL_TXT = [...HELD_NAMES.map((name) => `${name}${HELD_SUFFIX}`), HELD_README];
  const FOLDER_KEY = (name: string): string => `../../held/sz-ui-b16/${name}`;
  const OWN_FILES = ['./format.ts', './choice.ts', './index.ts', './raw.d.ts', './tokens.css'];

  it('accepts the held state: 23 .txt names in the folder and none of the 22 in the directory', () => {
    const report = heldState(ALL_TXT.map(FOLDER_KEY), OWN_FILES);
    expect(report).toEqual({ state: 'held', findings: [], evaluated: 22 + 23 });
  });

  it('accepts the restored state: the 22 names in the directory and an empty folder', () => {
    const report = heldState([], [...OWN_FILES, ...HELD_NAMES.map((name) => `./${name}`)]);
    expect(report.state).toBe('restored');
    expect(report.findings).toEqual([]);
  });

  it('fails a file missing from the folder', () => {
    const report = heldState(ALL_TXT.slice(1).map(FOLDER_KEY), OWN_FILES);
    expect(report.state).toBe('broken');
    expect(report.findings).toEqual([`missing:${ALL_TXT[0]}`]);
  });

  it('fails a file in the folder that does not end in .txt (a Markdown README would be formatted)', () => {
    const files = [...ALL_TXT.slice(0, 22), 'README.md'];
    const report = heldState(files.map(FOLDER_KEY), OWN_FILES);
    expect(report.state).toBe('broken');
    expect(report.findings).toContain('not-txt:README.md');
    expect(report.findings).toContain('missing:README.md.txt');
  });

  it('fails an extra file in the folder', () => {
    const report = heldState([...ALL_TXT, 'stray.txt'].map(FOLDER_KEY), OWN_FILES);
    expect(report.findings).toEqual(['extra:stray.txt']);
  });

  it('fails a half restore in both directions', () => {
    const half = heldState(ALL_TXT.map(FOLDER_KEY), [...OWN_FILES, './button.react.tsx']);
    expect(half.state).toBe('broken');
    expect(half.findings).toEqual(['mixed:button.react.tsx']);
    const other = heldState(ALL_TXT.slice(0, 5).map(FOLDER_KEY), [...OWN_FILES, ...HELD_NAMES.slice(5).map((n) => `./${n}`)]);
    expect(other.state).toBe('broken');
  });

  it('fails when neither state holds (no folder, no files): the state of the old .aidlc hold', () => {
    const report = heldState([], OWN_FILES);
    expect(report.state).toBe('broken');
    expect(report.findings).toHaveLength(23);
  });

  it('parses the HELD list of the kit and finds 22 names in the real file', () => {
    expect(parseHeldList("const HELD: readonly string[] = ['a', 'b'];")).toEqual(['a', 'b']);
    expect(parseHeldList('nothing here')).toEqual([]);
    expect(parseHeldList(kitText).length === 22 || parseHeldList(kitText).length === 0).toBe(true);
  });

  it('holds in the real tree: one state, the kit HELD list agrees with it', () => {
    const folder = Object.keys(import.meta.glob('../../held/sz-ui-b16/*'));
    const directory = Object.keys(import.meta.glob('./*'));
    const report = heldState(folder, directory);
    expect(report.evaluated, 'names evaluated').toBeGreaterThanOrEqual(22);
    expect(report.findings).toEqual([]);
    const kit = parseHeldList(kitText);
    if (report.state === 'held') {
      expect(kit).toEqual(HELD_NAMES);
    } else {
      expect(report.state).toBe('restored');
      expect(kit).toEqual([]);
    }
  });
});

// ---- T-SZD-12: nothing outside sz-ui imports anything of it except the two barrels, and only
// hud, hud-extra and ui-screens import those (SEC-SZ-07, OB-SDD-SZ-4).

const ALLOWED_IMPORTERS: readonly string[] = ['hud', 'hud-extra', 'ui-screens'];
const ALLOWED_REST: readonly string[] = ['index', 'index.ts', 'index.react', 'index.react.tsx'];
const UNIT = 'sz-ui';

function isWordChar(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch === '_' || ch === '$';
}

function isSpace(ch: string): boolean {
  return ch === ' ' || ch === '\n' || ch === '\t' || ch === '\r';
}

/** Specifiers of static from-clauses, side-effect imports and import() calls with a string literal. */
function specifiersOf(text: string): string[] {
  const found: string[] = [];
  for (const keyword of ['from', 'import']) {
    let at = text.indexOf(keyword);
    while (at >= 0) {
      const after = at + keyword.length;
      const wholeWord = !isWordChar(at === 0 ? ' ' : text.charAt(at - 1)) && !isWordChar(text.charAt(after));
      if (wholeWord) {
        let pos = after;
        while (pos < text.length && isSpace(text.charAt(pos))) {
          pos++;
        }
        if (keyword === 'import' && text.charAt(pos) === '(') {
          pos++;
          while (pos < text.length && isSpace(text.charAt(pos))) {
            pos++;
          }
        }
        const quote = text.charAt(pos);
        if (quote === "'" || quote === '"') {
          const end = text.indexOf(quote, pos + 1);
          if (end > pos) {
            found.push(text.slice(pos + 1, end));
          }
        }
      }
      at = text.indexOf(keyword, at + 1);
    }
  }
  return found;
}

/** Plain segment arithmetic. `key` is a path relative to this directory, such as the hud directory file. */
function resolveSpecifier(key: string, specifier: string): string[] | null {
  if (specifier.charAt(0) !== '.') {
    return null;
  }
  const parts = key.split('/');
  parts.pop();
  for (const segment of specifier.split('/')) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (parts.length > 0 && parts[parts.length - 1] !== '..') {
        parts.pop();
      } else {
        parts.push('..');
      }
    } else {
      parts.push(segment);
    }
  }
  return parts;
}

/** The directory directly under web/src that holds the file, or null for a file directly in web/src. */
function topDirectory(key: string): string | null {
  const parts = key.split('/');
  return parts[0] === '..' && parts.length >= 3 ? (parts[1] ?? null) : null;
}

function surfaceFindings(files: Readonly<Record<string, string>>): string[] {
  const findings: string[] = [];
  for (const key of Object.keys(files)) {
    for (const specifier of specifiersOf(files[key] ?? '')) {
      const resolved = resolveSpecifier(key, specifier);
      if (resolved === null || resolved[0] !== '..' || resolved[1] !== UNIT) {
        continue;
      }
      const rest = resolved.slice(2).join('/');
      const top = topDirectory(key);
      if (!has(ALLOWED_REST, rest) || top === null || !has(ALLOWED_IMPORTERS, top)) {
        findings.push(`${key}: ${specifier}`);
      }
    }
  }
  return findings;
}

describe('consumer surface test (T-SZD-12, SEC-SZ-07)', () => {
  const FROM = 'fro' + 'm';
  const U = '..' + '/sz-ui/';
  const imp = (names: string, specifier: string, quote = "'"): string =>
    `import ${names} ${FROM} ${quote}${specifier}${quote};\n`;

  it('resolves specifiers by segment arithmetic', () => {
    expect(resolveSpecifier('../hud/a.ts', U + 'index')).toEqual(['..', 'sz-ui', 'index']);
    expect(resolveSpecifier('../hud/deep/a.ts', '../../sz-ui/index')).toEqual(['..', 'sz-ui', 'index']);
    expect(resolveSpecifier('../main.ts', './' + 'sz-ui/index')).toEqual(['..', 'sz-ui', 'index']);
    expect(resolveSpecifier('../hud/a.ts', './b')).toEqual(['..', 'hud', 'b']);
    expect(resolveSpecifier('../hud/a.ts', 'react')).toBeNull();
  });

  it('extracts static, side-effect and dynamic specifiers in both quote styles', () => {
    const text = [
      imp('{ a }', 'one'),
      imp('{ b }', 'two', '"'),
      `import 'three';\n`,
      `export * ${FROM} 'four';\n`,
      `const x = import('five');\n`,
      `const important = 1; const fromage = 'six';\n`,
    ].join('');
    expect(specifiersOf(text).sort()).toEqual(['five', 'four', 'one', 'three', 'two']);
  });

  // Each fixture: importer key, text, expected findings.
  const FIXTURES: readonly { readonly name: string; readonly key: string; readonly text: string; readonly flagged: boolean }[] = [
    { name: 'deep tooling import', key: '../hud/a.ts', text: imp('{ t }', U + 'tokens'), flagged: true },
    { name: 'deep dialog-logic import', key: '../ui-screens/a.ts', text: imp('{ d }', U + 'dialog-logic'), flagged: true },
    { name: 'styles.dom import', key: '../hud-extra/a.ts', text: imp('', U + 'styles.dom'), flagged: true },
    { name: 'component file import', key: '../ui-screens/a.ts', text: imp('{ P }', U + 'panel.react'), flagged: true },
    { name: 'runtime barrel from hud', key: '../hud/a.ts', text: imp('{ f }', U + 'index'), flagged: false },
    { name: 'react barrel from hud-extra', key: '../hud-extra/a.tsx', text: imp('{ P }', U + 'index.react'), flagged: false },
    { name: 'both barrels from ui-screens', key: '../ui-screens/a.tsx', text: imp('{ f }', U + 'index') + imp('{ P }', U + 'index.react'), flagged: false },
    { name: 'barrel from game-runtime', key: '../game-runtime/a.ts', text: imp('{ f }', U + 'index'), flagged: true },
    { name: 'barrel from a file directly in web/src', key: '../main.ts', text: imp('{ f }', './' + 'sz-ui/index'), flagged: true },
    { name: 'another directory whose name contains the text', key: '../hud/a.ts', text: imp('{ n }', '../hud/sz-ui-notes'), flagged: false },
    { name: 'double-quoted deep import', key: '../hud/a.ts', text: imp('{ c }', U + 'contrast', '"'), flagged: true },
    { name: 'dynamic deep import', key: '../hud/a.ts', text: `const m = import('${U}format');\n`, flagged: true },
    { name: 'bare directory import', key: '../hud/a.ts', text: imp('{ f }', '..' + '/sz-ui'), flagged: true },
    { name: 'side-effect import of the stylesheet module', key: '../ui-screens/a.ts', text: `import '${U}styles.dom';\n`, flagged: true },
    { name: 'a package import', key: '../hud/a.ts', text: imp('{ useState }', 'react'), flagged: false },
  ];

  it('flags exactly the fixtures that must fail', () => {
    expect(FIXTURES).toHaveLength(15);
    for (const fixture of FIXTURES) {
      const findings = surfaceFindings({ [fixture.key]: fixture.text });
      expect(findings.length > 0, fixture.name).toBe(fixture.flagged);
    }
    expect(FIXTURES.filter((f) => f.flagged)).toHaveLength(10);
  });

  it('reports the importer and the specifier in each finding', () => {
    expect(surfaceFindings({ '../hud/a.ts': imp('{ t }', U + 'tokens') })).toEqual([`../hud/a.ts: ${U}tokens`]);
  });

  it('holds in the real tree: no file outside sz-ui imports anything of it but the two barrels from the three consumers', async () => {
    const loaders = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../sz-ui/**'], { query: '?raw', import: 'default' });
    const files: Record<string, string> = {};
    for (const key of Object.keys(loaders)) {
      const load = loaders[key];
      const text = load === undefined ? undefined : await load();
      files[key] = typeof text === 'string' ? text : '';
    }
    const evaluated = Object.keys(files).length;
    // Zero files read would pass vacuously; the tree has far more than this.
    expect(evaluated, 'consumer-side files read').toBeGreaterThan(0);
    expect(Object.keys(files).filter((key) => key.indexOf(`../${UNIT}/`) === 0)).toEqual([]);
    expect(surfaceFindings(files)).toEqual([]);
  }, 30000);
});
