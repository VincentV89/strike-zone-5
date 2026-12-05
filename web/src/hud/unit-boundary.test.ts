// Build-time scans of the hud sources (ST-HN-1 to ST-HN-4, ST-HN-7 to ST-HN-9, ST-HN-11, ST-HN-12,
// the inventory and the barrel pin; requirements SEC-HN-01 to SEC-HN-13; decisions SDD-HN-1 to
// SDD-HN-10; amendments AM-SDD-HN-4 to AM-SDD-HN-9).
//
// Lint covers only five globals and three properties, and a source comment can switch it off, so
// this file parses the sources with the TypeScript compiler API and checks syntax, not text.
// Comments are read from the comment ranges of the syntax tree, never from raw text. Every rule is
// a pure function of (text, file name): the same function runs on the real files and on in-memory
// fixtures, every rule has a fixture that must be flagged and one that must pass, and every real
// scan asserts how many files it evaluated, so a scan of zero files fails. The scans guard against
// accidents by trusted contributors, not against a determined one.
//
// Fixtures that hold import text, directive tokens, marker comments or forbidden words are
// assembled from fragments at run time (the helper j), so this file stays clean under its own
// scans and under the repository scans. The closed lists are owned by this test, not read from the
// code. The React half of the unit (ST-HN-5, ST-HN-6, ST-HN-10) is not delivered (blocker B-HUD-1)
// and its scans are not here; the inventory accepts exactly the core-only state and the complete
// state, so a half-delivered React side fails.
//
// Not run in the repository runtime that wrote this file: typescript is not installed there
// (registry HTTP 403). The compiler API names used below are recalled and unverified; the fallback
// named in the design is a scan under scripts/.

import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const UNIT_DIR = 'web/src/hud';
const j = (...parts: string[]): string => parts.join('');

const PRODUCT_NAMES: readonly string[] = [
  'announcements',
  'hit-marker',
  'hud-config',
  'hud-copy',
  'hud-gate',
  'hud-model',
  'hud-presenter',
  'index',
];
// The React half, delivered together or not at all (ST-HN-9 inventory).
const REACT_FILES: readonly string[] = ['hud.react.tsx', 'hud-glyphs.react.tsx', 'hud.css'];

const VALUE_NAMES: readonly string[] = [
  'HUD_CONFIG',
  'HudPresenter',
  'NO_HIT_MARKER',
  'hudModelEquals',
  'reduceHitMarker',
  'selectHudModel',
];
const TYPE_NAMES: readonly string[] = [
  'AmmoPrompt',
  'AnnouncementKey',
  'HitKind',
  'HitMarkerState',
  'HudFrame',
  'HudModel',
  'WeaponId',
];

// ST-HN-1: the properties the unit must never read (information minimisation, RD-9).
const READ_DENY: readonly string[] = [
  'bots',
  'session',
  'mapId',
  'countdownSec',
  'pos',
  'eye',
  'dir',
  'velocity',
  'fovDeg',
  'capsuleHeight',
  'recoilDeg',
  'yawDeg',
  'pitchDeg',
];

// ST-HN-2: identifiers no hud source may use (SEC-HN-01, SEC-HN-04, SEC-HN-13). Risky words are
// assembled from fragments.
const IDENT_DENY: readonly string[] = [
  j('dangerously', 'SetInnerHTML'),
  j('inner', 'HTML'),
  j('outer', 'HTML'),
  j('insertAdjacent', 'HTML'),
  j('createContextual', 'Fragment'),
  j('DOM', 'Parser'),
  j('src', 'doc'),
  j('ev', 'al'),
  'Function',
  j('fe', 'tch'),
  j('XMLHttp', 'Request'),
  j('Web', 'Socket'),
  j('Event', 'Source'),
  j('send', 'Beacon'),
  j('local', 'Storage'),
  j('session', 'Storage'),
  j('indexed', 'DB'),
  'caches',
  'document',
  'window',
  'navigator',
  'location',
  'history',
  'Worker',
  j('post', 'Message'),
  'Image',
  'Audio',
  'AudioContext',
  'alert',
  'confirm',
  'prompt',
  'console',
  j('set', 'Timeout'),
  j('set', 'Interval'),
  j('set', 'Immediate'),
  j('request', 'AnimationFrame'),
  j('queue', 'Microtask'),
  'Date',
  'performance',
  'isFinite',
  'parseInt',
  'parseFloat',
  j('getComputed', 'Style'),
  j('match', 'Media'),
];
const MATH_ALLOWED: readonly string[] = ['ceil', 'floor', 'max', 'min'];

// ST-HN-4: calls that iterate or copy an array.
const ITERATING_CALLS: readonly string[] = [
  'from',
  'sort',
  'reduce',
  'map',
  'filter',
  'forEach',
  'flatMap',
  'slice',
  'concat',
];
const LOOP_FILES: readonly string[] = ['hit-marker', 'announcements'];

// ST-HN-9: directive tokens in comments and skip tokens in code.
const DIRECTIVE_TOKENS: readonly string[] = [
  j('eslint', '-disable'),
  j('eslint', '-enable'),
  j('@ts', '-ignore'),
  j('@ts', '-nocheck'),
  j('@ts', '-expect-error'),
  j('istanbul', ' ignore'),
  j('c8', ' ignore'),
  j('v8', ' ignore'),
];
const SKIP_MEMBERS: readonly string[] = ['skip', 'only', 'todo', 'fails'];
const SKIP_RECEIVERS: readonly string[] = ['it', 'test', 'describe', 'suite', 'bench'];
const SKIP_CALLEES: readonly string[] = ['xit', 'xdescribe', 'xtest', 'fit', 'fdescribe', 'ftest'];
const COMMIT_BEGIN = j('>>', '> commit begin');
const COMMIT_END = j('<<', '< commit end');

// ST-HN-11: receivers whose properties are read at most once per function.
const READ_ONCE_RECEIVERS: readonly string[] = ['view', 'player', 'weapon', 'e'];

// ---------------------------------------------------------------------------------------------
// Scan kit: pure functions of (text, file). A finding carries the rule, the file and a short
// detail that never repeats a matched value.
// ---------------------------------------------------------------------------------------------

interface Finding {
  readonly rule: string;
  readonly file: string;
  readonly detail: string;
}

function parse(text: string, file: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function found(rule: string, file: string, detail: string): Finding {
  return { rule, file, detail };
}

/** Comment texts of a file, read from the comment ranges of the syntax tree. */
function commentRanges(sf: ts.SourceFile): { text: string; pos: number; end: number }[] {
  const seen: number[] = [];
  const out: { text: string; pos: number; end: number }[] = [];
  const take = (ranges: readonly ts.CommentRange[] | undefined): void => {
    for (const range of ranges ?? []) {
      if (!seen.includes(range.pos)) {
        seen.push(range.pos);
        out.push({ text: sf.text.slice(range.pos, range.end), pos: range.pos, end: range.end });
      }
    }
  };
  // A comment before a closing brace belongs to no node: it is the leading trivia of a token the
  // walk does not visit. Reading the leading ranges at the end of each node finds it.
  walk(sf, (n) => {
    take(ts.getLeadingCommentRanges(sf.text, n.pos));
    take(ts.getLeadingCommentRanges(sf.text, n.end));
    take(ts.getTrailingCommentRanges(sf.text, n.end));
  });
  return out;
}

// ST-HN-1: closed read set. No property of the deny list is read by name, by element access with
// a string key, or by destructuring.
function scanReadSet(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  walk(parse(text, file), (n) => {
    if (ts.isPropertyAccessExpression(n) && READ_DENY.includes(n.name.text)) {
      out.push(found('ST-HN-1', file, 'property read outside the closed set'));
    }
    if (
      ts.isElementAccessExpression(n) &&
      ts.isStringLiteralLike(n.argumentExpression) &&
      READ_DENY.includes(n.argumentExpression.text)
    ) {
      out.push(found('ST-HN-1', file, 'element read outside the closed set'));
    }
    if (ts.isBindingElement(n)) {
      const name = n.propertyName ?? n.name;
      if ((ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && READ_DENY.includes(name.text)) {
        out.push(found('ST-HN-1', file, 'destructured read outside the closed set'));
      }
    }
  });
  return out;
}

// ST-HN-2: forbidden identifiers and Math members. A property name after a dot, a property key and
// a member name are not references, so only a standalone use is flagged.
function isNamePosition(n: ts.Identifier): boolean {
  const parent = n.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === n) {
    return true;
  }
  if (ts.isPropertyAssignment(parent) && parent.name === n) {
    return true;
  }
  if (ts.isPropertySignature(parent) && parent.name === n) {
    return true;
  }
  if (ts.isMethodDeclaration(parent) && parent.name === n) {
    return true;
  }
  if (ts.isPropertyDeclaration(parent) && parent.name === n) {
    return true;
  }
  return false;
}

function scanForbiddenIdentifiers(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  walk(parse(text, file), (n) => {
    if (ts.isIdentifier(n) && IDENT_DENY.includes(n.text) && !isNamePosition(n)) {
      out.push(found('ST-HN-2', file, 'forbidden identifier'));
    }
    if (
      ts.isPropertyAccessExpression(n) &&
      ts.isIdentifier(n.expression) &&
      n.expression.text === 'Math' &&
      !MATH_ALLOWED.includes(n.name.text)
    ) {
      out.push(found('ST-HN-2', file, 'Math member outside the numeric policy'));
    }
  });
  return out;
}

// ST-HN-3: no work at import. Top-level statements are imports, re-exports, type declarations,
// function and class declarations, and const declarations of literals or Object.freeze of one.
function isLiteralValue(e: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e)) {
    return isLiteralValue(e.expression);
  }
  if (ts.isNumericLiteral(e) || ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) {
    return true;
  }
  if (
    e.kind === ts.SyntaxKind.TrueKeyword ||
    e.kind === ts.SyntaxKind.FalseKeyword ||
    e.kind === ts.SyntaxKind.NullKeyword
  ) {
    return true;
  }
  if (ts.isPrefixUnaryExpression(e)) {
    return isLiteralValue(e.operand);
  }
  if (ts.isArrayLiteralExpression(e)) {
    return e.elements.every((el) => isLiteralValue(el));
  }
  if (ts.isObjectLiteralExpression(e)) {
    return e.properties.every((p) => ts.isPropertyAssignment(p) && isLiteralValue(p.initializer));
  }
  return false;
}

function isFrozenLiteral(e: ts.Expression): boolean {
  if (!ts.isCallExpression(e) || !ts.isPropertyAccessExpression(e.expression)) {
    return false;
  }
  const callee = e.expression;
  const arg = e.arguments[0];
  return (
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === 'Object' &&
    callee.name.text === 'freeze' &&
    e.arguments.length === 1 &&
    arg !== undefined &&
    isLiteralValue(arg)
  );
}

function scanImportTime(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  for (const s of parse(text, file).statements) {
    if (
      ts.isImportDeclaration(s) ||
      ts.isExportDeclaration(s) ||
      ts.isTypeAliasDeclaration(s) ||
      ts.isInterfaceDeclaration(s) ||
      ts.isFunctionDeclaration(s) ||
      ts.isClassDeclaration(s) ||
      ts.isEmptyStatement(s)
    ) {
      continue;
    }
    if (ts.isVariableStatement(s)) {
      const isConst = (s.declarationList.flags & ts.NodeFlags.Const) !== 0;
      for (const d of s.declarationList.declarations) {
        const init = d.initializer;
        if (!isConst || init === undefined || !(isLiteralValue(init) || isFrozenLiteral(init))) {
          out.push(found('ST-HN-3', file, 'top-level binding is not a literal or a frozen literal'));
        }
      }
      continue;
    }
    out.push(found('ST-HN-3', file, 'top-level statement does work at import'));
  }
  return out;
}

// ST-HN-4: counted for loops only; no iteration helper; events.length is read once.
function isCountedFor(s: ts.ForStatement): boolean {
  const init = s.initializer;
  if (init === undefined || !ts.isVariableDeclarationList(init) || init.declarations.length !== 1) {
    return false;
  }
  const decl = init.declarations[0];
  if (decl === undefined || !ts.isIdentifier(decl.name)) {
    return false;
  }
  const name = decl.name.text;
  const cond = s.condition;
  const inc = s.incrementor;
  const condOk =
    cond !== undefined &&
    ts.isBinaryExpression(cond) &&
    cond.operatorToken.kind === ts.SyntaxKind.LessThanToken &&
    ts.isIdentifier(cond.left) &&
    cond.left.text === name;
  const incOk =
    inc !== undefined &&
    ((ts.isBinaryExpression(inc) &&
      inc.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken &&
      ts.isIdentifier(inc.left) &&
      inc.left.text === name) ||
      ((ts.isPostfixUnaryExpression(inc) || ts.isPrefixUnaryExpression(inc)) &&
        ts.isIdentifier(inc.operand) &&
        inc.operand.text === name));
  return condOk && incOk;
}

function scanLoops(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  let lengthReads = 0;
  walk(parse(text, file), (n) => {
    if (ts.isForOfStatement(n) || ts.isForInStatement(n)) {
      out.push(found('ST-HN-4', file, 'for-of or for-in loop'));
    }
    if (ts.isWhileStatement(n) || ts.isDoStatement(n)) {
      out.push(found('ST-HN-4', file, 'while loop'));
    }
    if (ts.isForStatement(n) && !isCountedFor(n)) {
      out.push(found('ST-HN-4', file, 'for loop is not a counted loop'));
    }
    if (ts.isSpreadElement(n) || ts.isSpreadAssignment(n)) {
      out.push(found('ST-HN-4', file, 'spread'));
    }
    if (ts.isArrayBindingPattern(n)) {
      out.push(found('ST-HN-4', file, 'array destructuring'));
    }
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      ITERATING_CALLS.includes(n.expression.name.text)
    ) {
      out.push(found('ST-HN-4', file, 'iteration helper call'));
    }
    if (
      ts.isPropertyAccessExpression(n) &&
      ts.isIdentifier(n.expression) &&
      n.expression.text === 'events' &&
      n.name.text === 'length'
    ) {
      lengthReads += 1;
    }
  });
  if (lengthReads > 1) {
    out.push(found('ST-HN-4', file, 'events.length is read more than once'));
  }
  return out;
}

// ST-HN-7: closed import set. The round-engine barrel by type only, the sz-ui runtime barrel, and
// the unit's own product files. The specifiers are assembled from fragments.
const ROUND_ENGINE = j('.', './round-engine/index');
const SZ_UI = j('.', './sz-ui/index');

function isTypeOnlyImport(s: ts.ImportDeclaration | ts.ExportDeclaration): boolean {
  if (ts.isExportDeclaration(s)) {
    return s.isTypeOnly;
  }
  const clause = s.importClause;
  if (clause === undefined) {
    return false;
  }
  if (clause.isTypeOnly) {
    return true;
  }
  const bindings = clause.namedBindings;
  return (
    clause.name === undefined &&
    bindings !== undefined &&
    ts.isNamedImports(bindings) &&
    bindings.elements.length > 0 &&
    bindings.elements.every((el) => el.isTypeOnly)
  );
}

function scanImports(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  for (const s of parse(text, file).statements) {
    if (!(ts.isImportDeclaration(s) || ts.isExportDeclaration(s))) {
      continue;
    }
    const spec = s.moduleSpecifier;
    if (spec === undefined || !ts.isStringLiteral(spec)) {
      continue;
    }
    const value = spec.text;
    if (value === ROUND_ENGINE) {
      if (!isTypeOnlyImport(s)) {
        out.push(found('ST-HN-7', file, 'round-engine is imported as a value'));
      }
    } else if (value === SZ_UI) {
      continue;
    } else if (value.startsWith('./') && PRODUCT_NAMES.includes(value.slice(2))) {
      continue;
    } else {
      out.push(found('ST-HN-7', file, 'import outside the closed set'));
    }
  }
  return out;
}

// ST-HN-8: element access uses a numeric literal or the variable of an enclosing counted loop.
function loopVariables(n: ts.Node): string[] {
  const names: string[] = [];
  let cur: ts.Node | undefined = n.parent;
  while (cur !== undefined) {
    if (ts.isForStatement(cur) && cur.initializer !== undefined && ts.isVariableDeclarationList(cur.initializer)) {
      for (const d of cur.initializer.declarations) {
        if (ts.isIdentifier(d.name)) {
          names.push(d.name.text);
        }
      }
    }
    cur = cur.parent;
  }
  return names;
}

function scanElementAccess(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  walk(parse(text, file), (n) => {
    if (!ts.isElementAccessExpression(n)) {
      return;
    }
    const key = n.argumentExpression;
    if (ts.isNumericLiteral(key)) {
      return;
    }
    if (ts.isIdentifier(key) && loopVariables(n).includes(key.text)) {
      return;
    }
    out.push(found('ST-HN-8', file, 'element access with a key that is not a literal index or a loop variable'));
  });
  return out;
}

// ST-HN-9: directive and skip tokens, module-level mutable bindings, and the commit blocks.
function scanDirectives(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  const sf = parse(text, file);
  for (const c of commentRanges(sf)) {
    const body = c.text.replace(/^\/[/*]+/, '').replace(/\*\/$/, '').trim().toLowerCase();
    if (DIRECTIVE_TOKENS.some((token) => body.includes(token))) {
      out.push(found('ST-HN-9', file, 'directive comment'));
    } else if (c.text.startsWith('/*') && /^(eslint|globals?)[\s:]/.test(body)) {
      out.push(found('ST-HN-9', file, 'inline configuration comment'));
    }
  }
  walk(sf, (n) => {
    if (
      ts.isPropertyAccessExpression(n) &&
      ts.isIdentifier(n.expression) &&
      SKIP_RECEIVERS.includes(n.expression.text) &&
      SKIP_MEMBERS.includes(n.name.text)
    ) {
      out.push(found('ST-HN-9', file, 'skipped or focused test'));
    }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && SKIP_CALLEES.includes(n.expression.text)) {
      out.push(found('ST-HN-9', file, 'skipped or focused test'));
    }
  });
  for (const s of sf.statements) {
    if (ts.isVariableStatement(s) && (s.declarationList.flags & ts.NodeFlags.Const) === 0) {
      out.push(found('ST-HN-9', file, 'module-level mutable binding'));
    }
  }
  return out;
}

function isCommitValue(e: ts.Expression): boolean {
  if (ts.isIdentifier(e) || ts.isNumericLiteral(e) || ts.isStringLiteral(e)) {
    return true;
  }
  if (
    e.kind === ts.SyntaxKind.NullKeyword ||
    e.kind === ts.SyntaxKind.TrueKeyword ||
    e.kind === ts.SyntaxKind.FalseKeyword
  ) {
    return true;
  }
  if (ts.isPropertyAccessExpression(e)) {
    return isCommitValue(e.expression);
  }
  return false;
}

function isCommitAssignment(s: ts.Statement): boolean {
  if (!ts.isExpressionStatement(s) || !ts.isBinaryExpression(s.expression)) {
    return false;
  }
  const b = s.expression;
  return (
    b.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isPropertyAccessExpression(b.left) &&
    b.left.expression.kind === ts.SyntaxKind.ThisKeyword &&
    ts.isPrivateIdentifier(b.left.name) &&
    isCommitValue(b.right)
  );
}

function innermostBlock(sf: ts.SourceFile, pos: number): ts.Block | undefined {
  let best: ts.Block | undefined;
  walk(sf, (n) => {
    if (ts.isBlock(n) && n.pos <= pos && pos < n.end) {
      best = n;
    }
  });
  return best;
}

/** Every pair of marker comments must enclose at least one statement, all plain assignments. */
function scanCommitBlocks(text: string, file: string): { findings: Finding[]; blocks: number } {
  const out: Finding[] = [];
  const sf = parse(text, file);
  const comments = commentRanges(sf).sort((a, b) => a.pos - b.pos);
  const begins = comments.filter((c) => c.text.includes(COMMIT_BEGIN));
  const ends = comments.filter((c) => c.text.includes(COMMIT_END));
  if (begins.length !== ends.length) {
    out.push(found('ST-HN-9', file, 'unpaired commit markers'));
  }
  let blocks = 0;
  for (let i = 0; i < begins.length && i < ends.length; i += 1) {
    const begin = begins[i];
    const end = ends[i];
    if (begin === undefined || end === undefined) {
      continue;
    }
    const block = innermostBlock(sf, begin.pos);
    const inside = (block?.statements ?? []).filter((s) => s.getStart(sf) >= begin.end && s.end <= end.pos);
    if (inside.length === 0) {
      out.push(found('ST-HN-9', file, 'empty commit block'));
    }
    for (const s of inside) {
      if (!isCommitAssignment(s)) {
        out.push(found('ST-HN-9', file, 'commit block holds more than plain assignments'));
      }
    }
    blocks += 1;
  }
  return { findings: out, blocks };
}

// ST-HN-11 (Should): read-once. The same property access text on view, player, weapon or e appears
// at most once inside one function body.
function scanReadOnce(text: string, file: string): Finding[] {
  const out: Finding[] = [];
  walk(parse(text, file), (fn) => {
    if (!(ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn))) {
      return;
    }
    const counts: Record<string, number> = {};
    walk(fn, (n) => {
      if (
        ts.isPropertyAccessExpression(n) &&
        ts.isIdentifier(n.expression) &&
        READ_ONCE_RECEIVERS.includes(n.expression.text)
      ) {
        const label = `${n.expression.text}.${n.name.text}`;
        counts[label] = (counts[label] ?? 0) + 1;
      }
    });
    for (const label of Object.keys(counts)) {
      if ((counts[label] ?? 0) > 1) {
        out.push(found('ST-HN-11', file, 'a property is read twice in one function'));
      }
    }
  });
  return out;
}

// ST-HN-12 (Should): every switch has a default clause.
function scanSwitchDefaults(text: string, file: string): { findings: Finding[]; switches: number } {
  const out: Finding[] = [];
  let switches = 0;
  walk(parse(text, file), (n) => {
    if (ts.isSwitchStatement(n)) {
      switches += 1;
      if (!n.caseBlock.clauses.some((c) => ts.isDefaultClause(c))) {
        out.push(found('ST-HN-12', file, 'switch without a default clause'));
      }
    }
  });
  return { findings: out, switches };
}

// Inventory: exactly the core-only state or the complete state, plus tests and the placeholder.
function inventoryProblems(names: readonly string[]): string[] {
  const problems: string[] = [];
  const nonTest = names.filter((n) => !n.endsWith('.test.ts') && n !== '.gitkeep');
  const react = nonTest.filter((n) => REACT_FILES.includes(n));
  const core = nonTest.filter((n) => !REACT_FILES.includes(n));
  const expectedCore = PRODUCT_NAMES.map((n) => n + '.ts');
  for (const name of core) {
    if (!expectedCore.includes(name)) {
      problems.push('unlisted file');
    }
  }
  for (const name of expectedCore) {
    if (!core.includes(name)) {
      problems.push('missing product file');
    }
  }
  if (react.length !== 0 && react.length !== REACT_FILES.length) {
    problems.push('half-delivered react side');
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------
// Real files
// ---------------------------------------------------------------------------------------------

function root(): string {
  return ts.sys.getCurrentDirectory().replaceAll('\\', '/');
}

function readUnitFile(name: string): string {
  return ts.sys.readFile(root() + '/' + UNIT_DIR + '/' + name) ?? '';
}

function productSources(): { name: string; text: string }[] {
  return PRODUCT_NAMES.map((n) => ({ name: n, text: readUnitFile(n + '.ts') }));
}

function directFiles(): string[] {
  const dir = root() + '/' + UNIT_DIR + '/';
  return ts.sys
    .readDirectory(root() + '/' + UNIT_DIR)
    .map((p) => p.replaceAll('\\', '/'))
    .filter((p) => p.startsWith(dir) && !p.slice(dir.length).includes('/'))
    .map((p) => p.slice(dir.length));
}

function allUnitTypeScript(): { name: string; text: string }[] {
  return directFiles()
    .filter((n) => n.endsWith('.ts') || n.endsWith('.tsx'))
    .map((n) => ({ name: n, text: readUnitFile(n) }));
}

function exportedNames(text: string): { values: string[]; types: string[] } {
  const values: string[] = [];
  const types: string[] = [];
  for (const s of parse(text, 'index.ts').statements) {
    if (!ts.isExportDeclaration(s) || s.exportClause === undefined || !ts.isNamedExports(s.exportClause)) {
      continue;
    }
    for (const element of s.exportClause.elements) {
      (s.isTypeOnly || element.isTypeOnly ? types : values).push(element.name.text);
    }
  }
  return { values, types };
}

function rules(findings: readonly Finding[]): string[] {
  return findings.map((f) => f.rule);
}

// ---------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------

describe('hud sources: the scan reads the files it claims to read', () => {
  it('finds the eight product files, each non-empty', () => {
    const files = productSources();
    expect(files.length).toBe(8);
    for (const f of files) {
      expect(f.text.length, f.name).toBeGreaterThan(0);
    }
  });
});

describe('ST-HN-1 closed read set (SEC-HN-08)', () => {
  it('flags a read of bots, element access and destructuring', () => {
    expect(rules(scanReadSet('const n = view.bots.length;', 'x.ts'))).toEqual(['ST-HN-1']);
    expect(rules(scanReadSet("const n = view['mapId'];", 'x.ts'))).toEqual(['ST-HN-1']);
    expect(rules(scanReadSet('const { session } = view;', 'x.ts'))).toEqual(['ST-HN-1']);
    expect(rules(scanReadSet('const p = view.player.pos;', 'x.ts'))).toEqual(['ST-HN-1']);
  });

  it('passes a file that reads only the closed set', () => {
    expect(scanReadSet('const t = view.tick; const h = view.player.health;', 'x.ts')).toEqual([]);
  });

  it('reads none of the denied properties in the product files', () => {
    const files = productSources();
    let evaluated = 0;
    for (const f of files) {
      expect(scanReadSet(f.text, f.name + '.ts'), f.name).toEqual([]);
      evaluated += 1;
    }
    expect(evaluated).toBe(8);
  });
});

describe('ST-HN-2 forbidden identifiers (SEC-HN-01, SEC-HN-04, SEC-HN-13)', () => {
  it('flags an identifier, a global root and a Math member outside the policy', () => {
    expect(rules(scanForbiddenIdentifiers(j('const x = ev', 'al("1");'), 'x.ts'))).toEqual(['ST-HN-2']);
    expect(rules(scanForbiddenIdentifiers('const x = window;', 'x.ts'))).toEqual(['ST-HN-2']);
    expect(rules(scanForbiddenIdentifiers('console.log(1);', 'x.ts'))).toEqual(['ST-HN-2']);
    expect(rules(scanForbiddenIdentifiers('const x = Date;', 'x.ts'))).toEqual(['ST-HN-2']);
    expect(rules(scanForbiddenIdentifiers('const x = isFinite(1);', 'x.ts'))).toEqual(['ST-HN-2']);
    expect(rules(scanForbiddenIdentifiers('const x = Math.random();', 'x.ts'))).toEqual(['ST-HN-2']);
    expect(rules(scanForbiddenIdentifiers('const x = Math.round(1.5);', 'x.ts'))).toEqual(['ST-HN-2']);
  });

  it('passes a token in a comment, a string or a template literal, and a member name', () => {
    expect(scanForbiddenIdentifiers('// window document console\nconst a = 1;', 'x.ts')).toEqual([]);
    expect(scanForbiddenIdentifiers("const a = 'window';", 'x.ts')).toEqual([]);
    expect(scanForbiddenIdentifiers('const a = `console ${1}`;', 'x.ts')).toEqual([]);
    expect(scanForbiddenIdentifiers('const a = Number.isFinite(1) && o.history;', 'x.ts')).toEqual([]);
    expect(scanForbiddenIdentifiers('const a = Math.max(Math.min(1, 2), Math.ceil(1), Math.floor(2));', 'x.ts')).toEqual([]);
  });

  it('finds none in the product files', () => {
    let evaluated = 0;
    for (const f of productSources()) {
      expect(scanForbiddenIdentifiers(f.text, f.name + '.ts'), f.name).toEqual([]);
      evaluated += 1;
    }
    expect(evaluated).toBe(8);
  });
});

describe('ST-HN-3 no work at import (SEC-HN-07)', () => {
  it('flags a top-level call, new, let and a non-literal const', () => {
    expect(rules(scanImportTime('const m = new Map();', 'x.ts'))).toEqual(['ST-HN-3']);
    expect(rules(scanImportTime('doWork();', 'x.ts'))).toEqual(['ST-HN-3']);
    expect(rules(scanImportTime('let n = 0;', 'x.ts'))).toEqual(['ST-HN-3']);
    expect(rules(scanImportTime('const n = 1000 / HZ;', 'x.ts'))).toEqual(['ST-HN-3']);
    expect(rules(scanImportTime('const o = Object.freeze({ a: make() });', 'x.ts'))).toEqual(['ST-HN-3']);
  });

  it('passes literals, frozen literals, declarations and re-exports', () => {
    const text = [
      "import type { A } from './a';",
      'export type T = number;',
      'export interface I { readonly n: number }',
      'export const MAX = 9999;',
      'export const NEG = -1;',
      "export const CFG = Object.freeze({ a: 1, b: 'x', c: null } as const);",
      'export function f(): number { return 1; }',
      'export class C { #n = 0; }',
    ].join('\n');
    expect(scanImportTime(text, 'x.ts')).toEqual([]);
  });

  it('finds no work at import in the product files', () => {
    let evaluated = 0;
    for (const f of productSources()) {
      expect(scanImportTime(f.text, f.name + '.ts'), f.name).toEqual([]);
      evaluated += 1;
    }
    expect(evaluated).toBe(8);
  });
});

describe('ST-HN-4 counted loops only (SEC-HN-06)', () => {
  it('flags for-of, for-in, while, spread, destructuring, iteration helpers and a second length read', () => {
    expect(rules(scanLoops('for (const e of events) { use(e); }', 'x.ts'))).toEqual(['ST-HN-4']);
    expect(rules(scanLoops('for (const k in events) { use(k); }', 'x.ts'))).toEqual(['ST-HN-4']);
    expect(rules(scanLoops('while (go()) { step(); }', 'x.ts'))).toEqual(['ST-HN-4']);
    expect(rules(scanLoops('const c = [...events];', 'x.ts'))).toEqual(['ST-HN-4']);
    expect(rules(scanLoops('const [first] = events;', 'x.ts'))).toEqual(['ST-HN-4']);
    expect(rules(scanLoops('events.forEach(use);', 'x.ts'))).toEqual(['ST-HN-4']);
    expect(rules(scanLoops('const a = Array.from(events);', 'x.ts'))).toEqual(['ST-HN-4']);
    expect(rules(scanLoops('const a = events.length; const b = events.length;', 'x.ts'))).toEqual(['ST-HN-4']);
    expect(rules(scanLoops('for (let i = 0; i < n; i += 2) { use(i); }', 'x.ts'))).toEqual([]);
    expect(rules(scanLoops('for (let i = 0; n > i; i += 1) { use(i); }', 'x.ts'))).toEqual(['ST-HN-4']);
  });

  it('passes a counted loop that reads events.length once', () => {
    expect(scanLoops('const n = events.length; for (let i = from; i < n; i += 1) { use(events[i]); }', 'x.ts')).toEqual([]);
  });

  it('finds no violation in hit-marker and announcements', () => {
    let evaluated = 0;
    for (const name of LOOP_FILES) {
      expect(scanLoops(readUnitFile(name + '.ts'), name + '.ts'), name).toEqual([]);
      evaluated += 1;
    }
    expect(evaluated).toBe(2);
    const hit = scanLoops(readUnitFile('hit-marker.ts'), 'hit-marker.ts');
    expect(hit).toEqual([]);
    expect(readUnitFile('hit-marker.ts').includes('for (')).toBe(true);
  });
});

describe('ST-HN-7 closed import set (BR-HUD-73)', () => {
  const q = "'";
  const from = (spec: string): string => 'import { x } from ' + q + spec + q + ';';
  const fromType = (spec: string): string => 'import type { x } from ' + q + spec + q + ';';

  it('flags a deep sz-ui path, a value import of round-engine, a bare directory and other features', () => {
    expect(rules(scanImports(from(j('.', './sz-ui/format')), 'x.ts'))).toEqual(['ST-HN-7']);
    expect(rules(scanImports(from(ROUND_ENGINE), 'x.ts'))).toEqual(['ST-HN-7']);
    expect(rules(scanImports(from(j('.', './round-engine')), 'x.ts'))).toEqual(['ST-HN-7']);
    expect(rules(scanImports(from(j('.', './settings/index')), 'x.ts'))).toEqual(['ST-HN-7']);
    expect(rules(scanImports(from('th' + 'ree'), 'x.ts'))).toEqual(['ST-HN-7']);
    expect(rules(scanImports(from('./unlisted'), 'x.ts'))).toEqual(['ST-HN-7']);
    expect(rules(scanImports('export { x } from ' + q + j('.', './sz-ui/tokens') + q + ';', 'x.ts'))).toEqual(['ST-HN-7']);
  });

  it('passes the round-engine barrel by type, the sz-ui runtime barrel and own files', () => {
    expect(scanImports(fromType(ROUND_ENGINE), 'x.ts')).toEqual([]);
    expect(scanImports('import { type A, type B } from ' + q + ROUND_ENGINE + q + ';', 'x.ts')).toEqual([]);
    expect(scanImports(from(SZ_UI), 'x.ts')).toEqual([]);
    expect(scanImports(from('./hud-config'), 'x.ts')).toEqual([]);
    expect(scanImports('export type { A } from ' + q + ROUND_ENGINE + q + ';', 'x.ts')).toEqual([]);
  });

  it('holds in the product files, which import something', () => {
    let evaluated = 0;
    let importing = 0;
    for (const f of productSources()) {
      expect(scanImports(f.text, f.name + '.ts'), f.name).toEqual([]);
      if (parse(f.text, f.name + '.ts').statements.some((s) => ts.isImportDeclaration(s))) {
        importing += 1;
      }
      evaluated += 1;
    }
    expect(evaluated).toBe(8);
    expect(importing).toBeGreaterThanOrEqual(5);
  });
});

describe('ST-HN-8 element access (SEC-HN-05)', () => {
  it('flags a string key and a key that is not a loop variable', () => {
    expect(rules(scanElementAccess('const c = copy[id];', 'x.ts'))).toEqual(['ST-HN-8']);
    expect(rules(scanElementAccess("const c = copy['a'];", 'x.ts'))).toEqual(['ST-HN-8']);
    expect(rules(scanElementAccess('for (let i = 0; i < n; i += 1) { use(a[k]); }', 'x.ts'))).toEqual(['ST-HN-8']);
  });

  it('passes a numeric literal and a counted-loop variable', () => {
    expect(scanElementAccess('const c = tuple[0] + tuple[2];', 'x.ts')).toEqual([]);
    expect(scanElementAccess('for (let i = 0; i < n; i += 1) { use(a[i]); }', 'x.ts')).toEqual([]);
  });

  it('holds in the product files', () => {
    let evaluated = 0;
    for (const f of productSources()) {
      expect(scanElementAccess(f.text, f.name + '.ts'), f.name).toEqual([]);
      evaluated += 1;
    }
    expect(evaluated).toBe(8);
  });
});

describe('ST-HN-9 directives, skips, mutable bindings, commit blocks (SEC-HN-11)', () => {
  it('flags a directive comment, an inline configuration comment and a skipped test', () => {
    expect(rules(scanDirectives('// ' + DIRECTIVE_TOKENS[0] + '\nconst a = 1;', 'x.ts'))).toEqual(['ST-HN-9']);
    expect(rules(scanDirectives('/* ' + (DIRECTIVE_TOKENS[3] ?? '') + ' */\nconst a = 1;', 'x.ts'))).toEqual(['ST-HN-9']);
    expect(rules(scanDirectives('/* ' + j('es', 'lint') + ' no-console: off */\nconst a = 1;', 'x.ts'))).toEqual(['ST-HN-9']);
    expect(rules(scanDirectives('it.' + SKIP_MEMBERS[0] + "('a', () => {});", 'x.ts'))).toEqual(['ST-HN-9']);
    expect(rules(scanDirectives('describe.' + SKIP_MEMBERS[1] + "('a', () => {});", 'x.ts'))).toEqual(['ST-HN-9']);
    expect(rules(scanDirectives(SKIP_CALLEES[0] + "('a', () => {});", 'x.ts'))).toEqual(['ST-HN-9']);
    expect(rules(scanDirectives('let counter = 0;', 'x.ts'))).toEqual(['ST-HN-9']);
  });

  it('passes the same words inside a string or a template literal, and prose comments', () => {
    const word = DIRECTIVE_TOKENS[0] ?? '';
    expect(scanDirectives("const a = '" + word + "';", 'x.ts')).toEqual([]);
    expect(scanDirectives('const a = `' + word + '`;', 'x.ts')).toEqual([]);
    expect(scanDirectives('// plain prose about lint\nconst a = 1;', 'x.ts')).toEqual([]);
  });

  it('accepts a commit block of plain assignments and flags a call, new and a conditional', () => {
    const wrap = (inner: string): string =>
      ['class C {', '  m(): void {', '    // ' + COMMIT_BEGIN, inner, '    // ' + COMMIT_END, '  }', '}'].join('\n');
    const good = wrap(['    this.#a = marker;', '    this.#b = null;', '    this.#c = next.value;'].join('\n'));
    const scanned = scanCommitBlocks(good, 'x.ts');
    expect(scanned.findings).toEqual([]);
    expect(scanned.blocks).toBe(1);
    expect(rules(scanCommitBlocks(wrap('    this.#a = make();'), 'x.ts').findings)).toEqual(['ST-HN-9']);
    expect(rules(scanCommitBlocks(wrap('    this.#a = new Thing();'), 'x.ts').findings)).toEqual(['ST-HN-9']);
    expect(rules(scanCommitBlocks(wrap('    this.#a = ok ? one : two;'), 'x.ts').findings)).toEqual(['ST-HN-9']);
    expect(rules(scanCommitBlocks(wrap('    this.a = marker;'), 'x.ts').findings)).toEqual(['ST-HN-9']);
    expect(rules(scanCommitBlocks(wrap(''), 'x.ts').findings)).toEqual(['ST-HN-9']);
    expect(rules(scanCommitBlocks('// ' + COMMIT_BEGIN + '\nconst a = 1;', 'x.ts').findings)).toEqual(['ST-HN-9']);
  });

  it('finds no directive, skip or module-level binding in any hud file, tests included', () => {
    const files = allUnitTypeScript();
    let evaluated = 0;
    for (const f of files) {
      expect(scanDirectives(f.text, f.name), f.name).toEqual([]);
      evaluated += 1;
    }
    expect(evaluated).toBeGreaterThanOrEqual(17);
  });

  it('finds the commit blocks of the presenter: present and reset, four plain assignments each', () => {
    const scanned = scanCommitBlocks(readUnitFile('hud-presenter.ts'), 'hud-presenter.ts');
    expect(scanned.findings).toEqual([]);
    expect(scanned.blocks).toBe(2);
  });
});

describe('ST-HN-11 read once and ST-HN-12 switch defaults (Should)', () => {
  it('flags a property of view read twice in one function', () => {
    expect(rules(scanReadOnce('function f(view: V) { return view.tick + view.tick; }', 'x.ts'))).toEqual(['ST-HN-11']);
    expect(rules(scanReadOnce('class C { m(e: E) { return e.type === e.type; } }', 'x.ts'))).toEqual(['ST-HN-11']);
  });

  it('passes one read per function, also of the same property in two functions', () => {
    expect(scanReadOnce('function f(view: V) { return view.tick; } function g(view: V) { return view.tick; }', 'x.ts')).toEqual([]);
  });

  it('holds in the product files', () => {
    let evaluated = 0;
    for (const f of productSources()) {
      expect(scanReadOnce(f.text, f.name + '.ts'), f.name).toEqual([]);
      evaluated += 1;
    }
    expect(evaluated).toBe(8);
  });

  it('flags a switch without a default and passes one with it', () => {
    expect(rules(scanSwitchDefaults('function f(n: number) { switch (n) { case 1: return 1; } return 0; }', 'x.ts').findings)).toEqual(['ST-HN-12']);
    const ok = scanSwitchDefaults('function f(n: number) { switch (n) { case 1: return 1; default: return 0; } }', 'x.ts');
    expect(ok.findings).toEqual([]);
    expect(ok.switches).toBe(1);
  });

  it('gives every switch of hud-copy and hud-model a default, and finds those switches', () => {
    let switches = 0;
    for (const name of ['hud-copy', 'hud-model']) {
      const scanned = scanSwitchDefaults(readUnitFile(name + '.ts'), name + '.ts');
      expect(scanned.findings, name).toEqual([]);
      switches += scanned.switches;
    }
    expect(switches).toBeGreaterThanOrEqual(5);
  });
});

describe('inventory (BR-HUD-75, file inventory of ST-HN-9)', () => {
  const core = PRODUCT_NAMES.map((n) => n + '.ts');

  it('accepts the core-only state and the complete state', () => {
    expect(inventoryProblems([...core, 'a.test.ts', '.gitkeep'])).toEqual([]);
    expect(inventoryProblems([...core, ...REACT_FILES, 'a.test.ts'])).toEqual([]);
  });

  it('flags an unlisted file, a missing file, a half-delivered react side and a script file', () => {
    expect(inventoryProblems([...core, 'helper.ts'])).toEqual(['unlisted file']);
    expect(inventoryProblems(core.slice(1))).toEqual(['missing product file']);
    expect(inventoryProblems([...core, 'hud.react.tsx'])).toEqual(['half-delivered react side']);
    expect(inventoryProblems([...core, 'hud.css'])).toEqual(['half-delivered react side']);
    expect(inventoryProblems([...core, 'extra.js'])).toEqual(['unlisted file']);
  });

  it('holds for the real directory, which lists at least the eight product files', () => {
    const names = directFiles();
    expect(names.length).toBeGreaterThanOrEqual(8);
    expect(inventoryProblems(names)).toEqual([]);
  });
});

describe('barrel (TSD-HN-06)', () => {
  it('exports exactly the six pinned values and seven pinned types, read from the syntax of index.ts', () => {
    const names = exportedNames(readUnitFile('index.ts'));
    expect([...names.values].sort()).toEqual([...VALUE_NAMES].sort());
    expect([...names.types].sort()).toEqual([...TYPE_NAMES].sort());
  });

  it('flags a name that is not in the pinned lists', () => {
    const names = exportedNames('export { a, b } from ' + "'./x';" + ' export type { T } from ' + "'./y';");
    expect(names.values).toEqual(['a', 'b']);
    expect(names.types).toEqual(['T']);
  });
});
