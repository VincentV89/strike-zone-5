/// <reference types="node" />
// Purity and shape scans of the actor-view unit (ST-AV-2 to ST-AV-10, ST-AV-12, ST-AV-13, ST-AV-15
// to ST-AV-17; SEC-AV-05 to SEC-AV-08, SEC-AV-10, SEC-AV-14, SEC-AV-16; BR-AV-64; T-AV-61, T-AV-118
// for these rules, T-AV-137 for the fixtures).
//
// Like public-surface.test.ts this reads source text through a comment- and string-aware tokenizer
// kept inside the file instead of the TypeScript compiler API (not installed in the build runtime;
// recorded deviation from security-design-actor-view section 8). Each rule has one flagged and one
// passing in-memory fixture, and every rule asserts how many files it evaluated: a scan that
// evaluated none fails. Tokens that the rules forbid are built from fragments, so this file does
// not trip the repository scans or the rules themselves. If a rule misfires, fix the rule or its
// fixture, never the scanned source.

import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const UNIT_DIR = 'web/src/actor-view';
const j = (...parts: string[]): string => parts.join('');

const PRODUCT: readonly string[] = [
  'actor-config.ts',
  'actor-errors.ts',
  'view-gate.ts',
  'time-model.ts',
  'bot-motion.ts',
  'viewmodel-motion.ts',
  'effect-state.ts',
  'decal-pixels.ts',
  'actor-scene.ts',
  'index.ts',
  'actor-build.three.ts',
  'actor-view.three.ts',
  'index.three.ts',
];

interface Stripped {
  readonly code: string;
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

const read = (file: string): string => readFileSync(`${UNIT_DIR}/${file}`, 'utf8');
const idents = (bare: string): string[] => bare.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) ?? [];
const count = (bare: string, word: string): number => idents(bare).filter((x) => x === word).length;

// ST-AV-2: ambient authority (built from fragments).
const FORBIDDEN_IDENTIFIERS: readonly string[] = [
  j('Da', 'te'),
  j('perfor', 'mance'),
  j('con', 'sole'),
  j('fe', 'tch'),
  j('XMLHttp', 'Request'),
  j('Web', 'Socket'),
  j('setTime', 'out'),
  j('setInter', 'val'),
  j('requestAnimation', 'Frame'),
  j('win', 'dow'),
  j('docu', 'ment'),
  j('navi', 'gator'),
  j('localSto', 'rage'),
  j('sessionSto', 'rage'),
  j('indexed', 'DB'),
  j('ev', 'al'),
  j('Func', 'tion'),
  j('WebAssem', 'bly'),
  j('Wor', 'ker'),
  j('SharedWor', 'ker'),
  j('Bl', 'ob'),
  j('createObject', 'URL'),
  j('toData', 'URL'),
  j('getParam', 'eter'),
  j('Pro', 'xy'),
  j('Sym', 'bol'),
  j('Wea', 'kMap'),
];
// ST-AV-13: DOM and style writes.
const DOM_IDENTIFIERS: readonly string[] = [
  j('addEvent', 'Listener'),
  j('removeEvent', 'Listener'),
  j('sty', 'le'),
  j('css', 'Text'),
  j('setAttri', 'bute'),
  j('createEle', 'ment'),
  j('inner', 'HTML'),
  j('insert', 'Rule'),
  j('adoptedStyle', 'Sheets'),
];
const MATH_ALLOWED: readonly string[] = ['abs', 'max', 'min', 'sqrt', 'sin', 'cos', 'atan2', 'imul', 'round', 'floor', 'PI'];
const DIRECTIVE_TOKENS: readonly string[] = [
  j('eslint-', 'disable'),
  j('ts-', 'ignore'),
  j('ts-', 'nocheck'),
  j('ts-expect-', 'error'),
  j('v8 ', 'ignore'),
  j('c8 ', 'ignore'),
  j('istanbul ', 'ignore'),
];

type Rule = (file: string, source: string) => string[];

function forbiddenIdentifiers(file: string, source: string): string[] {
  const { bare } = strip(source);
  const ids = new Set(idents(bare));
  const out: string[] = [];
  for (const name of FORBIDDEN_IDENTIFIERS) if (ids.has(name)) out.push(`${file}: ${name}`);
  const reflect = j('Ref', 'lect');
  if (ids.has(reflect) && file !== 'actor-config.ts') out.push(`${file}: ${reflect} outside actor-config.ts`);
  return out;
}

function domIdentifiers(file: string, source: string): string[] {
  const { bare } = strip(source);
  const ids = new Set(idents(bare));
  return DOM_IDENTIFIERS.filter((n) => ids.has(n)).map((n) => `${file}: ${n}`);
}

function mathMembers(file: string, source: string): string[] {
  const { bare } = strip(source);
  const out: string[] = [];
  const re = /\bMath\s*(\.\s*([A-Za-z0-9_]+)|\[)/g;
  let m: RegExpExecArray | null = re.exec(bare);
  while (m !== null) {
    const member = m[2];
    if (member === undefined) out.push(`${file}: Math[...]`);
    else if (!MATH_ALLOWED.includes(member)) out.push(`${file}: Math.${member}`);
    m = re.exec(bare);
  }
  return out;
}

function loops(file: string, source: string): string[] {
  const { bare } = strip(source);
  const out: string[] = [];
  for (const word of ['while', 'do']) if (count(bare, word) > 0) out.push(`${file}: ${word}`);
  const re = /\bfor\s*\(([^)]*)\)/g;
  let m: RegExpExecArray | null = re.exec(bare);
  while (m !== null) {
    const head = (m[1] ?? '').replace(/\s+/g, ' ').trim();
    const counted = /^let ([a-z]+) = [A-Za-z0-9_.]+; \1 < [A-Za-z0-9_.()\s,+*-]+; \1 \+= 1$/.test(head);
    if (!counted) out.push(`${file}: for (${head})`);
    m = re.exec(bare);
  }
  for (const method of ['forEach', 'map', 'filter', 'reduce', 'some', 'every', 'flatMap']) {
    if (new RegExp(`\\.${method}\\s*\\(`).test(bare)) out.push(`${file}: .${method}(`);
  }
  return out;
}

function arrays(file: string, source: string): string[] {
  const { bare } = strip(source);
  const out: string[] = [];
  if (/\.\.\./.test(bare)) out.push(`${file}: spread or rest`);
  for (const pattern of [/Array\s*\.\s*from/, /\.slice\s*\(/, /\.concat\s*\(/, /\.shift\s*\(/, /\.unshift\s*\(/, /\.sort\s*\(/]) {
    if (pattern.test(bare)) out.push(`${file}: ${pattern.source}`);
  }
  const splices = bare.match(/\.splice\s*\(/g) ?? [];
  if (splices.length > 0) {
    if (file !== 'effect-state.ts') out.push(`${file}: splice`);
    else if (!/\.splice\(\s*0\s*,/.test(bare)) out.push(`${file}: splice with a first argument other than 0`);
  }
  if (idents(bare).includes('Map') || idents(bare).includes('Set')) out.push(`${file}: Map or Set`);
  return out;
}

function tryAndThrow(file: string, source: string): string[] {
  const { bare } = strip(source);
  const tries = count(bare, 'try');
  const catches = count(bare, 'catch');
  const finallys = count(bare, 'finally');
  const throws = count(bare, 'throw');
  const out: string[] = [];
  const expectedTry = file === 'actor-config.ts' ? 2 : file === 'actor-view.three.ts' ? 2 : 0;
  if (tries !== expectedTry) out.push(`${file}: ${tries} try (expected ${expectedTry})`);
  const expectedCatch = file === 'actor-config.ts' ? 2 : file === 'actor-view.three.ts' ? 1 : 0;
  if (catches !== expectedCatch) out.push(`${file}: ${catches} catch (expected ${expectedCatch})`);
  const expectedFinally = file === 'actor-view.three.ts' ? 1 : 0;
  if (finallys !== expectedFinally) out.push(`${file}: ${finallys} finally (expected ${expectedFinally})`);
  const expectedThrow = file === 'actor-view.three.ts' ? 2 : 0;
  if (throws !== expectedThrow) out.push(`${file}: ${throws} throw (expected ${expectedThrow})`);
  return out;
}

function moduleState(file: string, source: string): string[] {
  const { bare } = strip(source);
  const out: string[] = [];
  for (const line of bare.split('\n')) {
    if (/^(let|var)\s/.test(line)) out.push(`${file}: top-level ${line.split(' ')[0]}`);
    if (/^(export\s+)?(let|var)\s/.test(line)) out.push(`${file}: top-level mutable binding`);
  }
  return [...new Set(out)];
}

function directives(file: string, source: string): string[] {
  const { comments } = strip(source);
  const out: string[] = [];
  for (const comment of comments) {
    const hits = DIRECTIVE_TOKENS.filter((t) => comment.includes(t));
    if (hits.length > 0) out.push(`${file}: directive comment`);
  }
  return out;
}

function typing(file: string, source: string): string[] {
  const { bare } = strip(source);
  const out: string[] = [];
  if (count(bare, 'any') > 0) out.push(`${file}: any`);
  if (/[A-Za-z0-9_)\]]!(?![=])/.test(bare)) out.push(`${file}: non-null assertion`);
  const asRe = /\bas\s+(\w+)/g;
  let m: RegExpExecArray | null = asRe.exec(bare);
  while (m !== null) {
    if (m[1] !== 'const') out.push(`${file}: as ${m[1]}`);
    m = asRe.exec(bare);
  }
  if (/\b(var)\b/.test(bare)) out.push(`${file}: var`);
  return out;
}

function readPropKeys(file: string, source: string): string[] {
  const { code, bare } = strip(source);
  const out: string[] = [];
  const re = /\breadProp\s*\(/g;
  let m: RegExpExecArray | null = re.exec(bare);
  while (m !== null) {
    const rest = code.slice(m.index + m[0].length);
    const literalKey = /^[^,()]*(\([^()]*\))?[^,()]*,\s*'[A-Za-z]+'\s*\)/.test(rest);
    const definition = code.slice(Math.max(0, m.index - 9), m.index).includes('function');
    if (!literalKey && !definition && !(file === 'actor-config.ts' && /^source, key\)|^list, String\(index\)\)/.test(rest))) {
      out.push(`${file}: readProp with a non-literal key`);
    }
    m = re.exec(bare);
  }
  return out;
}

function counters(file: string, source: string): string[] {
  const { bare } = strip(source);
  const out: string[] = [];
  if (/\+\+|--/.test(bare)) out.push(`${file}: ++ or --`);
  if (/counters\s*\.\s*\w+\s*(\+=|-=|=\s*[^;]*\+\s*1\b)/.test(bare)) out.push(`${file}: counter changed without bump`);
  return out;
}

function elementAccess(file: string, source: string): string[] {
  const { code } = strip(source);
  const out: string[] = [];
  if (/\]\s*\[\s*['"]/.test(code) || /[A-Za-z0-9_)\]]\s*\[\s*['"`]/.test(code)) out.push(`${file}: string-keyed element access`);
  return out;
}

const ALL_RULES: readonly [string, Rule][] = [
  ['ST-AV-2 identifiers', forbiddenIdentifiers],
  ['ST-AV-13 dom', domIdentifiers],
  ['ST-AV-3 math', mathMembers],
  ['ST-AV-7 loops', loops],
  ['ST-AV-8 arrays', arrays],
  ['ST-AV-4 and ST-AV-5 try and throw', tryAndThrow],
  ['ST-AV-9 module state', moduleState],
  ['ST-AV-10 directives', directives],
  ['ST-AV-15 typing', typing],
  ['ST-AV-16 readProp keys', readPropKeys],
  ['ST-AV-17 counters', counters],
  ['ST-AV-6 element access', elementAccess],
];

describe('rule controls: every rule flags a bad fixture and passes a good one (T-AV-118, T-AV-137)', () => {
  const bad: Record<string, string> = {
    'ST-AV-2 identifiers': `const t = ${j('Da', 'te')}.now();`,
    'ST-AV-13 dom': `el.${j('sty', 'le')}.width = '1px';`,
    'ST-AV-3 math': `const r = Math.${j('ran', 'dom')}();`,
    'ST-AV-7 loops': 'while (true) { x(); }\nfor (const a of b) {}',
    'ST-AV-8 arrays': 'const c = [...a]; a.shift();',
    'ST-AV-4 and ST-AV-5 try and throw': 'try { a(); } catch { b(); }\nthrow new Error("x");',
    'ST-AV-9 module state': 'let state = 0;',
    'ST-AV-10 directives': `// ${j('eslint-', 'disable')} no-console`,
    'ST-AV-15 typing': 'const a: any = b!.c; const d = e as Foo;',
    'ST-AV-16 readProp keys': 'const v = readProp(x, name);',
    'ST-AV-17 counters': 'this.counters.framesApplied += 1;',
    'ST-AV-6 element access': "const v = table['key'];",
  };
  const good: Record<string, string> = {
    'ST-AV-2 identifiers': `// ${j('Da', 'te')} in a comment\nconst s = "${j('Da', 'te')} in a string";`,
    'ST-AV-13 dom': `// el.${j('sty', 'le')} in a comment\nconst a = 1;`,
    'ST-AV-3 math': 'const r = Math.max(1, Math.sqrt(4)) + Math.PI;',
    'ST-AV-7 loops': 'for (let i = 0; i < count; i += 1) { a(i); }',
    'ST-AV-8 arrays': 'const c = [1, 2]; a.push(3);',
    'ST-AV-4 and ST-AV-5 try and throw': 'const a = 1; // try { } and throw in a comment',
    'ST-AV-9 module state': 'const a = 1;\nexport const b = Object.freeze({});',
    'ST-AV-10 directives': '// a plain comment',
    'ST-AV-15 typing': 'const a = x !== y; const b = ["a"] as const; const c = !d;',
    'ST-AV-16 readProp keys': "const v = readProp(x, 'tick');",
    'ST-AV-17 counters': 'this.counters.framesApplied = bump(this.counters.framesApplied);',
    'ST-AV-6 element access': 'const v = list[i]; const w = m[o + 12];',
  };

  for (const [name, rule] of ALL_RULES) {
    it(`${name}: flagged and passing fixtures`, () => {
      const badSource = bad[name] ?? '';
      const goodSource = good[name] ?? '';
      expect(badSource.length).toBeGreaterThan(0);
      expect(goodSource.length).toBeGreaterThan(0);
      const flagged = name.startsWith('ST-AV-4')
        ? rule('other.ts', badSource)
        : rule('other.ts', badSource);
      expect(flagged.length).toBeGreaterThan(0);
      expect(rule('other.ts', goodSource)).toEqual([]);
    });
  }

  it('a comment that holds a directive token is one finding and a string that holds one is none', () => {
    const token = j('eslint-', 'disable');
    expect(directives('a.ts', `/* ${token} */ const x = 1;`).length).toBe(1);
    expect(directives('a.ts', `const s = "${token}";`)).toEqual([]);
  });

  it('the tokenizer does not treat a slash-star inside a string as a comment', () => {
    const s = strip('const a = "/*"; const b = 2; // end');
    expect(s.comments).toEqual(['// end']);
    expect(s.code).toContain('const b = 2;');
  });

  it('a Reflect call outside actor-config.ts is flagged and one inside is not', () => {
    const src = `const v = ${j('Ref', 'lect')}.get(a, 'b');`;
    expect(forbiddenIdentifiers('view-gate.ts', src).length).toBe(1);
    expect(forbiddenIdentifiers('actor-config.ts', src)).toEqual([]);
  });

  it('splice is flagged outside the queue trim and a splice with a non-zero first argument is flagged', () => {
    expect(arrays('actor-scene.ts', 'q.splice(0, 1);').length).toBe(1);
    expect(arrays('effect-state.ts', 'q.splice(0, excess);')).toEqual([]);
    expect(arrays('effect-state.ts', 'q.splice(3, excess);').length).toBe(1);
  });
});

describe('product files obey the rules (SEC-AV-05 to SEC-AV-08, SEC-AV-14, BR-AV-64)', () => {
  for (const [name, rule] of ALL_RULES) {
    it(`${name}`, () => {
      const findings: string[] = [];
      let files = 0;
      for (const file of PRODUCT) {
        findings.push(...rule(file, read(file)));
        files += 1;
      }
      expect(files).toBe(13);
      expect(findings).toEqual([]);
    });
  }

  it('no directive comment in any test file of the unit (ST-AV-10)', () => {
    const tests = readdirSync(UNIT_DIR).filter((n) => n.endsWith('.test.ts'));
    expect(tests.length).toBeGreaterThanOrEqual(12);
    const findings: string[] = [];
    for (const t of tests) findings.push(...directives(t, read(t)));
    expect(findings).toEqual([]);
  });
});

describe('shape rules read the code they police (ST-AV-9, ST-AV-12, ST-AV-5)', () => {
  it('every InstancedMesh is followed by frustumCulled = false and shadows are set only in the rig builder (ST-AV-12)', () => {
    const { bare } = strip(read('actor-build.three.ts'));
    const constructions = (bare.match(/new InstancedMesh\(/g) ?? []).length;
    const culled = (bare.match(/new InstancedMesh\([^;]*\);\s*\n\s*(\w+)\.frustumCulled = false;/g) ?? []).length;
    expect(constructions).toBe(2);
    expect(culled).toBe(2);
    const rigStart = bare.indexOf('function buildRig');
    const rigEnd = bare.indexOf('function buildWeapon');
    expect(rigStart).toBeGreaterThan(0);
    expect(rigEnd).toBeGreaterThan(rigStart);
    const shadowSites = [...bare.matchAll(/castShadow = true/g)].map((m) => m.index ?? -1);
    expect(shadowSites.length).toBe(3);
    for (const at of shadowSites) expect(at > rigStart && at < rigEnd).toBe(true);
  });

  it('every view-model material is transparent with depthTest and depthWrite off (BR-AV-65)', () => {
    const { code } = strip(read('actor-build.three.ts'));
    const start = code.indexOf('const partMats');
    const end = code.indexOf('const markMat');
    expect(start).toBeGreaterThan(0);
    const block = code.slice(start, end);
    expect((block.match(/transparent: true/g) ?? []).length).toBe(2);
    expect((block.match(/depthTest: false/g) ?? []).length).toBe(2);
    expect((block.match(/depthWrite: false/g) ?? []).length).toBe(2);
  });

  it('createActorView holds both throws and the host check precedes the first three object (GT-AV-1)', () => {
    const { bare } = strip(read('actor-view.three.ts'));
    const at = bare.indexOf('export function createActorView');
    expect(at).toBeGreaterThan(0);
    const body = bare.slice(at);
    expect(body.indexOf('gateHost(')).toBeGreaterThan(0);
    expect(body.indexOf('gateHost(')).toBeLessThan(body.indexOf('buildActorParts('));
    expect((body.match(/throw new ActorViewInitError/g) ?? []).length).toBe(2);
  });

  it('the statement order of advance is the contract of section 4 (ST-AV-19)', () => {
    const { bare } = strip(read('actor-scene.ts'));
    const at = bare.indexOf('  advance(');
    expect(at).toBeGreaterThan(0);
    const body = bare.slice(at, bare.indexOf('  private clearState'));
    const order = ['snapshotView(curr', 'snapshotView(prev', 'rosterChanged', 'this.time.step(', 'this.consume(', 'this.writeFrame('];
    let last = -1;
    for (const token of order) {
      const index = body.indexOf(token);
      expect(index).toBeGreaterThan(last);
      last = index;
    }
    const returnsNull = (body.match(/return null;/g) ?? []).length;
    expect(returnsNull).toBe(2);
  });

  it('the queue length is assigned only in clearQueue (ST-AV-20)', () => {
    let sites = 0;
    for (const file of PRODUCT) {
      const { bare } = strip(read(file));
      const found = bare.match(/\.length\s*=[^=]/g) ?? [];
      sites += found.length;
      if (found.length > 0) expect(file).toBe('effect-state.ts');
    }
    expect(sites).toBe(1);
  });

  it('the marks version is recorded after the copy that uploads the matrices (ST-AV-21)', () => {
    const { bare } = strip(read('actor-view.three.ts'));
    const set = bare.indexOf('marks.instanceMatrix.array.set(');
    const recorded = bare.indexOf('this.uploadedMarksVersion = frame.marks.version');
    expect(set).toBeGreaterThan(0);
    expect(recorded).toBeGreaterThan(set);
  });

  it('only the listed three names are imported (ST-AV-11 seed)', () => {
    const { code } = strip(read('actor-build.three.ts'));
    const m = /import\s*\{([^}]*)\}\s*from\s*'three'/.exec(code);
    const names = (m?.[1] ?? '').split(',').map((x) => x.trim()).filter((x) => x.length > 0).sort();
    expect(names).toEqual(
      [
        'AdditiveBlending', 'BoxGeometry', 'Color', 'CylinderGeometry', 'DataTexture', 'DoubleSide',
        'Group', 'InstancedMesh', 'LinearFilter', 'Mesh', 'MeshBasicMaterial', 'MeshLambertMaterial',
        'PlaneGeometry', 'RGBAFormat', 'SphereGeometry', 'UnsignedByteType',
      ].sort(),
    );
    const banned = [j('Shader', 'Material'), j('RawShader', 'Material'), j('onBefore', 'Compile'), j('Canvas', 'Texture'), j('Poi', 'nts')];
    const bare = strip(read('actor-build.three.ts')).bare;
    for (const name of banned) expect(idents(bare)).not.toContain(name);
  });
});
