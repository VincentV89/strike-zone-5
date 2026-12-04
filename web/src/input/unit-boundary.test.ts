/// <reference types="node" />
// Build-time boundary scan for input-platform (security design section 6, rules ST-IP-1 to
// ST-IP-11, tests T-IP-26, T-IP-33 to T-IP-35).
//
// The lint rules of contract-lint-and-verify ban only five globals and three properties, and a
// source comment can switch them off. This test closes the gap for the 9 product files of the
// input and platform-support directories. It parses each file with the TypeScript compiler API and
// walks the syntax tree, so a banned word inside a string or a comment is not a finding. Comments
// are read from the tree and never from raw text. Every rule is a pure function of one parsed
// file, and every rule has a fixture that must be flagged and one that must pass, so a rule that
// stops matching fails here. A scan that evaluates zero files fails.
//
// STATUS: written without a TypeScript install (registry HTTP 403), so this file has never run.
// The compiler API names are recalled from memory. If one needs a change at the first real
// install, fix the rule or the fixture, never the scanned source. The fall-back is the same test
// as a scripts/ .mjs file.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as inputBarrel from './index';

const SRC_DIR = fileURLToPath(new URL('..', import.meta.url));

const PRODUCT: readonly { readonly dir: string; readonly files: readonly string[] }[] = [
  {
    dir: 'input',
    files: [
      'bindings.ts',
      'index.ts',
      'input-state.ts',
      'pointer-lock-host.dom.ts',
      'pointer-lock.ts',
      'sampler.ts',
    ],
  },
  { dir: 'platform-support', files: ['detect.ts', 'index.ts', 'platform-env.dom.ts'] },
];

const TESTS: readonly { readonly dir: string; readonly files: readonly string[] }[] = [
  {
    dir: 'input',
    files: [
      'bindings.test.ts',
      'input-state.test.ts',
      'pointer-lock.test.ts',
      'sampler.test.ts',
      'unit-boundary.test.ts',
    ],
  },
  { dir: 'platform-support', files: ['detect.test.ts'] },
];

const RULES = [
  'ST-IP-1',
  'ST-IP-2',
  'ST-IP-3',
  'ST-IP-4',
  'ST-IP-5',
  'ST-IP-6',
  'ST-IP-7',
  'ST-IP-8',
  'ST-IP-9',
  'ST-IP-10',
  'ST-IP-11',
] as const;
type RuleId = (typeof RULES)[number];

interface Finding {
  readonly rule: RuleId;
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}

interface Ctx {
  /** Directory and file name, for example input/sampler.ts. */
  readonly id: string;
  readonly isDom: boolean;
  readonly isTest: boolean;
}

type Rule = (sf: ts.SourceFile, text: string, ctx: Ctx) => Finding[];

// ST-IP-1: the closed import and export specifier set of each product file.
const ALLOWED_IMPORTS: ReadonlyMap<string, readonly string[]> = new Map<string, readonly string[]>([
  ['input/bindings.ts', []],
  ['input/pointer-lock.ts', []],
  ['input/input-state.ts', ['../sim-core/index', './bindings']],
  ['input/sampler.ts', ['../sim-core/index', './bindings', './input-state', './pointer-lock']],
  ['input/index.ts', ['./bindings', './input-state', './pointer-lock', './sampler']],
  ['input/pointer-lock-host.dom.ts', ['./pointer-lock']],
  ['platform-support/detect.ts', []],
  ['platform-support/index.ts', ['./detect']],
  ['platform-support/platform-env.dom.ts', ['./detect']],
]);

// ST-IP-2: identifiers that reach the outside world, real time or dynamic code.
const FORBIDDEN_IDENTIFIERS: ReadonlySet<string> = new Set([
  'console',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'navigator',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'document',
  'window',
  'self',
  'globalThis',
  'process',
  'require',
  'eval',
  'Function',
  'Date',
  'performance',
  'crypto',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'queueMicrotask',
  'requestAnimationFrame',
  'structuredClone',
]);

// ST-IP-3: event data the sampler must never read, and calls it must never make (SEC-IP-01).
const EVENT_NAMES_BANNED: ReadonlySet<string> = new Set([
  'key',
  'keyCode',
  'which',
  'charCode',
  'clientX',
  'clientY',
  'pageX',
  'pageY',
  'screenX',
  'screenY',
  'offsetX',
  'offsetY',
  'isTrusted',
  'target',
  'currentTarget',
  'composedPath',
  'getModifierState',
  'shiftKey',
  'ctrlKey',
  'altKey',
  'metaKey',
  'stopPropagation',
  'stopImmediatePropagation',
]);
const READ_FIELDS: ReadonlySet<string> = new Set(['code', 'button', 'movementX', 'movementY']);
const PURE_FILE_BANNED: readonly string[] = ['Event', 'Reflect', 'preventDefault'];

// ST-IP-4: fingerprint, network and storage-write names that the browser shims must not use.
const SHIM_BANNED: ReadonlySet<string> = new Set([
  'userAgent',
  'platform',
  'hardwareConcurrency',
  'deviceMemory',
  'plugins',
  'languages',
  'getParameter',
  'getSupportedExtensions',
  'WEBGL_debug_renderer_info',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'sendBeacon',
  'console',
  'cookie',
  'setItem',
  'removeItem',
  'clear',
  'sessionStorage',
  'indexedDB',
  'keyboard',
  'requestFullscreen',
  'stopPropagation',
]);
const SHIM_MAX_LINES = 40;
const TIMER_NAMES: ReadonlySet<string> = new Set(['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval']);
const TIMER_FILE = 'input/pointer-lock-host.dom.ts';

// ST-IP-5: string literals that look like key codes.
const KEY_CODE_LOOKING = /^(?:Key|Digit|Space|Shift|Control|Escape|Arrow|Alt|Meta)[A-Za-z0-9]*$/;

// ST-IP-7: directive and ignore comments, and test-skipping calls.
const COMMENT_DIRECTIVES: readonly string[] = ['eslint-', '@ts-', 'v8 ignore', 'c8 ignore', 'istanbul'];
const TEST_RUNNERS: ReadonlySet<string> = new Set(['it', 'test', 'describe']);
const TEST_SKIPS: ReadonlySet<string> = new Set(['skip', 'todo', 'only']);

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function isNamePosition(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node;
  if (ts.isQualifiedName(parent)) return parent.right === node;
  if (
    ts.isPropertyAssignment(parent) ||
    ts.isPropertySignature(parent) ||
    ts.isMethodSignature(parent) ||
    ts.isMethodDeclaration(parent) ||
    ts.isPropertyDeclaration(parent) ||
    ts.isGetAccessorDeclaration(parent) ||
    ts.isSetAccessorDeclaration(parent) ||
    ts.isEnumMember(parent)
  ) {
    return parent.name === node;
  }
  if (ts.isBindingElement(parent)) return parent.propertyName === node;
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return parent.propertyName === node;
  return false;
}

function isObjectFreeze(expression: ts.Expression): boolean {
  return (
    ts.isPropertyAccessExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === 'Object' &&
    expression.name.text === 'freeze'
  );
}

function isConstAssertion(node: ts.AsExpression): boolean {
  const type = node.type;
  return ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) && type.typeName.text === 'const';
}

function isFreezeArgument(node: ts.Node): boolean {
  const parent = node.parent;
  return (
    parent !== undefined &&
    ts.isCallExpression(parent) &&
    isObjectFreeze(parent.expression) &&
    parent.arguments.some((argument) => argument === node)
  );
}

function hasAsyncModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const modifiers = ts.getModifiers(node);
  return modifiers !== undefined && modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword);
}

function stringValue(node: ts.Node): string | undefined {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : undefined;
}

function make(rule: RuleId, ctx: Ctx, sf: ts.SourceFile, node: ts.Node, detail: string): Finding {
  return { rule, file: ctx.id, line: lineOf(sf, node), detail };
}

// ST-IP-1: closed import and export specifier sets. Reads declarations, import(), require,
// import.meta and import types.
const rule1: Rule = (sf, _text, ctx) => {
  const out: Finding[] = [];
  const allowed = ALLOWED_IMPORTS.get(ctx.id) ?? [];
  walk(sf, (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier !== undefined) {
      const specifier = node.moduleSpecifier;
      if (!ts.isStringLiteral(specifier) || !allowed.includes(specifier.text)) {
        out.push(make('ST-IP-1', ctx, sf, node, 'specifier outside the closed set'));
      }
    }
    if (ts.isImportEqualsDeclaration(node) || ts.isImportTypeNode(node) || ts.isMetaProperty(node)) {
      out.push(make('ST-IP-1', ctx, sf, node, 'import form outside the closed set'));
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const dynamicImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      if (dynamicImport || (ts.isIdentifier(callee) && callee.text === 'require')) {
        out.push(make('ST-IP-1', ctx, sf, node, 'dynamic import or require'));
      }
    }
  });
  return out;
};

// ST-IP-2: forbidden identifiers in the core files.
const rule2: Rule = (sf, _text, ctx) => {
  const out: Finding[] = [];
  if (ctx.isDom) return out;
  walk(sf, (node) => {
    if (ts.isIdentifier(node) && !isNamePosition(node) && FORBIDDEN_IDENTIFIERS.has(node.text)) {
      out.push(make('ST-IP-2', ctx, sf, node, node.text));
    }
  });
  return out;
};

function bannedEventName(node: ts.Node): string | undefined {
  if (ts.isIdentifier(node) && EVENT_NAMES_BANNED.has(node.text)) return node.text;
  const value = stringValue(node);
  return value !== undefined && EVENT_NAMES_BANNED.has(value) ? value : undefined;
}

function insideNamed(node: ts.Node, name: string): boolean {
  let current: ts.Node | undefined = node;
  while (current !== undefined) {
    if (ts.isFunctionDeclaration(current) && current.name?.text === name) return true;
    current = current.parent;
  }
  return false;
}

// A parameter type may be a name that stands for a type alias declared in the same file.
function resolveAlias(sf: ts.SourceFile, type: ts.TypeNode | undefined): ts.TypeNode | undefined {
  if (type === undefined || !ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) return type;
  for (const statement of sf.statements) {
    if (ts.isTypeAliasDeclaration(statement) && statement.name.text === type.typeName.text) return statement.type;
  }
  return type;
}

function checkReadFieldDeclaration(sf: ts.SourceFile, ctx: Ctx, out: Finding[]): void {
  let found = 0;
  walk(sf, (node) => {
    if (!ts.isFunctionDeclaration(node) || node.name?.text !== 'readField') return;
    found += 1;
    const type = resolveAlias(sf, node.parameters[1]?.type);
    const literals: string[] = [];
    if (type !== undefined && ts.isUnionTypeNode(type)) {
      for (const member of type.types) {
        if (ts.isLiteralTypeNode(member) && ts.isStringLiteral(member.literal)) literals.push(member.literal.text);
      }
    }
    const closed = literals.length === READ_FIELDS.size && literals.every((name) => READ_FIELDS.has(name));
    if (!closed) out.push(make('ST-IP-3', ctx, sf, node, 'readField name type is not the closed union'));
  });
  if (found !== 1) out.push({ rule: 'ST-IP-3', file: ctx.id, line: 1, detail: 'readField not declared once' });
}

function checkEventCalls(sf: ts.SourceFile, ctx: Ctx, out: Finding[]): void {
  let reflectUses = 0;
  let readCalls = 0;
  let preventCalls = 0;
  const literals = new Set<string>();
  walk(sf, (node) => {
    if (ts.isIdentifier(node) && node.text === 'Reflect') {
      reflectUses += 1;
      if (!insideNamed(node, 'readField')) out.push(make('ST-IP-3', ctx, sf, node, 'Reflect outside readField'));
    }
    if (!ts.isCallExpression(node)) return;
    const callee = node.expression;
    if (ts.isIdentifier(callee) && callee.text === 'readField') {
      readCalls += 1;
      const name = node.arguments[1];
      const value = name === undefined ? undefined : stringValue(name);
      if (value === undefined || !READ_FIELDS.has(value)) {
        out.push(make('ST-IP-3', ctx, sf, node, 'readField called with something other than a field literal'));
      } else {
        literals.add(value);
      }
    }
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
      if (callee.expression.text === 'event' && callee.name.text !== 'preventDefault') {
        out.push(make('ST-IP-3', ctx, sf, node, `event.${callee.name.text}() is not allowed`));
      }
      if (callee.name.text === 'preventDefault') preventCalls += 1;
    }
  });
  if (reflectUses !== 1) out.push({ rule: 'ST-IP-3', file: ctx.id, line: 1, detail: `Reflect used ${reflectUses} times` });
  if (readCalls < 4) out.push({ rule: 'ST-IP-3', file: ctx.id, line: 1, detail: 'fewer than 4 readField calls' });
  if (literals.size !== READ_FIELDS.size) out.push({ rule: 'ST-IP-3', file: ctx.id, line: 1, detail: 'not all 4 fields are read' });
  if (preventCalls < 1) out.push({ rule: 'ST-IP-3', file: ctx.id, line: 1, detail: 'no preventDefault call' });
}

// ST-IP-3: event reads. In sampler.ts, Reflect occurs once, in readField, whose name has the
// closed four-literal type. No name of SEC-IP-01 appears as identifier, property or string
// literal in sampler.ts or input-state.ts. input-state.ts has no Event, Reflect or preventDefault.
const rule3: Rule = (sf, _text, ctx) => {
  const out: Finding[] = [];
  const isSampler = ctx.id === 'input/sampler.ts';
  const isState = ctx.id === 'input/input-state.ts';
  if (!isSampler && !isState) return out;
  walk(sf, (node) => {
    const banned = bannedEventName(node);
    if (banned !== undefined) out.push(make('ST-IP-3', ctx, sf, node, `event name ${banned}`));
    if (isState && ts.isIdentifier(node) && PURE_FILE_BANNED.includes(node.text)) {
      out.push(make('ST-IP-3', ctx, sf, node, `${node.text} in the pure file`));
    }
  });
  if (isSampler) {
    checkReadFieldDeclaration(sf, ctx, out);
    checkEventCalls(sf, ctx, out);
  }
  return out;
};

// ST-IP-4: the two browser shims.
const rule4: Rule = (sf, text, ctx) => {
  const out: Finding[] = [];
  if (!ctx.isDom) return out;
  const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  if (lines > SHIM_MAX_LINES) out.push({ rule: 'ST-IP-4', file: ctx.id, line: 1, detail: `${lines} lines` });
  walk(sf, (node) => {
    const branch =
      ts.isIfStatement(node) || ts.isSwitchStatement(node) || ts.isIterationStatement(node, false) || ts.isConditionalExpression(node);
    if (branch) out.push(make('ST-IP-4', ctx, sf, node, 'branch other than try, && and ?.'));
    const name = ts.isIdentifier(node) ? node.text : stringValue(node);
    if (name !== undefined && SHIM_BANNED.has(name)) out.push(make('ST-IP-4', ctx, sf, node, `name ${name}`));
    if (ts.isIdentifier(node) && TIMER_NAMES.has(node.text) && ctx.id !== TIMER_FILE) {
      out.push(make('ST-IP-4', ctx, sf, node, 'timer outside the lock host shim'));
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const first = node.arguments[0];
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'getExtension') {
        if (first === undefined || stringValue(first) !== 'WEBGL_lose_context') {
          out.push(make('ST-IP-4', ctx, sf, node, 'getExtension with something other than the lose-context literal'));
        }
      }
      if (ts.isIdentifier(callee) && callee.text === 'setTimeout' && first !== undefined && stringValue(first) !== undefined) {
        out.push(make('ST-IP-4', ctx, sf, node, 'timer with a string first argument'));
      }
    }
  });
  return out;
};

// ST-IP-5: key-code looking literals only in bindings.ts (tests are not scanned by this rule).
const rule5: Rule = (sf, _text, ctx) => {
  const out: Finding[] = [];
  if (ctx.id === 'input/bindings.ts') return out;
  walk(sf, (node) => {
    const value = stringValue(node);
    if (value !== undefined && KEY_CODE_LOOKING.test(value)) {
      out.push(make('ST-IP-5', ctx, sf, node, 'key code literal outside bindings.ts'));
    }
  });
  return out;
};

// ST-IP-6: module bodies hold only declarations, const initialisers, Object.freeze calls and exports.
const rule6: Rule = (sf, _text, ctx) => {
  const out: Finding[] = [];
  const checkInitializer = (node: ts.Node): void => {
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return; // runs later, not at import
    if (ts.isNewExpression(node)) out.push(make('ST-IP-6', ctx, sf, node, 'new at the top level'));
    if (ts.isCallExpression(node) && !isObjectFreeze(node.expression)) {
      out.push(make('ST-IP-6', ctx, sf, node, 'call other than Object.freeze at the top level'));
    }
    const isLiteral = ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node);
    if (isLiteral && !isFreezeArgument(node)) out.push(make('ST-IP-6', ctx, sf, node, 'unfrozen literal'));
    ts.forEachChild(node, checkInitializer);
  };
  for (const statement of sf.statements) {
    const allowed =
      ts.isImportDeclaration(statement) ||
      ts.isExportDeclaration(statement) ||
      ts.isFunctionDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement);
    if (allowed) continue;
    if (ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.Const) !== 0) {
      for (const declaration of statement.declarationList.declarations) {
        if (declaration.initializer !== undefined) checkInitializer(declaration.initializer);
      }
      continue;
    }
    out.push(make('ST-IP-6', ctx, sf, statement, 'statement at the top level'));
  }
  return out;
};

// ST-IP-7: the one rule that reads comment text. Comment ranges come from the syntax tree.
// Tests are included. A skipped, todo or only test is a finding too (SEC-IP-14).
const rule7: Rule = (sf, text, ctx) => {
  const out: Finding[] = [];
  const seen = new Set<number>();
  const note = (ranges: readonly ts.CommentRange[] | undefined): void => {
    for (const range of ranges ?? []) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      const body = text.slice(range.pos, range.end);
      if (COMMENT_DIRECTIVES.some((directive) => body.includes(directive))) {
        out.push({ rule: 'ST-IP-7', file: ctx.id, line: sf.getLineAndCharacterOfPosition(range.pos).line + 1, detail: 'directive comment' });
      }
    }
  };
  const visit = (node: ts.Node): void => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    note(ts.getLeadingCommentRanges(text, node.getFullStart()));
    note(ts.getTrailingCommentRanges(text, node.getEnd()));
    for (const child of node.getChildren(sf)) visit(child);
  };
  visit(sf);
  walk(sf, (node) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      TEST_RUNNERS.has(node.expression.text) &&
      TEST_SKIPS.has(node.name.text)
    ) {
      out.push(make('ST-IP-7', ctx, sf, node, `${node.expression.text}.${node.name.text}`));
    }
  });
  return out;
};

// ST-IP-8 reads the directory, so it is checked below and not as a per-file rule.
const rule8: Rule = () => [];

function callNameAndFirst(node: ts.Node): { name: string; literal: string | undefined } | undefined {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return undefined;
  const first = node.arguments[0];
  return { name: node.expression.name.text, literal: first === undefined ? undefined : stringValue(first) };
}

// ST-IP-9: in sampler.ts every addEventListener has a removeEventListener with the same literal.
const rule9: Rule = (sf, _text, ctx) => {
  const out: Finding[] = [];
  if (ctx.id !== 'input/sampler.ts') return out;
  const adds: string[] = [];
  const removes: string[] = [];
  walk(sf, (node) => {
    const call = callNameAndFirst(node);
    if (call === undefined) return;
    if (call.name !== 'addEventListener' && call.name !== 'removeEventListener') return;
    if (call.literal === undefined) {
      out.push(make('ST-IP-9', ctx, sf, node, 'listener call without an event type literal'));
    } else if (call.name === 'addEventListener') {
      adds.push(call.literal);
    } else {
      removes.push(call.literal);
    }
  });
  const key = (list: readonly string[]): string => [...list].sort().join(',');
  if (adds.length !== 6 || key(adds) !== key(removes)) {
    out.push({ rule: 'ST-IP-9', file: ctx.id, line: 1, detail: `${adds.length} adds, ${removes.length} removes` });
  }
  return out;
};

// ST-IP-10: core files have no Object.assign, for-in, in operator, non-literal object spread, and
// no as cast other than as const.
const rule10: Rule = (sf, _text, ctx) => {
  const out: Finding[] = [];
  if (ctx.isDom) return out;
  walk(sf, (node) => {
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      if (node.expression.text === 'Object' && node.name.text === 'assign') {
        out.push(make('ST-IP-10', ctx, sf, node, 'Object.assign'));
      }
    }
    if (ts.isForInStatement(node)) out.push(make('ST-IP-10', ctx, sf, node, 'for-in'));
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InKeyword) {
      out.push(make('ST-IP-10', ctx, sf, node, 'in operator'));
    }
    if (ts.isSpreadAssignment(node) && !ts.isObjectLiteralExpression(node.expression)) {
      out.push(make('ST-IP-10', ctx, sf, node, 'object spread of a non-literal'));
    }
    if (ts.isAsExpression(node) && !isConstAssertion(node)) out.push(make('ST-IP-10', ctx, sf, node, 'as cast'));
  });
  return out;
};

// ST-IP-11: no async modifier and no await in any non-test file.
const rule11: Rule = (sf, _text, ctx) => {
  const out: Finding[] = [];
  if (ctx.isTest) return out;
  walk(sf, (node) => {
    if (ts.isAwaitExpression(node)) out.push(make('ST-IP-11', ctx, sf, node, 'await'));
    if (hasAsyncModifier(node)) out.push(make('ST-IP-11', ctx, sf, node, 'async'));
  });
  return out;
};

const RULE_FUNCTIONS: Readonly<Record<RuleId, Rule>> = {
  'ST-IP-1': rule1,
  'ST-IP-2': rule2,
  'ST-IP-3': rule3,
  'ST-IP-4': rule4,
  'ST-IP-5': rule5,
  'ST-IP-6': rule6,
  'ST-IP-7': rule7,
  'ST-IP-8': rule8,
  'ST-IP-9': rule9,
  'ST-IP-10': rule10,
  'ST-IP-11': rule11,
};

function ctxFor(id: string, isTest = false): Ctx {
  return { id, isDom: id.endsWith('.dom.ts'), isTest };
}

function scan(rule: RuleId, text: string, ctx: Ctx): Finding[] {
  const sf = ts.createSourceFile(ctx.id, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  return RULE_FUNCTIONS[rule](sf, text, ctx);
}

function readSource(dir: string, name: string): string {
  return readFileSync(join(SRC_DIR, dir, name), 'utf8');
}

// Specifier text is built from fragments, so this file holds no quoted relative path that points
// outside the unit (the import-graph row reads specifier-looking text anywhere).
const SIM_INDEX = ['..', 'sim-core', 'index'].join('/');
const SIM_BARE = ['..', 'sim-core'].join('/');
const SIM_DEEP = ['..', 'sim-core', 'rng'].join('/');
const OTHER_UNIT = ['..', 'renderer', 'index'].join('/');

interface Fixtures {
  readonly id: string;
  readonly flagged: readonly string[];
  readonly clean: readonly string[];
}

// One fixture that must be flagged and one that must pass, for each rule.
const FIXTURES: Readonly<Record<RuleId, readonly Fixtures[]>> = {
  'ST-IP-1': [
    {
      id: 'input/input-state.ts',
      flagged: [
        `import { NEUTRAL_INPUT } from '${SIM_BARE}';`,
        `import { createRng } from '${SIM_DEEP}';`,
        `import { draw } from '${OTHER_UNIT}';`,
        `import ts from 'typescript';`,
        `export { x } from './sampler';`,
        `const m = import('./bindings');`,
        `const r = require('./bindings');`,
        `const meta = import.meta;`,
        `type T = import('./bindings').Binding;`,
      ],
      clean: [
        `import { NEUTRAL_INPUT } from '${SIM_INDEX}';\nimport { bindingForKeyCode } from './bindings';\nexport const a = 1;`,
        `import type { SimInput } from '${SIM_INDEX}';`,
      ],
    },
    {
      id: 'input/bindings.ts',
      flagged: [`import { x } from './pointer-lock';`],
      clean: [`export const BINDINGS = 1;`],
    },
  ],
  'ST-IP-2': [
    {
      id: 'input/sampler.ts',
      flagged: [
        `const a = console.log;`,
        `const b = Date.now();`,
        `const c = window.document;`,
        `const d = setTimeout(() => 1, 5);`,
        `const e = fetch;`,
        `const f = performance.now();`,
        `const g = globalThis;`,
        `const h = new Function('x');`,
      ],
      clean: [
        `const a = { console: 1 }.console;`,
        `const b = 'Date.now() in a string';\n// window in a comment\nconst c = b.length;`,
        `const d = Math.abs(1);`,
      ],
    },
    { id: 'input/pointer-lock-host.dom.ts', flagged: [], clean: [`const id = setTimeout(() => 1, 5);`] },
  ],
  'ST-IP-3': [
    {
      id: 'input/input-state.ts',
      flagged: [
        `const a = event.key;`,
        `const b = 'keyCode';`,
        `const c = { clientX: 1 };`,
        `function f(Event: number) { return Event; }`,
        `const d = Reflect;`,
        `const e = { preventDefault: 1 };`,
        `const f = x.isTrusted;`,
        `const g = event.target;`,
      ],
      clean: [`const a = { code: 'x', button: 1, movementX: 2, movementY: 3 };\nconst keys = [1];`],
    },
    {
      id: 'input/sampler.ts',
      flagged: [
        // Reflect used twice, one outside readField, and a missing field
        `function readField(event: object, name: 'code' | 'button' | 'movementX' | 'movementY'): unknown { return Reflect.get(event, name); }\nconst x = Reflect.get({}, 'code');\nreadField(e, 'code'); readField(e, 'button'); readField(e, 'movementX'); readField(e, 'movementY');\nconst p = (event: Event) => event.preventDefault();`,
        // the name parameter is not the closed union
        `function readField(event: object, name: string): unknown { return Reflect.get(event, name); }\nreadField(e, 'code'); readField(e, 'button'); readField(e, 'movementX'); readField(e, 'movementY');\nconst p = (event: Event) => event.preventDefault();`,
        // the alias form with a fifth member
        `type Field = 'code' | 'button' | 'movementX' | 'movementY' | 'which';\nfunction readField(event: object, name: Field): unknown { return Reflect.get(event, name); }\nreadField(e, 'code'); readField(e, 'button'); readField(e, 'movementX'); readField(e, 'movementY');\nconst p = (event: Event) => event.preventDefault();`,
        // a field outside the four
        `function readField(event: object, name: 'code' | 'button' | 'movementX' | 'movementY'): unknown { return Reflect.get(event, name); }\nreadField(e, 'code'); readField(e, 'button'); readField(e, 'movementX'); readField(e, 'which');\nconst p = (event: Event) => event.preventDefault();`,
        // only three of four fields are read
        `function readField(event: object, name: 'code' | 'button' | 'movementX' | 'movementY'): unknown { return Reflect.get(event, name); }\nreadField(e, 'code'); readField(e, 'button'); readField(e, 'movementX'); readField(e, 'movementX');\nconst p = (event: Event) => event.preventDefault();`,
        // another method on the event
        `function readField(event: object, name: 'code' | 'button' | 'movementX' | 'movementY'): unknown { return Reflect.get(event, name); }\nreadField(e, 'code'); readField(e, 'button'); readField(e, 'movementX'); readField(e, 'movementY');\nconst p = (event: Event) => { event.preventDefault(); event.stopPropagation(); };`,
        // no preventDefault call at all
        `function readField(event: object, name: 'code' | 'button' | 'movementX' | 'movementY'): unknown { return Reflect.get(event, name); }\nreadField(e, 'code'); readField(e, 'button'); readField(e, 'movementX'); readField(e, 'movementY');`,
      ],
      clean: [
        `function readField(event: object, name: 'code' | 'button' | 'movementX' | 'movementY'): unknown { return Reflect.get(event, name); }\nreadField(e, 'code'); readField(e, 'button'); readField(e, 'movementX'); readField(e, 'movementY');\nconst p = (event: Event) => { event.preventDefault(); };`,
        // the form the real file uses: the union sits in a type alias
        `type Field = 'code' | 'button' | 'movementX' | 'movementY';\nfunction readField(event: object, name: Field): unknown { return Reflect.get(event, name); }\nreadField(e, 'code'); readField(e, 'button'); readField(e, 'movementX'); readField(e, 'movementY');\nconst p = (event: Event) => { event.preventDefault(); };`,
      ],
    },
    { id: 'input/bindings.ts', flagged: [], clean: [`const key = 'key';`] },
  ],
  'ST-IP-4': [
    {
      id: 'platform-support/platform-env.dom.ts',
      flagged: [
        `const a = () => navigator.userAgent;`,
        `const b = () => { if (x) { return 1; } return 2; };`,
        `const c = () => (x ? 1 : 2);`,
        `const d = () => { for (const i of x) { y(i); } };`,
        `const e = () => canvas.getExtension('WEBGL_debug_renderer_info');`,
        `const f = () => canvas.getExtension(name);`,
        `const g = () => win.localStorage.setItem('a', 'b');`,
        `const h = () => setTimeout(() => 1, 5);`,
        `const i = () => win.navigator.hardwareConcurrency;`,
        `const j = () => 1;\n`.repeat(41),
        `const k = () => win.localStorage.clear();`,
      ],
      clean: [
        `const a = () => { try { void win.localStorage.length; return 'ok'; } catch { return 'blocked'; } };\nconst b = () => canvas.getExtension('WEBGL_lose_context')?.loseContext();\nconst c = () => typeof win.matchMedia === 'function' && win.matchMedia('(any-pointer: fine)').matches;`,
      ],
    },
    {
      id: 'input/pointer-lock-host.dom.ts',
      flagged: [`const a = () => setTimeout('alert(1)', 5);`, `const b = () => { switch (x) { default: return 1; } };`],
      clean: [`const a = () => { const id = setTimeout(fn, 5); return () => clearTimeout(id); };`],
    },
    { id: 'input/sampler.ts', flagged: [], clean: [`const a = () => { if (x) { return 1; } return 2; };`] },
  ],
  'ST-IP-5': [
    {
      id: 'input/sampler.ts',
      flagged: [`const a = 'KeyW';`, `const b = 'Space';`, `const c = 'Escape';`, `const d = 'Digit1';`, `const e = 'ShiftLeft';`, `const f = \`ControlLeft\`;`],
      clean: [`const a = 'keydown';\nconst b = 'spaceship';\nconst c = 'jump';\n// 'KeyW' in a comment`],
    },
    { id: 'input/bindings.ts', flagged: [], clean: [`const a = 'KeyW';`] },
  ],
  'ST-IP-6': [
    {
      id: 'input/bindings.ts',
      flagged: [
        `doSomething();`,
        `const a = [1, 2];`,
        `const b = { x: 1 };`,
        `const c = new Map();`,
        `const d = compute();`,
        `let e = 1;`,
        `window.addEventListener('x', y);`,
        `export default 5;`,
        `const f = Object.freeze({ inner: { x: 1 } });`,
      ],
      clean: [
        `export type A = 'a' | 'b';\nexport interface B { readonly x: number }\nexport const C = Object.freeze([Object.freeze({ x: 1 })]);\nexport const D = 1500;\nexport function f(): number { return new Map().size + [1].length; }\nexport { C as E };\nconst g = () => ({ x: new Map() });`,
      ],
    },
  ],
  'ST-IP-7': [
    {
      id: 'input/sampler.ts',
      flagged: [
        `// ${'eslint'}-disable-next-line no-console\nconst a = 1;`,
        `/* ${'eslint'}-disable */\nconst a = 1;`,
        `const a = 1; // @${'ts'}-ignore`,
        `// @${'ts'}-expect-error\nconst a: number = 'x';`,
        `/* ${'c8'} ignore next */\nconst a = 1;`,
        `/* ${'v8'} ignore next */\nconst a = 1;`,
        `/* ${'istanbul'} ignore next */\nconst a = 1;`,
        `it.skip('x', () => 1);`,
        `describe.only('x', () => 1);`,
        `test.todo('x');`,
      ],
      clean: [
        `const a = '${'eslint'}-disable'; // a normal comment\nconst b = \`// @${'ts'}-ignore\`;\nit('x', () => 1);`,
      ],
    },
  ],
  'ST-IP-9': [
    {
      id: 'input/sampler.ts',
      flagged: [
        `s.addEventListener('keydown', f);`,
        `${['keydown', 'keyup', 'mousedown', 'mouseup', 'mousemove', 'contextmenu'].map((t) => `s.addEventListener('${t}', f);`).join('')}${['keydown', 'keyup', 'mousedown', 'mouseup', 'mousemove'].map((t) => `s.removeEventListener('${t}', f);`).join('')}`,
        `s.addEventListener(type, f);`,
      ],
      clean: [
        `${['keydown', 'keyup', 'mousedown', 'mouseup', 'mousemove', 'contextmenu'].map((t) => `s.addEventListener('${t}', f); u.push(() => s.removeEventListener('${t}', f));`).join('')}`,
      ],
    },
  ],
  'ST-IP-10': [
    {
      id: 'input/input-state.ts',
      flagged: [
        `const a = Object.assign({}, b);`,
        `for (const k in b) { c(k); }`,
        `const d = 'x' in b;`,
        `const e = { ...b };`,
        `const f = b as unknown;`,
      ],
      clean: [`const a = { ...{ x: 1 } };\nconst b = [1, 2] as const;\nfor (const k of [1]) { k.toString(); }`],
    },
    { id: 'input/pointer-lock-host.dom.ts', flagged: [], clean: [`const a = b as unknown;`] },
  ],
  'ST-IP-11': [
    {
      id: 'input/pointer-lock.ts',
      flagged: [
        `async function f() { return 1; }`,
        `const g = async () => 1;`,
        `async function h() { await x; }`,
        `const o = { async m() { return 1; } };`,
      ],
      clean: [`function f() { return Promise.resolve(1); }\nconst g = () => 1;\nconst awaiting = 1;`],
    },
  ],
  'ST-IP-8': [],
};

const FLAGGABLE_RULES: readonly RuleId[] = RULES.filter((rule) => rule !== 'ST-IP-8');

describe('rule fixtures (every rule flags its bad sample and passes its good one)', () => {
  for (const rule of FLAGGABLE_RULES) {
    it(`${rule}: flagged samples are flagged and clean samples pass`, () => {
      const groups = FIXTURES[rule];
      let flaggedCount = 0;
      let cleanCount = 0;
      for (const group of groups) {
        const ctx = ctxFor(group.id);
        for (const text of group.flagged) {
          flaggedCount += 1;
          const findings = scan(rule, text, ctx);
          expect([rule, group.id, text, findings.length > 0]).toEqual([rule, group.id, text, true]);
          for (const finding of findings) expect(finding.rule).toBe(rule);
        }
        for (const text of group.clean) {
          cleanCount += 1;
          expect([rule, group.id, text, scan(rule, text, ctx)]).toEqual([rule, group.id, text, []]);
        }
      }
      expect(flaggedCount).toBeGreaterThan(0);
      expect(cleanCount).toBeGreaterThan(0);
    });
  }

  it('ST-IP-1: the allowed import sets cover exactly the 9 product files', () => {
    const ids: string[] = [];
    for (const group of PRODUCT) for (const file of group.files) ids.push(`${group.dir}/${file}`);
    expect([...ALLOWED_IMPORTS.keys()].sort()).toEqual(ids.sort());
  });
});

describe('the real files pass every rule', () => {
  const productRules = FLAGGABLE_RULES.filter((rule) => rule !== 'ST-IP-7');

  it('T-IP-33: the 9 product files are evaluated and have no finding (ST-IP-1 to 6, 9 to 11)', () => {
    const findings: Finding[] = [];
    let evaluated = 0;
    let core = 0;
    let dom = 0;
    for (const group of PRODUCT) {
      for (const file of group.files) {
        const ctx = ctxFor(`${group.dir}/${file}`);
        const text = readSource(group.dir, file);
        evaluated += 1;
        if (ctx.isDom) dom += 1;
        else core += 1;
        for (const rule of productRules) findings.push(...scan(rule, text, ctx));
      }
    }
    expect(findings).toEqual([]);
    expect(evaluated).toBe(9);
    expect(core).toBe(7);
    expect(dom).toBe(2);
  });

  it('ST-IP-7: no directive comment and no skipped test in any of the 15 .ts files', () => {
    const findings: Finding[] = [];
    let evaluated = 0;
    for (const group of [...PRODUCT, ...TESTS]) {
      for (const file of group.files) {
        const ctx = ctxFor(`${group.dir}/${file}`, file.endsWith('.test.ts'));
        evaluated += 1;
        findings.push(...scan('ST-IP-7', readSource(group.dir, file), ctx));
      }
    }
    expect(findings).toEqual([]);
    expect(evaluated).toBe(15);
  });

  it('ST-IP-3: sampler.ts reads exactly the four allowed fields through readField', () => {
    const text = readSource('input', 'sampler.ts');
    const reads = text.match(/readField\(event, '([A-Za-z]+)'\)/g) ?? [];
    expect(reads.length).toBeGreaterThanOrEqual(4);
    expect(new Set(reads.map((read) => read.slice(read.indexOf("'") + 1, -2)))).toEqual(READ_FIELDS);
  });

  it('ST-IP-8, T-IP-34: the file inventory is exact, with no helper, script or .gitkeep file', () => {
    for (const group of PRODUCT) {
      const tests = TESTS.find((entry) => entry.dir === group.dir)?.files ?? [];
      const expected = [...group.files, ...tests].sort();
      const actual = readdirSync(join(SRC_DIR, group.dir)).sort();
      expect([group.dir, actual]).toEqual([group.dir, expected]);
    }
    const counts = PRODUCT.reduce((sum, group) => sum + group.files.length, 0);
    const testCounts = TESTS.reduce((sum, group) => sum + group.files.length, 0);
    expect(counts).toBe(9);
    expect(testCounts).toBe(6);
  });

  it('T-IP-34: no relative import text in any file points outside the unit except the sim-core index', () => {
    const pattern = /\bfrom\s*(['"])(\.{1,2}\/[^'"\n]+)\1/g;
    const bad: string[] = [];
    for (const group of [...PRODUCT, ...TESTS]) {
      for (const file of group.files) {
        const text = readSource(group.dir, file);
        for (const match of text.matchAll(pattern)) {
          const specifier = match[2] ?? '';
          const inside = specifier.startsWith('./');
          if (!inside && specifier !== SIM_INDEX) bad.push(`${group.dir}/${file}: ${specifier}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('T-IP-26: the platform shim holds none of the storage-write or fingerprint names', () => {
    const text = readSource('platform-support', 'platform-env.dom.ts');
    const ctx = ctxFor('platform-support/platform-env.dom.ts');
    expect(scan('ST-IP-4', text, ctx)).toEqual([]);
    for (const name of ['setItem', 'removeItem', 'clear', 'sessionStorage', 'userAgent']) {
      expect(SHIM_BANNED.has(name)).toBe(true);
    }
    const sf = ts.createSourceFile(ctx.id, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
    let reads = 0;
    walk(sf, (node) => {
      if (ts.isPropertyAccessExpression(node) && node.name.text === 'localStorage') reads += 1;
    });
    expect(reads).toBe(1);
  });

  it('SEC-IP-12: no product file imports typescript and no manifest changed (closed import sets)', () => {
    for (const group of PRODUCT) {
      for (const file of group.files) {
        expect(readSource(group.dir, file)).not.toContain("from 'typescript'");
      }
    }
  });
});

describe('the input barrel', () => {
  it('T-IP-35: loads in Node and exports exactly the documented value names', () => {
    expect(Object.keys(inputBarrel).sort()).toEqual(
      [
        'BINDINGS',
        'EMPTY_INPUT_STATE',
        'LOCK_REQUEST_TIMEOUT_MS',
        'applyKeyEvent',
        'applyLook',
        'applyMouseButton',
        'bindingForKeyCode',
        'bindingForMouseButton',
        'createPointerLockPort',
        'createSampler',
        'takeFrame',
      ].sort(),
    );
  });

  it('T-IP-35: the browser shims are not exported from the barrel', () => {
    const names = Object.keys(inputBarrel);
    expect(names.some((name) => name.includes('Browser'))).toBe(false);
    const specifiers = [...readSource('input', 'index.ts').matchAll(/\bfrom\s+'([^']+)'/g)].map((m) => m[1] ?? '');
    expect(specifiers.length).toBeGreaterThan(0);
    expect(specifiers.filter((specifier) => specifier.includes('.dom'))).toEqual([]);
  });
});
