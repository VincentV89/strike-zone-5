/// <reference types="node" />
// Build-time boundary scan for the audio unit (security design sections 5 and 6; rules ST-AU-1
// to ST-AU-19, amended by AM-SDD-AU-12; tests T-AU-130 to T-AU-143 and T-AU-180 to T-AU-184;
// barrel rule T-AU-BND-5, inventory rule T-AU-BND-6).
//
// The lint rules ban only five globals and three properties in core files and nothing in a
// *.dom.ts file, and a source comment can switch them off. This test closes the gap for the 11
// product files. It parses each file with the TypeScript compiler API and walks the syntax tree,
// so a banned word inside a string or a comment is not a finding. Comments are read from the
// tree and never from raw text. Every rule is a pure function of one parsed file and has a
// fixture that must be flagged and one that must pass, so a rule that stops matching fails here.
// A scan that evaluates zero files fails.
//
// STATUS: written without a TypeScript install (registry HTTP 403), so the compiler API names
// below are recalled from memory and the AST rules have never run. If a name needs a change at
// the first real install, fix the rule or the fixture, never the scanned source. The fall-back is
// the same scan as a scripts/ .mjs test. Findings print rule id, path, line and detail through an
// asserted empty list, so a red run names the file.
//
// Fixtures that look like import paths are built from fragments (import-graph reads
// specifier-looking text anywhere in a file).

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as barrel from './index';

const DIR = fileURLToPath(new URL('.', import.meta.url));
const SRC_DIR = fileURLToPath(new URL('..', import.meta.url));

const PRODUCT = [
  'audio-config.ts',
  'audio-engine.dom.ts',
  'audio-engine.ts',
  'audio-types.ts',
  'cue-map.ts',
  'index.ts',
  'recipe-book.ts',
  'spatial.ts',
  'voice-plan.ts',
  'voice-pool.ts',
  'volume.ts',
] as const;
const TESTS = [
  'audio-config.test.ts',
  'audio-engine.test.ts',
  'cue-map.test.ts',
  'engine-faults.test.ts',
  'engine-hostile.test.ts',
  'real-recipes.test.ts',
  'recipe-book.test.ts',
  'spatial.test.ts',
  'unit-boundary.test.ts',
  'voice-plan.test.ts',
  'voice-pool.test.ts',
  'volume.test.ts',
] as const;
const SHIM = 'audio-engine.dom.ts';
const ENGINE = 'audio-engine.ts';
const SHIM_MAX_LINES = 220;
const SHIM_MAX_FUNCTIONS = 8;

const RULES = [
  'ST-AU-1',
  'ST-AU-2',
  'ST-AU-3',
  'ST-AU-4',
  'ST-AU-5',
  'ST-AU-6',
  'ST-AU-7',
  'ST-AU-9',
  'ST-AU-10',
  'ST-AU-12',
  'ST-AU-14',
  'ST-AU-15',
  'ST-AU-16',
  'ST-AU-17',
  'ST-AU-18',
  'ST-AU-19',
  'ST-AUDD-1',
] as const;
type RuleId = (typeof RULES)[number];

interface Finding {
  readonly rule: RuleId;
  readonly file: string;
  readonly line: number;
  readonly detail: string;
}
interface Ctx {
  /** File name inside the audio directory, for example audio-engine.ts. */
  readonly name: string;
  readonly isTest: boolean;
}
type Rule = (sf: ts.SourceFile, ctx: Ctx) => Finding[];

function parse(text: string, name = 'fixture.ts'): ts.SourceFile {
  return ts.createSourceFile(name, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
}
function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}
function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}
function found(rule: RuleId, sf: ts.SourceFile, ctx: Ctx, node: ts.Node, detail: string): Finding {
  return { rule, file: ctx.name, line: lineOf(sf, node), detail };
}
function enclosingFunctionName(node: ts.Node): string {
  for (let p: ts.Node | undefined = node.parent; p !== undefined; p = p.parent) {
    if (ts.isFunctionDeclaration(p) && p.name !== undefined) return p.name.text;
    if (ts.isMethodDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  }
  return '';
}
function isCoreProduct(ctx: Ctx): boolean {
  return !ctx.isTest && ctx.name !== SHIM;
}

// ST-AU-1: closed import and export specifier sets.
function allowedSpecifiers(ctx: Ctx): { plain: readonly string[]; typeOnly: readonly string[] } {
  const sim = '../sim-core/index';
  const settings = '../settings/index';
  const round = '../round-engine/index';
  if (ctx.name === SHIM) {
    return {
      plain: ['./audio-config', './audio-engine', './voice-plan'],
      typeOnly: ['./audio-types'],
    };
  }
  if (ctx.isTest) {
    const own = ['./audio-config', './audio-engine', './audio-types', './cue-map', './index'];
    const more = ['./recipe-book', './spatial', './voice-plan', './voice-pool', './volume'];
    const tools = ['typescript', 'vitest', 'node:fs', 'node:path', 'node:url'];
    // real-recipes.test.ts is the one test that reads other units' values (T-AUX-1, T-AUDD-4).
    const assets = ctx.name === 'real-recipes.test.ts' ? ['../assets/index', '../weapons/index', '../player/index'] : [];
    return {
      plain: [...own, ...more, ...tools, ...assets, sim, settings],
      typeOnly: [round, ...own, ...more],
    };
  }
  return { plain: [sim, settings, './audio-config', './audio-engine', './audio-types', './cue-map', './index', './recipe-book', './spatial', './voice-plan', './voice-pool', './volume'], typeOnly: [round] };
}
const st1: Rule = (sf, ctx) => {
  const out: Finding[] = [];
  const allowed = allowedSpecifiers(ctx);
  walk(sf, (node) => {
    let spec: ts.Expression | undefined;
    let typeOnly = false;
    if (ts.isImportDeclaration(node)) {
      spec = node.moduleSpecifier;
      typeOnly = node.importClause?.isTypeOnly === true;
    } else if (ts.isExportDeclaration(node)) {
      spec = node.moduleSpecifier;
      typeOnly = node.isTypeOnly;
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      out.push(found('ST-AU-1', sf, ctx, node, 'dynamic import'));
    }
    if (spec === undefined || !ts.isStringLiteral(spec)) return;
    const ok = allowed.plain.includes(spec.text) || (typeOnly && allowed.typeOnly.includes(spec.text));
    if (!ok) out.push(found('ST-AU-1', sf, ctx, node, spec.text));
  });
  return out;
};

// ST-AU-2: identifiers and members that reach the outside world, real time or dynamic code.
const FORBIDDEN_IDS: ReadonlySet<string> = new Set([
  'console', 'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'Worker', 'SharedWorker', 'Blob',
  'localStorage', 'sessionStorage', 'indexedDB', 'eval', 'Function', 'setTimeout', 'setInterval',
  'requestAnimationFrame', 'queueMicrotask', 'Date', 'performance', 'crypto', 'OfflineAudioContext',
  'webkitAudioContext', 'Audio', 'HTMLAudioElement', 'MediaStream', 'MediaRecorder',
  'AudioWorkletNode', 'Image',
]);
const FORBIDDEN_MEMBERS: ReadonlySet<string> = new Set([
  'sendBeacon', 'createObjectURL', 'decodeAudioData', 'audioWorklet', 'addModule', 'getUserMedia',
  'enumerateDevices', 'createMediaElementSource', 'createMediaStreamSource', 'outputLatency',
  'baseLatency', 'userAgent',
]);
const st2: Rule = (sf, ctx) => {
  const out: Finding[] = [];
  walk(sf, (node) => {
    if (ts.isIdentifier(node) && FORBIDDEN_IDS.has(node.text)) {
      const p = node.parent;
      const isMemberName = ts.isPropertyAccessExpression(p) && p.name === node;
      if (!isMemberName) out.push(found('ST-AU-2', sf, ctx, node, node.text));
    }
    if (ts.isPropertyAccessExpression(node) && FORBIDDEN_MEMBERS.has(node.name.text)) {
      out.push(found('ST-AU-2', sf, ctx, node, node.name.text));
    }
    if (ts.isPropertyAccessExpression(node) && node.expression.getText(sf) === 'Math' && node.name.text === 'random') {
      out.push(found('ST-AU-2', sf, ctx, node, 'Math.random'));
    }
  });
  return out;
};

// ST-AU-3: browser globals only in the shim, and one AudioContext construction there.
const BROWSER_IDS: ReadonlySet<string> = new Set(['AudioContext', 'document', 'window', 'navigator']);
const st3: Rule = (sf, ctx) => {
  const out: Finding[] = [];
  let constructions = 0;
  walk(sf, (node) => {
    if (ts.isIdentifier(node) && BROWSER_IDS.has(node.text) && ctx.name !== SHIM) {
      const p = node.parent;
      if (!(ts.isPropertyAccessExpression(p) && p.name === node)) out.push(found('ST-AU-3', sf, ctx, node, node.text));
    }
    if (ts.isNewExpression(node) && node.expression.getText(sf) === 'AudioContext') constructions += 1;
  });
  if (ctx.name === SHIM && constructions !== 1) {
    out.push({ rule: 'ST-AU-3', file: ctx.name, line: 1, detail: `AudioContext constructed ${constructions} times` });
  }
  return out;
};

// ST-AU-4: member allowlists of Math, Number, Object, Reflect, Array and String.
const st4: Rule = (sf, ctx) => {
  const out: Finding[] = [];
  const mathOk = new Set(ctx.name === SHIM ? ['max', 'min'] : ['abs', 'max', 'min', 'sqrt']);
  if (ctx.name === 'spatial.ts') {
    mathOk.add('sin');
    mathOk.add('cos');
  }
  const numberOk = new Set(['isFinite', 'isInteger', 'isSafeInteger']);
  walk(sf, (node) => {
    if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression)) {
      if (['Math', 'Object', 'Number', 'Reflect'].includes(node.expression.text)) {
        out.push(found('ST-AU-4', sf, ctx, node, `${node.expression.text}[...]`));
      }
    }
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const owner = node.expression.text;
      const member = node.name.text;
      if (owner === 'Math' && !mathOk.has(member)) out.push(found('ST-AU-4', sf, ctx, node, `Math.${member}`));
      if (owner === 'Number' && !numberOk.has(member)) out.push(found('ST-AU-4', sf, ctx, node, `Number.${member}`));
      if (owner === 'Object' && !(member === 'freeze' || (member === 'is' && ctx.name === 'voice-plan.ts'))) {
        out.push(found('ST-AU-4', sf, ctx, node, `Object.${member}`));
      }
      if (owner === 'Reflect' && !(member === 'get' && ctx.name === 'audio-config.ts')) {
        out.push(found('ST-AU-4', sf, ctx, node, `Reflect.${member}`));
      }
      if (owner === 'Array' && !(member === 'isArray' && ctx.name === 'audio-config.ts')) {
        out.push(found('ST-AU-4', sf, ctx, node, `Array.${member}`));
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'String') {
      if (!(ctx.name === 'audio-config.ts' && enclosingFunctionName(node) === 'readIndex')) {
        out.push(found('ST-AU-4', sf, ctx, node, 'String(...)'));
      }
    }
  });
  return out;
};

// ST-AU-5: zero throw, a fixed list of try sites, bare catch.
const TRY_SITES: Readonly<Record<string, readonly string[]>> = {
  'audio-config.ts': ['readProp', 'isList', 'callPort'],
  'audio-engine.ts': ['awaitStart'],
  'audio-engine.dom.ts': ['startContext', 'closeContext'],
};
const st5: Rule = (sf, ctx) => {
  const out: Finding[] = [];
  const seen: string[] = [];
  walk(sf, (node) => {
    if (ts.isThrowStatement(node)) out.push(found('ST-AU-5', sf, ctx, node, 'throw'));
    if (ts.isTryStatement(node)) {
      seen.push(enclosingFunctionName(node));
      if (node.finallyBlock !== undefined) out.push(found('ST-AU-5', sf, ctx, node, 'finally'));
    }
    if (ts.isCatchClause(node) && node.variableDeclaration !== undefined) {
      out.push(found('ST-AU-5', sf, ctx, node, 'catch reads the caught value'));
    }
  });
  const expected = TRY_SITES[ctx.name] ?? [];
  if (JSON.stringify([...seen].sort()) !== JSON.stringify([...expected].sort())) {
    out.push({ rule: 'ST-AU-5', file: ctx.name, line: 1, detail: `try sites ${seen.join(',')} expected ${expected.join(',')}` });
  }
  return out;
};

// ST-AU-6: element access with a literal, a counted-loop variable or a number parameter.
function isCountedLoopVariable(id: ts.Identifier): boolean {
  for (let p: ts.Node | undefined = id.parent; p !== undefined; p = p.parent) {
    if (ts.isForStatement(p) && p.initializer !== undefined && ts.isVariableDeclarationList(p.initializer)) {
      for (const d of p.initializer.declarations) if (ts.isIdentifier(d.name) && d.name.text === id.text) return true;
    }
  }
  return false;
}
function isNumberParameter(id: ts.Identifier): boolean {
  for (let p: ts.Node | undefined = id.parent; p !== undefined; p = p.parent) {
    if (ts.isFunctionLike(p)) {
      for (const param of p.parameters) {
        if (ts.isIdentifier(param.name) && param.name.text === id.text) {
          return param.type !== undefined && param.type.kind === ts.SyntaxKind.NumberKeyword;
        }
      }
    }
  }
  return false;
}
function isSafeIndex(expr: ts.Expression): boolean {
  if (ts.isNumericLiteral(expr)) return true;
  if (ts.isParenthesizedExpression(expr)) return isSafeIndex(expr.expression);
  if (ts.isIdentifier(expr)) return isCountedLoopVariable(expr) || isNumberParameter(expr);
  if (ts.isBinaryExpression(expr)) return isSafeIndex(expr.left) && isSafeIndex(expr.right);
  return false;
}
const st6: Rule = (sf, ctx) => {
  const out: Finding[] = [];
  walk(sf, (node) => {
    if (ts.isElementAccessExpression(node) && !isSafeIndex(node.argumentExpression)) {
      out.push(found('ST-AU-6', sf, ctx, node, node.getText(sf)));
    }
  });
  return out;
};

// ST-AU-7: constructs that make work unbounded or hide reads.
const BANNED_GLOBALS: ReadonlySet<string> = new Set(['Map', 'Set', 'WeakMap', 'WeakSet', 'Symbol']);
const BANNED_CALLS: ReadonlySet<string> = new Set(['Array.from', 'Object.keys', 'Object.entries', 'Object.assign']);
const st7: Rule = (sf, ctx) => {
  const out: Finding[] = [];
  const names: string[] = [];
  walk(sf, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name !== undefined) names.push(node.name.text);
  });
  walk(sf, (node) => {
    const bad = (detail: string): void => void out.push(found('ST-AU-7', sf, ctx, node, detail));
    if (ts.isForInStatement(node) || ts.isForOfStatement(node)) bad('for-in or for-of');
    if (ts.isWhileStatement(node) || ts.isDoStatement(node)) bad('while or do');
    if (ts.isSpreadElement(node) || ts.isSpreadAssignment(node)) bad('spread');
    if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node)) bad('destructuring');
    if (ts.isNonNullExpression(node)) bad('non-null');
    if (node.kind === ts.SyntaxKind.AnyKeyword) bad('any');
    if (ts.isTypeAssertion(node)) bad('angle-bracket cast');
    if (ts.isAsExpression(node) && !(ts.isTypeReferenceNode(node.type) && node.type.typeName.getText(sf) === 'const')) {
      bad('as cast');
    }
    if (ts.isIdentifier(node) && BANNED_GLOBALS.has(node.text)) bad(node.text);
    if (ts.isCallExpression(node) && BANNED_CALLS.has(node.expression.getText(sf))) bad(node.expression.getText(sf));
    if (ts.isClassDeclaration(node) && node.name?.text !== 'VoicePool') bad('class');
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const callee = node.expression.text;
      if (names.includes(callee) && enclosingFunctionName(node) === callee) bad(`recursion in ${callee}`);
    }
  });
  return out;
};

// ST-AU-9: the browser shim stays small and holds no decision.
const SHIM_LOGIC_IDS: ReadonlySet<string> = new Set([
  'SimEvent', 'GameView', 'Cue', 'VoicePool', 'mapEvent', 'normalizeRecipes', 'planVoice', 'listenerFrom',
]);
const SHIM_MEMBER_CALLS: ReadonlySet<string> = new Set([
  'createGain', 'createOscillator', 'createBufferSource', 'createBuffer', 'createStereoPanner',
  'createDynamicsCompressor', 'connect', 'disconnect', 'start', 'stop', 'resume', 'close',
  'setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'cancelScheduledValues',
  'addEventListener', 'removeEventListener', 'getChannelData', 'then', 'push', 'max', 'min',
]);
const SHIM_PLAIN_CALLS: ReadonlySet<string> = new Set([
  'resolveOptions', 'createAudioEngineCore', 'fillNoise', 'createBrowserPort', 'armGestures',
  'startContext', 'buildSession', 'playPlan', 'stopVoice', 'closeContext', 'ramp', 'onGesture',
]);
const st9: Rule = (sf, ctx) => {
  if (ctx.name !== SHIM) return [];
  const out: Finding[] = [];
  const lines = sf.getLineAndCharacterOfPosition(sf.getEnd()).line + 1;
  if (lines > SHIM_MAX_LINES) out.push({ rule: 'ST-AU-9', file: ctx.name, line: lines, detail: `${lines} lines` });
  const topFunctions = sf.statements.filter((s) => ts.isFunctionDeclaration(s)).length;
  if (topFunctions > SHIM_MAX_FUNCTIONS) {
    out.push({ rule: 'ST-AU-9', file: ctx.name, line: 1, detail: `${topFunctions} top-level functions` });
  }
  walk(sf, (node) => {
    if (ts.isSwitchStatement(node)) out.push(found('ST-AU-9', sf, ctx, node, 'switch'));
    if (ts.isIdentifier(node) && SHIM_LOGIC_IDS.has(node.text)) out.push(found('ST-AU-9', sf, ctx, node, node.text));
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isPropertyAccessExpression(callee) && !SHIM_MEMBER_CALLS.has(callee.name.text)) {
        out.push(found('ST-AU-9', sf, ctx, node, `call .${callee.name.text}`));
      }
      if (ts.isIdentifier(callee) && !SHIM_PLAIN_CALLS.has(callee.text)) {
        out.push(found('ST-AU-9', sf, ctx, node, `call ${callee.text}`));
      }
    }
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'event') {
      if (!['isTrusted', 'code'].includes(node.name.text)) out.push(found('ST-AU-9', sf, ctx, node, `event.${node.name.text}`));
    }
    if (ts.isIdentifier(node) && ['preventDefault', 'stopPropagation'].includes(node.text)) {
      out.push(found('ST-AU-9', sf, ctx, node, node.text));
    }
  });
  return out;
};

// ST-AU-10: directive comments, read from comment trivia, one finding per comment.
const DIRECTIVES = /eslint-disable|eslint-enable|ts-ignore|ts-expect-error|ts-nocheck|istanbul ignore|v8 ignore|c8 ignore/;
const st10: Rule = (sf, ctx) => {
  const out: Finding[] = [];
  const text = sf.getFullText();
  const seen: number[] = [];
  walk(sf, (node) => {
    for (const range of ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []) {
      if (seen.includes(range.pos)) continue;
      seen.push(range.pos);
      if (DIRECTIVES.test(text.slice(range.pos, range.end))) {
        out.push({ rule: 'ST-AU-10', file: ctx.name, line: sf.getLineAndCharacterOfPosition(range.pos).line + 1, detail: 'directive comment' });
      }
    }
  });
  return out;
};

// ST-AU-12: top level holds declarations and frozen literals only.
function isFrozenLiteral(expr: ts.Expression): boolean {
  if (ts.isAsExpression(expr)) return isFrozenLiteral(expr.expression);
  if (ts.isParenthesizedExpression(expr)) return isFrozenLiteral(expr.expression);
  if (ts.isPrefixUnaryExpression(expr)) return ts.isNumericLiteral(expr.operand);
  if (ts.isNumericLiteral(expr) || ts.isStringLiteral(expr) || expr.kind === ts.SyntaxKind.NullKeyword) return true;
  if (expr.kind === ts.SyntaxKind.TrueKeyword || expr.kind === ts.SyntaxKind.FalseKeyword) return true;
  if (ts.isArrayLiteralExpression(expr)) return expr.elements.every((e) => isFrozenLiteral(e));
  if (ts.isObjectLiteralExpression(expr)) {
    return expr.properties.every((p) => ts.isPropertyAssignment(p) && isFrozenLiteral(p.initializer));
  }
  if (ts.isCallExpression(expr) && expr.expression.getText() === 'Object.freeze') {
    return expr.arguments.every((a) => isFrozenLiteral(a));
  }
  return false;
}
const st12: Rule = (sf, ctx) => {
  const out: Finding[] = [];
  for (const s of sf.statements) {
    const ok =
      ts.isImportDeclaration(s) ||
      ts.isExportDeclaration(s) ||
      ts.isFunctionDeclaration(s) ||
      ts.isClassDeclaration(s) ||
      ts.isInterfaceDeclaration(s) ||
      ts.isTypeAliasDeclaration(s) ||
      (ts.isVariableStatement(s) &&
        (s.declarationList.flags & ts.NodeFlags.Const) !== 0 &&
        s.declarationList.declarations.every((d) => d.initializer !== undefined && isFrozenLiteral(d.initializer)));
    if (!ok) out.push(found('ST-AU-12', sf, ctx, s, s.getText(sf).slice(0, 40)));
  }
  return out;
};

// ST-AU-14: counters change through saturatingAdd; ++, -- and += only in for headers (engine).
const st14: Rule = (sf, ctx) => {
  if (ctx.name !== ENGINE) return [];
  const out: Finding[] = [];
  walk(sf, (node) => {
    const isInc =
      ((ts.isPostfixUnaryExpression(node) || ts.isPrefixUnaryExpression(node)) &&
        (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) ||
      (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken);
    if (!isInc) return;
    const parent = node.parent;
    const inForHeader = ts.isForStatement(parent) && parent.incrementor === node;
    if (!inForHeader) out.push(found('ST-AU-14', sf, ctx, node, node.getText(sf)));
  });
  return out;
};

// ST-AU-15: every readProp call has a string literal key, except the one inside readIndex.
const st15: Rule = (sf, ctx) => {
  const out: Finding[] = [];
  walk(sf, (node) => {
    if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== 'readProp') return;
    const key = node.arguments[1];
    const literal = key !== undefined && ts.isStringLiteral(key);
    const inReadIndex = ctx.name === 'audio-config.ts' && enclosingFunctionName(node) === 'readIndex';
    if (!literal && !inReadIndex) out.push(found('ST-AU-15', sf, ctx, node, node.getText(sf)));
  });
  return out;
};

// ST-AU-16: port and rng calls lie inside an arrow passed to portCall or awaitStart.
const PORT_OWNERS: ReadonlySet<string> = new Set(['port', 'rng']);
const CALLPORT_USERS: ReadonlySet<string> = new Set(['portCall', 'dropListeners', 'unlockOnGesture', 'resolveOptions']);
function insideWrapper(node: ts.Node): boolean {
  for (let p: ts.Node | undefined = node.parent; p !== undefined; p = p.parent) {
    if (ts.isArrowFunction(p) && ts.isCallExpression(p.parent) && ts.isIdentifier(p.parent.expression)) {
      if (['portCall', 'awaitStart'].includes(p.parent.expression.text)) return true;
    }
  }
  return false;
}
const st16: Rule = (sf, ctx) => {
  if (ctx.name !== ENGINE) return [];
  const out: Finding[] = [];
  const counts: Record<string, number> = { play: 0, close: 0, arm: 0, stop: 0 };
  walk(sf, (node) => {
    if (!ts.isCallExpression(node)) return;
    const callee = node.expression;
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && PORT_OWNERS.has(callee.expression.text)) {
      if (!insideWrapper(node)) out.push(found('ST-AU-16', sf, ctx, node, node.getText(sf)));
      if (callee.name.text in counts) counts[callee.name.text] = (counts[callee.name.text] ?? 0) + 1;
    }
    if (ts.isIdentifier(callee) && callee.text === 'callPort' && !CALLPORT_USERS.has(enclosingFunctionName(node))) {
      out.push(found('ST-AU-16', sf, ctx, node, `callPort in ${enclosingFunctionName(node)}`));
    }
  });
  const expected: Record<string, number> = { play: 1, close: 1, arm: 1, stop: 2 };
  for (const key of Object.keys(expected)) {
    if (counts[key] !== expected[key]) out.push({ rule: 'ST-AU-16', file: ctx.name, line: 1, detail: `.${key}( appears ${counts[key]} times` });
  }
  return out;
};

// ST-AU-17: after a statement that contains portCall( comes `if (!live() ...)`.
const LIVENESS_EXEMPT: ReadonlySet<string> = new Set([
  'becomeUnavailable', 'closeOnce', 'dropListeners', 'awaitStart', 'unlockOnGesture',
]);
/**
 * True for if, for, try and block statements whose branches are all braced blocks: their inner
 * blocks are visited on their own, so the outer statement is not a candidate. An unbraced branch
 * keeps the statement a candidate (it has no inner block to be judged).
 */
function isBracedCompound(s: ts.Statement): boolean {
  if (ts.isBlock(s) || ts.isTryStatement(s)) return true;
  if (ts.isForStatement(s)) return ts.isBlock(s.statement);
  if (ts.isIfStatement(s)) {
    const elseOk = s.elseStatement === undefined || ts.isBlock(s.elseStatement) || (ts.isIfStatement(s.elseStatement) && isBracedCompound(s.elseStatement));
    return ts.isBlock(s.thenStatement) && elseOk;
  }
  return false;
}
/**
 * The condition of an if statement starts with `!live()`. The expression node holds no outer
 * parentheses, so its text is compared as it is: stripping a closing parenthesis would turn the
 * plain guard `!live()` into `!live(` and flag every bare guard (found by a model run, T-AUDD-2).
 */
function startsWithLiveGuard(expression: ts.Expression, sf: ts.SourceFile): boolean {
  let inner = expression;
  while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
  return inner.getText(sf).startsWith('!live()');
}
const st17: Rule = (sf, ctx) => {
  if (ctx.name !== ENGINE) return [];
  const out: Finding[] = [];
  walk(sf, (node) => {
    if (!ts.isBlock(node)) return;
    const fn = ts.isFunctionLike(node.parent) ? node.parent : undefined;
    const owner = fn !== undefined && ts.isFunctionDeclaration(fn) && fn.name !== undefined ? fn.name.text : enclosingFunctionName(node);
    if (LIVENESS_EXEMPT.has(owner)) return;
    const list = node.statements;
    for (let i = 0; i + 1 < list.length; i++) {
      const s = list[i];
      const next = list[i + 1];
      if (s === undefined || next === undefined || ts.isFunctionDeclaration(s)) continue;
      // A braced compound statement is judged through its inner blocks (AM-DSN-AU-3, T-AUDD-2).
      if (isBracedCompound(s)) continue;
      if (!s.getText(sf).includes('portCall(')) continue;
      const guard = ts.isIfStatement(next) && startsWithLiveGuard(next.expression, sf);
      if (!guard) out.push(found('ST-AU-17', sf, ctx, s, 'portCall without a liveness check'));
    }
  });
  return out;
};

// ST-AU-18: async code only where it is expected.
const ASYNC_OK: Readonly<Record<string, readonly string[]>> = {
  'audio-engine.ts': ['awaitStart', 'settle'],
  'audio-engine.dom.ts': ['startContext'],
};
const st18: Rule = (sf, ctx) => {
  const out: Finding[] = [];
  const ok = ASYNC_OK[ctx.name] ?? [];
  walk(sf, (node) => {
    const isAsync = ts.isFunctionLike(node) && (ts.getCombinedModifierFlags(node as ts.Declaration) & ts.ModifierFlags.Async) !== 0;
    // A function is named by its own name first, so a nested async function is not judged by
    // the outer function that declares it (AM-DSN-AU-2, T-AUDD-1).
    const own = ts.isFunctionDeclaration(node) && node.name !== undefined ? node.name.text : enclosingFunctionName(node);
    if (isAsync && !ok.includes(own)) {
      out.push(found('ST-AU-18', sf, ctx, node, 'async function'));
    }
    if (ts.isAwaitExpression(node) && !ok.includes(enclosingFunctionName(node))) out.push(found('ST-AU-18', sf, ctx, node, 'await'));
    if (ts.isNewExpression(node) && node.expression.getText(sf) === 'Promise') out.push(found('ST-AU-18', sf, ctx, node, 'new Promise'));
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'then' && ctx.name !== SHIM) {
      out.push(found('ST-AU-18', sf, ctx, node, '.then('));
    }
  });
  return out;
};

// ST-AU-19: other units' values are read in the places that own them.
const st19: Rule = (sf, ctx) => {
  const out: Finding[] = [];
  walk(sf, (node) => {
    if (!ts.isIdentifier(node) || ts.isImportSpecifier(node.parent)) return;
    const name = node.text;
    const inFunction = enclosingFunctionName(node) !== '' || ts.isFunctionLike(node.parent);
    if ((name === 'DEFAULT_SETTINGS' || name === 'SETTINGS_SCHEMA') && !(ctx.name === 'volume.ts' && inFunction)) {
      out.push(found('ST-AU-19', sf, ctx, node, name));
    }
    if (name === 'DT' && !['audio-engine.ts', 'voice-plan.ts'].includes(ctx.name)) out.push(found('ST-AU-19', sf, ctx, node, name));
    if (name === 'isSimEvent' && ctx.name !== 'cue-map.ts') out.push(found('ST-AU-19', sf, ctx, node, name));
  });
  return out;
};

// ST-AUDD-1 (AM-DSN-AU-1, F-AUDD-1): a start that settles after close must not publish a context.
// createBrowserPort holds `let closed = false`, the close member sets it to true, and the start
// continuation (a .then callback) tests it. No behavioural test can import the shim (the core
// lint rule bans a test importing a .dom module), so this scan and MS-AUDD-2 carry the guard.
const stAudd1: Rule = (sf, ctx) => {
  if (ctx.name !== SHIM) return [];
  const out: Finding[] = [];
  let port: ts.FunctionDeclaration | undefined;
  for (const s of sf.statements) {
    if (ts.isFunctionDeclaration(s) && s.name?.text === 'createBrowserPort') port = s;
  }
  if (port === undefined) {
    return [{ rule: 'ST-AUDD-1', file: ctx.name, line: 1, detail: 'createBrowserPort is missing' }];
  }
  let declared = 0;
  let setInClose = 0;
  let setElsewhere = 0;
  let testedInThen = 0;
  walk(port, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'closed') {
      const isLet = (ts.getCombinedNodeFlags(node) & ts.NodeFlags.Let) !== 0;
      if (isLet && node.initializer?.kind === ts.SyntaxKind.FalseKeyword) declared += 1;
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left) &&
      node.left.text === 'closed'
    ) {
      let inClose = false;
      for (let p: ts.Node | undefined = node.parent; p !== undefined && p !== port; p = p.parent) {
        if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === 'close') inClose = true;
      }
      if (inClose && node.right.kind === ts.SyntaxKind.TrueKeyword) setInClose += 1;
      else setElsewhere += 1;
    }
    if (ts.isIfStatement(node) && ts.isIdentifier(node.expression) && node.expression.text === 'closed') {
      for (let p: ts.Node | undefined = node.parent; p !== undefined && p !== port; p = p.parent) {
        if (ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) && p.expression.name.text === 'then') {
          testedInThen += 1;
          break;
        }
      }
    }
  });
  if (declared !== 1) out.push(found('ST-AUDD-1', sf, ctx, port, `closed is declared ${declared} times with let and false`));
  if (setInClose !== 1) out.push(found('ST-AUDD-1', sf, ctx, port, `closed = true appears ${setInClose} times in close`));
  if (setElsewhere !== 0) out.push(found('ST-AUDD-1', sf, ctx, port, `closed is assigned ${setElsewhere} other times`));
  if (testedInThen !== 1) out.push(found('ST-AUDD-1', sf, ctx, port, `closed is tested ${testedInThen} times in a then callback`));
  return out;
};

const RULE_FUNCTIONS: Readonly<Record<RuleId, Rule>> = {
  'ST-AU-1': st1,
  'ST-AU-2': st2,
  'ST-AU-3': st3,
  'ST-AU-4': st4,
  'ST-AU-5': st5,
  'ST-AU-6': st6,
  'ST-AU-7': st7,
  'ST-AU-9': st9,
  'ST-AU-10': st10,
  'ST-AU-12': st12,
  'ST-AU-14': st14,
  'ST-AU-15': st15,
  'ST-AU-16': st16,
  'ST-AU-17': st17,
  'ST-AU-18': st18,
  'ST-AU-19': st19,
  'ST-AUDD-1': stAudd1,
};
/** Rules that apply to test files as well as product files. */
const TEST_RULES: ReadonlySet<RuleId> = new Set<RuleId>(['ST-AU-1', 'ST-AU-10']);

function readUnit(name: string): ts.SourceFile {
  return parse(readFileSync(join(DIR, name), 'utf8'), name);
}
function scan(rule: RuleId, text: string, name = 'fixture.ts', isTest = false): Finding[] {
  return RULE_FUNCTIONS[rule](parse(text, name), { name, isTest });
}
function scanUnit(rule: RuleId): { findings: Finding[]; evaluated: number } {
  const findings: Finding[] = [];
  let evaluated = 0;
  for (const name of PRODUCT) {
    findings.push(...RULE_FUNCTIONS[rule](readUnit(name), { name, isTest: false }));
    evaluated += 1;
  }
  if (TEST_RULES.has(rule)) {
    for (const name of TESTS) {
      findings.push(...RULE_FUNCTIONS[rule](readUnit(name), { name, isTest: true }));
      evaluated += 1;
    }
  }
  return { findings, evaluated };
}
function frag(...parts: string[]): string {
  return parts.join('');
}

describe('inventory and barrel (ST-AU-11, ST-AU-8, T-AU-BND-5, T-AU-BND-6)', () => {
  it('the directory holds exactly the 11 product files and 12 test files', () => {
    const listed = readdirSync(DIR).sort();
    expect(listed).toEqual([...PRODUCT, ...TESTS].sort());
    expect(PRODUCT).toHaveLength(11);
    expect(TESTS).toHaveLength(12);
  });

  it('the barrel exports exactly two values and the shim is not among them', () => {
    expect(Object.keys(barrel).sort()).toEqual(['AUDIO_SOUND_IDS', 'createAudioEngineCore']);
    expect(Object.isFrozen(barrel.AUDIO_SOUND_IDS)).toBe(true);
    expect(barrel.AUDIO_SOUND_IDS).toHaveLength(11);
  });

  it('the barrel names 11 types in its source', () => {
    const sf = readUnit('index.ts');
    const types: string[] = [];
    walk(sf, (node) => {
      if (ts.isExportDeclaration(node) && node.isTypeOnly && node.exportClause !== undefined && ts.isNamedExports(node.exportClause)) {
        for (const e of node.exportClause.elements) types.push(e.name.text);
      }
    });
    expect(types.sort()).toEqual([
      'AudioEngine', 'AudioEngineOptions', 'AudioPort', 'AudioStatus', 'EngineState', 'LayerPlan',
      'PortStart', 'SoundId', 'UiSoundId', 'UnavailableReason', 'VoicePlan',
    ]);
  });

  it('files outside the unit import audio only through the barrel or the shim path (consumer half)', () => {
    const consumers: string[] = [];
    const visit = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (full !== DIR.replace(/\/$/, '')) visit(full);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          const text = readFileSync(full, 'utf8');
          const pattern = frag('from \'\\.\\./', 'audio/([^\']*)\'');
          for (const m of text.matchAll(new RegExp(pattern, 'g'))) {
            const target = m[1] ?? '';
            const browserBound = /\.(dom\.ts|three\.ts|react\.tsx)$/.test(entry.name);
            const ok = target === 'index' || (target === 'audio-engine.dom' && browserBound);
            if (!ok) consumers.push(`${full}: ${target}`);
          }
        }
      }
    };
    visit(SRC_DIR);
    expect(consumers).toEqual([]);
  });
});

describe('every rule scans the product files, with a flagged and a passing fixture', () => {
  for (const rule of RULES) {
    it(`${rule}: the unit has no finding and the scan evaluated its files`, () => {
      const { findings, evaluated } = scanUnit(rule);
      expect(findings).toEqual([]);
      expect(evaluated).toBe(TEST_RULES.has(rule) ? 23 : 11);
    });
  }

  it('ST-AU-1 flags a deep, bare or foreign import and accepts the closed set', () => {
    expect(scan('ST-AU-1', frag("import { x } from '", '../assets/', "index';"), 'cue-map.ts')).toHaveLength(1);
    expect(scan('ST-AU-1', frag("import { x } from '", '../sim-core', "';"), 'cue-map.ts')).toHaveLength(1);
    expect(scan('ST-AU-1', frag("import { x } from '", '../sim-core/rng', "';"), 'cue-map.ts')).toHaveLength(1);
    expect(scan('ST-AU-1', frag("import { x } from '", '../round-engine/index', "';"), 'cue-map.ts')).toHaveLength(1);
    expect(scan('ST-AU-1', frag("import type { x } from '", '../round-engine/index', "';"), 'cue-map.ts')).toEqual([]);
    expect(scan('ST-AU-1', frag("import { x } from '", '../sim-core/index', "';"), 'cue-map.ts')).toEqual([]);
    expect(scan('ST-AU-1', "import { x } from './voice-plan';", SHIM)).toEqual([]);
    expect(scan('ST-AU-1', "import { x } from './cue-map';", SHIM)).toHaveLength(1);
    expect(scan('ST-AU-1', frag("import { x } from '", '../assets/index', "';"), 'real-recipes.test.ts', true)).toEqual([]);
    expect(scan('ST-AU-1', frag("import { x } from '", '../assets/index', "';"), 'spatial.test.ts', true)).toHaveLength(1);
    expect(scan('ST-AU-1', "const m = import('./x');", 'cue-map.ts')).toHaveLength(1);
  });

  it('ST-AU-2 flags forbidden identifiers and members, not words in strings or comments', () => {
    expect(scan('ST-AU-2', 'console.log(1);')).toHaveLength(1);
    expect(scan('ST-AU-2', 'const t = Date.now();')).toHaveLength(1);
    expect(scan('ST-AU-2', 'const a = new Audio();')).toHaveLength(1);
    expect(scan('ST-AU-2', 'x.decodeAudioData(b);')).toHaveLength(1);
    expect(scan('ST-AU-2', 'const r = Math.random();')).toHaveLength(1);
    expect(scan('ST-AU-2', "// console fetch Date\nconst s = 'console fetch Date';")).toEqual([]);
    expect(scan('ST-AU-2', 'const o = { fetch: 1 }; o.fetch;')).toEqual([]);
  });

  it('ST-AU-3 keeps browser globals in the shim and counts one AudioContext construction', () => {
    expect(scan('ST-AU-3', 'const x = document.body;')).toHaveLength(1);
    expect(scan('ST-AU-3', 'let c: AudioContext;')).toHaveLength(1);
    expect(scan('ST-AU-3', 'const x = document.body; navigator.userActivation; const c = new AudioContext();', SHIM)).toEqual([]);
    expect(scan('ST-AU-3', 'const x = 1;', SHIM)).toHaveLength(1);
    expect(scan('ST-AU-3', 'new AudioContext(); new AudioContext();', SHIM)).toHaveLength(1);
  });

  it('ST-AU-4 enforces the member allowlists', () => {
    expect(scan('ST-AU-4', 'Math.floor(1);')).toHaveLength(1);
    expect(scan('ST-AU-4', 'Math.sin(1);', 'cue-map.ts')).toHaveLength(1);
    expect(scan('ST-AU-4', 'Math.sin(1);', 'spatial.ts')).toEqual([]);
    expect(scan('ST-AU-4', "Math['random']();")).toHaveLength(1);
    expect(scan('ST-AU-4', 'Math.sqrt(Math.abs(Math.max(1, Math.min(2, 3))));')).toEqual([]);
    expect(scan('ST-AU-4', 'Math.sqrt(1);', SHIM)).toHaveLength(1);
    expect(scan('ST-AU-4', 'Number.MAX_SAFE_INTEGER;')).toHaveLength(1);
    expect(scan('ST-AU-4', 'Number.isFinite(1); Number.isInteger(1); Number.isSafeInteger(1);')).toEqual([]);
    expect(scan('ST-AU-4', 'Object.keys(x);')).toHaveLength(1);
    expect(scan('ST-AU-4', 'Object.freeze(x); Object.is(a, b);', 'voice-plan.ts')).toEqual([]);
    expect(scan('ST-AU-4', 'Object.is(a, b);', 'cue-map.ts')).toHaveLength(1);
    expect(scan('ST-AU-4', 'Reflect.get(a, b);', 'cue-map.ts')).toHaveLength(1);
    expect(scan('ST-AU-4', 'Reflect.get(a, b);', 'audio-config.ts')).toEqual([]);
    expect(scan('ST-AU-4', 'Array.isArray(a);', 'cue-map.ts')).toHaveLength(1);
    expect(scan('ST-AU-4', 'String(a);', 'cue-map.ts')).toHaveLength(1);
    expect(scan('ST-AU-4', 'function readIndex(a: unknown) { return String(a); }', 'audio-config.ts')).toEqual([]);
  });

  it('ST-AU-5 counts throw, try sites and catch variables', () => {
    expect(scan('ST-AU-5', "throw new Error('x');", 'cue-map.ts')).toHaveLength(1);
    expect(scan('ST-AU-5', 'function f() { try { g(); } catch { return 1; } }', 'cue-map.ts')).toHaveLength(1);
    const good = [
      'function readProp() { try { g(); } catch { return 1; } }',
      'function isList() { try { g(); } catch { return 1; } }',
      'function callPort() { try { g(); } catch { return 1; } }',
    ].join('\n');
    expect(scan('ST-AU-5', good, 'audio-config.ts')).toEqual([]);
    expect(scan('ST-AU-5', good.replace('catch {', 'catch (e) {'), 'audio-config.ts')).toHaveLength(3);
    expect(scan('ST-AU-5', good.replace('function callPort', 'function other'), 'audio-config.ts')).toHaveLength(1);
    expect(scan('ST-AU-5', 'const x = 1;', 'audio-config.ts')).toHaveLength(1);
  });

  it('ST-AU-6 allows a literal, a counted-loop variable or a number parameter, nothing else', () => {
    expect(scan('ST-AU-6', 'const a = t[0]; for (let i = 0; i < 3; i++) { t[i]; t[i + 1]; }')).toEqual([]);
    expect(scan('ST-AU-6', 'function f(slot: number) { return t[slot]; }')).toEqual([]);
    expect(scan('ST-AU-6', "const a = t['id'];")).toHaveLength(1);
    expect(scan('ST-AU-6', 'function f(id: string) { return TABLE[id]; }')).toHaveLength(1);
    expect(scan('ST-AU-6', 'const k = f(); const a = t[k];')).toHaveLength(1);
    expect(scan('ST-AU-6', 'function f(slot: number) { const j = slot; return t[j]; }')).toHaveLength(1);
  });

  it('ST-AU-7 flags loops, spreads, destructuring, casts, classes and recursion', () => {
    const flagged = [
      'for (const a of b) {}', 'for (const a in b) {}', 'while (x) {}', 'do {} while (x);',
      'const a = [...b];', 'const { a } = b;', 'const [a] = b;', 'const a = b!;', 'let a: any;',
      'const a = b as number;', 'const m = new Map();', 'const s = Symbol();', 'Array.from(a);',
      'class Other {}', 'function f(): number { return f(); }',
    ];
    for (const text of flagged) expect([text, scan('ST-AU-7', text).length > 0]).toEqual([text, true]);
    expect(scan('ST-AU-7', 'const a = { x: 1 } as const; class VoicePool {} for (let i = 0; i < 2; i++) {}')).toEqual([]);
  });

  it('ST-AU-9 keeps the shim small and free of decisions', () => {
    expect(scan('ST-AU-9', 'switch (x) { default: }', SHIM)).toHaveLength(1);
    expect(scan('ST-AU-9', 'const c = mapEvent(1);', SHIM).length).toBeGreaterThan(0);
    expect(scan('ST-AU-9', 'ctx.decodeAudioData(1);', SHIM)).toHaveLength(1);
    expect(scan('ST-AU-9', 'secret(1);', SHIM)).toHaveLength(1);
    expect(scan('ST-AU-9', 'function f(event: Event) { return event.key; }', SHIM)).toHaveLength(1);
    expect(scan('ST-AU-9', 'function f(event: Event) { event.preventDefault(); }', SHIM).length).toBeGreaterThan(0);
    expect(scan('ST-AU-9', 'function f(event: Event) { return event.isTrusted && event.code; }', SHIM)).toEqual([]);
    expect(scan('ST-AU-9', 'ctx.createGain().connect(d); a.start(0); a.stop(1);', SHIM)).toEqual([]);
    const many = Array.from({ length: SHIM_MAX_FUNCTIONS + 1 }, (_, i) => `function f${i}() {}`).join('\n');
    expect(scan('ST-AU-9', many, SHIM)).toHaveLength(1);
    expect(scan('ST-AU-9', 'switch (x) {}', 'cue-map.ts')).toEqual([]);
  });

  it('ST-AU-10 flags directive comments from trivia and not from strings', () => {
    const word = frag('es', 'lint-', 'disable');
    expect(scan('ST-AU-10', `// ${word}\nconst a = 1;`)).toHaveLength(1);
    expect(scan('ST-AU-10', `/* ${frag('@ts', '-ignore')} */\nconst a = 1;`)).toHaveLength(1);
    expect(scan('ST-AU-10', `/* ${frag('v8 ', 'ignore')} */\nconst a = 1;`)).toHaveLength(1);
    expect(scan('ST-AU-10', `const s = '${word}';`)).toEqual([]);
    expect(scan('ST-AU-10', '// an ordinary comment\nconst a = 1;')).toEqual([]);
  });

  it('ST-AU-12 allows declarations and frozen literals at top level', () => {
    expect(scan('ST-AU-12', 'export const A = Object.freeze({ a: 1, b: [1, 2] } as const); function f() {} interface I {}')).toEqual([]);
    expect(scan('ST-AU-12', 'let x = 1;')).toHaveLength(1);
    expect(scan('ST-AU-12', 'var x = 1;')).toHaveLength(1);
    expect(scan('ST-AU-12', 'const x = f();')).toHaveLength(1);
    expect(scan('ST-AU-12', 'f();')).toHaveLength(1);
    expect(scan('ST-AU-12', 'const x = Object.freeze({ a: f() });')).toHaveLength(1);
  });

  it('ST-AU-14 allows ++ only in for headers, in the engine', () => {
    expect(scan('ST-AU-14', 'for (let i = 0; i < 3; i++) {}', ENGINE)).toEqual([]);
    expect(scan('ST-AU-14', 'let n = 0; n++;', ENGINE)).toHaveLength(1);
    expect(scan('ST-AU-14', 'let n = 0; n += 1;', ENGINE)).toHaveLength(1);
    expect(scan('ST-AU-14', 'let n = 0; --n;', ENGINE)).toHaveLength(1);
    expect(scan('ST-AU-14', 'let n = 0; n++;', 'cue-map.ts')).toEqual([]);
  });

  it('ST-AU-15 wants a literal key in every readProp call', () => {
    expect(scan('ST-AU-15', "readProp(a, 'x');")).toEqual([]);
    expect(scan('ST-AU-15', 'readProp(a, key);')).toHaveLength(1);
    expect(scan('ST-AU-15', 'function readIndex(a: unknown, i: number) { return readProp(a, String(i)); }', 'audio-config.ts')).toEqual([]);
    expect(scan('ST-AU-15', 'function other(a: unknown, i: number) { return readProp(a, String(i)); }', 'audio-config.ts')).toHaveLength(1);
  });

  it('ST-AU-16 keeps port and rng calls inside portCall and awaitStart', () => {
    const good = [
      "function a() { portCall(1, () => port.play(p), ok); }",
      "function b() { portCall(1, () => port.close(), ok); }",
      "function c() { portCall(1, () => port.arm(g), ok); }",
      "function d() { portCall(1, () => port.stop(1), ok); portCall(1, () => port.stop(2), ok); }",
      'function portCall() { callPort(f); }',
    ].join('\n');
    expect(scan('ST-AU-16', good, ENGINE)).toEqual([]);
    expect(scan('ST-AU-16', good + '\nfunction e() { port.isRunning(); }', ENGINE)).toHaveLength(1);
    expect(scan('ST-AU-16', good + '\nfunction e() { rng.next(); }', ENGINE)).toHaveLength(1);
    expect(scan('ST-AU-16', good + '\nfunction e() { callPort(f); }', ENGINE)).toHaveLength(1);
    expect(scan('ST-AU-16', good.replace('port.play(p)', 'port.stop(3)'), ENGINE)).toHaveLength(2);
    expect(scan('ST-AU-16', 'port.play(1);', 'cue-map.ts')).toEqual([]);
  });

  it('ST-AU-17 wants a liveness check after a statement with portCall(', () => {
    const good = 'function f() { const r = portCall(1, g, a); if (!live() || !r.ok) return; return 1; }';
    expect(scan('ST-AU-17', good, ENGINE)).toEqual([]);
    expect(scan('ST-AU-17', 'function f() { portCall(1, g, a); if (!live()) return false; return true; }', ENGINE)).toEqual([]);
    expect(scan('ST-AU-17', 'function f() { portCall(1, g, a); return true; }', ENGINE)).toHaveLength(1);
    expect(scan('ST-AU-17', 'function f() { const r = portCall(1, g, a); if (r.ok) return 1; return 0; }', ENGINE)).toHaveLength(1);
    expect(scan('ST-AU-17', 'function closeOnce() { portCall(1, g, a); return true; }', ENGINE)).toEqual([]);
    expect(scan('ST-AU-17', 'function f() { return portCall(1, g, a); }', ENGINE)).toEqual([]);
  });

  it('T-AUDD-2: ST-AU-17 judges a braced compound statement through its inner blocks', () => {
    const guarded = 'function f() { if (a) { portCall(1, g, a); if (!live()) return false; } const x = 1; return x; }';
    const unguarded = 'function f() { if (a) { portCall(1, g, a); return true; } const x = 1; return x; }';
    expect(scan('ST-AU-17', guarded, ENGINE)).toEqual([]);
    const flagged = scan('ST-AU-17', unguarded, ENGINE);
    expect(flagged).toHaveLength(1);
    expect(flagged[0]?.line).toBe(1);
    // else-if chains, loops and try blocks are walked through their inner blocks as well
    const chain = 'function f() { if (a) { x(); } else if (b) { portCall(1, g, a); if (!live()) return false; } return 1; }';
    expect(scan('ST-AU-17', chain, ENGINE)).toEqual([]);
    expect(scan('ST-AU-17', chain.replace('if (!live()) return false;', 'y();'), ENGINE)).toHaveLength(1);
    const loop = 'function f() { for (let i = 0; i < 2; i++) { portCall(1, g, a); if (!live()) return false; } return 1; }';
    expect(scan('ST-AU-17', loop, ENGINE)).toEqual([]);
    expect(scan('ST-AU-17', loop.replace('if (!live()) return false;', 'y();'), ENGINE)).toHaveLength(1);
    // the bare guard `!live()` and a parenthesised one both count; a guard on another call does not
    expect(scan('ST-AU-17', 'function f() { portCall(1, g, a); if (!live()) return false; return 1; }', ENGINE)).toEqual([]);
    expect(scan('ST-AU-17', 'function f() { portCall(1, g, a); if ((!live())) return false; return 1; }', ENGINE)).toEqual([]);
    expect(scan('ST-AU-17', 'function f() { portCall(1, g, a); if (!alive()) return false; return 1; }', ENGINE)).toHaveLength(1);
    // an unbraced branch has no inner block, so the outer statement stays a candidate
    expect(scan('ST-AU-17', 'function f() { if (a) portCall(1, g, a); return 1; }', ENGINE)).toHaveLength(1);
  });

  it('T-AUDD-1: ST-AU-18 names a function by its own name first (nested form)', () => {
    const nested = (name: string): string => `function outer() { async function ${name}() { await 1; } }`;
    expect(scan('ST-AU-18', nested('settle'), ENGINE)).toEqual([]);
    expect(scan('ST-AU-18', nested('awaitStart'), ENGINE)).toEqual([]);
    expect(scan('ST-AU-18', nested('other'), ENGINE).length).toBeGreaterThan(0);
    // the shim list is separate: settle is not allowed there
    expect(scan('ST-AU-18', nested('settle'), SHIM).length).toBeGreaterThan(0);
    expect(scan('ST-AU-18', nested('startContext'), SHIM)).toEqual([]);
    // the real engine declares settle inside createAudioEngineCore and passes
    expect(scanUnit('ST-AU-18').findings).toEqual([]);
  });

  it('ST-AU-18 confines async code to its three places and bans promises in core', () => {
    expect(scan('ST-AU-18', 'async function awaitStart() { await 1; }', ENGINE)).toEqual([]);
    expect(scan('ST-AU-18', 'async function settle() { await 1; }', ENGINE)).toEqual([]);
    expect(scan('ST-AU-18', 'async function other() { await 1; }', ENGINE).length).toBeGreaterThan(0);
    expect(scan('ST-AU-18', 'const p = new Promise(() => {});', 'cue-map.ts')).toHaveLength(1);
    expect(scan('ST-AU-18', 'p.then(f);', 'cue-map.ts')).toHaveLength(1);
    expect(scan('ST-AU-18', 'p.then(f);', SHIM)).toEqual([]);
    expect(scan('ST-AU-18', 'async function startContext() { await 1; }', SHIM)).toEqual([]);
  });

  it('T-AUDD-3: ST-AUDD-1 wants the closed flag declared, set in close and tested in the start callback', () => {
    const good = [
      'function createBrowserPort() {',
      '  let session = null;',
      '  let closed = false;',
      '  return {',
      '    start: () => startContext(session).then((outcome) => {',
      '      if (closed) closeContext(outcome.session);',
      '      else session = outcome.session;',
      '      return outcome.result;',
      '    }),',
      '    close: () => { closed = true; closeContext(session); session = null; },',
      '  };',
      '}',
    ].join('\n');
    expect(scan('ST-AUDD-1', good, SHIM)).toEqual([]);
    expect(scan('ST-AUDD-1', good, 'cue-map.ts')).toEqual([]);
    expect(scan('ST-AUDD-1', good.replace('  let closed = false;\n', ''), SHIM)).toHaveLength(1);
    expect(scan('ST-AUDD-1', good.replace('closed = true;', 'closed = false;'), SHIM).length).toBeGreaterThan(0);
    expect(scan('ST-AUDD-1', good.replace('if (closed)', 'if (session)'), SHIM)).toHaveLength(1);
    expect(scan('ST-AUDD-1', good.replace('close: () => { closed = true;', 'close: () => { closed = true; closed = true;'), SHIM)).toHaveLength(1);
    expect(scan('ST-AUDD-1', 'function other() {}', SHIM)).toHaveLength(1);
    expect(scanUnit('ST-AUDD-1').findings).toEqual([]);
  });

  it('T-AUDD-4: ST-AU-1 lets only real-recipes.test.ts read the weapons and player barrels', () => {
    const weapons = frag("import { WEAPON_IDS } from '", '../weapons/', "index';");
    const player = frag("import { PLAYER_CONFIG } from '", '../player/', "index';");
    expect(scan('ST-AU-1', weapons, 'real-recipes.test.ts', true)).toEqual([]);
    expect(scan('ST-AU-1', player, 'real-recipes.test.ts', true)).toEqual([]);
    expect(scan('ST-AU-1', weapons, 'spatial.test.ts', true)).toHaveLength(1);
    expect(scan('ST-AU-1', player, 'audio-engine.test.ts', true)).toHaveLength(1);
    expect(scan('ST-AU-1', weapons, 'cue-map.ts')).toHaveLength(1);
    expect(scan('ST-AU-1', player, SHIM)).toHaveLength(1);
    // deep forms stay refused for the one file that may import the barrels
    expect(scan('ST-AU-1', frag("import { x } from '", '../weapons/', "weapon-specs';"), 'real-recipes.test.ts', true)).toHaveLength(1);
    expect(scan('ST-AU-1', frag("import { x } from '", '../player/', "player-config';"), 'real-recipes.test.ts', true)).toHaveLength(1);
  });

  it('ST-AU-19 reads other units values only where they belong', () => {
    expect(scan('ST-AU-19', 'function f() { return DEFAULT_SETTINGS.masterVolume; }', 'volume.ts')).toEqual([]);
    expect(scan('ST-AU-19', 'const v = DEFAULT_SETTINGS.masterVolume;', 'volume.ts')).toHaveLength(1);
    expect(scan('ST-AU-19', 'function f() { return DEFAULT_SETTINGS; }', 'cue-map.ts')).toHaveLength(1);
    expect(scan('ST-AU-19', 'function f() { return DT; }', ENGINE)).toEqual([]);
    expect(scan('ST-AU-19', 'function f() { return DT; }', 'cue-map.ts')).toHaveLength(1);
    expect(scan('ST-AU-19', 'function f() { return isSimEvent(1); }', 'cue-map.ts')).toEqual([]);
    expect(scan('ST-AU-19', 'function f() { return isSimEvent(1); }', ENGINE)).toHaveLength(1);
  });
});

describe('the shim size and the file counts are real (ST-AU-9, ST-AU-11)', () => {
  it('the shim is within its line and function caps', () => {
    const text = readFileSync(join(DIR, SHIM), 'utf8');
    expect(text.split('\n').length).toBeLessThanOrEqual(SHIM_MAX_LINES + 1);
  });

  it('a scan over no file would fail: the evaluated counts are asserted above', () => {
    expect(PRODUCT.length + TESTS.length).toBe(23);
  });
});
