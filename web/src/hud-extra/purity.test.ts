// Build-time scans of the hud-extra sources (ST-HX-1 to ST-HX-9, ST-HX-13, ST-HX-14, ST-HX-17 to
// ST-HX-23; T-HX-47, T-HX-120; requirements SEC-HX-01 to SEC-HX-06, SEC-HX-13).
//
// The unit does NOT carry a copy of the shared scan kit (decision SD-HX-4): its shapes are not the
// kit's shapes (no commit block, no five-function helper block), so the rules below are written
// for this unit. Lint covers only five globals and three properties and a comment can switch it
// off, so these scans parse the sources with the TypeScript compiler API and check syntax, not
// text. Every rule is a pure function of (text, fileName). The same function runs on the real
// files and on in-memory fixtures; every rule has a fixture that must be flagged and one that must
// pass, and the real scans assert how many files they evaluated, so a scan of zero files fails.
//
// Not built in this change (the React half is undelivered, see the code summary): ST-HX-10,
// ST-HX-11, ST-HX-12 and ST-HX-24, and the React branch of ST-HX-1 and ST-HX-21 is exercised by
// fixtures only. ST-HX-15 is in public-surface.test.ts and ST-HX-16 in config.test.ts.
//
// Deviations from the wording of the design, each one stricter or equal in effect:
// - ST-HX-18: an element read of a local array is checked as "the next statement is an `if` that
//   mentions the bound name and `undefined`" (Prettier puts the two statements on two lines).
// - ST-HX-19: an exported reducer may have several returns. Each one must be Object.freeze(...), a
//   module constant, a call of a private seal function, or a conditional of those.
// - ST-HX-6: `Object.freeze` is the only call allowed in a top-level initialiser.
//
// Fixtures that contain a directive token, import text, a listed term or an absolute URL are
// assembled from fragments at run time, so this file stays clean under its own comment scan, the
// import-graph row and the repository secret and term scans. There is deliberately no shared helper
// module: a non-test file in this directory would count as product code at 0 percent.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT_DIR = 'web/src/hud-extra';
const j = (...parts: string[]): string => parts.join('');

const CORE_FILES: readonly string[] = [
  'hud-extra-config.ts',
  'hud-extra-copy.ts',
  'event-read.ts',
  'player-frame.ts',
  'radar.ts',
  'kill-feed.ts',
  'damage-indicators.ts',
  'index.ts',
];

const CORE_TESTS: readonly string[] = [
  'config.test.ts',
  'event-read.test.ts',
  'player-frame.test.ts',
  'radar.test.ts',
  'kill-feed.test.ts',
  'damage-indicators.test.ts',
  'adversarial.test.ts',
  'scenarios.test.ts',
  'hang-guard.test.ts',
  'index.test.ts',
  'purity.test.ts',
  'public-surface.test.ts',
];

const REACT_FILES: readonly string[] = [
  'radar.react.tsx',
  'kill-feed.react.tsx',
  'damage-indicators.react.tsx',
  'hud-extra.react.tsx',
  'index.react.tsx',
  'styles.dom.ts',
  'hud-extra.css',
];

const REACT_TESTS: readonly string[] = [
  'stylesheet.test.ts',
  'react-scan.test.ts',
  'markup.react.test.tsx',
];

const FIELD_NAMES: readonly string[] = [
  'tick', 'phase', 'player', 'pos', 'dir', 'bots', 'id', 'alive', 'x', 'z',
  'type', 'shotId', 'shooterId', 'targetId', 'killerId', 'headshot', 'origin',
  'entries', 'seen', 'lastTick', 'key', 'killer', 'target', 'kind', 'ordinal',
  'active', 'sourceX', 'sourceZ', 'bearingDeg', 'unattributed', 'droppedEvents',
  'you', 'bot', 'enemy', 'eliminated',
];

const BARREL_FUNCTIONS: readonly string[] = [
  'isHudExtraVisible',
  'selectRadarModel',
  'createKillFeed',
  'reduceKillFeed',
  'formatKillRow',
  'damageIndicators',
  'createIndicatorState',
  'reduceIndicators',
  'projectIndicators',
];

/** The barrel functions that return a state, a model or a list (not the boolean visibility test). */
const RETURN_FORM_FUNCTIONS: readonly string[] = BARREL_FUNCTIONS.filter((n) => n !== 'isHudExtraVisible');

const FORBIDDEN_IDENTIFIERS: ReadonlySet<string> = new Set([
  'Date', 'performance', 'setTimeout', 'setInterval', 'requestAnimationFrame', 'queueMicrotask',
  'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'navigator', 'document', 'window',
  'localStorage', 'sessionStorage', 'indexedDB', 'console', 'eval', 'Function', 'Symbol', 'Intl',
  'crypto', 'structuredClone', 'postMessage', 'addEventListener', 'JSON', 'require',
]);

const MATH_MEMBERS: ReadonlySet<string> = new Set(['abs', 'max', 'min', 'sqrt']);
const NUMBER_MEMBERS: ReadonlySet<string> = new Set([
  'isFinite', 'isInteger', 'isSafeInteger', 'MAX_SAFE_INTEGER', 'MAX_VALUE',
]);

const DIRECTIVE_TOKENS: readonly string[] = [
  'eslint' + '-disable',
  'eslint' + '-enable',
  '@ts' + '-ignore',
  '@ts' + '-nocheck',
  '@ts' + '-expect-error',
  'istanbul' + ' ignore',
  'c8' + ' ignore',
  'v8' + ' ignore',
];

const BANNED_METHODS: ReadonlySet<string> = new Set([
  'map', 'filter', 'forEach', 'reduce', 'sort', 'slice', 'concat', 'flatMap', 'find', 'includes',
  'indexOf',
]);
const REGEX_METHODS: ReadonlySet<string> = new Set([
  'match', 'matchAll', 'replace', 'replaceAll', 'search', 'test', 'exec',
]);

interface Finding {
  readonly rule: string;
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

function show(findings: readonly Finding[]): string[] {
  return findings.map((f) => f.rule + ' ' + f.file + ':' + f.line + ' ' + f.detail);
}

function parse(text: string, file: string): ts.SourceFile {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, kind);
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => {
    walk(child, visit);
  });
}

function isTest(file: string): boolean {
  return file.endsWith('.test.ts') || file.endsWith('.test.tsx');
}

function isReact(file: string): boolean {
  return file.endsWith('.react.tsx');
}

function make(rule: string, file: string, sf: ts.SourceFile, node: ts.Node, detail: string): Finding {
  return { rule, file, line: lineOf(sf, node), detail };
}

/** The scan of one rule over the product (non-test) files only. */
function productOnly(
  rule: (text: string, file: string) => Finding[],
): (text: string, file: string) => Finding[] {
  return (text, file) => (isTest(file) ? [] : rule(text, file));
}

function specifierOf(n: ts.Node): string | null {
  if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier !== undefined) {
    return ts.isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : '(non-literal)';
  }
  if (ts.isImportTypeNode(n)) {
    const arg = n.argument;
    return ts.isLiteralTypeNode(arg) && ts.isStringLiteral(arg.literal) ? arg.literal.text : '(non-literal)';
  }
  return null;
}

function isTypeOnlyImport(n: ts.Node): boolean {
  if (ts.isImportDeclaration(n)) return n.importClause !== undefined && n.importClause.isTypeOnly;
  if (ts.isExportDeclaration(n)) return n.isTypeOnly;
  return ts.isImportTypeNode(n);
}

// ---- ST-HX-1: closed import set ----------------------------------------------------------------

const ROUND_ENGINE_BARREL = j('../round-engine', '/index');
const SZ_UI_REACT_BARREL = j('../sz-ui', '/index.react');
const OWN_PREFIX = './';

function st1(text: string, file: string): Finding[] {
  if (isTest(file)) return [];
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    const spec = specifierOf(n);
    if (spec !== null) {
      const own = spec.startsWith(OWN_PREFIX) && !spec.includes('..');
      const typeOfEngine = spec === ROUND_ENGINE_BARREL && isTypeOnlyImport(n);
      const szUi = isReact(file) && spec === SZ_UI_REACT_BARREL;
      if (!own && !typeOfEngine && !szUi) out.push(make('ST-HX-1', file, sf, n, 'specifier ' + spec));
    } else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      out.push(make('ST-HX-1', file, sf, n, 'dynamic import'));
    }
  });
  return out;
}

// ---- ST-HX-2: forbidden identifiers ------------------------------------------------------------

function isPropertyName(n: ts.Identifier): boolean {
  const parent = n.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === n) return true;
  if (ts.isPropertyAssignment(parent) && parent.name === n) return true;
  if (ts.isPropertySignature(parent) && parent.name === n) return true;
  if (ts.isMethodDeclaration(parent) && parent.name === n) return true;
  return false;
}

function st2(text: string, file: string): Finding[] {
  if (isTest(file)) return [];
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isIdentifier(n) && FORBIDDEN_IDENTIFIERS.has(n.text) && !isPropertyName(n)) {
      out.push(make('ST-HX-2', file, sf, n, 'identifier ' + n.text));
    }
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) {
      if (n.expression.text === 'Math' && n.name.text === 'random') {
        out.push(make('ST-HX-2', file, sf, n, 'Math.random'));
      }
    }
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      out.push(make('ST-HX-2', file, sf, n, 'dynamic import'));
    }
  });
  return out;
}

// ---- ST-HX-3: member allowlists ----------------------------------------------------------------

function st3(text: string, file: string): Finding[] {
  if (isTest(file)) return [];
  const sf = parse(text, file);
  const out: Finding[] = [];
  const allowedMath = new Set(MATH_MEMBERS);
  if (file === 'player-frame.ts') {
    allowedMath.add('atan2');
    allowedMath.add('PI');
  }
  if (file === 'damage-indicators.ts') allowedMath.add('round');
  walk(sf, (n) => {
    if (ts.isElementAccessExpression(n) && ts.isIdentifier(n.expression)) {
      if (['Math', 'Number', 'Object', 'Array', 'Reflect'].includes(n.expression.text)) {
        out.push(make('ST-HX-3', file, sf, n, 'computed member of ' + n.expression.text));
      }
    }
    if (!ts.isPropertyAccessExpression(n) || !ts.isIdentifier(n.expression)) return;
    const owner = n.expression.text;
    const member = n.name.text;
    if (owner === 'Math' && !allowedMath.has(member)) {
      out.push(make('ST-HX-3', file, sf, n, 'Math.' + member));
    } else if (owner === 'Number' && !NUMBER_MEMBERS.has(member)) {
      out.push(make('ST-HX-3', file, sf, n, 'Number.' + member));
    } else if (owner === 'Object' && member !== 'freeze') {
      out.push(make('ST-HX-3', file, sf, n, 'Object.' + member));
    } else if (owner === 'Array' && !(member === 'isArray' && file === 'event-read.ts')) {
      out.push(make('ST-HX-3', file, sf, n, 'Array.' + member));
    }
    if (member === 'toFixed' && file !== 'damage-indicators.ts') {
      out.push(make('ST-HX-3', file, sf, n, 'toFixed'));
    }
  });
  return out;
}

// ---- ST-HX-4: Reflect, try, catch only in event-read.ts ----------------------------------------

function st4(text: string, file: string): Finding[] {
  if (isTest(file)) return [];
  const sf = parse(text, file);
  const out: Finding[] = [];
  const home = file === 'event-read.ts';
  walk(sf, (n) => {
    if (ts.isIdentifier(n) && n.text === 'Reflect' && !isPropertyName(n)) {
      const parent = n.parent;
      const isGet = ts.isPropertyAccessExpression(parent) && parent.name.text === 'get';
      if (!home || !isGet) out.push(make('ST-HX-4', file, sf, n, 'Reflect outside Reflect.get in event-read.ts'));
    }
    if (ts.isTryStatement(n) && !home) out.push(make('ST-HX-4', file, sf, n, 'try'));
    if (ts.isCatchClause(n)) {
      if (!home) out.push(make('ST-HX-4', file, sf, n, 'catch'));
      if (n.variableDeclaration !== undefined) out.push(make('ST-HX-4', file, sf, n, 'catch binds a value'));
    }
  });
  return out;
}

// ---- ST-HX-5: no any, no non-null, no cast, no satisfies ---------------------------------------

function isConstAssertion(n: ts.AsExpression): boolean {
  return ts.isTypeReferenceNode(n.type) && ts.isIdentifier(n.type.typeName) && n.type.typeName.text === 'const';
}

function st5(text: string, file: string): Finding[] {
  if (isTest(file)) return [];
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (n.kind === ts.SyntaxKind.AnyKeyword) out.push(make('ST-HX-5', file, sf, n, 'any'));
    if (ts.isNonNullExpression(n)) out.push(make('ST-HX-5', file, sf, n, 'non-null assertion'));
    if (ts.isAsExpression(n) && !isConstAssertion(n)) out.push(make('ST-HX-5', file, sf, n, 'as cast'));
    if (ts.isTypeAssertionExpression(n)) out.push(make('ST-HX-5', file, sf, n, 'angle-bracket cast'));
    if (ts.isSatisfiesExpression(n)) out.push(make('ST-HX-5', file, sf, n, 'satisfies'));
  });
  return out;
}

// ---- ST-HX-6: module bodies hold only declarations ---------------------------------------------

function isFunctionBoundary(n: ts.Node): boolean {
  return (
    ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n)
  );
}

function isObjectFreeze(n: ts.CallExpression): boolean {
  const e = n.expression;
  return ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === 'Object' && e.name.text === 'freeze';
}

function st6(text: string, file: string): Finding[] {
  if (isTest(file)) return [];
  const sf = parse(text, file);
  const out: Finding[] = [];
  const initialiser = (node: ts.Node): void => {
    if (isFunctionBoundary(node)) return;
    if (ts.isCallExpression(node) && !isObjectFreeze(node)) {
      out.push(make('ST-HX-6', file, sf, node, 'top-level call other than Object.freeze'));
    }
    if (ts.isNewExpression(node)) out.push(make('ST-HX-6', file, sf, node, 'top-level new'));
    ts.forEachChild(node, initialiser);
  };
  for (const s of sf.statements) {
    if (ts.isImportDeclaration(s) || ts.isExportDeclaration(s) || ts.isInterfaceDeclaration(s)) continue;
    if (ts.isTypeAliasDeclaration(s) || ts.isFunctionDeclaration(s) || ts.isEmptyStatement(s)) continue;
    if (ts.isVariableStatement(s)) {
      const isConst = (s.declarationList.flags & ts.NodeFlags.Const) !== 0;
      if (!isConst) out.push(make('ST-HX-6', file, sf, s, 'top-level let or var'));
      for (const d of s.declarationList.declarations) {
        if (d.initializer !== undefined) initialiser(d.initializer);
      }
      continue;
    }
    out.push(make('ST-HX-6', file, sf, s, 'top-level statement ' + ts.SyntaxKind[s.kind]));
  }
  return out;
}

// ---- ST-HX-7, ST-HX-18: loops, methods, spread, destructuring ----------------------------------

function st7(text: string, file: string): Finding[] {
  if (isTest(file)) return [];
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isForOfStatement(n)) out.push(make('ST-HX-18', file, sf, n, 'for...of'));
    if (ts.isForInStatement(n)) out.push(make('ST-HX-18', file, sf, n, 'for...in'));
    if (ts.isWhileStatement(n)) out.push(make('ST-HX-18', file, sf, n, 'while'));
    if (ts.isDoStatement(n)) out.push(make('ST-HX-18', file, sf, n, 'do'));
    if (ts.isSpreadElement(n) || ts.isSpreadAssignment(n)) out.push(make('ST-HX-18', file, sf, n, 'spread'));
    if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n)) {
      out.push(make('ST-HX-18', file, sf, n, 'destructuring'));
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const callee = n.expression;
      if (BANNED_METHODS.has(callee.name.text)) {
        out.push(make('ST-HX-18', file, sf, n, 'method ' + callee.name.text));
      }
      const owner = callee.expression;
      if (ts.isIdentifier(owner) && owner.text === 'Array' && callee.name.text === 'from') {
        out.push(make('ST-HX-18', file, sf, n, 'Array.from'));
      }
    }
  });
  return out;
}

// ---- ST-HX-8: element access ------------------------------------------------------------------

function countedLoopVariables(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  walk(sf, (n) => {
    if (!ts.isForStatement(n) || n.initializer === undefined) return;
    if (!ts.isVariableDeclarationList(n.initializer)) return;
    for (const d of n.initializer.declarations) {
      if (ts.isIdentifier(d.name)) names.add(d.name.text);
    }
  });
  return names;
}

function st8(text: string, file: string): Finding[] {
  if (isTest(file)) return [];
  const sf = parse(text, file);
  const loopNames = countedLoopVariables(sf);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (!ts.isElementAccessExpression(n)) return;
    const arg = n.argumentExpression;
    const literal = ts.isNumericLiteral(arg);
    const counted = ts.isIdentifier(arg) && loopNames.has(arg.text);
    if (!literal && !counted) out.push(make('ST-HX-8', file, sf, n, 'element access with ' + arg.getText(sf)));
    if (counted && ts.isVariableDeclaration(n.parent)) {
      const decl = n.parent;
      const list = decl.parent;
      const statement = list.parent;
      const holder = statement.parent;
      if (!ts.isVariableDeclarationList(list) || !ts.isVariableStatement(statement)) return;
      if (!ts.isBlock(holder) || !ts.isIdentifier(decl.name)) return;
      const at = holder.statements.indexOf(statement);
      const next = holder.statements[at + 1];
      const bound = decl.name.text;
      const narrows =
        next !== undefined &&
        ts.isIfStatement(next) &&
        next.expression.getText(sf).includes(bound) &&
        next.expression.getText(sf).includes('undefined');
      if (!narrows) out.push(make('ST-HX-18', file, sf, n, 'element read of ' + bound + ' is not narrowed'));
    }
  });
  return out;
}

// ---- ST-HX-9: no regular expression ------------------------------------------------------------

function st9(text: string, file: string): Finding[] {
  if (isTest(file)) return [];
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isRegularExpressionLiteral(n)) out.push(make('ST-HX-9', file, sf, n, 'regular expression literal'));
    if (ts.isIdentifier(n) && n.text === 'RegExp') out.push(make('ST-HX-9', file, sf, n, 'RegExp'));
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      if (REGEX_METHODS.has(n.expression.name.text)) {
        out.push(make('ST-HX-9', file, sf, n, 'method ' + n.expression.name.text));
      }
    }
  });
  return out;
}

// ---- ST-HX-14: directive comments, found from the syntax tree ---------------------------------

function commentTexts(text: string, file: string): Array<{ text: string; line: number }> {
  const sf = parse(text, file);
  const seen = new Set<number>();
  const out: Array<{ text: string; line: number }> = [];
  const take = (ranges: readonly ts.CommentRange[] | undefined): void => {
    for (const range of ranges ?? []) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      out.push({
        text: text.slice(range.pos, range.end),
        line: sf.getLineAndCharacterOfPosition(range.pos).line + 1,
      });
    }
  };
  const visit = (node: ts.Node): void => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    take(ts.getLeadingCommentRanges(text, node.pos));
    take(ts.getTrailingCommentRanges(text, node.end));
    for (const child of node.getChildren(sf)) visit(child);
  };
  visit(sf);
  return out;
}

/** One finding per comment, whichever token it holds (ST-HX-14). Applies to tests too. */
function st14(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  for (const comment of commentTexts(text, file)) {
    const token = DIRECTIVE_TOKENS.find((t) => comment.text.includes(t));
    if (token !== undefined) out.push({ rule: 'ST-HX-14', file, line: comment.line, detail: 'directive ' + token });
  }
  return out;
}

// ---- ST-HX-17: read primitives -----------------------------------------------------------------

function readFieldNames(sf: ts.SourceFile): string[] {
  const names: string[] = [];
  for (const s of sf.statements) {
    if (!ts.isTypeAliasDeclaration(s) || s.name.text !== 'FieldName' || !ts.isUnionTypeNode(s.type)) continue;
    for (const member of s.type.types) {
      if (ts.isLiteralTypeNode(member) && ts.isStringLiteral(member.literal)) names.push(member.literal.text);
    }
  }
  return names;
}

function st17(text: string, file: string): Finding[] {
  const sf = parse(text, file);
  const out: Finding[] = [];
  if (file === 'event-read.ts') {
    const names = readFieldNames(sf);
    if (names.length !== FIELD_NAMES.length || [...names].sort().join() !== [...FIELD_NAMES].sort().join()) {
      out.push({ rule: 'ST-HX-17', file, line: 1, detail: 'FieldName union is not the pinned ' + FIELD_NAMES.length + ' names' });
    }
    let reflectGets = 0;
    walk(sf, (n) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        const callee = n.expression;
        if (ts.isIdentifier(callee.expression) && callee.expression.text === 'Reflect' && callee.name.text === 'get') {
          reflectGets += 1;
        }
      }
    });
    if (reflectGets !== 3) out.push({ rule: 'ST-HX-17', file, line: 1, detail: 'Reflect.get appears ' + reflectGets + ' times, expected 3' });
    return out;
  }
  const pinned = new Set(FIELD_NAMES);
  walk(sf, (n) => {
    if (!ts.isCallExpression(n) || !ts.isIdentifier(n.expression) || n.expression.text !== 'readField') return;
    const name = n.arguments[1];
    if (name === undefined || !ts.isStringLiteral(name) || !pinned.has(name.text)) {
      out.push(make('ST-HX-17', file, sf, n, 'readField name is not a literal member of FieldName'));
    }
  });
  return out;
}

// ---- ST-HX-19: purity and return form ----------------------------------------------------------

const SEALERS: ReadonlySet<string> = new Set(['sealFeed', 'sealState']);

function isConstantName(name: string): boolean {
  if (name.length === 0) return false;
  for (let i = 0; i < name.length; i += 1) {
    const c = name.charCodeAt(i);
    const upper = c >= 65 && c <= 90;
    const digit = c >= 48 && c <= 57;
    if (!upper && !digit && c !== 95) return false;
  }
  return true;
}

function isAllowedReturn(e: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(e)) return isAllowedReturn(e.expression);
  if (ts.isIdentifier(e)) return isConstantName(e.text);
  if (ts.isCallExpression(e)) {
    return isObjectFreeze(e) || (ts.isIdentifier(e.expression) && SEALERS.has(e.expression.text));
  }
  if (ts.isConditionalExpression(e)) return isAllowedReturn(e.whenTrue) && isAllowedReturn(e.whenFalse);
  return false;
}

function rootName(e: ts.Expression): string | null {
  let cur: ts.Expression = e;
  for (;;) {
    if (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur)) cur = cur.expression;
    else if (ts.isParenthesizedExpression(cur)) cur = cur.expression;
    else break;
  }
  return ts.isIdentifier(cur) ? cur.text : null;
}

function isAssignmentOperator(kind: ts.SyntaxKind): boolean {
  return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}

function st19(text: string, file: string): Finding[] {
  if (isTest(file)) return [];
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isDeleteExpression(n)) out.push(make('ST-HX-19', file, sf, n, 'delete'));
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'Object') {
      if (['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf'].includes(n.name.text)) {
        out.push(make('ST-HX-19', file, sf, n, 'Object.' + n.name.text));
      }
    }
    if (!ts.isFunctionDeclaration(n) || n.body === undefined) return;
    const params = new Set<string>();
    for (const p of n.parameters) if (ts.isIdentifier(p.name)) params.add(p.name.text);
    const body = n.body;
    walk(body, (m) => {
      if (ts.isBinaryExpression(m) && isAssignmentOperator(m.operatorToken.kind)) {
        const root = rootName(m.left);
        if (root !== null && params.has(root)) out.push(make('ST-HX-19', file, sf, m, 'assignment to parameter ' + root));
      }
      if ((ts.isPrefixUnaryExpression(m) || ts.isPostfixUnaryExpression(m)) && m.operator === ts.SyntaxKind.PlusPlusToken) {
        const root = rootName(m.operand);
        if (root !== null && params.has(root)) out.push(make('ST-HX-19', file, sf, m, 'increment of parameter ' + root));
      }
      if (ts.isReturnStatement(m) && m.expression !== undefined && n.name !== undefined) {
        const exported = n.modifiers?.some((k) => k.kind === ts.SyntaxKind.ExportKeyword) === true;
        const reducer = exported && RETURN_FORM_FUNCTIONS.includes(n.name.text);
        if (reducer && !isAllowedReturn(m.expression)) {
          out.push(make('ST-HX-19', file, sf, m, 'return of ' + n.name.text + ' is not frozen or a constant'));
        }
      }
    });
  });
  return out;
}

// ---- ST-HX-20: zero throws ---------------------------------------------------------------------

function st20(text: string, file: string): Finding[] {
  if (isTest(file)) return [];
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isThrowStatement(n)) out.push(make('ST-HX-20', file, sf, n, 'throw'));
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text.endsWith('Error')) {
      out.push(make('ST-HX-20', file, sf, n, 'new ' + n.expression.text));
    }
    if (ts.isIdentifier(n) && (n.text === 'invariant' || n.text === 'assertNever')) {
      out.push(make('ST-HX-20', file, sf, n, n.text));
    }
  });
  return out;
}

// ---- ST-HX-21: number text ---------------------------------------------------------------------

function st21(text: string, file: string): Finding[] {
  if (isTest(file)) return [];
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isPropertyAccessExpression(n) && n.name.text === 'toFixed' && file !== 'damage-indicators.ts') {
      out.push(make('ST-HX-21', file, sf, n, 'toFixed'));
    }
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) {
      if (n.expression.text === 'Math' && n.name.text === 'round' && file !== 'damage-indicators.ts') {
        out.push(make('ST-HX-21', file, sf, n, 'Math.round'));
      }
    }
    if (isReact(file)) {
      if (ts.isTemplateExpression(n)) out.push(make('ST-HX-21', file, sf, n, 'template literal in a React file'));
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'String') {
        out.push(make('ST-HX-21', file, sf, n, 'String() in a React file'));
      }
    }
  });
  return out;
}

// ---- ST-HX-22: public signatures take unknown --------------------------------------------------

function st22(text: string, file: string): Finding[] {
  if (isTest(file)) return [];
  const sf = parse(text, file);
  const out: Finding[] = [];
  for (const s of sf.statements) {
    if (!ts.isFunctionDeclaration(s) || s.name === undefined || !BARREL_FUNCTIONS.includes(s.name.text)) continue;
    for (const p of s.parameters) {
      if (p.type === undefined || p.type.kind !== ts.SyntaxKind.UnknownKeyword) {
        out.push(make('ST-HX-22', file, sf, p, 'parameter of ' + s.name.text + ' is not unknown'));
      }
    }
  }
  return out;
}

// ---- ST-HX-23: test hygiene --------------------------------------------------------------------

function st23(text: string, file: string): Finding[] {
  if (!isTest(file)) return [];
  const sf = parse(text, file);
  const out: Finding[] = [];
  walk(sf, (n) => {
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) {
      const owner = n.expression.text;
      if (['it', 'test', 'describe'].includes(owner) && ['skip', 'todo', 'only'].includes(n.name.text)) {
        out.push(make('ST-HX-23', file, sf, n, owner + '.' + n.name.text));
      }
    }
    const spec = specifierOf(n);
    if (spec !== null && spec.startsWith('../')) {
      const parts = spec.split('/');
      const last = parts[parts.length - 1] ?? '';
      const ok = parts.length === 3 && (last === 'index' || last === 'index.js' || last === 'index.ts');
      if (!ok) out.push(make('ST-HX-23', file, sf, n, 'deep or odd path ' + spec));
    }
  });
  return out;
}

// ---- ST-HX-13: file inventory ------------------------------------------------------------------

function st13(names: readonly string[]): Finding[] {
  const out: Finding[] = [];
  const set = new Set(names);
  const coreOnly = [...CORE_FILES, ...CORE_TESTS];
  const complete = [...coreOnly, ...REACT_FILES, ...REACT_TESTS];
  const reactPresent = REACT_FILES.filter((f) => set.has(f));
  const state = reactPresent.length === 0 ? coreOnly : complete;
  for (const name of names) {
    if (!state.includes(name)) out.push({ rule: 'ST-HX-13', file: name, line: 0, detail: 'file is not in the inventory' });
  }
  for (const name of CORE_FILES) {
    if (!set.has(name)) out.push({ rule: 'ST-HX-13', file: name, line: 0, detail: 'core file is missing' });
  }
  for (const name of CORE_TESTS) {
    if (!set.has(name)) out.push({ rule: 'ST-HX-13', file: name, line: 0, detail: 'test file is missing' });
  }
  if (reactPresent.length > 0 && reactPresent.length !== REACT_FILES.length) {
    out.push({ rule: 'ST-HX-13', file: '(react half)', line: 0, detail: 'partial React subset: ' + reactPresent.join(' ') });
  }
  const coreCount = names.filter((n) => CORE_FILES.includes(n)).length;
  if (coreCount !== 8) out.push({ rule: 'ST-HX-13', file: '(core)', line: 0, detail: 'counted core files ' + coreCount });
  return out;
}

// ---- Fixtures: every rule has one that must be flagged and one that must pass ------------------

const imp = (spec: string, typeOnly: boolean): string =>
  j('import ', typeOnly ? 'type ' : '', '{ a } fr', 'om ', "'", spec, "';");

describe('rule fixtures (T-HX-120): each rule flags its failing sample and passes its clean one', () => {
  it('ST-HX-1 closed imports', () => {
    expect(st1(imp('./radar', false), 'x.ts')).toEqual([]);
    expect(st1(imp(j('../round-engine', '/index'), true), 'x.ts')).toEqual([]);
    expect(st1(imp(j('../round-engine', '/index'), false), 'x.ts')).toHaveLength(1);
    expect(st1(imp(j('../sz-ui', '/index.react'), false), 'x.ts')).toHaveLength(1);
    expect(st1(imp(j('../sz-ui', '/index.react'), false), 'x.react.tsx')).toEqual([]);
    expect(st1(imp(j('../hud', '/index'), false), 'x.ts')).toHaveLength(1);
    expect(st1(imp(j('../round-engine', ''), true), 'x.ts')).toHaveLength(1);
    expect(st1(imp(j('../round-engine', '/game-view'), true), 'x.ts')).toHaveLength(1);
    expect(st1(j('const m = import', "('./x');"), 'x.ts')).toHaveLength(1);
    expect(st1(imp(j('../hud', '/index'), false), 'x.test.ts')).toEqual([]);
  });

  it('ST-HX-2 forbidden identifiers', () => {
    expect(st2('const now = Date.now();', 'x.ts')).toHaveLength(1);
    expect(st2('setTimeout(f, 1);', 'x.ts')).toHaveLength(1);
    expect(st2('const v = Math.random();', 'x.ts')).toHaveLength(1);
    expect(st2('const f = import(' + "'./x');", 'x.ts')).toHaveLength(1);
    expect(st2('const o = { Date: 1 }; const p = o.Date;', 'x.ts')).toEqual([]);
    expect(st2("const s = 'Date and console'; // fetch", 'x.ts')).toEqual([]);
    expect(st2('const x = Math.abs(1);', 'x.ts')).toEqual([]);
  });

  it('ST-HX-3 member allowlists', () => {
    expect(st3('Math.floor(1);', 'radar.ts')).toHaveLength(1);
    expect(st3('Math.atan2(1, 1);', 'radar.ts')).toHaveLength(1);
    expect(st3('Math.atan2(1, 1);', 'player-frame.ts')).toEqual([]);
    expect(st3('Math.round(1);', 'radar.ts')).toHaveLength(1);
    expect(st3('Math.round(1);', 'damage-indicators.ts')).toEqual([]);
    expect(st3('Number.parseFloat(a);', 'radar.ts')).toHaveLength(1);
    expect(st3('Number.isFinite(a);', 'radar.ts')).toEqual([]);
    expect(st3('Object.keys(a);', 'radar.ts')).toHaveLength(1);
    expect(st3('Object.freeze(a);', 'radar.ts')).toEqual([]);
    expect(st3('Math[k](1);', 'radar.ts')).toHaveLength(1);
    expect(st3('Array.isArray(a);', 'radar.ts')).toHaveLength(1);
    expect(st3('Array.isArray(a);', 'event-read.ts')).toEqual([]);
    expect(st3('a.toFixed(2);', 'radar.ts')).toHaveLength(1);
    expect(st3('a.toFixed(2);', 'damage-indicators.ts')).toEqual([]);
  });

  it('ST-HX-4 Reflect, try and catch only in event-read.ts, catch binds nothing', () => {
    const tryCatch = 'try { f(); } catch { g(); }';
    expect(st4(tryCatch, 'radar.ts').length).toBeGreaterThan(0);
    expect(st4(tryCatch, 'event-read.ts')).toEqual([]);
    expect(st4('try { f(); } catch (e) { g(e); }', 'event-read.ts')).toHaveLength(1);
    expect(st4('Reflect.get(a, b);', 'radar.ts')).toHaveLength(1);
    expect(st4('Reflect.get(a, b);', 'event-read.ts')).toEqual([]);
    expect(st4('Reflect.set(a, b, 1);', 'event-read.ts')).toHaveLength(1);
  });

  it('ST-HX-5 no any, non-null, cast or satisfies', () => {
    expect(st5('const a: any = 1;', 'x.ts')).toHaveLength(1);
    expect(st5('const a = b!;', 'x.ts')).toHaveLength(1);
    expect(st5('const a = b as number;', 'x.ts')).toHaveLength(1);
    expect(st5('const a = <number>b;', 'x.ts')).toHaveLength(1);
    expect(st5('const a = b satisfies number;', 'x.ts')).toHaveLength(1);
    expect(st5("const a = 'x' as const;", 'x.ts')).toEqual([]);
    expect(st5('const a: unknown = 1;', 'x.ts')).toEqual([]);
  });

  it('ST-HX-6 module bodies', () => {
    expect(st6('let a = 1;', 'x.ts')).toHaveLength(1);
    expect(st6('var a = 1;', 'x.ts').length).toBeGreaterThan(0);
    expect(st6('f();', 'x.ts')).toHaveLength(1);
    expect(st6('class A {}', 'x.ts')).toHaveLength(1);
    expect(st6('const a = f();', 'x.ts')).toHaveLength(1);
    expect(st6('const a = new Map();', 'x.ts')).toHaveLength(1);
    expect(st6('const a = Object.freeze({ b: Object.freeze([]) });', 'x.ts')).toEqual([]);
    expect(st6('const a = () => f();', 'x.ts')).toEqual([]);
    expect(st6("export type T = number; export interface I { a: T } export function f() { return g(); }", 'x.ts')).toEqual([]);
    expect(st6(j('export { a } fr', "om './a';"), 'x.ts')).toEqual([]);
  });

  it('ST-HX-18 loops, methods, spread and destructuring', () => {
    expect(st7('for (const a of b) {}', 'x.ts')).toHaveLength(1);
    expect(st7('for (const a in b) {}', 'x.ts')).toHaveLength(1);
    expect(st7('while (a) {}', 'x.ts')).toHaveLength(1);
    expect(st7('do {} while (a);', 'x.ts').length).toBeGreaterThan(0);
    expect(st7('const a = [...b];', 'x.ts')).toHaveLength(1);
    expect(st7('const a = { ...b };', 'x.ts')).toHaveLength(1);
    expect(st7('const { a } = b;', 'x.ts')).toHaveLength(1);
    expect(st7('const [a] = b;', 'x.ts')).toHaveLength(1);
    expect(st7('a.map(f);', 'x.ts')).toHaveLength(1);
    expect(st7('a.slice(1);', 'x.ts')).toHaveLength(1);
    expect(st7('Array.from(a);', 'x.ts')).toHaveLength(1);
    expect(st7('for (let i = 0; i < n; i += 1) { a.push(i); b.substring(0, i); }', 'x.ts')).toEqual([]);
  });

  it('ST-HX-8 element access and the narrowing check', () => {
    expect(st8('const a = b[k];', 'x.ts')).toHaveLength(1);
    expect(st8('const a = b[1];', 'x.ts')).toEqual([]);
    expect(st8('const a = b[i + 1];', 'x.ts')).toHaveLength(1);
    const narrowed = 'for (let i = 0; i < n; i += 1) { const e = l[i]; if (e === undefined) continue; use(e); }';
    expect(st8(narrowed, 'x.ts')).toEqual([]);
    const bare = 'for (let i = 0; i < n; i += 1) { const e = l[i]; use(e); }';
    expect(st8(bare, 'x.ts')).toHaveLength(1);
    expect(st8('for (let i = 0; i < n; i += 1) { if (l[i] === x) return true; }', 'x.ts')).toEqual([]);
  });

  it('ST-HX-9 no regular expression', () => {
    expect(st9('const a = /x/;', 'x.ts')).toHaveLength(1);
    expect(st9('const a = new RegExp(b);', 'x.ts')).toHaveLength(1);
    expect(st9('a.replace(b, c);', 'x.ts')).toHaveLength(1);
    expect(st9('a.test(b);', 'x.ts')).toHaveLength(1);
    expect(st9("const a = '/x/'; // /y/", 'x.ts')).toEqual([]);
    expect(st9('a.substring(1);', 'x.ts')).toEqual([]);
  });

  it('ST-HX-14 directive comments come from comment trivia, one finding per comment', () => {
    const [d1, d2, d3, d4] = DIRECTIVE_TOKENS;
    expect(st14('// ' + d1 + '-next-line\nconst a = 1;', 'x.ts')).toHaveLength(1);
    expect(st14('/* ' + d2 + ' */ const a = 1;', 'x.ts')).toHaveLength(1);
    expect(st14('const a = 1; // ' + d3 + '\n', 'x.ts')).toHaveLength(1);
    expect(st14('// ' + d4 + ' and ' + d1 + '\nconst a = 1;', 'x.ts')).toHaveLength(1);
    expect(st14("const a = '" + d1 + "';", 'x.ts')).toEqual([]);
    expect(st14('const a = `' + d3 + '`;', 'x.ts')).toEqual([]);
    expect(st14('// an ordinary comment\nconst a = 1;', 'x.ts')).toEqual([]);
  });

  it('ST-HX-17 read primitive names', () => {
    expect(st17("readField(a, 'tick');", 'radar.ts')).toEqual([]);
    expect(st17("readField(a, 'nope');", 'radar.ts')).toHaveLength(1);
    expect(st17('readField(a, n);', 'radar.ts')).toHaveLength(1);
    const union = 'export type FieldName = ' + FIELD_NAMES.map((n) => "'" + n + "'").join(' | ') + ';';
    const gets = 'Reflect.get(a, b); Reflect.get(a, c); Reflect.get(a, d);';
    expect(st17(union + gets, 'event-read.ts')).toEqual([]);
    expect(st17(union.replace("'tick'", "'tock'") + gets, 'event-read.ts')).toHaveLength(1);
    expect(st17(union + 'Reflect.get(a, b);', 'event-read.ts')).toHaveLength(1);
  });

  it('ST-HX-19 purity and return form', () => {
    expect(st19('function f(a: unknown) { a = 1; return A; }', 'x.ts')).toHaveLength(1);
    expect(st19('function f(a: { b: number }) { a.b = 1; return 1; }', 'x.ts')).toHaveLength(1);
    expect(st19('function f(a: number) { a += 1; return 1; }', 'x.ts')).toHaveLength(1);
    expect(st19('function f(a: number[]) { a.push(1); return 1; }', 'x.ts')).toEqual([]);
    expect(st19('function f() { delete o.a; }', 'x.ts')).toHaveLength(1);
    expect(st19('function f() { Object.assign(a, b); }', 'x.ts')).toHaveLength(1);
    expect(st19('export function selectRadarModel(v: unknown) { return { a: 1 }; }', 'x.ts')).toHaveLength(1);
    expect(st19('export function selectRadarModel(v: unknown) { return HIDDEN_RADAR; }', 'x.ts')).toEqual([]);
    expect(st19('export function selectRadarModel(v: unknown) { return Object.freeze({ a: 1 }); }', 'x.ts')).toEqual([]);
    expect(st19('export function reduceKillFeed(v: unknown) { return sealFeed(1); }', 'x.ts')).toEqual([]);
    expect(st19('export function damageIndicators(v: unknown) { return a ? EMPTY : Object.freeze(b); }', 'x.ts')).toEqual([]);
    expect(st19('export function damageIndicators(v: unknown) { return a ? EMPTY : b; }', 'x.ts')).toHaveLength(1);
    expect(st19('function helper() { return { a: 1 }; }', 'x.ts')).toEqual([]);
  });

  it('ST-HX-20 zero throws', () => {
    expect(st20("function f() { throw new Error('x'); }", 'x.ts').length).toBeGreaterThan(0);
    expect(st20("const e = new RangeError('x');", 'x.ts')).toHaveLength(1);
    expect(st20("invariant(a, 'x');", 'x.ts')).toHaveLength(1);
    expect(st20('assertNever(a);', 'x.ts')).toHaveLength(1);
    expect(st20('const a = new Array(3);', 'x.ts')).toEqual([]);
  });

  it('ST-HX-21 number text', () => {
    expect(st21('a.toFixed(1);', 'radar.ts')).toHaveLength(1);
    expect(st21('a.toFixed(1);', 'damage-indicators.ts')).toEqual([]);
    expect(st21('Math.round(a);', 'radar.ts')).toHaveLength(1);
    expect(st21('const t = `${n}`;', 'x.react.tsx')).toHaveLength(1);
    expect(st21('const t = String(n);', 'x.react.tsx')).toHaveLength(1);
    expect(st21('const t = `${n}`;', 'x.ts')).toEqual([]);
  });

  it('ST-HX-22 public parameters are unknown', () => {
    expect(st22('export function selectRadarModel(view: unknown): number { return 1; }', 'x.ts')).toEqual([]);
    expect(st22('export function selectRadarModel(view: object): number { return 1; }', 'x.ts')).toHaveLength(1);
    expect(st22('export function selectRadarModel(view): number { return 1; }', 'x.ts')).toHaveLength(1);
    expect(st22('export function createKillFeed(): number { return 1; }', 'x.ts')).toEqual([]);
    expect(st22('export function helper(view: number): number { return 1; }', 'x.ts')).toEqual([]);
  });

  it('ST-HX-23 test hygiene', () => {
    expect(st23("it.skip('a', () => {});", 'x.test.ts')).toHaveLength(1);
    expect(st23("describe.only('a', () => {});", 'x.test.ts')).toHaveLength(1);
    expect(st23("it.todo('a');", 'x.test.ts')).toHaveLength(1);
    expect(st23("it('a', () => {});", 'x.test.ts')).toEqual([]);
    expect(st23(imp(j('../maps', '/index'), false), 'x.test.ts')).toEqual([]);
    expect(st23(imp(j('../maps', '/validate'), false), 'x.test.ts')).toHaveLength(1);
    expect(st23(imp(j('../maps', ''), false), 'x.test.ts')).toHaveLength(1);
    expect(st23(imp('./radar', false), 'x.test.ts')).toEqual([]);
    expect(st23("it.skip('a', () => {});", 'x.ts')).toEqual([]);
  });

  it('ST-HX-13 inventory has two allowed states and rejects everything else', () => {
    const core = [...CORE_FILES, ...CORE_TESTS];
    expect(st13(core)).toEqual([]);
    expect(st13([...core, ...REACT_FILES, ...REACT_TESTS])).toEqual([]);
    expect(st13([...core, 'helpers.ts'])).toHaveLength(1);
    expect(st13([...core, 'legacy.js'])).toHaveLength(1);
    expect(st13([...core, 'radar.react.tsx']).length).toBeGreaterThan(0);
    expect(st13(core.filter((n) => n !== 'radar.ts')).length).toBeGreaterThan(0);
    expect(st13(core.filter((n) => n !== 'adversarial.test.ts'))).toHaveLength(1);
    expect(st13([])).not.toEqual([]);
  });
});

// ---- The real files ---------------------------------------------------------------------------

function repoRoot(): string {
  const root = ts.sys.getCurrentDirectory().replaceAll('\\', '/');
  expect(ts.sys.fileExists(root + '/config/coverage-scope.json'), 'run vitest from the repository root').toBe(true);
  return root;
}

interface SourceFile {
  readonly relative: string;
  readonly text: string;
}

function readUnit(): SourceFile[] {
  const dir = repoRoot() + '/' + UNIT_DIR;
  const paths = ts.sys.readDirectory(dir, undefined).map((p) => p.replaceAll('\\', '/'));
  return paths.map((path) => ({ relative: path.slice(dir.length + 1), text: ts.sys.readFile(path) ?? '' }));
}

function parsable(files: readonly SourceFile[]): SourceFile[] {
  return files.filter((f) => f.relative.endsWith('.ts') || f.relative.endsWith('.tsx'));
}

function products(files: readonly SourceFile[]): SourceFile[] {
  return parsable(files).filter((f) => !isTest(f.relative));
}

function run(files: readonly SourceFile[], rule: (text: string, file: string) => Finding[]): Finding[] {
  return files.flatMap((f) => rule(f.text, f.relative));
}

describe('real files: the unit directory', () => {
  it('ST-HX-13: the inventory is one of the two allowed states and counts 8 core files', () => {
    const files = readUnit();
    expect(files.length).toBeGreaterThan(10);
    expect(show(st13(files.map((f) => f.relative)))).toEqual([]);
    expect(products(files).filter((f) => CORE_FILES.includes(f.relative))).toHaveLength(8);
  });
});

const PRODUCT_RULES: readonly [string, (text: string, file: string) => Finding[]][] = [
  ['ST-HX-1', st1],
  ['ST-HX-2', st2],
  ['ST-HX-3', st3],
  ['ST-HX-4', st4],
  ['ST-HX-5', st5],
  ['ST-HX-6', st6],
  ['ST-HX-18', st7],
  ['ST-HX-8', st8],
  ['ST-HX-9', st9],
  ['ST-HX-17', productOnly(st17)],
  ['ST-HX-19', st19],
  ['ST-HX-20', st20],
  ['ST-HX-21', st21],
  ['ST-HX-22', st22],
];

describe('real files: the product files satisfy every rule', () => {
  for (const [id, rule] of PRODUCT_RULES) {
    it(id + ' finds nothing in the 8 core files', () => {
      const files = products(readUnit());
      expect(files.length).toBeGreaterThanOrEqual(8);
      expect(show(run(files, rule))).toEqual([]);
    });
  }

  it('the rules evaluated real syntax: the core files hold the nodes the rules look for', () => {
    const files = products(readUnit());
    let functions = 0;
    let elementReads = 0;
    let freezes = 0;
    for (const f of files) {
      walk(parse(f.text, f.relative), (n) => {
        if (ts.isFunctionDeclaration(n)) functions += 1;
        if (ts.isElementAccessExpression(n)) elementReads += 1;
        if (ts.isCallExpression(n) && isObjectFreeze(n)) freezes += 1;
      });
    }
    expect(functions).toBeGreaterThan(40);
    expect(elementReads).toBeGreaterThan(10);
    expect(freezes).toBeGreaterThan(10);
  });

  it('ST-HX-14: no directive comment in any file of the unit, tests included', () => {
    const files = parsable(readUnit());
    expect(files.length).toBeGreaterThanOrEqual(20);
    expect(show(run(files, st14))).toEqual([]);
  });

  it('ST-HX-23: no skipped test and no deep import of another unit in any test file', () => {
    const tests = parsable(readUnit()).filter((f) => isTest(f.relative));
    expect(tests.length).toBeGreaterThanOrEqual(12);
    expect(show(run(tests, st23))).toEqual([]);
  });

  it('every barrel function is declared in a product file with unknown parameters', () => {
    const files = products(readUnit());
    const found = new Set<string>();
    for (const f of files) {
      for (const s of parse(f.text, f.relative).statements) {
        if (ts.isFunctionDeclaration(s) && s.name !== undefined && BARREL_FUNCTIONS.includes(s.name.text)) {
          found.add(s.name.text);
        }
      }
    }
    expect([...found].sort()).toEqual([...BARREL_FUNCTIONS].sort());
  });
});
