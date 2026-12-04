import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import buttonSource from './button.react.tsx?raw';
import choiceGroupSource from './choice-group.react.tsx?raw';
import countdownSource from './countdown.react.tsx?raw';
import dialogSource from './dialog.react.tsx?raw';
import focusSource from './focus.dom.ts?raw';
import hudPlateSource from './hud-plate.react.tsx?raw';
import iconSource from './icon.react.tsx?raw';
import indexReactSource from './index.react.tsx?raw';
import keyCapSource from './key-cap.react.tsx?raw';
import markupTest from './markup.react.test.tsx?raw';
import navMenuSource from './nav-menu.react.tsx?raw';
import noticeSource from './notice.react.tsx?raw';
import panelSource from './panel.react.tsx?raw';
import progressBarSource from './progress-bar.react.tsx?raw';
import rangeSettingSource from './range-setting.react.tsx?raw';
import sourcesCoreTest from './sources-core.test.ts?raw';
import sourcesDomTest from './sources.dom.test.ts?raw';
import stepperSource from './stepper.react.tsx?raw';
import stylesSource from './styles.dom.ts?raw';
import tableSource from './table.react.tsx?raw';
import useReducedMotionSource from './use-reduced-motion.react.tsx?raw';
import visuallyHiddenSource from './visually-hidden.react.tsx?raw';
import wordmarkSource from './wordmark.react.tsx?raw';

// Scan test for the React and DOM files of sz-ui (security-design-sz-ui section 5). Same kit as
// sources-core.test.ts, which this file compares with its own copy. Reading the .react.tsx sources
// needs a browser-bound test file (request RQ-SZ-01); without it lint flags the imports below and
// the react-side checks are review only.
//
// Status: this file could not be run when it was written (the compiler package was not installed).
// If a rule misfires at the first real run, fix the rule or its fixture, not the scanned source.

// kit:begin
// Scan kit (security-design-sz-ui section 5). The same text sits between two markers in
// sources-core.test.ts and sources.dom.test.ts, and a test compares the two copies. Syntax only,
// name based, fail closed: a scan that evaluated nothing counts as a failure.
type Kind = 'core' | 'tooling' | 'declaration' | 'react' | 'dom' | 'test' | 'asset';

interface Finding {
  readonly rule: string;
  readonly file: string;
  readonly line: number;
}

interface Counters {
  files: number;
  statements: number;
  identifiers: number;
  jsxElements: number;
  jsxAttributes: number;
  imports: number;
  comments: number;
}

function newCounters(): Counters {
  return { files: 0, statements: 0, identifiers: 0, jsxElements: 0, jsxAttributes: 0, imports: 0, comments: 0 };
}

// The 46 names of web/src/sz-ui (R-17). A new file is a visible edit of this list.
const INVENTORY: readonly string[] = [
  'format.ts', 'choice.ts', 'dialog-logic.ts', 'index.ts',
  'tokens.ts', 'contrast.ts', 'css-rules.ts', 'errors.ts', 'raw.d.ts',
  'button.react.tsx', 'nav-menu.react.tsx', 'choice-group.react.tsx', 'range-setting.react.tsx',
  'stepper.react.tsx', 'panel.react.tsx', 'dialog.react.tsx', 'notice.react.tsx',
  'progress-bar.react.tsx', 'countdown.react.tsx', 'table.react.tsx', 'key-cap.react.tsx',
  'hud-plate.react.tsx', 'wordmark.react.tsx', 'icon.react.tsx', 'visually-hidden.react.tsx',
  'use-reduced-motion.react.tsx', 'index.react.tsx',
  'styles.dom.ts', 'focus.dom.ts',
  'tokens.test.ts', 'contrast.test.ts', 'css-rules.test.ts', 'format.test.ts', 'choice.test.ts',
  'announce.test.ts', 'reduced-motion.test.ts', 'accessibility-notes.test.ts', 'barrel.test.ts',
  'dialog-logic.test.ts', 'adversarial.test.ts', 'sources-core.test.ts', 'sources.dom.test.ts',
  'markup.react.test.tsx',
  'tokens.css', 'components.css', 'accessibility-notes.md',
];
const OPTIONAL_INVENTORY: readonly string[] = ['.gitkeep'];

function has(list: readonly string[], name: string): boolean {
  return list.indexOf(name) >= 0;
}

function kindOf(name: string): Kind {
  if (name.endsWith('.test.ts') || name.endsWith('.test.tsx')) {
    return 'test';
  }
  if (name === 'raw.d.ts') {
    return 'declaration';
  }
  if (name.endsWith('.react.tsx')) {
    return 'react';
  }
  if (name.endsWith('.dom.ts')) {
    return 'dom';
  }
  if (has(['tokens.ts', 'contrast.ts', 'css-rules.ts', 'errors.ts'], name)) {
    return 'tooling';
  }
  return name.endsWith('.ts') ? 'core' : 'asset';
}

const R01_NAMES: readonly string[] = [
  'dangerouslySetInnerHTML', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'createContextualFragment',
  'DOMParser', 'srcdoc', 'eval', 'Function', 'require', 'setAttribute', 'CSSStyleSheet',
  'adoptedStyleSheets', 'insertRule', 'createElement', 'cloneElement', 'WebAssembly', 'style',
];
const R02_NAMES: readonly string[] = [
  'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'localStorage', 'sessionStorage',
  'indexedDB', 'caches', 'cookie', 'Worker', 'SharedWorker', 'AudioWorklet', 'importScripts',
  'clipboard', 'open', 'postMessage', 'BroadcastChannel', 'Image', 'Audio', 'AudioContext', 'alert',
  'confirm', 'prompt', 'process',
];
const R03_ROOTS: readonly string[] = [
  'window', 'document', 'globalThis', 'self', 'top', 'parent', 'frames', 'navigator', 'location', 'history',
];
// Per file: members allowed on a global root, and roots allowed as the operand of typeof.
const R03_MEMBERS: ReadonlyMap<string, readonly string[]> = new Map([
  ['focus.dom.ts', ['document.activeElement', 'document.body', 'document.getElementById']],
  ['use-reduced-motion.react.tsx', ['window.matchMedia']],
]);
const R03_TYPEOF: ReadonlyMap<string, readonly string[]> = new Map([
  ['use-reduced-motion.react.tsx', ['window']],
]);
const R04_NAMES: readonly string[] = [
  'setTimeout', 'setInterval', 'requestAnimationFrame', 'requestIdleCallback', 'queueMicrotask', 'Date',
  'performance', 'Intl', 'ResizeObserver', 'IntersectionObserver', 'MutationObserver', 'Promise',
];
const R04_PROPERTIES: readonly string[] = [
  'getBoundingClientRect', 'getComputedStyle', 'offsetWidth', 'offsetHeight', 'offsetTop', 'offsetLeft',
  'clientWidth', 'clientHeight', 'scrollWidth', 'scrollHeight', 'scrollTop', 'innerWidth', 'innerHeight',
];
const R10_BANNED: readonly string[] = ['createContext', 'memo', 'forwardRef'];
// R-10: the literal hook budget per file. Any other file has an empty budget.
const R10_BUDGET: ReadonlyMap<string, string> = new Map([
  ['use-reduced-motion.react.tsx', 'useSyncExternalStore:1'],
  ['progress-bar.react.tsx', 'useEffect:1,useId:1,useRef:1,useState:1'],
  ['panel.react.tsx', 'useId:1'],
  ['dialog.react.tsx', 'useEffect:2,useId:1,useRef:5'],
]);
const ARRAY_METHODS: readonly string[] = [
  'map', 'forEach', 'filter', 'some', 'every', 'find', 'findIndex', 'reduce',
];
const R12_ELEMENTS: readonly string[] = [
  'div', 'span', 'p', 'h1', 'h2', 'h3', 'ul', 'li', 'nav', 'section', 'main', 'button', 'fieldset', 'legend',
  'label', 'input', 'output', 'progress', 'dialog', 'table', 'caption', 'thead', 'tbody', 'tr', 'th', 'td',
  'kbd', 'svg', 'path', 'circle', 'line',
];
const R12_FORBIDDEN_ATTRIBUTES: readonly string[] = [
  'style', 'href', 'src', 'srcSet', 'action', 'formAction', 'data', 'poster', 'xlinkHref', 'target', 'open',
  'children', 'dangerouslySetInnerHTML',
];
// Value classes: T text or number from a prop (any expression), L closed literal, B boolean,
// F inline handler, R ref.
const R12_ATTRIBUTES: ReadonlyMap<string, 'T' | 'L' | 'B' | 'F' | 'R'> = new Map([
  ['id', 'T'], ['aria-label', 'T'], ['aria-labelledby', 'T'], ['aria-describedby', 'T'],
  ['aria-valuetext', 'T'], ['htmlFor', 'T'], ['name', 'T'], ['value', 'T'], ['min', 'T'], ['max', 'T'],
  ['step', 'T'],
  ['role', 'L'], ['type', 'L'], ['aria-live', 'L'], ['aria-atomic', 'L'], ['aria-modal', 'L'],
  ['aria-hidden', 'L'], ['focusable', 'L'], ['scope', 'L'], ['tabIndex', 'L'],
  ['data-emphasis', 'L'], ['data-variant', 'L'], ['data-layout', 'L'], ['data-selected', 'L'],
  ['data-disabled', 'L'], ['data-icon', 'L'], ['data-testid', 'L'],
  ['viewBox', 'L'], ['fill', 'L'], ['stroke', 'L'], ['strokeWidth', 'L'], ['strokeLinecap', 'L'],
  ['strokeLinejoin', 'L'], ['d', 'L'], ['cx', 'L'], ['cy', 'L'], ['r', 'L'], ['x1', 'L'], ['y1', 'L'],
  ['x2', 'L'], ['y2', 'L'],
  ['checked', 'B'], ['disabled', 'B'], ['aria-disabled', 'B'],
  ['onClick', 'F'], ['onChange', 'F'], ['onCancel', 'F'], ['onClose', 'F'],
  ['ref', 'R'],
]);
const R13_FORBIDDEN_PROPS: readonly string[] = [
  'className', 'style', 'dangerouslySetInnerHTML', 'as', 'component', 'href', 'src', 'ref',
];
const R15_DIRECTIVES: readonly string[] = [
  'eslint-disable', 'eslint-enable', 'eslint-env', 'eslint ', '@ts-ignore', '@ts-nocheck',
  '@ts-expect-error', 'v8 ignore', 'c8 ignore', 'istanbul ignore',
];
const R16_PROPERTIES: readonly string[] = ['skip', 'only', 'todo', 'fails', 'skipIf', 'runIf'];
const R16_NAMES: readonly string[] = ['xit', 'xdescribe', 'fit', 'fdescribe'];

function lineOf(file: ts.SourceFile, node: ts.Node): number {
  return file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
}

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => {
    walk(child, visit);
  });
}

function isPropertyNamePosition(id: ts.Identifier): boolean {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p)) {
    return p.name === id;
  }
  if (
    ts.isPropertyAssignment(p) || ts.isPropertySignature(p) || ts.isPropertyDeclaration(p) ||
    ts.isMethodDeclaration(p) || ts.isMethodSignature(p) || ts.isGetAccessorDeclaration(p) ||
    ts.isSetAccessorDeclaration(p) || ts.isEnumMember(p) || ts.isJsxAttribute(p)
  ) {
    return p.name === id;
  }
  if (ts.isBindingElement(p) || ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) {
    return p.propertyName === id;
  }
  if (ts.isQualifiedName(p)) {
    return p.right === id;
  }
  return ts.isMetaProperty(p);
}

function isLiteralLike(e: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(e)) {
    return isLiteralLike(e.expression);
  }
  if (ts.isConditionalExpression(e)) {
    return isLiteralLike(e.whenTrue) && isLiteralLike(e.whenFalse);
  }
  if (ts.isPrefixUnaryExpression(e)) {
    return e.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(e.operand);
  }
  if (ts.isIdentifier(e)) {
    return e.text === 'undefined';
  }
  return (
    ts.isStringLiteral(e) || ts.isNumericLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) ||
    e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword ||
    e.kind === ts.SyntaxKind.NullKeyword
  );
}

function isBooleanLike(e: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(e)) {
    return isBooleanLike(e.expression);
  }
  if (e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword) {
    return true;
  }
  if (ts.isPrefixUnaryExpression(e)) {
    return e.operator === ts.SyntaxKind.ExclamationToken;
  }
  if (ts.isBinaryExpression(e)) {
    const k = e.operatorToken.kind;
    if (k === ts.SyntaxKind.AmpersandAmpersandToken || k === ts.SyntaxKind.BarBarToken) {
      return isBooleanLike(e.left) && isBooleanLike(e.right);
    }
    return (
      k === ts.SyntaxKind.EqualsEqualsEqualsToken || k === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
      k === ts.SyntaxKind.LessThanToken || k === ts.SyntaxKind.LessThanEqualsToken ||
      k === ts.SyntaxKind.GreaterThanToken || k === ts.SyntaxKind.GreaterThanEqualsToken
    );
  }
  return ts.isIdentifier(e) || ts.isPropertyAccessExpression(e);
}

function ancestor<T extends ts.Node>(node: ts.Node, test: (n: ts.Node) => n is T): T | undefined {
  let current: ts.Node | undefined = node.parent;
  while (current !== undefined) {
    if (test(current)) {
      return current;
    }
    current = current.parent;
  }
  return undefined;
}

function isFunctionExpressionLike(n: ts.Node): n is ts.ArrowFunction | ts.FunctionExpression {
  return ts.isArrowFunction(n) || ts.isFunctionExpression(n);
}

// An identifier that is the index parameter of an array-method callback (second parameter, third for reduce).
function isCallbackIndex(id: ts.Identifier): boolean {
  const fn = ancestor(id, isFunctionExpressionLike);
  if (fn === undefined || !ts.isCallExpression(fn.parent)) {
    return false;
  }
  const call = fn.parent;
  if (!ts.isPropertyAccessExpression(call.expression) || !has(ARRAY_METHODS, call.expression.name.text)) {
    return false;
  }
  const position = call.expression.name.text === 'reduce' ? 2 : 1;
  const parameter = fn.parameters[position];
  return parameter !== undefined && ts.isIdentifier(parameter.name) && parameter.name.text === id.text;
}

// An identifier that is the declared counter of the nearest enclosing for statement.
function isLoopCounter(id: ts.Identifier): boolean {
  const loop = ancestor(id, ts.isForStatement);
  if (loop === undefined || loop.initializer === undefined || loop.condition === undefined || loop.incrementor === undefined) {
    return false;
  }
  const init = loop.initializer;
  if (!ts.isVariableDeclarationList(init) || init.declarations.length !== 1) {
    return false;
  }
  const declaration = init.declarations[0];
  if (declaration === undefined || !ts.isIdentifier(declaration.name) || declaration.name.text !== id.text) {
    return false;
  }
  if (declaration.initializer === undefined || !ts.isNumericLiteral(declaration.initializer)) {
    return false;
  }
  const condition = loop.condition;
  const comparison =
    ts.isBinaryExpression(condition) &&
    ts.isIdentifier(condition.left) && condition.left.text === id.text &&
    (condition.operatorToken.kind === ts.SyntaxKind.LessThanToken ||
      condition.operatorToken.kind === ts.SyntaxKind.LessThanEqualsToken ||
      condition.operatorToken.kind === ts.SyntaxKind.GreaterThanToken ||
      condition.operatorToken.kind === ts.SyntaxKind.GreaterThanEqualsToken);
  const step = loop.incrementor;
  const stepOk =
    ((ts.isPostfixUnaryExpression(step) || ts.isPrefixUnaryExpression(step)) &&
      ts.isIdentifier(step.operand) && step.operand.text === id.text) ||
    (ts.isBinaryExpression(step) && step.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken &&
      ts.isIdentifier(step.left) && step.left.text === id.text && ts.isNumericLiteral(step.right));
  return comparison && stepOk;
}

function isAllowedElementAccess(n: ts.ElementAccessExpression): boolean {
  const arg = n.argumentExpression;
  if (ts.isNumericLiteral(arg)) {
    return true;
  }
  if (ts.isIdentifier(arg)) {
    return isLoopCounter(arg) || isCallbackIndex(arg);
  }
  if (
    ts.isBinaryExpression(arg) &&
    (arg.operatorToken.kind === ts.SyntaxKind.PlusToken || arg.operatorToken.kind === ts.SyntaxKind.MinusToken) &&
    ts.isIdentifier(arg.left) && ts.isNumericLiteral(arg.right)
  ) {
    return isLoopCounter(arg.left) || isCallbackIndex(arg.left);
  }
  return false;
}

function containsTopLevelCall(init: ts.Node): boolean {
  let found = false;
  const visit = (n: ts.Node): void => {
    if (ts.isFunctionLike(n) || ts.isClassLike(n)) {
      return;
    }
    if (ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isAwaitExpression(n)) {
      found = true;
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(init);
  return found;
}

function isLiteralInitialiser(e: ts.Expression): boolean {
  return isLiteralLike(e) || ts.isArrowFunction(e) || ts.isFunctionExpression(e);
}

function importSpecifierProblem(name: string, kind: Kind, specifier: string): string | undefined {
  if (!specifier.startsWith('./')) {
    const bare = kind === 'react' ? ['react'] : kind === 'test' ? bareForTest(name) : [];
    return has(bare, specifier) ? undefined : 'bare specifier';
  }
  const query = specifier.indexOf('?');
  const path = specifier.slice(2, query >= 0 ? query : specifier.length);
  const suffix = query >= 0 ? specifier.slice(query) : '';
  const listed = has(INVENTORY, path) || has(INVENTORY, `${path}.ts`) || has(INVENTORY, `${path}.tsx`);
  if (!listed) {
    return 'relative specifier not in the file list';
  }
  if (suffix !== '' && suffix !== '?raw') {
    return 'unknown query';
  }
  if (suffix === '?raw') {
    return kind === 'test' || (name === 'tokens.ts' && path === 'tokens.css') ? undefined : '?raw import outside the allowed files';
  }
  if (path.endsWith('.css')) {
    return name === 'styles.dom.ts' ? undefined : 'stylesheet import outside styles.dom.ts';
  }
  if (path === 'focus.dom' && name !== 'dialog.react.tsx' && kind !== 'test') {
    return 'focus.dom is imported by dialog.react.tsx only';
  }
  return undefined;
}

function bareForTest(name: string): readonly string[] {
  const out = ['vitest'];
  if (name === 'sources-core.test.ts' || name === 'sources.dom.test.ts') {
    out.push('typescript');
  }
  if (name === 'markup.react.test.tsx') {
    out.push('react', 'react-dom/server');
  }
  return out;
}

function hookCounts(file: ts.SourceFile): string {
  const counts = new Map<string, number>();
  walk(file, (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const text = n.expression.text;
      const next = text.charCodeAt(3);
      if (text.startsWith('use') && next >= 65 && next <= 90) {
        counts.set(text, (counts.get(text) ?? 0) + 1);
      }
    }
  });
  return [...counts.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([text, count]) => `${text}:${count}`)
    .join(',');
}

function commentTexts(file: ts.SourceFile, text: string): { text: string; node: ts.Node }[] {
  const seen = new Set<number>();
  const out: { text: string; node: ts.Node }[] = [];
  const collect = (node: ts.Node, ranges: readonly ts.CommentRange[] | undefined): void => {
    for (const range of ranges ?? []) {
      if (!seen.has(range.pos)) {
        seen.add(range.pos);
        out.push({ text: text.slice(range.pos, range.end), node });
      }
    }
  };
  const visit = (node: ts.Node): void => {
    for (const child of node.getChildren(file)) {
      if (!ts.isJsxText(child)) {
        collect(child, ts.getLeadingCommentRanges(text, child.getFullStart()));
        collect(child, ts.getTrailingCommentRanges(text, child.getEnd()));
      }
      visit(child);
    }
  };
  visit(file);
  return out;
}

function normaliseComment(raw: string): string {
  let out = raw;
  while (out.startsWith('/') || out.startsWith('*') || out.startsWith(' ')) {
    out = out.slice(1);
  }
  return out.toLowerCase();
}

function hasLetter(text: string): boolean {
  for (const ch of text) {
    if (ch.toLowerCase() !== ch.toUpperCase()) {
      return true;
    }
  }
  return false;
}

function scanFile(name: string, text: string, counters: Counters): Finding[] {
  const kind = kindOf(name);
  const file = ts.createSourceFile(
    name, text, ts.ScriptTarget.ES2022, true, name.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const findings: Finding[] = [];
  const report = (rule: string, node: ts.Node): void => {
    findings.push({ rule, file: name, line: lineOf(file, node) });
  };
  const runtime = kind === 'core' || kind === 'react' || kind === 'dom';
  const code = runtime || kind === 'tooling';
  counters.files++;
  counters.statements += file.statements.length;

  const declaredFunctions: string[] = [];
  const importedComponents: string[] = [];
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      declaredFunctions.push(statement.name.text);
    }
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      if (statement.moduleSpecifier.text.endsWith('.react') && statement.importClause?.namedBindings !== undefined) {
        const bindings = statement.importClause.namedBindings;
        if (ts.isNamedImports(bindings)) {
          for (const element of bindings.elements) {
            importedComponents.push(element.name.text);
          }
        }
      }
    }
  }

  // R-07 imports and re-exports, the first-statement rules, R-08 top level.
  const specifiers: { node: ts.Node; text: string }[] = [];
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      specifiers.push({ node: statement, text: statement.moduleSpecifier.text });
    }
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier)) {
      specifiers.push({ node: statement, text: statement.moduleSpecifier.text });
    }
  }
  counters.imports += specifiers.length;
  if (kind !== 'asset' && kind !== 'declaration') {
    for (const specifier of specifiers) {
      if (importSpecifierProblem(name, kind, specifier.text) !== undefined) {
        report('R-07', specifier.node);
      }
    }
  }
  if (name === 'index.react.tsx') {
    const first = file.statements[0];
    if (first === undefined || !ts.isImportDeclaration(first) || !ts.isStringLiteral(first.moduleSpecifier) || first.moduleSpecifier.text !== './styles.dom') {
      report('R-07', first ?? file);
    }
  }
  if (name === 'styles.dom.ts') {
    const texts = file.statements.map((s) =>
      ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.importClause === undefined ? s.moduleSpecifier.text : '?',
    );
    if (texts.join('|') !== './tokens.css|./components.css') {
      report('R-07', file);
    }
  }
  for (const statement of file.statements) {
    if (runtime) {
      const allowed =
        ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement) ||
        ts.isFunctionDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) ||
        (ts.isVariableStatement(statement) &&
          (statement.declarationList.flags & ts.NodeFlags.Const) !== 0 &&
          statement.declarationList.declarations.every((d) => d.initializer !== undefined && isLiteralInitialiser(d.initializer)));
      if (!allowed) {
        report('R-08', statement);
      }
    } else if (kind === 'tooling') {
      if (ts.isExpressionStatement(statement)) {
        report('R-08', statement);
      }
      if (ts.isVariableStatement(statement)) {
        for (const d of statement.declarationList.declarations) {
          if (d.initializer !== undefined && containsTopLevelCall(d.initializer)) {
            report('R-08', statement);
          }
        }
      }
    }
  }

  // R-10 hook budget.
  if (kind === 'react') {
    if (hookCounts(file) !== (R10_BUDGET.get(name) ?? '')) {
      report('R-10', file);
    }
  }
  // R-09 listeners.
  if (runtime) {
    let added = 0;
    let removed = 0;
    walk(file, (n) => {
      if (ts.isPropertyAccessExpression(n)) {
        added += n.name.text === 'addEventListener' ? 1 : 0;
        removed += n.name.text === 'removeEventListener' ? 1 : 0;
      }
    });
    if (added !== removed) {
      report('R-09', file);
    }
    for (const statement of file.statements) {
      if (!ts.isFunctionDeclaration(statement) && (statement.getText(file).indexOf('EventListener') >= 0)) {
        report('R-09', statement);
      }
    }
  }

  walk(file, (n) => {
    if (ts.isIdentifier(n)) {
      counters.identifiers++;
      const propertyName = isPropertyNamePosition(n);
      if (code && has(R01_NAMES, n.text)) {
        report('R-01', n);
      }
      if (code && !propertyName && has(R02_NAMES, n.text)) {
        report('R-02', n);
      }
      if (code && !propertyName && has(R03_ROOTS, n.text)) {
        const p = n.parent;
        const members = R03_MEMBERS.get(name) ?? [];
        const typeofRoots = R03_TYPEOF.get(name) ?? [];
        const memberOk = ts.isPropertyAccessExpression(p) && p.expression === n && has(members, `${n.text}.${p.name.text}`);
        const typeofOk = ts.isTypeOfExpression(p) && has(typeofRoots, n.text);
        if (!memberOk && !typeofOk) {
          report('R-03', n);
        }
      }
      if (runtime && !propertyName && has(R04_NAMES, n.text)) {
        report('R-04', n);
      }
      if (runtime && propertyName && has(R04_PROPERTIES, n.text)) {
        report('R-04', n);
      }
      if ((code || kind === 'test') && !propertyName && n.text === 'console') {
        report('R-05', n);
      }
      if (runtime && !propertyName && has(R10_BANNED, n.text)) {
        report('R-10', n);
      }
      if (kind === 'test' && propertyName && has(R16_PROPERTIES, n.text) && ts.isPropertyAccessExpression(n.parent)) {
        report('R-16', n);
      }
      if (kind === 'test' && !propertyName && has(R16_NAMES, n.text)) {
        report('R-16', n);
      }
      if (runtime && ts.isPropertyAccessExpression(n.parent) && n.parent.name === n && n.text === 'defaultProps') {
        report('R-12', n);
      }
      if (code && n.text === 'hasOwnProperty') {
        report('R-11', n);
      }
    }
    if (code && ts.isMetaProperty(n)) {
      report('R-02', n);
    }
    if (runtime && ts.isAwaitExpression(n)) {
      report('R-04', n);
    }
    if (code && ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
      report('R-01', n);
    }
    if (code && ts.isThrowStatement(n)) {
      const only = ts.isNewExpression(n.expression) && ts.isIdentifier(n.expression.expression) && n.expression.expression.text === 'SzUiInvariantError';
      if (runtime || !only) {
        report('R-06', n);
      }
    }
    if (code && ts.isElementAccessExpression(n) && !isAllowedElementAccess(n)) {
      report('R-11', n);
    }
    if (code && ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.InKeyword) {
      report('R-11', n);
    }
    if (code && (ts.isForInStatement(n) || ts.isSpreadAssignment(n))) {
      report('R-11', n);
    }
    if (code && ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'Object' && n.name.text === 'assign') {
      report('R-11', n);
    }
    if (code && (n.kind === ts.SyntaxKind.AnyKeyword || ts.isNonNullExpression(n) || ts.isTypeAssertionExpression(n))) {
      report('R-14', n);
    }
    if (code && ts.isAsExpression(n) && !ts.isConstTypeReference(n.type)) {
      report('R-14', n);
    }
    if (kind === 'react' && (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) && n.name.text.endsWith('Props')) {
      walk(n, (m) => {
        if (ts.isPropertySignature(m) && ts.isIdentifier(m.name) && has(R13_FORBIDDEN_PROPS, m.name.text)) {
          report('R-13', m);
        }
        if (ts.isIndexSignatureDeclaration(m) || m.kind === ts.SyntaxKind.AnyKeyword) {
          report('R-13', m);
        }
        if (ts.isTypeReferenceNode(m) && ts.isIdentifier(m.typeName) && m.typeName.text === 'Record') {
          report('R-13', m);
        }
      });
    }
    if (kind === 'react') {
      scanJsx(n, name, declaredFunctions, importedComponents, counters, report);
      if (ts.isBindingElement(n) && n.initializer !== undefined && ts.isIdentifier(n.name) && has(['min', 'max', 'step', 'value', 'seconds', 'duration'], n.name.text)) {
        report('R-12', n);
      }
    }
  });

  // R-15 directive comments in every file, R-16 above.
  for (const comment of commentTexts(file, text)) {
    counters.comments++;
    const normal = normaliseComment(comment.text);
    for (const directive of R15_DIRECTIVES) {
      if (normal.startsWith(directive)) {
        const configuring = directive !== 'eslint ' || ['no-', 'rules', 'env', 'globals', 'exported'].some((w) => normal.slice(7).startsWith(w));
        if (configuring) {
          report('R-15', comment.node);
        }
      }
    }
  }
  return findings;
}

function scanJsx(
  n: ts.Node,
  name: string,
  declaredFunctions: readonly string[],
  importedComponents: readonly string[],
  counters: Counters,
  report: (rule: string, node: ts.Node) => void,
): void {
  if (ts.isJsxText(n) && hasLetter(n.text)) {
    report('R-12', n);
  }
  if (ts.isJsxSpreadAttribute(n)) {
    report('R-12', n);
  }
  if (!ts.isJsxOpeningElement(n) && !ts.isJsxSelfClosingElement(n)) {
    return;
  }
  counters.jsxElements++;
  const tag = n.tagName;
  let intrinsic = false;
  if (ts.isIdentifier(tag)) {
    const first = tag.text.charAt(0);
    intrinsic = first === first.toLowerCase();
    const known = intrinsic ? has(R12_ELEMENTS, tag.text) : has(importedComponents, tag.text) || has(declaredFunctions, tag.text);
    if (!known) {
      report('R-12', tag);
    }
  } else {
    report('R-12', tag);
  }
  for (const attribute of n.attributes.properties) {
    if (!ts.isJsxAttribute(attribute)) {
      continue;
    }
    counters.jsxAttributes++;
    if (!ts.isIdentifier(attribute.name)) {
      report('R-12', attribute);
      continue;
    }
    const attributeName = attribute.name.text;
    if (has(R12_FORBIDDEN_ATTRIBUTES, attributeName)) {
      report('R-12', attribute);
      continue;
    }
    const value = jsxValue(attribute);
    if (attributeName === 'key') {
      const ok = value !== undefined && (ts.isNumericLiteral(value) || (ts.isIdentifier(value) && isCallbackIndex(value)));
      if (!ok) {
        report('R-12', attribute);
      }
      continue;
    }
    if (attributeName === 'className' && intrinsic) {
      if (value === undefined || !isLiteralLike(value) || !classNamesOk(value)) {
        report('R-12', attribute);
      }
      continue;
    }
    if (!intrinsic) {
      continue;
    }
    const valueClass = R12_ATTRIBUTES.get(attributeName);
    if (valueClass === undefined) {
      report('R-12', attribute);
    } else if (valueClass === 'L' && value !== undefined && !isLiteralLike(value)) {
      report('R-12', attribute);
    } else if (valueClass === 'B' && value !== undefined && !isBooleanLike(value)) {
      report('R-12', attribute);
    } else if (valueClass === 'F') {
      const inline = value !== undefined && (ts.isArrowFunction(value) || ts.isFunctionExpression(value) ||
        (ts.isIdentifier(value) && has(declaredFunctions, value.text)));
      if (!inline) {
        report('R-12', attribute);
      }
    } else if (valueClass === 'R' && (name !== 'dialog.react.tsx' || value === undefined || !ts.isIdentifier(value))) {
      report('R-12', attribute);
    }
  }
}

function jsxValue(attribute: ts.JsxAttribute): ts.Expression | undefined {
  const init = attribute.initializer;
  if (init === undefined) {
    return undefined;
  }
  if (ts.isStringLiteral(init)) {
    return init;
  }
  if (ts.isJsxExpression(init)) {
    return init.expression;
  }
  return undefined;
}

function classNamesOk(e: ts.Expression): boolean {
  let ok = true;
  walk(e, (n) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      for (const part of n.text.split(' ')) {
        if (part !== '' && !part.startsWith('sz-')) {
          ok = false;
        }
      }
    }
  });
  return ok;
}

function compareInventory(listing: readonly string[]): Finding[] {
  const names = listing.map((entry) => (entry.startsWith('./') ? entry.slice(2) : entry));
  const findings: Finding[] = [];
  for (const entry of INVENTORY) {
    if (!has(names, entry)) {
      findings.push({ rule: 'R-17', file: entry, line: 0 });
    }
  }
  for (const entry of names) {
    if (!has(INVENTORY, entry) && !has(OPTIONAL_INVENTORY, entry)) {
      findings.push({ rule: 'R-17', file: entry, line: 0 });
    }
  }
  return findings;
}

function describeFindings(findings: readonly Finding[]): string[] {
  return findings.map((f) => `${f.rule} ${f.file}:${f.line}`);
}

function scanAll(files: readonly { name: string; text: string }[]): { findings: Finding[]; counters: Counters } {
  const counters = newCounters();
  const findings: Finding[] = [];
  for (const entry of files) {
    findings.push(...scanFile(entry.name, entry.text, counters));
  }
  return { findings, counters };
}

function evaluatedSomething(counters: Counters): boolean {
  return counters.files > 0 && counters.statements > 0 && counters.identifiers > 0;
}
// kit:end

const DOM_FILES: readonly { name: string; text: string }[] = [
  { name: 'button.react.tsx', text: buttonSource },
  { name: 'nav-menu.react.tsx', text: navMenuSource },
  { name: 'choice-group.react.tsx', text: choiceGroupSource },
  { name: 'range-setting.react.tsx', text: rangeSettingSource },
  { name: 'stepper.react.tsx', text: stepperSource },
  { name: 'panel.react.tsx', text: panelSource },
  { name: 'dialog.react.tsx', text: dialogSource },
  { name: 'notice.react.tsx', text: noticeSource },
  { name: 'progress-bar.react.tsx', text: progressBarSource },
  { name: 'countdown.react.tsx', text: countdownSource },
  { name: 'table.react.tsx', text: tableSource },
  { name: 'key-cap.react.tsx', text: keyCapSource },
  { name: 'hud-plate.react.tsx', text: hudPlateSource },
  { name: 'wordmark.react.tsx', text: wordmarkSource },
  { name: 'icon.react.tsx', text: iconSource },
  { name: 'visually-hidden.react.tsx', text: visuallyHiddenSource },
  { name: 'use-reduced-motion.react.tsx', text: useReducedMotionSource },
  { name: 'index.react.tsx', text: indexReactSource },
  { name: 'styles.dom.ts', text: stylesSource },
  { name: 'focus.dom.ts', text: focusSource },
  { name: 'sources.dom.test.ts', text: sourcesDomTest },
  { name: 'markup.react.test.tsx', text: markupTest },
];

function rulesOf(name: string, text: string): string[] {
  return scanFile(name, text, newCounters()).map((f) => f.rule);
}

// The two markers are assembled here, so each marker text appears once per file, as the comment.
const KIT_BEGIN = '// ' + 'kit:begin';
const KIT_END = '// ' + 'kit:end';

function kitOf(text: string): string {
  const start = text.indexOf(KIT_BEGIN);
  const end = text.indexOf(KIT_END);
  return start >= 0 && end > start ? text.slice(start, end) : '';
}

describe('the scan kit', () => {
  it('is the same text in both scan files', () => {
    const own = kitOf(sourcesDomTest);
    expect(own.length).toBeGreaterThan(5000);
    expect(own).toBe(kitOf(sourcesCoreTest));
  });
});

describe('the real React and DOM sources (TC-SZ-10, TC-SZ-11)', () => {
  const result = scanAll(DOM_FILES);

  it('scans exactly the 22 listed files and evaluated JSX', () => {
    expect(DOM_FILES).toHaveLength(22);
    expect(result.counters.files).toBe(22);
    expect(evaluatedSomething(result.counters)).toBe(true);
    expect(result.counters.jsxElements).toBeGreaterThan(50);
    expect(result.counters.jsxAttributes).toBeGreaterThan(100);
    expect(result.counters.imports).toBeGreaterThan(30);
    for (const file of DOM_FILES) {
      expect(file.text.length, file.name).toBeGreaterThan(0);
      expect(has(INVENTORY, file.name), file.name).toBe(true);
    }
  });

  it('finds no violation of R-01 to R-16', () => {
    expect(describeFindings(result.findings)).toEqual([]);
  });

  it('puts the stylesheet import first and imports no react-dom in a runtime file (BR-SZ-19, AM-SZ-S5)', () => {
    expect(indexReactSource.indexOf("import './styles.dom';")).toBe(0);
    expect(stylesSource.indexOf("import './tokens.css';")).toBeGreaterThanOrEqual(0);
    for (const file of DOM_FILES.filter((f) => !f.name.endsWith('.test.ts') && !f.name.endsWith('.test.tsx'))) {
      expect(file.text.indexOf('react-dom'), file.name).toBe(-1);
    }
  });

  it('has no throw statement and no hook outside the budget (BR-SZ-18)', () => {
    for (const file of DOM_FILES.filter((f) => kindOf(f.name) === 'react')) {
      expect(rulesOf(file.name, file.text), file.name).toEqual([]);
    }
  });
});

describe('guard integrity: JSX and hook rules fail their fixtures and pass the look-alike', () => {
  const view = (body: string): string => `export function C(p: { label: string; onActivate: () => void; flag: boolean; items: string[] }) { return (${body}); }`;

  it('R-12 elements and components', () => {
    expect(rulesOf('f.react.tsx', view('<article />'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<Mystery />'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<Foo.Bar />'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', `import { Button } from './button.react';${view('<Button label="x" onActivate={p.onActivate} />')}`)).toEqual([]);
    expect(rulesOf('f.react.tsx', `function Inner() { return <div />; }${view('<Inner />')}`)).toEqual([]);
  });

  it('R-12 attributes and value classes', () => {
    expect(rulesOf('f.react.tsx', view('<div {...p} />'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<div style={p} />'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<div href="x" />'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<div onKeyDown={p.onActivate} />'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<div data-secret="x" />'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<div dangerouslySetInnerHTML={p} />'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<div role={p.label} />'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<div role={p.flag ? "status" : "group"} />'))).toEqual([]);
    expect(rulesOf('f.react.tsx', view('<input type="radio" checked="yes" />'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<input type="radio" checked={!p.flag} disabled />'))).toEqual([]);
    expect(rulesOf('f.react.tsx', view('<button onClick={p.onActivate} />'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<button onClick={() => { p.onActivate(); }} />'))).toEqual([]);
    expect(rulesOf('f.react.tsx', view('<div className={p.label} />'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<div className="plain" />'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<div className="sz-a sz-b" />'))).toEqual([]);
    expect(rulesOf('f.react.tsx', view('<div ref={p} />'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<div tabIndex={-1} data-testid="x" aria-hidden="true" />'))).toEqual([]);
  });

  it('R-12 keys, text and defaults', () => {
    expect(rulesOf('f.react.tsx', view('<ul>{p.items.map((x, i) => <li key={i}>{x}</li>)}</ul>'))).toEqual([]);
    expect(rulesOf('f.react.tsx', view('<ul>{p.items.map((x) => <li key={x}>{x}</li>)}</ul>'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<ul>{p.items.map((x, i) => <li key="a">{x}</li>)}</ul>'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<div>Hello</div>'))).toContain('R-12');
    expect(rulesOf('f.react.tsx', view('<div>{p.label}%</div>'))).toEqual([]);
    expect(rulesOf('f.react.tsx', 'export function C({ min = 0 }: { min?: number }) { return min; }')).toContain('R-12');
    expect(rulesOf('f.react.tsx', 'export function C() { return C.defaultProps; }')).toContain('R-12');
  });

  it('R-13 prop types', () => {
    expect(rulesOf('f.react.tsx', 'export interface AProps { className: string }')).toContain('R-13');
    expect(rulesOf('f.react.tsx', 'export type BProps = { as: string };')).toContain('R-13');
    expect(rulesOf('f.react.tsx', 'export interface CProps { [key: string]: unknown }')).toContain('R-13');
    expect(rulesOf('f.react.tsx', 'export interface DProps { data: Record<string, unknown> }')).toContain('R-13');
    expect(rulesOf('f.react.tsx', 'export interface EProps { ref: string }')).toContain('R-13');
    expect(rulesOf('f.react.tsx', 'export interface OkProps { label: string; children: string }')).toEqual([]);
    expect(rulesOf('f.react.tsx', 'export interface NotAProp { className: string }')).toEqual([]);
  });

  it('R-10 hook budget', () => {
    expect(rulesOf('button.react.tsx', "import { useState } from 'react'; export function C() { const [a] = useState(0); return a; }")).toContain('R-10');
    expect(rulesOf('button.react.tsx', "import { useMemo } from 'react'; export function C() { return useMemo(() => 1, []); }")).toContain('R-10');
    expect(rulesOf('button.react.tsx', "import { createContext } from 'react'; export function C() { return createContext; }")).toContain('R-10');
    expect(
      rulesOf(
        'panel.react.tsx',
        "import { useId } from 'react'; export function C() { return useId(); }",
      ),
    ).toEqual([]);
    expect(
      rulesOf(
        'panel.react.tsx',
        "import { useId } from 'react'; export function C() { return useId() + useId(); }",
      ),
    ).toContain('R-10');
  });

  it('R-03 allows exactly the listed members in the listed files', () => {
    const reduced =
      "import { useSyncExternalStore } from 'react'; export function useZ(): boolean { if (typeof window === 'undefined') { return false; } return useSyncExternalStore(() => () => {}, () => window.matchMedia('(x)').matches, () => false); }";
    expect(rulesOf('use-reduced-motion.react.tsx', reduced)).toEqual([]);
    expect(rulesOf('use-reduced-motion.react.tsx', reduced.replace('matchMedia', 'open'))).toContain('R-03');
    expect(rulesOf('dialog.react.tsx', 'export function f() { return document.body; }')).toContain('R-03');
  });

  it('R-09 listeners in a hook file', () => {
    expect(rulesOf('focus.dom.ts', 'export function f(e: Element, g: () => void) { e.addEventListener("a", g); }')).toContain('R-09');
  });
});
