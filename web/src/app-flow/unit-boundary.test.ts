// Unit-boundary scans of app-flow (security-requirements-app-flow section 7, ST-AF-1 to ST-AF-10
// and ST-AF-13; security-design-app-flow section 7, ST-AF-14 to ST-AF-16; tests T-AF-119 to
// T-AF-129 and T-AF-132 to T-AF-135). ST-AF-11 and ST-AF-12 are in public-surface.test.ts.
//
// Each scan is a pure function of (text, file name), so the same code runs on the real product
// files and on the in-memory fixtures. Comments are read from the syntax tree, never from raw
// text. Needle lists and fixtures that look like imports or forbidden words are assembled from
// fragments, so this file holds no contiguous text that a repository scan would read. Every scan
// has a flagged fixture and a passing fixture, asserts how many files it evaluated, and fails on
// zero. The scans guard against accidents by trusted contributors, not against a determined one.
// They have not run: the compiler API names are recalled (RR-AF-6).

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT = 'app-flow';
const j = (...parts: string[]): string => parts.join('');

const PRODUCT_FILES: readonly string[] = [
  'app-reducer.ts',
  'app-selectors.ts',
  'app-state.ts',
  'app-types.ts',
  'event-gate.ts',
  'index.ts',
];
const TEST_FILES: readonly string[] = [
  'app-reducer.test.ts',
  'app-selectors.test.ts',
  'event-gate.test.ts',
  'explore.test.ts',
  'index.test.ts',
  'public-surface.test.ts',
  'unit-boundary.test.ts',
];

interface Finding {
  readonly rule: string;
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

type Scan = (text: string, file: string) => Finding[];

// ---- plumbing
function parse(text: string, file: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => {
    walk(child, visit);
  });
}

function base(file: string): string {
  const parts = file.replaceAll('\\', '/').split('/');
  return parts[parts.length - 1] ?? file;
}

function at(rule: string, sf: ts.SourceFile, node: ts.Node, detail: string): Finding {
  const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  return { rule, file: sf.fileName, line, detail };
}

/** The name of the function declaration or const arrow that contains the node, or null. */
function enclosingFunction(node: ts.Node): string | null {
  let current: ts.Node | undefined = node.parent;
  while (current !== undefined) {
    if (ts.isFunctionDeclaration(current) && current.name !== undefined) return current.name.text;
    if (
      (ts.isArrowFunction(current) || ts.isFunctionExpression(current)) &&
      ts.isVariableDeclaration(current.parent) &&
      ts.isIdentifier(current.parent.name)
    ) {
      return current.parent.name.text;
    }
    current = current.parent;
  }
  return null;
}

function scanner(rule: string, visit: (n: ts.Node, sf: ts.SourceFile, out: Finding[]) => void): Scan {
  return (text, file) => {
    const sf = parse(text, file);
    const out: Finding[] = [];
    walk(sf, (n) => {
      visit(n, sf, out);
    });
    return out.map((f) => ({ ...f, rule }));
  };
}

// ---- ST-AF-1: closed imports and re-exports
interface Allowed {
  readonly values: readonly string[];
  readonly types: readonly string[];
}
const NAMES_STATE: readonly string[] = [
  'DISPOSE_ROUND',
  'NO_EFFECTS',
  'RELEASE_LOCK',
  'REQUEST_LOCK',
  'RESET_ROUND',
  'beginLoad',
  'done',
  'effects',
  'endedOf',
  'focus',
  'loadingOf',
  'lockLostOf',
  'menuChild',
  'pausedOf',
  'plain',
  'playReturn',
  'same',
  'sameSession',
  'startRound',
  'withDismissed',
  'withSession',
  'withStorage',
];
const BARREL_TYPES: readonly string[] = [
  'AppEffect',
  'AppEvent',
  'AppState',
  'FocusTarget',
  'GameView',
  'LoadingProgress',
  'PauseReason',
  'PauseState',
  'PauseView',
  'ReduceResult',
  'RoundResultView',
  'Screen',
];
const MATRIX: Readonly<Record<string, Readonly<Record<string, Allowed>>>> = {
  'app-types.ts': {
    '../maps/index': { values: [], types: ['MAP_CATALOG', 'MapId'] },
    '../match-setup/index': { values: [], types: ['SessionConfig'] },
    '../settings/index': { values: [], types: ['StorageStatus'] },
    '../round-engine/index': { values: [], types: ['GameView', 'RoundResultView'] },
  },
  'app-state.ts': {
    '../maps/index': { values: [], types: ['MapId'] },
    '../match-setup/index': { values: [], types: ['SessionConfig'] },
    './app-types': {
      values: [],
      types: [
        'AppEffect',
        'AppState',
        'FocusTarget',
        'LoadingProgress',
        'PauseReason',
        'PauseState',
        'PauseView',
        'ReduceResult',
        'RoundResultView',
        'Screen',
        'StorageStatus',
      ],
    },
  },
  'event-gate.ts': {
    './app-types': { values: [], types: ['AppEvent', 'RoundResultView', 'StorageStatus'] },
  },
  'app-reducer.ts': {
    '../maps/index': { values: ['MAP_CATALOG'], types: ['MapId'] },
    '../match-setup/index': { values: ['resolveSessionConfig'], types: ['SessionConfig'] },
    './app-state': { values: NAMES_STATE, types: ['PlayScreen'] },
    './app-types': {
      values: ['APP_CONFIG'],
      types: [
        'AppEvent',
        'AppState',
        'Catalog',
        'FocusTarget',
        'PauseState',
        'ReduceResult',
        'Screen',
        'StorageStatus',
      ],
    },
    './event-gate': { values: ['decodeEvent'], types: ['DecodedEvent'] },
  },
  'app-selectors.ts': {
    './app-types': { values: [], types: ['AppState', 'FocusTarget'] },
  },
  'index.ts': {
    './app-reducer': { values: ['reduce', 'initialAppState'], types: [] },
    './app-selectors': {
      values: ['focusTargetFor', 'isSimulationRunning', 'loadingPercent', 'storageNoticeVisible'],
      types: [],
    },
    './app-types': { values: [], types: BARREL_TYPES },
  },
};

function checkNames(
  rule: string,
  sf: ts.SourceFile,
  decl: ts.Node,
  declTypeOnly: boolean,
  elements: ReadonlyArray<ts.ImportSpecifier | ts.ExportSpecifier>,
  allowed: Allowed,
  out: Finding[],
): void {
  for (const element of elements) {
    const name = (element.propertyName ?? element.name).text;
    const typeOnly = declTypeOnly || element.isTypeOnly;
    if (allowed.types.includes(name)) {
      if (!typeOnly) out.push(at(rule, sf, element, 'type-only name without the type keyword: ' + name));
    } else if (!allowed.values.includes(name)) {
      out.push(at(rule, sf, decl, 'name that is not allowed: ' + name));
    }
  }
}

const scanImports: Scan = (text, file) => {
  const sf = parse(text, file);
  const rule = 'ST-AF-1';
  const allowedFor = MATRIX[base(file)] ?? {};
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isImportDeclaration(n)) {
      const spec = ts.isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : '';
      const allowed = allowedFor[spec];
      const clause = n.importClause;
      if (allowed === undefined) out.push(at(rule, sf, n, 'specifier that is not allowed: ' + spec));
      else if (clause === undefined) out.push(at(rule, sf, n, 'side-effect import'));
      else if (clause.name !== undefined) out.push(at(rule, sf, n, 'default import'));
      else if (clause.namedBindings === undefined || !ts.isNamedImports(clause.namedBindings)) {
        out.push(at(rule, sf, n, 'namespace import'));
      } else {
        checkNames(rule, sf, n, clause.isTypeOnly, clause.namedBindings.elements, allowed, out);
      }
    } else if (ts.isExportDeclaration(n) && n.moduleSpecifier !== undefined) {
      const spec = ts.isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : '';
      const allowed = allowedFor[spec];
      if (allowed === undefined) out.push(at(rule, sf, n, 'specifier that is not allowed: ' + spec));
      else if (n.exportClause === undefined || !ts.isNamedExports(n.exportClause)) {
        out.push(at(rule, sf, n, 'export star or namespace export'));
      } else {
        checkNames(rule, sf, n, n.isTypeOnly, n.exportClause.elements, allowed, out);
      }
    } else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      out.push(at(rule, sf, n, 'dynamic import'));
    } else if (ts.isMetaProperty(n)) {
      out.push(at(rule, sf, n, 'import.meta or new.target'));
    }
  });
  return out;
};

// ---- ST-AF-2: forbidden identifiers outside name positions
const FORBIDDEN: readonly string[] = [
  j('win', 'dow'),
  j('docu', 'ment'),
  'self',
  j('global', 'This'),
  j('navi', 'gator'),
  j('local', 'Storage'),
  j('session', 'Storage'),
  j('fe', 'tch'),
  j('XMLHttp', 'Request'),
  j('Web', 'Socket'),
  j('Event', 'Source'),
  j('set', 'Timeout'),
  j('set', 'Interval'),
  j('request', 'AnimationFrame'),
  'Date',
  j('perfor', 'mance'),
  j('cry', 'pto'),
  j('con', 'sole'),
  j('JS', 'ON'),
  j('Pro', 'xy'),
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  'Symbol',
  'Promise',
  j('ev', 'al'),
  'Function',
  j('proc', 'ess'),
  j('requ', 'ire'),
  'Intl',
  'Math',
  'Reflect',
];

function isNamePosition(n: ts.Identifier): boolean {
  const p = n.parent;
  if (ts.isPropertyAccessExpression(p) && p.name === n) return true;
  if (ts.isQualifiedName(p) && p.right === n) return true;
  if (
    (ts.isPropertyAssignment(p) ||
      ts.isPropertySignature(p) ||
      ts.isPropertyDeclaration(p) ||
      ts.isMethodDeclaration(p) ||
      ts.isMethodSignature(p) ||
      ts.isEnumMember(p)) &&
    p.name === n
  ) {
    return true;
  }
  if (ts.isBindingElement(p) && p.propertyName === n) return true;
  return ts.isImportSpecifier(p) || ts.isExportSpecifier(p);
}

const scanIdentifiers = scanner('ST-AF-2', (n, sf, out) => {
  if (!ts.isIdentifier(n) || isNamePosition(n) || !FORBIDDEN.includes(n.text)) return;
  if (n.text === 'Reflect' && enclosingFunction(n) === 'readProp') return;
  out.push(at('ST-AF-2', sf, n, 'forbidden identifier: ' + n.text));
});

// ---- ST-AF-3: members of the global namespaces
const MEMBERS: Readonly<Record<string, { readonly member: string; readonly inside: string | null }>> = {
  Object: { member: 'freeze', inside: null },
  Number: { member: 'isInteger', inside: null },
  Array: { member: 'isArray', inside: 'isEmptyList' },
  Reflect: { member: 'get', inside: 'readProp' },
};

const scanMembers = scanner('ST-AF-3', (n, sf, out) => {
  if (
    ts.isElementAccessExpression(n) &&
    ts.isIdentifier(n.expression) &&
    Object.hasOwn(MEMBERS, n.expression.text)
  ) {
    out.push(at('ST-AF-3', sf, n, 'element access on ' + n.expression.text));
    return;
  }
  if (!ts.isPropertyAccessExpression(n) || !ts.isIdentifier(n.expression)) return;
  if (!Object.hasOwn(MEMBERS, n.expression.text)) return;
  const spec = MEMBERS[n.expression.text];
  if (spec === undefined) return;
  if (n.name.text !== spec.member) {
    out.push(at('ST-AF-3', sf, n, 'member not allowed: ' + n.expression.text + '.' + n.name.text));
  } else if (spec.inside !== null && enclosingFunction(n) !== spec.inside) {
    out.push(at('ST-AF-3', sf, n, n.expression.text + '.' + n.name.text + ' outside ' + spec.inside));
  }
});

// ---- ST-AF-4: no throw, no try outside the two readers, no class, new, this, async
const TRY_HOMES: readonly string[] = ['readProp', 'isEmptyList'];
const scanStatements = scanner('ST-AF-4', (n, sf, out) => {
  if (ts.isThrowStatement(n)) out.push(at('ST-AF-4', sf, n, 'throw'));
  if (ts.isTryStatement(n)) {
    const home = enclosingFunction(n);
    if (home === null || !TRY_HOMES.includes(home)) out.push(at('ST-AF-4', sf, n, 'try outside the readers'));
    if (n.finallyBlock !== undefined) out.push(at('ST-AF-4', sf, n, 'finally'));
    if (n.catchClause !== undefined && n.catchClause.variableDeclaration !== undefined) {
      out.push(at('ST-AF-4', sf, n, 'catch binding'));
    }
  }
  const kinds: ReadonlyArray<readonly [ts.SyntaxKind, string]> = [
    [ts.SyntaxKind.NewExpression, 'new'],
    [ts.SyntaxKind.ThisKeyword, 'this'],
    [ts.SyntaxKind.SuperKeyword, 'super'],
    [ts.SyntaxKind.ClassDeclaration, 'class'],
    [ts.SyntaxKind.ClassExpression, 'class'],
    [ts.SyntaxKind.AwaitExpression, 'await'],
    [ts.SyntaxKind.YieldExpression, 'yield'],
    [ts.SyntaxKind.AsyncKeyword, 'async'],
  ];
  for (const [kind, label] of kinds) if (n.kind === kind) out.push(at('ST-AF-4', sf, n, label));
});

// ---- ST-AF-5: no loop, no recursion, no spread, no destructuring of event values
function callGraphCycle(sf: ts.SourceFile): string | null {
  const calls = new Map<string, Set<string>>();
  for (const s of sf.statements) {
    if (!ts.isFunctionDeclaration(s) || s.name === undefined) continue;
    const callees = new Set<string>();
    walk(s, (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) callees.add(n.expression.text);
    });
    calls.set(s.name.text, callees);
  }
  const state = new Map<string, number>();
  const visit = (name: string): string | null => {
    state.set(name, 1);
    for (const callee of calls.get(name) ?? []) {
      if (!calls.has(callee)) continue;
      const seen = state.get(callee);
      if (seen === 1) return name + ' -> ' + callee;
      if (seen === undefined) {
        const cycle = visit(callee);
        if (cycle !== null) return cycle;
      }
    }
    state.set(name, 2);
    return null;
  };
  for (const name of calls.keys()) {
    if (state.get(name) === undefined) {
      const cycle = visit(name);
      if (cycle !== null) return cycle;
    }
  }
  return null;
}

const scanControl: Scan = (text, file) => {
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (
      ts.isForStatement(n) ||
      ts.isWhileStatement(n) ||
      ts.isDoStatement(n) ||
      ts.isForInStatement(n) ||
      ts.isForOfStatement(n)
    ) {
      out.push(at('ST-AF-5', sf, n, 'loop'));
    }
    if (ts.isSpreadElement(n) || ts.isSpreadAssignment(n)) out.push(at('ST-AF-5', sf, n, 'spread'));
    if (base(file) === 'event-gate.ts' && (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n))) {
      out.push(at('ST-AF-5', sf, n, 'destructuring in the gate'));
    }
    if (ts.isBinaryExpression(n)) {
      const kind = n.operatorToken.kind;
      if (kind === ts.SyntaxKind.InKeyword) out.push(at('ST-AF-5', sf, n, 'in operator'));
      if (kind === ts.SyntaxKind.CommaToken) out.push(at('ST-AF-5', sf, n, 'comma operator'));
    }
    if (ts.isDeleteExpression(n)) out.push(at('ST-AF-5', sf, n, 'delete'));
    if (ts.isWithStatement(n)) out.push(at('ST-AF-5', sf, n, 'with'));
  });
  const cycle = callGraphCycle(sf);
  if (cycle !== null) out.push({ rule: 'ST-AF-5', file, line: 1, detail: 'recursion: ' + cycle });
  return out;
};

// ---- ST-AF-6: top-level statements
function simpleInitializer(e: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) {
    return simpleInitializer(e.expression);
  }
  if (
    ts.isStringLiteral(e) ||
    ts.isNumericLiteral(e) ||
    ts.isNoSubstitutionTemplateLiteral(e) ||
    ts.isIdentifier(e) ||
    ts.isArrowFunction(e) ||
    ts.isFunctionExpression(e) ||
    e.kind === ts.SyntaxKind.TrueKeyword ||
    e.kind === ts.SyntaxKind.FalseKeyword ||
    e.kind === ts.SyntaxKind.NullKeyword
  ) {
    return true;
  }
  if (ts.isPrefixUnaryExpression(e)) return simpleInitializer(e.operand);
  if (ts.isArrayLiteralExpression(e)) return e.elements.every((x) => simpleInitializer(x));
  if (ts.isObjectLiteralExpression(e)) {
    return e.properties.every((p) => ts.isPropertyAssignment(p) && simpleInitializer(p.initializer));
  }
  if (ts.isCallExpression(e)) {
    const callee = e.expression;
    const isFreeze =
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      callee.expression.text === 'Object' &&
      callee.name.text === 'freeze';
    return isFreeze && e.arguments.every((x) => simpleInitializer(x));
  }
  return false;
}

const scanTopLevel: Scan = (text, file) => {
  const sf = parse(text, file);
  const out: Finding[] = [];
  for (const s of sf.statements) {
    if (
      ts.isImportDeclaration(s) ||
      ts.isExportDeclaration(s) ||
      ts.isTypeAliasDeclaration(s) ||
      ts.isInterfaceDeclaration(s) ||
      ts.isFunctionDeclaration(s)
    ) {
      continue;
    }
    if (ts.isVariableStatement(s)) {
      const isConst = (s.declarationList.flags & ts.NodeFlags.Const) !== 0;
      if (!isConst) out.push(at('ST-AF-6', sf, s, 'let or var at the top level'));
      for (const d of s.declarationList.declarations) {
        if (d.initializer === undefined || !simpleInitializer(d.initializer)) {
          out.push(at('ST-AF-6', sf, d, 'top-level initialiser that is not a literal or a frozen literal'));
        }
      }
      continue;
    }
    out.push(at('ST-AF-6', sf, s, 'top-level statement of kind ' + ts.SyntaxKind[s.kind]));
  }
  return out;
};

// ---- ST-AF-7: type escapes
const scanEscapes = scanner('ST-AF-7', (n, sf, out) => {
  if (n.kind === ts.SyntaxKind.AnyKeyword) out.push(at('ST-AF-7', sf, n, 'any'));
  if (ts.isNonNullExpression(n)) out.push(at('ST-AF-7', sf, n, 'non-null assertion'));
  if (ts.isTypeAssertionExpression(n)) out.push(at('ST-AF-7', sf, n, 'angle-bracket cast'));
  if (ts.isAsExpression(n)) {
    const t = n.type;
    const isConst = ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName) && t.typeName.text === 'const';
    if (!isConst) out.push(at('ST-AF-7', sf, n, 'as that is not as const'));
  }
  if (ts.isEnumDeclaration(n)) out.push(at('ST-AF-7', sf, n, 'enum'));
  if (ts.isModuleDeclaration(n)) out.push(at('ST-AF-7', sf, n, 'namespace or module'));
  if (ts.isParameter(n)) {
    const modifiers = ts.getModifiers(n);
    if (modifiers !== undefined && modifiers.length > 0) out.push(at('ST-AF-7', sf, n, 'parameter property'));
  }
});

// ---- ST-AF-8: literal keys only, no prototype names
const PROTO_NAMES: readonly string[] = [
  j('__pro', 'to__'),
  j('proto', 'type'),
  j('const', 'ructor'),
  j('setProto', 'typeOf'),
  j('getProto', 'typeOf'),
  j('define', 'Property'),
];
const scanKeys = scanner('ST-AF-8', (n, sf, out) => {
  if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'readProp') {
    const key = n.arguments[1];
    if (n.arguments.length !== 2 || key === undefined || !ts.isStringLiteral(key)) {
      out.push(at('ST-AF-8', sf, n, 'readProp without two arguments and a string-literal key'));
    }
  }
  if (ts.isElementAccessExpression(n)) {
    const arg = n.argumentExpression;
    if (!ts.isStringLiteral(arg) && !ts.isNumericLiteral(arg)) {
      out.push(at('ST-AF-8', sf, n, 'element access with a computed key'));
    }
  }
  if (ts.isPropertyAccessExpression(n) && PROTO_NAMES.includes(n.name.text)) {
    out.push(at('ST-AF-8', sf, n, 'prototype name: ' + n.name.text));
  }
  if (ts.isPropertyAssignment(n) && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name))) {
    if (PROTO_NAMES.includes(n.name.text)) out.push(at('ST-AF-8', sf, n, 'prototype name as a key'));
  }
});

// ---- ST-AF-10: directive and bypass comments (read from trivia), skipped and focused tests
const DIRECTIVES: readonly RegExp[] = [
  new RegExp(j('eslint-', 'disable')),
  new RegExp(j('eslint-', 'enable')),
  new RegExp(j('eslint-', 'env')),
  new RegExp('^\\s*' + j('eslint', '\\s')),
  new RegExp(j('@ts-', 'ignore')),
  new RegExp(j('@ts-', 'nocheck')),
  new RegExp(j('@ts-', 'expect-error')),
  new RegExp(j('v', '8 ignore')),
  new RegExp(j('c', '8 ignore')),
  new RegExp(j('istan', 'bul ignore')),
];
const TEST_ROOTS: readonly string[] = ['it', 'test', 'describe'];
const TEST_MODIFIERS: readonly string[] = ['skip', 'todo', 'only'];
const TEST_ALIASES: readonly string[] = ['xit', 'fit', 'xdescribe', 'fdescribe', 'xtest'];

const scanDirectives: Scan = (text, file) => {
  const sf = parse(text, file);
  const out: Finding[] = [];
  const seen = new Set<number>();
  const take = (ranges: ts.CommentRange[] | undefined): void => {
    for (const r of ranges ?? []) {
      if (seen.has(r.pos)) continue;
      seen.add(r.pos);
      const body = text.slice(r.pos + 2, r.end).replace(/\*\/$/, '');
      if (DIRECTIVES.some((d) => d.test(body))) {
        out.push({ rule: 'ST-AF-10', file, line: sf.getLineAndCharacterOfPosition(r.pos).line + 1, detail: 'directive comment' });
      }
    }
  };
  walk(sf, (n) => {
    take(ts.getLeadingCommentRanges(text, n.getFullStart()));
    take(ts.getTrailingCommentRanges(text, n.getEnd()));
    if (file.endsWith('.test.ts')) {
      if (
        ts.isPropertyAccessExpression(n) &&
        ts.isIdentifier(n.expression) &&
        TEST_ROOTS.includes(n.expression.text) &&
        TEST_MODIFIERS.includes(n.name.text)
      ) {
        out.push(at('ST-AF-10', sf, n, 'skipped, todo or focused test'));
      }
      if (ts.isIdentifier(n) && TEST_ALIASES.includes(n.text) && !isNamePosition(n)) {
        out.push(at('ST-AF-10', sf, n, 'skipped or focused test alias'));
      }
    }
  });
  take(ts.getLeadingCommentRanges(text, sf.endOfFileToken.getFullStart()));
  return out;
};

// ---- ST-AF-14, ST-AF-15, ST-AF-16
function resolverCalls(text: string, file: string): { findings: Finding[]; count: number } {
  const sf = parse(text, file);
  const findings: Finding[] = [];
  let count = 0;
  walk(sf, (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'resolveSessionConfig') {
      count += 1;
      if (base(file) !== 'app-reducer.ts' || enclosingFunction(n) !== 'resolved') {
        findings.push(at('ST-AF-14', sf, n, 'resolveSessionConfig called outside resolved'));
      }
    }
  });
  return { findings, count };
}

const STATE_KEYS: readonly string[] = [
  'screen',
  'returnTo',
  'pause',
  'session',
  'storage',
  'loading',
  'result',
  'storageNoticeDismissed',
];
const STATE_HOMES: readonly string[] = ['build', 'withStorage', 'withDismissed', 'withSession', 'initialAppStateWith'];

function keyNames(o: ts.ObjectLiteralExpression): string[] {
  const names: string[] = [];
  for (const p of o.properties) {
    if ((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && ts.isIdentifier(p.name)) {
      names.push(p.name.text);
    } else {
      names.push('?');
    }
  }
  return names;
}

function stateLiterals(
  text: string,
  file: string,
): { findings: Finding[]; state: number; pause: number; loading: number } {
  const sf = parse(text, file);
  const findings: Finding[] = [];
  let state = 0;
  let pause = 0;
  let loading = 0;
  walk(sf, (n) => {
    if (!ts.isObjectLiteralExpression(n)) return;
    const names = keyNames(n);
    const home = enclosingFunction(n);
    if (names.includes('screen') && names.includes('storageNoticeDismissed')) {
      state += 1;
      const decl = n.parent;
      const annotated =
        ts.isVariableDeclaration(decl) &&
        decl.type !== undefined &&
        ts.isTypeReferenceNode(decl.type) &&
        ts.isIdentifier(decl.type.typeName) &&
        decl.type.typeName.text === 'AppState';
      if (home === null || !STATE_HOMES.includes(home)) findings.push(at('ST-AF-15', sf, n, 'state literal outside the builders'));
      if (!annotated) findings.push(at('ST-AF-15', sf, n, 'state literal without the AppState annotation'));
      if (names.join() !== STATE_KEYS.join()) findings.push(at('ST-AF-15', sf, n, 'state literal keys: ' + names.join()));
    }
    if (names.join() === 'reason,view,resuming') {
      pause += 1;
      if (home !== 'pausedOf') findings.push(at('ST-AF-15', sf, n, 'pause literal outside pausedOf'));
    }
    if (names.join() === 'done,total') {
      loading += 1;
      if (home !== 'loadingOf') findings.push(at('ST-AF-15', sf, n, 'loading literal outside loadingOf'));
    }
  });
  return { findings, state, pause, loading };
}

const PREDICATE_HOMES: readonly string[] = ['isStorageStatus', 'isRoundResult'];
const scanPredicates = scanner('ST-AF-16', (n, sf, out) => {
  if (!ts.isTypePredicateNode(n)) return;
  if (n.assertsModifier !== undefined) out.push(at('ST-AF-16', sf, n, 'assertion signature'));
  const home = n.parent !== undefined && ts.isFunctionDeclaration(n.parent) ? n.parent.name?.text : undefined;
  if (base(sf.fileName) !== 'event-gate.ts' || home === undefined || !PREDICATE_HOMES.includes(home)) {
    out.push(at('ST-AF-16', sf, n, 'type predicate outside the two allowed'));
  }
});

// ---- ST-AF-13: the closed name lists against the unions, from the syntax tree
function listMembers(sf: ts.SourceFile, name: string): string[] | null {
  let found: string[] | null = null;
  walk(sf, (n) => {
    if (!ts.isVariableDeclaration(n) || !ts.isIdentifier(n.name) || n.name.text !== name) return;
    let e: ts.Expression | undefined = n.initializer;
    if (e === undefined || !ts.isCallExpression(e)) return;
    e = e.arguments[0];
    while (e !== undefined && (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isParenthesizedExpression(e))) {
      e = e.expression;
    }
    if (e !== undefined && ts.isArrayLiteralExpression(e)) {
      found = e.elements.flatMap((x) => (ts.isStringLiteral(x) ? [x.text] : ['?']));
    }
  });
  return found;
}

function unionTypes(sf: ts.SourceFile, name: string): string[] | null {
  let found: string[] | null = null;
  walk(sf, (n) => {
    if (!ts.isTypeAliasDeclaration(n) || n.name.text !== name || !ts.isUnionTypeNode(n.type)) return;
    found = n.type.types.flatMap((member) => {
      if (!ts.isTypeLiteralNode(member)) return ['?'];
      for (const m of member.members) {
        if (
          ts.isPropertySignature(m) &&
          ts.isIdentifier(m.name) &&
          m.name.text === 'type' &&
          m.type !== undefined &&
          ts.isLiteralTypeNode(m.type) &&
          ts.isStringLiteral(m.type.literal)
        ) {
          return [m.type.literal.text];
        }
      }
      return ['?'];
    });
  });
  return found;
}

function parityFindings(text: string): string[] {
  const sf = parse(text, 'app-types.ts');
  const out: string[] = [];
  const pairs: ReadonlyArray<readonly [string, string, number]> = [
    ['EVENT_NAMES', 'AppEvent', 27],
    ['EFFECT_NAMES', 'AppEffect', 7],
  ];
  for (const [list, union, count] of pairs) {
    const names = listMembers(sf, list);
    const members = unionTypes(sf, union);
    if (names === null || members === null) {
      out.push(list + ' or ' + union + ' not found');
      continue;
    }
    if (names.length !== count || members.length !== count) out.push(list + ' count ' + names.length + '/' + members.length);
    if ([...names].sort().join() !== [...members].sort().join()) out.push(list + ' differs from ' + union);
  }
  const sizes: ReadonlyArray<readonly [string, number]> = [
    ['SCREENS', 13],
    ['PAUSE_REASONS', 2],
    ['PAUSE_VIEWS', 4],
    ['FOCUS_TARGETS', 13],
  ];
  for (const [list, size] of sizes) {
    const names = listMembers(sf, list);
    if (names === null || names.length !== size) out.push(list + ' size ' + String(names?.length));
  }
  return out;
}

// ---- inventory (ST-AF-9)
function inventoryFindings(names: readonly string[]): string[] {
  const expected = [...PRODUCT_FILES, ...TEST_FILES].sort();
  const actual = [...names].sort();
  const out: string[] = [];
  for (const n of actual) if (!expected.includes(n)) out.push('unexpected file ' + n);
  for (const n of expected) if (!actual.includes(n)) out.push('missing file ' + n);
  return out;
}

// ---- fixtures: a helper that builds import-looking text from fragments
const imp = (names: string, ...specifier: string[]): string =>
  j('import ', names, ' fr', 'om ', "'", specifier.join(''), "';");
const impType = (names: string, ...specifier: string[]): string =>
  j('import type ', names, ' fr', 'om ', "'", specifier.join(''), "';");

interface Fixture {
  readonly text: string;
  readonly file: string;
}
interface RuleCase {
  readonly id: string;
  readonly test: string;
  readonly scan: Scan;
  readonly flagged: readonly Fixture[];
  readonly passing: readonly Fixture[];
  readonly files: readonly string[];
}

const f = (text: string, file = 'app-reducer.ts'): Fixture => ({ text, file });

const CASES: readonly RuleCase[] = [
  {
    id: 'ST-AF-1',
    test: 'T-AF-120',
    scan: scanImports,
    files: PRODUCT_FILES,
    flagged: [
      f(imp('{ validateMap }', '.', '.', '/maps/index')),
      f(imp('{ MAP_CATALOG }', '.', '.', '/maps')),
      f(imp('* as m', '.', '.', '/maps/index')),
      f(imp('{ MapId }', '.', '.', '/maps/index')),
      f(imp('x', '.', '.', '/maps/index')),
      f(j("import '", '.', '.', "/maps/index';")),
      f(j('const m = import', "('", '.', '.', "/maps/index')")),
      f(j('const m = import', '.meta;')),
      f(j('export * fr', "om '", '.', "/app-state';")),
      f(imp('{ reduce }', '.', '.', '/game-runtime/index'), 'index.ts'),
    ],
    passing: [
      f(imp('{ MAP_CATALOG }', '.', '.', '/maps/index') + impType('{ MapId }', '.', '.', '/maps/index')),
      f(j("import { type MapId } fr", "om '", '.', '.', "/maps/index';")),
      f(j("export { reduce } fr", "om '", '.', "/app-reducer';"), 'index.ts'),
    ],
  },
  {
    id: 'ST-AF-2',
    test: 'T-AF-121',
    scan: scanIdentifiers,
    files: PRODUCT_FILES,
    flagged: [
      f('const a = ' + j('win', 'dow') + ';'),
      f(j('fe', 'tch') + '(x);'),
      f('const a = ' + j('Ma', 'th') + '.abs(1);'),
      f('const a = new ' + j('Ma', 'p') + '();'),
      f('const a = ' + j('Ref', 'lect') + '.get(x, y);'),
    ],
    passing: [
      f('const a = "' + j('win', 'dow') + '"; // ' + j('fe', 'tch')),
      f('const a = { ' + j('con', 'sole') + ': 1 }; a.' + j('Ma', 'th') + ';'),
      f('function readProp(o: unknown, k: string): unknown { return ' + j('Ref', 'lect') + '.get(o as object, k); }'),
    ],
  },
  {
    id: 'ST-AF-3',
    test: 'T-AF-122',
    scan: scanMembers,
    files: PRODUCT_FILES,
    flagged: [
      f('Object.keys(x);'),
      f('Number.isFinite(x);'),
      f('function reduce() { return Array.isArray(x); }'),
      f("Object['freeze'](x);"),
      f('function f() { return Reflect.get(x, y); }'),
    ],
    passing: [
      f('Object.freeze(x); Number.isInteger(y);'),
      f('function isEmptyList(v: unknown) { return Array.isArray(v); }'),
      f('function readProp(o: object, k: string) { return Reflect.get(o, k); }'),
    ],
  },
  {
    id: 'ST-AF-4',
    test: 'T-AF-123',
    scan: scanStatements,
    files: PRODUCT_FILES,
    flagged: [
      f('function f() { throw 1; }'),
      f('function f() { try { g(); } catch { h(); } }'),
      f('function readProp() { try { g(); } catch (e) { h(); } }'),
      f('function readProp() { try { g(); } catch { h(); } finally { i(); } }'),
      f('const a = new Foo();'),
      f('class A {}'),
      f('async function g() { await h(); }'),
      f('function* g() { yield 1; }'),
      f('const o = { f() { return this; } };'),
    ],
    passing: [f('function readProp() { try { g(); } catch { return undefined; } }'), f('function isEmptyList() { try { g(); } catch { return false; } }')],
  },
  {
    id: 'ST-AF-5',
    test: 'T-AF-124',
    scan: scanControl,
    files: PRODUCT_FILES,
    flagged: [
      f('for (let i = 0; i < 3; i += 1) { g(); }'),
      f('while (x) { g(); }'),
      f('for (const a of b) { g(); }'),
      f('const o = { ...e };'),
      f('const l = [...e];'),
      f('g(...l);'),
      f('function a() { b(); } function b() { a(); }'),
      f('function a() { a(); }'),
      f('const { type } = e;', 'event-gate.ts'),
      f("const t = 'a' in o;"),
      f('delete o.a;'),
    ],
    passing: [
      f('function effects(...list: number[]) { return Object.freeze(list); }'),
      f('const { done, total } = progress;', 'app-selectors.ts'),
      f('function a() { b(); } function b() { c(); } function c() {}'),
    ],
  },
  {
    id: 'ST-AF-6',
    test: 'T-AF-125',
    scan: scanTopLevel,
    files: PRODUCT_FILES,
    flagged: [
      f('let counter = 0;'),
      f('var counter = 0;'),
      f('const a = compute();'),
      f('g();'),
      f('const a = Object.freeze(compute());'),
      f('const a = new Foo();'),
      f('const a = { b: g() };'),
    ],
    passing: [
      f('const NO_EFFECTS = Object.freeze([]);'),
      f("export const A = Object.freeze(['x', 'y'] as const satisfies readonly string[]);"),
      f('const B = Object.freeze({ type: "X" } as const); const C = B; const D = () => 1; type T = number;'),
    ],
  },
  {
    id: 'ST-AF-7',
    test: 'T-AF-126',
    scan: scanEscapes,
    files: PRODUCT_FILES,
    flagged: [
      f('const a = x as AppState;'),
      f('const a: ' + j('an', 'y') + ' = 1;'),
      f('const a = x!;'),
      f('const a = <number>x;'),
      f('enum E { A }'),
      f('namespace N {}'),
      f('function f(public x: number) {}'),
    ],
    passing: [f('const a = { type: "x" } as const; const b = [1] as const;'), f('const c = 1 satisfies number;')],
  },
  {
    id: 'ST-AF-8',
    test: 'T-AF-127',
    scan: scanKeys,
    files: PRODUCT_FILES,
    flagged: [
      f('readProp(e, key);', 'event-gate.ts'),
      f("readProp(e);", 'event-gate.ts'),
      f("readProp(e, 'a', 'b');", 'event-gate.ts'),
      f('const v = TABLE[type];'),
      f('const v = obj.' + j('const', 'ructor') + ';'),
      f('const v = { ' + j('__pro', 'to__') + ': 1 };'),
      f('Object.' + j('define', 'Property') + '(a, b, c);'),
    ],
    passing: [f("readProp(e, 'type'); const v = a[0]; const w = a['k'];", 'event-gate.ts')],
  },
  {
    id: 'ST-AF-10',
    test: 'T-AF-128',
    scan: scanDirectives,
    files: [...PRODUCT_FILES, ...TEST_FILES],
    flagged: [
      f('// ' + j('eslint-', 'disable') + '-next-line no-x\nconst a = 1;'),
      f('/* ' + j('eslint-', 'disable') + ' */ const a = 1;'),
      f('/* ' + j('eslint ', 'no-x: 2') + ' */ const a = 1;'),
      f('// ' + j('@ts-', 'ignore') + '\nconst a = 1;'),
      f('// ' + j('@ts-', 'nocheck') + '\nconst a = 1;'),
      f('const a = 1; // ' + j('@ts-', 'expect-error')),
      f('/* ' + j('v', '8 ignore') + ' next */ const a = 1;'),
      f('// ' + j('istan', 'bul ignore') + ' next\nconst a = 1;'),
      f(j('it.', 'skip') + '("x", () => {});', 'a.test.ts'),
      f(j('it.', 'only') + '("x", () => {});', 'a.test.ts'),
      f(j('describe.', 'todo') + '("x");', 'a.test.ts'),
      f(j('x', 'it') + '("x", () => {});', 'a.test.ts'),
    ],
    passing: [
      f('const a = "' + j('eslint-', 'disable') + '"; // an ordinary comment'),
      f('it("x", () => {}); describe("y", () => {});', 'a.test.ts'),
      f('const word = "' + j('it.', 'skip') + '";', 'a.test.ts'),
    ],
  },
  {
    id: 'ST-AF-16',
    test: 'T-AF-135',
    scan: scanPredicates,
    files: PRODUCT_FILES,
    flagged: [
      f('function isThing(v: unknown): v is string { return true; }'),
      f('function isStorageStatus(v: unknown): v is string { return true; }', 'app-reducer.ts'),
      f('function isThird(v: unknown): v is string { return true; }', 'event-gate.ts'),
      f('function check(v: unknown): asserts v is string {}', 'event-gate.ts'),
    ],
    passing: [
      f('function isStorageStatus(v: unknown): v is string { return true; }', 'event-gate.ts'),
      f('function isRoundResult(v: unknown): v is object { return true; }', 'event-gate.ts'),
    ],
  },
];

const root = (): string => ts.sys.getCurrentDirectory().replaceAll('\\', '/');
const unitDir = (): string => root() + '/web/src/' + UNIT;
const readUnit = (name: string): string => ts.sys.readFile(unitDir() + '/' + name) ?? '';

function describeFinding(x: Finding): string {
  return x.rule + ' ' + x.file + ':' + x.line + ' ' + x.detail;
}

for (const c of CASES) {
  describe(c.id + ' (' + c.test + ')', () => {
    it('flags each flagged fixture', () => {
      expect(c.flagged.length).toBeGreaterThan(0);
      for (const fx of c.flagged) {
        expect(c.scan(fx.text, fx.file).length, fx.file + ': ' + fx.text).toBeGreaterThan(0);
      }
    });

    it('passes each passing fixture', () => {
      for (const fx of c.passing) {
        expect(c.scan(fx.text, fx.file).map(describeFinding), fx.file + ': ' + fx.text).toEqual([]);
      }
    });

    it('finds nothing in the real files and evaluates them all (T-AF-119)', () => {
      const findings: string[] = [];
      let evaluated = 0;
      for (const name of c.files) {
        const text = readUnit(name);
        expect(text.length, name).toBeGreaterThan(0);
        evaluated += 1;
        for (const x of c.scan(text, name)) findings.push(describeFinding(x));
      }
      expect(evaluated).toBe(c.files.length);
      expect(findings).toEqual([]);
    });
  });
}

describe('ST-AF-9 file inventory (T-AF-129)', () => {
  it('flags an extra file and a missing file, passes the exact list', () => {
    expect(inventoryFindings([...PRODUCT_FILES, ...TEST_FILES])).toEqual([]);
    expect(inventoryFindings([...PRODUCT_FILES, ...TEST_FILES, 'helpers.ts'])).toEqual(['unexpected file helpers.ts']);
    expect(inventoryFindings([...PRODUCT_FILES, ...TEST_FILES, '.gitkeep'])).toEqual(['unexpected file .gitkeep']);
    expect(inventoryFindings(PRODUCT_FILES.filter((n) => n !== 'index.ts').concat(TEST_FILES))).toEqual(['missing file index.ts']);
  });

  it('the real directory holds exactly the listed files', () => {
    const names = ts.sys
      .readDirectory(unitDir(), undefined, undefined, ['*'])
      .map((p) => base(p));
    expect(names.length).toBeGreaterThan(0);
    expect(ts.sys.fileExists(unitDir() + '/.gitkeep')).toBe(false);
    expect(inventoryFindings(names)).toEqual([]);
    expect(names.length).toBe(PRODUCT_FILES.length + TEST_FILES.length);
  });
});

describe('ST-AF-13 list parity (T-AF-132)', () => {
  const GOOD = [
    "export const EVENT_NAMES = Object.freeze(['A', 'B'] as const);",
    "export const EFFECT_NAMES = Object.freeze(['X'] as const);",
    "export type AppEvent = { readonly type: 'A' } | { readonly type: 'B'; readonly v: number };",
    "export type AppEffect = { readonly type: 'X' };",
  ].join('\n');

  it('flags a name in a list and not in the union, and the reverse', () => {
    const extra = GOOD.replace("['A', 'B']", "['A', 'B', 'C']");
    expect(parityFindings(extra).length).toBeGreaterThan(0);
    const missing = GOOD.replace("['A', 'B']", "['A']");
    expect(parityFindings(missing).length).toBeGreaterThan(0);
    const renamed = GOOD.replace("{ readonly type: 'B';", "{ readonly type: 'Z';");
    expect(parityFindings(renamed).length).toBeGreaterThan(0);
  });

  it('the real lists have the real sizes and equal their unions', () => {
    const text = readUnit('app-types.ts');
    expect(text.length).toBeGreaterThan(0);
    expect(parityFindings(text)).toEqual([]);
  });
});

describe('ST-AF-14 resolver choke point (T-AF-133)', () => {
  const call = (inside: string): string => 'function ' + inside + '(c: number) { return resolveSessionConfig(c, []); }';

  it('flags a second call site and a call in another file, passes the one call', () => {
    expect(resolverCalls(call('mainMenu'), 'app-reducer.ts').findings.length).toBe(1);
    expect(resolverCalls(call('resolved'), 'app-state.ts').findings.length).toBe(1);
    expect(resolverCalls(call('resolved') + call('other'), 'app-reducer.ts').count).toBe(2);
    expect(resolverCalls(call('resolved'), 'app-reducer.ts').findings).toEqual([]);
    expect(resolverCalls(call('resolved'), 'app-reducer.ts').count).toBe(1);
  });

  it('the real files call it exactly once, in resolved', () => {
    let total = 0;
    const findings: string[] = [];
    for (const name of PRODUCT_FILES) {
      const r = resolverCalls(readUnit(name), name);
      total += r.count;
      for (const x of r.findings) findings.push(describeFinding(x));
    }
    expect(findings).toEqual([]);
    expect(total).toBe(1);
  });
});

describe('ST-AF-15 state literals (T-AF-134)', () => {
  const keys = (names: readonly string[]): string => '{ ' + names.map((k) => k + ': 1').join(', ') + ' }';
  const literal = (home: string, annotation: string, names: readonly string[]): string =>
    'function ' + home + '() { const next' + annotation + ' = ' + keys(names) + '; return next; }';

  it('flags a state literal in a handler, without the annotation and with a ninth key', () => {
    expect(stateLiterals(literal('mainMenu', ': AppState', STATE_KEYS), 'app-reducer.ts').findings.length).toBeGreaterThan(0);
    expect(stateLiterals(literal('build', '', STATE_KEYS), 'app-state.ts').findings.length).toBeGreaterThan(0);
    expect(stateLiterals(literal('build', ': AppState', [...STATE_KEYS, 'extra']), 'app-state.ts').findings.length).toBeGreaterThan(0);
    expect(stateLiterals(literal('mainMenu', '', ['reason', 'view', 'resuming']), 'app-reducer.ts').findings.length).toBe(1);
    expect(stateLiterals(literal('mainMenu', '', ['done', 'total']), 'app-reducer.ts').findings.length).toBe(1);
  });

  it('passes the builders and counts the sites', () => {
    const ok = stateLiterals(literal('build', ': AppState', STATE_KEYS), 'app-state.ts');
    expect(ok.findings).toEqual([]);
    expect(ok.state).toBe(1);
    expect(stateLiterals(literal('pausedOf', '', ['reason', 'view', 'resuming']), 'app-state.ts').pause).toBe(1);
    expect(stateLiterals(literal('loadingOf', '', ['done', 'total']), 'app-state.ts').loading).toBe(1);
  });

  it('the real files hold 5 state sites, 1 pause site and 1 loading site and no finding', () => {
    let state = 0;
    let pause = 0;
    let loading = 0;
    const findings: string[] = [];
    for (const name of PRODUCT_FILES) {
      const r = stateLiterals(readUnit(name), name);
      state += r.state;
      pause += r.pause;
      loading += r.loading;
      for (const x of r.findings) findings.push(describeFinding(x));
    }
    expect(findings).toEqual([]);
    expect(state).toBe(5);
    expect(pause).toBe(1);
    expect(loading).toBe(1);
  });
});
