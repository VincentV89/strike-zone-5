// Component stylesheet rules CSS-0 to CSS-17 (LG-SZ-06, AM-SZ-S3, AM-SZ-S16, D-SZ-1, CSS-17 from
// performance-design-sz-ui 4.1). Tooling and
// tests only: no production module imports this file (LG-SZ-13).
//
// The only automated evidence for 44 px targets, the focus ring, reduced motion and "no colour
// literal", because no browser is available (SZ-D-04). It is a tokenizer, not a CSS parser, and
// it is a floor, not a proof (OQ-SZ-09). Technique (AP-7, DT-SZ-01): index loops and word sets,
// no regular expression, so a hostile stylesheet cannot make it hang. Hostile or unusual input
// is reported (CSS-0), never skipped.
import { SzUiInvariantError } from './errors';

export interface CssViolation {
  readonly rule: string;
  /** 1-based line of the construct, or 0 when the rule concerns the whole file. */
  readonly line: number;
  /** A closed phrase. It never repeats text taken from the stylesheet. */
  readonly detail: string;
}

export interface InteractiveSelector {
  readonly selector: string;
  /** A square control needs min-width as well as min-height. */
  readonly square: boolean;
}

/** Each needs `min-height: var(--sz-target)`; square ones also `min-width` (CSS-6). */
export const INTERACTIVE_SELECTORS: readonly InteractiveSelector[] = [
  { selector: '.sz-button', square: false },
  { selector: '.sz-stepper-button', square: true },
  { selector: '.sz-choice-option', square: false },
  { selector: '.sz-range-input', square: false },
];

/** The only media conditions allowed (CSS-8). The two widths equal the bp tokens. */
export const ALLOWED_MEDIA: readonly string[] = [
  '(min-width: 768px)',
  '(min-width: 1280px)',
  '(prefers-reduced-motion: reduce)',
  '(forced-colors: active)',
];

/** CSS-15: transitions may animate these properties only (compositor friendly, no layout). */
export const TRANSITION_PROPERTIES: readonly string[] = [
  'color',
  'background-color',
  'border-color',
  'outline-color',
  'opacity',
  'transform',
];

/** CSS-12 exemption: a visually hidden clip box needs a 1px size. It is the only exemption. */
export const FIXED_SIZE_EXEMPT_SELECTOR = '.sz-visually-hidden';

export const COLOUR_FUNCTIONS: readonly string[] = [
  'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'light-dark',
];

const NETWORK_FUNCTIONS: readonly string[] = [
  'image-set', '-webkit-image-set', 'src', 'cross-fade', 'element', 'paint',
];

const COLOUR_KEYWORDS_ALLOWED: readonly string[] = ['transparent', 'currentcolor', 'inherit'];

/** CSS Color Module Level 4 named colours (transcribed; the test asserts the count 148). Excludes `transparent`. */
export const CSS_NAMED_COLOURS: readonly string[] = [
  'aliceblue', 'antiquewhite', 'aqua', 'aquamarine', 'azure', 'beige', 'bisque', 'black',
  'blanchedalmond', 'blue', 'blueviolet', 'brown', 'burlywood', 'cadetblue', 'chartreuse',
  'chocolate', 'coral', 'cornflowerblue', 'cornsilk', 'crimson', 'cyan', 'darkblue', 'darkcyan',
  'darkgoldenrod', 'darkgray', 'darkgreen', 'darkgrey', 'darkkhaki', 'darkmagenta',
  'darkolivegreen', 'darkorange', 'darkorchid', 'darkred', 'darksalmon', 'darkseagreen',
  'darkslateblue', 'darkslategray', 'darkslategrey', 'darkturquoise', 'darkviolet', 'deeppink',
  'deepskyblue', 'dimgray', 'dimgrey', 'dodgerblue', 'firebrick', 'floralwhite', 'forestgreen',
  'fuchsia', 'gainsboro', 'ghostwhite', 'gold', 'goldenrod', 'gray', 'green', 'greenyellow',
  'grey', 'honeydew', 'hotpink', 'indianred', 'indigo', 'ivory', 'khaki', 'lavender',
  'lavenderblush', 'lawngreen', 'lemonchiffon', 'lightblue', 'lightcoral', 'lightcyan',
  'lightgoldenrodyellow', 'lightgray', 'lightgreen', 'lightgrey', 'lightpink', 'lightsalmon',
  'lightseagreen', 'lightskyblue', 'lightslategray', 'lightslategrey', 'lightsteelblue',
  'lightyellow', 'lime', 'limegreen', 'linen', 'magenta', 'maroon', 'mediumaquamarine',
  'mediumblue', 'mediumorchid', 'mediumpurple', 'mediumseagreen', 'mediumslateblue',
  'mediumspringgreen', 'mediumturquoise', 'mediumvioletred', 'midnightblue', 'mintcream',
  'mistyrose', 'moccasin', 'navajowhite', 'navy', 'oldlace', 'olive', 'olivedrab', 'orange',
  'orangered', 'orchid', 'palegoldenrod', 'palegreen', 'paleturquoise', 'palevioletred',
  'papayawhip', 'peachpuff', 'peru', 'pink', 'plum', 'powderblue', 'purple', 'rebeccapurple',
  'red', 'rosybrown', 'royalblue', 'saddlebrown', 'salmon', 'sandybrown', 'seagreen', 'seashell',
  'sienna', 'silver', 'skyblue', 'slateblue', 'slategray', 'slategrey', 'snow', 'springgreen',
  'steelblue', 'tan', 'teal', 'thistle', 'tomato', 'turquoise', 'violet', 'wheat', 'white',
  'whitesmoke', 'yellow', 'yellowgreen',
];

/** CSS Color Module Level 4 system colours (transcribed; the test asserts the count 19). */
export const CSS_SYSTEM_COLOURS: readonly string[] = [
  'AccentColor', 'AccentColorText', 'ActiveText', 'ButtonBorder', 'ButtonFace', 'ButtonText',
  'Canvas', 'CanvasText', 'Field', 'FieldText', 'GrayText', 'Highlight', 'HighlightText',
  'LinkText', 'Mark', 'MarkText', 'SelectedItem', 'SelectedItemText', 'VisitedText',
];

/** Deprecated CSS 2 system colours, still accepted by browsers (transcribed; the test asserts the count 23). */
export const CSS_DEPRECATED_SYSTEM_COLOURS: readonly string[] = [
  'ActiveBorder', 'ActiveCaption', 'AppWorkspace', 'Background', 'ButtonHighlight',
  'ButtonShadow', 'CaptionText', 'InactiveBorder', 'InactiveCaption', 'InactiveCaptionText',
  'InfoBackground', 'InfoText', 'Menu', 'MenuText', 'Scrollbar', 'ThreeDDarkShadow',
  'ThreeDFace', 'ThreeDHighlight', 'ThreeDLightShadow', 'ThreeDShadow', 'Window', 'WindowFrame',
  'WindowText',
];

const FORCED_COLOURS_MEDIA = '@media (forced-colors: active)';
const TOKEN_PREFIX = '--sz-';
const FOCUS_ONLY_PROPERTIES: readonly string[] = ['outline', 'outline-color'];
const FILTER_PROPERTIES: readonly string[] = [
  'backdrop-filter', '-webkit-backdrop-filter', 'filter', 'mix-blend-mode', 'will-change',
];
const MOTION_PROPERTIES: readonly string[] = [
  'transition', 'transition-duration', 'animation', 'animation-duration',
];

interface Declaration {
  readonly property: string;
  readonly value: string;
  readonly line: number;
}

interface CssRule {
  readonly prelude: string;
  readonly line: number;
  readonly declarations: Declaration[];
  /** Prelude of the enclosing at-rule, or undefined at the top level. */
  readonly parent: string | undefined;
}

interface Statement {
  readonly text: string;
  readonly line: number;
}

interface Parsed {
  readonly rules: CssRule[];
  readonly statements: Statement[];
  readonly violations: CssViolation[];
}

function isWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

function isLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function collapse(text: string): string {
  let out = '';
  let pendingSpace = false;
  for (let i = 0; i < text.length; i++) {
    if (isWhitespace(text.charCodeAt(i))) {
      pendingSpace = out.length > 0;
    } else {
      if (pendingSpace) {
        out += ' ';
        pendingSpace = false;
      }
      out += text.charAt(i);
    }
  }
  return out;
}

function splitDeclaration(text: string, line: number): Declaration | undefined {
  const colon = text.indexOf(':');
  if (colon < 0) {
    return undefined;
  }
  return {
    property: collapse(text.slice(0, colon)).toLowerCase(),
    value: collapse(text.slice(colon + 1)),
    line,
  };
}

/** One pass over the text. Everything unusual becomes a CSS-0 violation. */
function parse(css: string): Parsed {
  const rules: CssRule[] = [];
  const statements: Statement[] = [];
  const violations: CssViolation[] = [];
  const stack: CssRule[] = [];
  const fail = (line: number, detail: string): void => {
    violations.push({ rule: 'CSS-0', line, detail });
  };
  let buffer = '';
  let bufferLine = 1;
  let line = 1;
  let parens = 0;
  let quote = 0;
  const append = (ch: string): void => {
    if (buffer.length === 0 && isWhitespace(ch.charCodeAt(0))) {
      return;
    }
    if (buffer.length === 0) {
      bufferLine = line;
    }
    buffer += ch;
  };
  const flushDeclaration = (): void => {
    const current = stack.at(-1);
    const text = collapse(buffer);
    if (current !== undefined && text.length > 0) {
      const declaration = splitDeclaration(text, bufferLine);
      if (declaration !== undefined) {
        current.declarations.push(declaration);
      }
    }
    buffer = '';
  };
  let i = 0;
  while (i < css.length) {
    const code = css.charCodeAt(i);
    const ch = css.charAt(i);
    if (quote !== 0) {
      if (code === 92) {
        fail(line, 'backslash escape');
      }
      if (code === quote) {
        quote = 0;
      } else if (code === 10) {
        fail(line, 'unterminated string');
        quote = 0;
      }
      if (code === 10) {
        line++;
      }
      append(ch);
      i++;
      continue;
    }
    if (code === 47 && css.charCodeAt(i + 1) === 42) {
      const end = css.indexOf('*/', i + 2);
      if (end < 0) {
        fail(line, 'unterminated comment');
        break;
      }
      for (let k = i; k < end + 2; k++) {
        if (css.charCodeAt(k) === 10) {
          line++;
        }
      }
      append(' ');
      i = end + 2;
      continue;
    }
    if (code === 10) {
      line++;
    }
    if (code === 92) {
      fail(line, 'backslash escape');
    }
    if (code === 34 || code === 39) {
      quote = code;
      append(ch);
    } else if (code === 40) {
      parens++;
      append(ch);
    } else if (code === 41) {
      parens = Math.max(0, parens - 1);
      append(ch);
    } else if (code === 123 && parens === 0) {
      if (stack.length >= 2) {
        fail(line, 'block nesting deeper than two levels');
      }
      const enclosing = stack.at(-1);
      stack.push({
        prelude: collapse(buffer),
        line: bufferLine,
        declarations: [],
        parent: enclosing === undefined ? undefined : enclosing.prelude,
      });
      buffer = '';
    } else if (code === 59 && parens === 0) {
      if (stack.length === 0) {
        const text = collapse(buffer);
        if (text.length > 0) {
          statements.push({ text, line: bufferLine });
        }
        buffer = '';
      } else {
        flushDeclaration();
      }
    } else if (code === 125 && parens === 0) {
      const closing = stack.pop();
      if (closing === undefined) {
        fail(line, 'unbalanced closing brace');
        buffer = '';
      } else {
        const hadBuffer = collapse(buffer).length > 0;
        if (hadBuffer) {
          stack.push(closing);
          flushDeclaration();
          stack.pop();
        }
        rules.push(closing);
      }
    } else {
      append(ch);
    }
    i++;
  }
  if (quote !== 0) {
    fail(line, 'unterminated string');
  }
  if (stack.length > 0) {
    fail(line, 'unterminated block');
  }
  if (collapse(buffer).length > 0 && stack.length === 0) {
    statements.push({ text: collapse(buffer), line: bufferLine });
  }
  return { rules, statements, violations };
}

/** CSS-0 only: shape problems of a stylesheet (escapes, unterminated constructs, deep nesting). Used for tokens.css too. */
export function checkCssShape(css: string): readonly CssViolation[] {
  if (typeof css !== 'string') {
    throw new SzUiInvariantError('bad-argument');
  }
  return parse(css).violations;
}

/** Replaces the inside of url(...) and of strings with spaces, and the name part of var(...). */
function maskValue(value: string): string {
  let out = '';
  let i = 0;
  while (i < value.length) {
    const code = value.charCodeAt(i);
    if (code === 34 || code === 39) {
      const end = value.indexOf(value.charAt(i), i + 1);
      const stop = end < 0 ? value.length : end + 1;
      out += ' '.repeat(stop - i);
      i = stop;
      continue;
    }
    if (startsWithAt(value, 'url(', i)) {
      let depth = 1;
      let j = i + 4;
      while (j < value.length && depth > 0) {
        const c = value.charCodeAt(j);
        depth += c === 40 ? 1 : c === 41 ? -1 : 0;
        j++;
      }
      out += 'url(' + ' '.repeat(Math.max(0, j - i - 5)) + ')';
      i = j;
      continue;
    }
    if (startsWithAt(value, 'var(', i)) {
      let j = i + 4;
      while (j < value.length && value.charAt(j) !== ',' && value.charAt(j) !== ')') {
        j++;
      }
      out += 'var(' + ' '.repeat(j - i - 4);
      i = j;
      continue;
    }
    out += value.charAt(i);
    i++;
  }
  return out;
}

function startsWithAt(text: string, needle: string, at: number): boolean {
  return text.slice(at, at + needle.length).toLowerCase() === needle;
}

/** Runs of letters and hyphens with the character that follows each one. */
function wordsOf(masked: string): { word: string; next: string }[] {
  const words: { word: string; next: string }[] = [];
  let i = 0;
  while (i < masked.length) {
    const code = masked.charCodeAt(i);
    if (isLetter(code) || (code === 45 && isLetter(masked.charCodeAt(i + 1)))) {
      let j = i;
      while (j < masked.length && (isLetter(masked.charCodeAt(j)) || masked.charCodeAt(j) === 45)) {
        j++;
      }
      words.push({ word: masked.slice(i, j), next: masked.charAt(j) });
      i = j;
    } else {
      i++;
    }
  }
  return words;
}

function varNames(value: string): string[] {
  const names: string[] = [];
  let from = 0;
  for (;;) {
    const at = value.indexOf('var(', from);
    if (at < 0) {
      return names;
    }
    let j = at + 4;
    while (j < value.length && value.charAt(j) !== ',' && value.charAt(j) !== ')') {
      j++;
    }
    names.push(collapse(value.slice(at + 4, j)));
    from = j;
  }
}

/** `var(--sz-x)` alone gives `x`; anything else gives undefined. */
function soleToken(value: string): string | undefined {
  const names = varNames(value);
  const only = names.length === 1 ? names[0] : undefined;
  if (only === undefined || !only.startsWith(TOKEN_PREFIX) || value !== `var(${only})`) {
    return undefined;
  }
  return only.slice(TOKEN_PREFIX.length);
}

function selectorsOf(prelude: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= prelude.length; i++) {
    const ch = prelude.charAt(i);
    if (i === prelude.length || (ch === ',' && depth === 0)) {
      out.push(collapse(prelude.slice(start, i)));
      start = i + 1;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1);
    }
  }
  return out;
}

function splitTopLevelCommas(value: string): string[] {
  return selectorsOf(value);
}

function hasPxLiteral(value: string): boolean {
  const masked = maskValue(value);
  for (let i = 1; i < masked.length; i++) {
    if (masked.charCodeAt(i) === 112 && masked.charCodeAt(i + 1) === 120 && isDigit(masked.charCodeAt(i - 1))) {
      return true;
    }
  }
  return false;
}

function isZeroLength(value: string): boolean {
  return value === '0' || value === '0px';
}

/** CSS-1: colour literals, the named and system colours, colour functions. */
function colourFindings(rule: CssRule, declaration: Declaration, out: CssViolation[]): void {
  const masked = maskValue(declaration.value);
  const inForcedColours = rule.parent === FORCED_COLOURS_MEDIA;
  if (masked.indexOf('#') >= 0) {
    out.push({ rule: 'CSS-1', line: declaration.line, detail: 'hex colour literal' });
  }
  const named = new Set(CSS_NAMED_COLOURS);
  const system = new Set([...CSS_SYSTEM_COLOURS, ...CSS_DEPRECATED_SYSTEM_COLOURS].map((n) => n.toLowerCase()));
  const functions = new Set(COLOUR_FUNCTIONS);
  for (const { word, next } of wordsOf(masked)) {
    const lower = word.toLowerCase();
    if (next === '(' && functions.has(lower)) {
      out.push({ rule: 'CSS-1', line: declaration.line, detail: 'colour function' });
    } else if (COLOUR_KEYWORDS_ALLOWED.indexOf(lower) < 0 && named.has(lower)) {
      out.push({ rule: 'CSS-1', line: declaration.line, detail: 'named colour' });
    } else if (system.has(lower) && !inForcedColours) {
      out.push({ rule: 'CSS-1', line: declaration.line, detail: 'system colour outside forced-colors' });
    }
    if (next === '(' && lower === 'color-mix') {
      out.push({ rule: 'CSS-16', line: declaration.line, detail: 'color-mix is not allowed' });
    }
  }
}

function networkFindings(declaration: Declaration, out: CssViolation[]): void {
  const lower = declaration.value.toLowerCase();
  let from = 0;
  for (;;) {
    const at = lower.indexOf('url(', from);
    if (at < 0) {
      break;
    }
    let j = at + 4;
    while (lower.charAt(j) === ' ' || lower.charAt(j) === '"' || lower.charAt(j) === "'") {
      j++;
    }
    if (!lower.startsWith('data:image/', j)) {
      out.push({ rule: 'CSS-9', line: declaration.line, detail: 'url() other than data:image' });
    }
    from = at + 4;
  }
  for (const { word, next } of wordsOf(maskValue(declaration.value))) {
    if (next === '(' && NETWORK_FUNCTIONS.indexOf(word.toLowerCase()) >= 0) {
      out.push({ rule: 'CSS-9', line: declaration.line, detail: 'network-capable image function' });
    }
  }
}

function transitionFindings(declaration: Declaration, out: CssViolation[]): void {
  if (MOTION_PROPERTIES.indexOf(declaration.property) >= 0) {
    if (declaration.value !== 'none' && declaration.value.indexOf('var(--sz-t') < 0) {
      out.push({ rule: 'CSS-7', line: declaration.line, detail: 'timing must come from var(--sz-t)' });
    }
  }
  if (declaration.property === 'scroll-behavior' && declaration.value.toLowerCase().indexOf('smooth') >= 0) {
    out.push({ rule: 'CSS-7', line: declaration.line, detail: 'smooth scrolling is not allowed' });
  }
  if (declaration.property === 'transition' || declaration.property === 'transition-property') {
    for (const part of splitTopLevelCommas(declaration.value)) {
      const first = part.split(' ')[0] ?? '';
      if (first !== 'none' && TRANSITION_PROPERTIES.indexOf(first.toLowerCase()) < 0) {
        out.push({ rule: 'CSS-15', line: declaration.line, detail: 'transition property is not allowed' });
      }
    }
  }
}

function declarationValue(rule: CssRule, property: string): string | undefined {
  for (const declaration of rule.declarations) {
    if (declaration.property === property) {
      return declaration.value;
    }
  }
  return undefined;
}

function focusFindings(rule: CssRule, out: CssViolation[]): void {
  const hasFocusVisible = rule.prelude.indexOf(':focus-visible') >= 0;
  if (hasFocusVisible) {
    const outline = declarationValue(rule, 'outline');
    const offset = declarationValue(rule, 'outline-offset');
    const outlineOk =
      outline !== undefined &&
      outline.indexOf('var(--sz-focus-width)') >= 0 &&
      outline.indexOf('solid') >= 0 &&
      outline.indexOf('var(--sz-focus)') >= 0;
    if (!outlineOk || offset !== 'var(--sz-focus-offset)') {
      out.push({ rule: 'CSS-3', line: rule.line, detail: 'focus-visible rule lacks the token outline' });
    }
  }
  for (const declaration of rule.declarations) {
    if (declaration.property === 'outline' && (declaration.value === 'none' || isZeroLength(declaration.value))) {
      if (rule.prelude.indexOf(':focus:not(:focus-visible)') < 0) {
        out.push({ rule: 'CSS-4', line: declaration.line, detail: 'outline removed' });
      }
    }
    if (varNames(declaration.value).indexOf('--sz-focus') >= 0) {
      if (FOCUS_ONLY_PROPERTIES.indexOf(declaration.property) < 0 || !hasFocusVisible) {
        out.push({ rule: 'CSS-5', line: declaration.line, detail: 'focus colour is reserved' });
      }
    }
  }
}

function layoutFindings(rule: CssRule, declaration: Declaration, out: CssViolation[]): void {
  const { property, value } = declaration;
  if (property === 'order' || (property === 'flex-direction' && value.endsWith('-reverse'))) {
    out.push({ rule: 'CSS-10', line: declaration.line, detail: 'visual order differs from DOM order' });
  }
  if (property === 'grid-auto-flow' && value.indexOf('dense') >= 0) {
    out.push({ rule: 'CSS-10', line: declaration.line, detail: 'visual order differs from DOM order' });
  }
  if (property === 'font-size' && value !== 'inherit' && value.indexOf('var(--sz-fs-') !== 0) {
    out.push({ rule: 'CSS-11', line: declaration.line, detail: 'font-size must be an fs token' });
  }
  if (property === 'font' && hasPxLiteral(value)) {
    out.push({ rule: 'CSS-11', line: declaration.line, detail: 'font shorthand with a literal size' });
  }
  if ((property === 'height' || property === 'max-height') && hasPxLiteral(value)) {
    const exempt = selectorsOf(rule.prelude).every((s) => s === FIXED_SIZE_EXEMPT_SELECTOR);
    if (!exempt) {
      out.push({ rule: 'CSS-12', line: declaration.line, detail: 'fixed pixel height' });
    }
  }
  if (FILTER_PROPERTIES.indexOf(property) >= 0) {
    out.push({ rule: 'CSS-14', line: declaration.line, detail: 'filter or blend property over the canvas' });
  }
}

function pairFindings(rule: CssRule, pairIds: ReadonlySet<string>, out: CssViolation[]): void {
  const colour = soleToken(declarationValue(rule, 'color') ?? '');
  const background = soleToken(declarationValue(rule, 'background') ?? declarationValue(rule, 'background-color') ?? '');
  if (colour !== undefined && background !== undefined && !pairIds.has(`${colour}-on-${background}`)) {
    out.push({ rule: 'CSS-13', line: rule.line, detail: 'colour pair is not in the contrast matrix' });
  }
}

function interactiveFindings(rules: readonly CssRule[], out: CssViolation[]): void {
  for (const entry of INTERACTIVE_SELECTORS) {
    let height = false;
    let width = !entry.square;
    for (const rule of rules) {
      if (rule.parent === undefined && selectorsOf(rule.prelude).indexOf(entry.selector) >= 0) {
        height = height || declarationValue(rule, 'min-height') === 'var(--sz-target)';
        width = width || declarationValue(rule, 'min-width') === 'var(--sz-target)';
      }
    }
    if (!height || !width) {
      out.push({ rule: 'CSS-6', line: 0, detail: `interactive selector lacks the target size: ${entry.selector}` });
    }
  }
}

// CSS-17 selector complexity (performance-design-sz-ui 4.1, Should). Walks each selector once.
// A compound ends at a space or one of > + ~ at depth 0. Attribute brackets and quoted text are
// opaque. Inside a functional pseudo-class a combinator (a > + ~ or a space between two
// selectors) is a finding; the an+b argument of :nth-* is exempt because its + and spaces are
// arithmetic, not combinators.
const MAX_COMPOUNDS = 2;
const NTH_PREFIX = 'nth-';

interface SelectorShape {
  readonly compounds: number;
  readonly bareStar: boolean;
  readonly argumentCombinator: boolean;
}

function isCombinatorChar(ch: string): boolean {
  return ch === '>' || ch === '+' || ch === '~';
}

function splitSelectorList(prelude: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < prelude.length; i++) {
    const ch = prelude.charAt(i);
    if (quote !== '') {
      quote = ch === quote ? '' : quote;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '(' || ch === '[') {
      depth++;
    } else if (ch === ')' || ch === ']') {
      depth = Math.max(0, depth - 1);
    } else if (ch === ',' && depth === 0) {
      out.push(prelude.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(prelude.slice(start).trim());
  return out;
}

function functionNameBefore(text: string, at: number): string {
  let from = at;
  while (from > 0 && (isLetter(text.charCodeAt(from - 1)) || text.charAt(from - 1) === '-')) {
    from--;
  }
  return text.slice(from, at).toLowerCase();
}

/** True when whitespace at `at` separates two selectors inside a functional argument. */
function spaceIsCombinator(text: string, at: number): boolean {
  let before = at - 1;
  while (before >= 0 && isWhitespace(text.charCodeAt(before))) {
    before--;
  }
  let after = at + 1;
  while (after < text.length && isWhitespace(text.charCodeAt(after))) {
    after++;
  }
  if (before < 0 || after >= text.length) {
    return false;
  }
  const prev = text.charAt(before);
  const next = text.charAt(after);
  return prev !== ',' && prev !== '(' && next !== ',' && next !== ')' && !isCombinatorChar(next);
}

function shapeOfSelector(selector: string): SelectorShape {
  let compounds = 0;
  let bareStar = false;
  let argumentCombinator = false;
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote = '';
  let inCompound = false;
  let compoundStart = 0;
  let skipDepth = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector.charAt(i);
    if (quote !== '') {
      quote = ch === quote ? '' : quote;
      continue;
    }
    if (parenDepth === 0 && bracketDepth === 0) {
      if (isWhitespace(ch.charCodeAt(0)) || isCombinatorChar(ch)) {
        bareStar = bareStar || (inCompound && selector.slice(compoundStart, i) === '*');
        inCompound = false;
        continue;
      }
      if (!inCompound) {
        inCompound = true;
        compoundStart = i;
        compounds++;
      }
    } else if (bracketDepth === 0 && skipDepth === 0) {
      if (isCombinatorChar(ch) || (isWhitespace(ch.charCodeAt(0)) && spaceIsCombinator(selector, i))) {
        argumentCombinator = true;
      }
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '[') {
      bracketDepth++;
    } else if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
    } else if (bracketDepth === 0 && ch === '(') {
      parenDepth++;
      if (skipDepth === 0 && functionNameBefore(selector, i).startsWith(NTH_PREFIX)) {
        skipDepth = parenDepth;
      }
    } else if (bracketDepth === 0 && ch === ')') {
      if (skipDepth === parenDepth) {
        skipDepth = 0;
      }
      parenDepth = Math.max(0, parenDepth - 1);
    }
  }
  bareStar = bareStar || (inCompound && selector.slice(compoundStart) === '*');
  return { compounds, bareStar, argumentCombinator };
}

/** Pushes the CSS-17 findings of one rule. Returns how many selectors were evaluated. */
function selectorFindings(rule: CssRule, out: CssViolation[]): number {
  const list = splitSelectorList(rule.prelude);
  for (const selector of list) {
    const shape = shapeOfSelector(selector);
    if (shape.compounds > MAX_COMPOUNDS) {
      out.push({ rule: 'CSS-17', line: rule.line, detail: 'selector has more than two compound selectors' });
    }
    if (shape.bareStar) {
      out.push({ rule: 'CSS-17', line: rule.line, detail: 'universal selector' });
    }
    if (shape.argumentCombinator) {
      out.push({ rule: 'CSS-17', line: rule.line, detail: 'combinator inside a functional pseudo-class' });
    }
  }
  return list.length;
}

function importantFindings(declaration: Declaration, out: CssViolation[]): void {
  if (declaration.value.toLowerCase().indexOf('!important') >= 0) {
    out.push({ rule: 'CSS-17', line: declaration.line, detail: 'important is not allowed' });
  }
}

/** How many selectors CSS-17 evaluates in a stylesheet (at-rule preludes are not counted). */
export function countEvaluatedSelectors(css: string): number {
  if (typeof css !== 'string') {
    throw new SzUiInvariantError('bad-argument');
  }
  let count = 0;
  for (const rule of parse(css).rules) {
    if (!rule.prelude.startsWith('@')) {
      count += splitSelectorList(rule.prelude).length;
    }
  }
  return count;
}

/**
 * Checks components.css. `tokenNames` are the names without the "--sz-" prefix (from the parsed
 * tokens.css); `pairIds` are the ids of the contrast matrix. Never throws for a string input.
 */
export function checkComponentCss(
  css: string,
  tokenNames: readonly string[],
  pairIds: readonly string[],
): readonly CssViolation[] {
  if (typeof css !== 'string') {
    throw new SzUiInvariantError('bad-argument');
  }
  const parsed = parse(css);
  const out: CssViolation[] = [...parsed.violations];
  const tokens = new Set(tokenNames);
  const pairs = new Set(pairIds);
  for (const statement of parsed.statements) {
    if (statement.text.startsWith('@')) {
      out.push({ rule: 'CSS-9', line: statement.line, detail: 'at-rule statement other than @media' });
    }
  }
  for (const rule of parsed.rules) {
    if (rule.prelude.startsWith('@media')) {
      if (ALLOWED_MEDIA.indexOf(collapse(rule.prelude.slice('@media'.length))) < 0) {
        out.push({ rule: 'CSS-8', line: rule.line, detail: 'media query is not allowed' });
      }
      continue;
    }
    if (rule.prelude.startsWith('@')) {
      const keyframes = rule.prelude.indexOf('keyframes') >= 0;
      out.push({ rule: keyframes ? 'CSS-7' : 'CSS-9', line: rule.line, detail: keyframes ? 'keyframes are not allowed' : 'at-rule other than @media' });
      continue;
    }
    selectorFindings(rule, out);
    focusFindings(rule, out);
    pairFindings(rule, pairs, out);
    for (const declaration of rule.declarations) {
      for (const name of varNames(declaration.value)) {
        if (!name.startsWith(TOKEN_PREFIX) || !tokens.has(name.slice(TOKEN_PREFIX.length))) {
          out.push({ rule: 'CSS-2', line: declaration.line, detail: 'var() of a name that is not a token' });
        }
      }
      colourFindings(rule, declaration, out);
      networkFindings(declaration, out);
      transitionFindings(declaration, out);
      layoutFindings(rule, declaration, out);
      importantFindings(declaration, out);
    }
  }
  interactiveFindings(parsed.rules, out);
  return out;
}
