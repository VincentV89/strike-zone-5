import { describe, expect, it } from 'vitest';
import componentsCss from './components.css?raw';
import tokensCss from './tokens.css?raw';
import { REQUIRED_PAIRS } from './contrast';
import {
  ALLOWED_MEDIA,
  CSS_DEPRECATED_SYSTEM_COLOURS,
  CSS_NAMED_COLOURS,
  CSS_SYSTEM_COLOURS,
  INTERACTIVE_SELECTORS,
  TRANSITION_PROPERTIES,
  checkComponentCss,
  checkCssShape,
  countEvaluatedSelectors,
} from './css-rules';
import { SzUiInvariantError } from './errors';
import { getTokens } from './tokens';

// Raw size ceilings (PF-SZ-01, PF-SZ-02; amendment AM-SDD-SZ-2). Reset at first code generation to
// the measured size plus 25 percent: tokens.css measured 2,440 characters, components.css 9,647.
// Raise one only with a visible edit and a note in the code summary, and never above the
// requirement bounds below (T-SZD-02).
const TOKENS_CEILING = 3050;
const COMPONENTS_CEILING = 12059;
const TOKENS_BOUND = 3072;
const COMPONENTS_BOUND = 12288;
const GZIP_CEILING = 4096;

/** Gzip size under the platform CompressionStream (no file name in the header, no Node import). */
async function gzipSize(text: string): Promise<number> {
  const source = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return (await new Response(source).arrayBuffer()).byteLength;
}

const TOKEN_NAMES = [...getTokens().table.base.keys()];
const PAIR_IDS = REQUIRED_PAIRS.map((pair) => pair.id);

// A baseline that passes every rule, so a fixture changes one thing at a time.
const BASELINE = INTERACTIVE_SELECTORS.map(
  (entry) =>
    `${entry.selector} { min-height: var(--sz-target); ${entry.square ? 'min-width: var(--sz-target); ' : ''}}`,
).join('\n');

function rulesOf(extra: string): string[] {
  return checkComponentCss(`${BASELINE}\n${extra}`, TOKEN_NAMES, PAIR_IDS).map((v) => v.rule);
}

// Fixtures are joined from fragments so that no scanned file holds a forbidden construct as one literal.
const HASH = '#';
const BS = String.fromCharCode(92);

describe('the real stylesheets (TC-SZ-04)', () => {
  // The size checks run first: they read two committed files of known size, so this is ordering
  // hygiene for a clear failure message, not a hang risk.
  it('T-SZD-01 stays under the raw size ceilings, and a failure names file, length and ceiling', () => {
    expect(
      tokensCss.length,
      `tokens.css has ${tokensCss.length} characters, ceiling ${TOKENS_CEILING}`,
    ).toBeLessThanOrEqual(TOKENS_CEILING);
    expect(
      componentsCss.length,
      `components.css has ${componentsCss.length} characters, ceiling ${COMPONENTS_CEILING}`,
    ).toBeLessThanOrEqual(COMPONENTS_CEILING);
  });

  it('T-SZD-02 never lets a ceiling constant exceed the requirement bound', () => {
    expect(TOKENS_CEILING).toBeLessThanOrEqual(TOKENS_BOUND);
    expect(COMPONENTS_CEILING).toBeLessThanOrEqual(COMPONENTS_BOUND);
    expect(TOKENS_BOUND).toBe(3072);
    expect(COMPONENTS_BOUND).toBe(12288);
  });

  it('T-SZD-06 keeps both sheets, concatenated, at most 4,096 bytes under gzip', async () => {
    const size = await gzipSize(`${tokensCss}${componentsCss}`);
    // A size above 1,000 proves the read was not empty (no vacuous pass).
    expect(size, `gzip size ${size}`).toBeGreaterThan(1000);
    expect(size, `gzip size ${size}, ceiling ${GZIP_CEILING}`).toBeLessThanOrEqual(GZIP_CEILING);
  });

  it('components.css has zero violations', () => {
    expect(checkComponentCss(componentsCss, TOKEN_NAMES, PAIR_IDS)).toEqual([]);
  });

  it('tokens.css has no CSS-0 shape violation', () => {
    expect(checkCssShape(tokensCss)).toEqual([]);
  });

  it('evaluated something: the stylesheet has rules and uses the tokens', () => {
    expect(componentsCss.split('{').length).toBeGreaterThan(30);
    expect(componentsCss).toContain('var(--sz-target)');
  });

  it('keeps every media query inside the allowed list', () => {
    const queries: string[] = [];
    for (const line of componentsCss.split('\n')) {
      if (line.startsWith('@media')) {
        queries.push(line.slice('@media'.length, line.indexOf('{')).trim());
      }
    }
    expect(queries.length).toBeGreaterThan(0);
    for (const query of queries) {
      expect(ALLOWED_MEDIA).toContain(query);
    }
  });
});

describe('colour lists (CSS-1)', () => {
  it('holds the recorded counts', () => {
    expect(CSS_NAMED_COLOURS).toHaveLength(148);
    expect(new Set(CSS_NAMED_COLOURS).size).toBe(148);
    expect(CSS_SYSTEM_COLOURS).toHaveLength(19);
    expect(CSS_DEPRECATED_SYSTEM_COLOURS).toHaveLength(23);
    expect(CSS_NAMED_COLOURS).not.toContain('transparent');
  });
});

describe('each rule fires on a bad fixture and passes its look-alike', () => {
  it('CSS-0 escapes, unterminated constructs and deep nesting', () => {
    expect(rulesOf(`.a { content: "x${BS}y"; }`)).toContain('CSS-0');
    expect(rulesOf('.a { content: "open; }')).toContain('CSS-0');
    expect(rulesOf('.a { margin: 0;')).toContain('CSS-0');
    expect(rulesOf('.a { margin: 0; } /* open')).toContain('CSS-0');
    expect(rulesOf('.a { margin: 0; } }')).toContain('CSS-0');
    expect(rulesOf('@media (min-width: 768px) { @media (min-width: 768px) { .a { margin: 0; } } }')).toContain('CSS-0');
    expect(rulesOf('@media (min-width: 768px) { .a { margin: 0; } }')).not.toContain('CSS-0');
  });

  it('CSS-1 colour literals', () => {
    expect(rulesOf(`.a { margin: 0; border-color: ${HASH}fff; }`)).toContain('CSS-1');
    expect(rulesOf(`.a { border-color: ${HASH}ff00aa88; }`)).toContain('CSS-1');
    for (const fn of ['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color', 'light-dark']) {
      expect(rulesOf(`.a { border-color: ${fn}(1 2 3); }`), fn).toContain('CSS-1');
    }
    expect(rulesOf('.a { border-color: red; }')).toContain('CSS-1');
    expect(rulesOf('.a { border-color: RebeccaPurple; }')).toContain('CSS-1');
    expect(rulesOf('.a { background: transparent; border-color: currentColor; color: inherit; }')).not.toContain('CSS-1');
    expect(rulesOf('.a { border-color: var(--sz-line); }')).not.toContain('CSS-1');
  });

  it('CSS-1 system colours are allowed only inside forced-colors', () => {
    expect(rulesOf('.a { border-color: ButtonText; }')).toContain('CSS-1');
    expect(rulesOf('.a { border-color: Window; }')).toContain('CSS-1');
    expect(rulesOf('@media (forced-colors: active) { .a { border-color: ButtonText; } }')).not.toContain('CSS-1');
  });

  it('CSS-1 does not read inside var(), strings or data urls', () => {
    expect(rulesOf('.a { margin: var(--sz-s1, 0); }')).not.toContain('CSS-1');
    expect(rulesOf('.a { content: "red blue"; }')).not.toContain('CSS-1');
    expect(rulesOf(`.a { background-image: url(data:image/svg+xml,${HASH}fff); }`)).not.toContain('CSS-1');
  });

  it('CSS-2 var() of an unknown name', () => {
    expect(rulesOf('.a { margin: var(--sz-no-such); }')).toContain('CSS-2');
    expect(rulesOf('.a { margin: var(--other); }')).toContain('CSS-2');
    expect(rulesOf('.a { margin: var(--sz-s1); }')).not.toContain('CSS-2');
  });

  it('CSS-3 focus-visible must set the token outline', () => {
    expect(rulesOf('.a:focus-visible { outline: 2px solid var(--sz-focus); }')).toContain('CSS-3');
    expect(
      rulesOf('.a:focus-visible { outline: var(--sz-focus-width) solid var(--sz-focus); }'),
    ).toContain('CSS-3');
    expect(
      rulesOf(
        '.a:focus-visible { outline: var(--sz-focus-width) solid var(--sz-focus); outline-offset: var(--sz-focus-offset); }',
      ),
    ).not.toContain('CSS-3');
  });

  it('CSS-4 outline removal', () => {
    expect(rulesOf('.a { outline: none; }')).toContain('CSS-4');
    expect(rulesOf('.a { outline: 0; }')).toContain('CSS-4');
    expect(rulesOf('.a:focus:not(:focus-visible) { outline: none; }')).not.toContain('CSS-4');
  });

  it('CSS-5 the focus colour is reserved', () => {
    expect(rulesOf('.a { color: var(--sz-focus); }')).toContain('CSS-5');
    expect(rulesOf('.a { outline: 1px solid var(--sz-focus); }')).toContain('CSS-5');
    expect(rulesOf('.a { margin: var(--sz-focus-width); }')).not.toContain('CSS-5');
  });

  it('CSS-6 interactive selectors need the target size', () => {
    const missing = checkComponentCss('.sz-button { margin: 0; }', TOKEN_NAMES, PAIR_IDS).filter((v) => v.rule === 'CSS-6');
    expect(missing.length).toBe(INTERACTIVE_SELECTORS.length);
    const noWidth = BASELINE.replace('min-width: var(--sz-target); ', '');
    expect(checkComponentCss(noWidth, TOKEN_NAMES, PAIR_IDS).map((v) => v.rule)).toContain('CSS-6');
    expect(checkComponentCss(BASELINE, TOKEN_NAMES, PAIR_IDS)).toEqual([]);
  });

  it('CSS-7 timing from tokens only, no smooth scroll, no keyframes', () => {
    expect(rulesOf('.a { transition: color 200ms ease; }')).toContain('CSS-7');
    expect(rulesOf('.a { animation: spin 1s; }')).toContain('CSS-7');
    expect(rulesOf('.a { scroll-behavior: smooth; }')).toContain('CSS-7');
    expect(rulesOf('@keyframes spin { }')).toContain('CSS-7');
    expect(rulesOf('.a { transition: color var(--sz-t) var(--sz-ease); }')).not.toContain('CSS-7');
    expect(rulesOf('.a { transition: none; }')).not.toContain('CSS-7');
  });

  it('CSS-8 media queries', () => {
    expect(rulesOf('@media (max-width: 500px) { .a { margin: 0; } }')).toContain('CSS-8');
    expect(rulesOf('@media (min-width: 768px) and (max-width: 900px) { .a { margin: 0; } }')).toContain('CSS-8');
    for (const query of ALLOWED_MEDIA) {
      expect(rulesOf(`@media ${query} { .a { margin: 0; } }`), query).not.toContain('CSS-8');
    }
  });

  it('CSS-9 at-rules, urls and network-capable functions', () => {
    expect(rulesOf('@import "x.css";')).toContain('CSS-9');
    expect(rulesOf('@font-face { font-family: x; }')).toContain('CSS-9');
    expect(rulesOf('@supports (display: grid) { .a { margin: 0; } }')).toContain('CSS-9');
    expect(rulesOf('.a { background-image: url(x.png); }')).toContain('CSS-9');
    expect(rulesOf('.a { background-image: url("x.png"); }')).toContain('CSS-9');
    for (const fn of ['image-set', '-webkit-image-set', 'src', 'cross-fade', 'element', 'paint']) {
      expect(rulesOf(`.a { background-image: ${fn}(x); }`), fn).toContain('CSS-9');
    }
    expect(rulesOf('.a { background-image: url(data:image/svg+xml;base64,AAAA); }')).not.toContain('CSS-9');
    expect(rulesOf('.a { background-image: url("data:image/png;base64,AAAA"); }')).not.toContain('CSS-9');
    expect(rulesOf('.a { margin: 0; } /* image-set(x) */')).not.toContain('CSS-9');
    expect(rulesOf('.a { background-image: url(data:text/html,x); }')).toContain('CSS-9');
  });

  it('CSS-10 visual order must equal DOM order', () => {
    expect(rulesOf('.a { order: 2; }')).toContain('CSS-10');
    expect(rulesOf('.a { flex-direction: row-reverse; }')).toContain('CSS-10');
    expect(rulesOf('.a { flex-direction: column-reverse; }')).toContain('CSS-10');
    expect(rulesOf('.a { grid-auto-flow: row dense; }')).toContain('CSS-10');
    expect(rulesOf('.a { flex-direction: column; grid-auto-flow: row; }')).not.toContain('CSS-10');
  });

  it('CSS-11 font size from tokens', () => {
    expect(rulesOf('.a { font-size: 16px; }')).toContain('CSS-11');
    expect(rulesOf('.a { font-size: 1.2rem; }')).toContain('CSS-11');
    expect(rulesOf('.a { font: 12px sans-serif; }')).toContain('CSS-11');
    expect(rulesOf('.a { font-size: var(--sz-fs-body); }')).not.toContain('CSS-11');
    expect(rulesOf('.a { font-size: inherit; }')).not.toContain('CSS-11');
  });

  it('CSS-12 fixed pixel heights, with one exemption', () => {
    expect(rulesOf('.a { height: 40px; }')).toContain('CSS-12');
    expect(rulesOf('.a { max-height: 300px; }')).toContain('CSS-12');
    expect(rulesOf('.sz-visually-hidden { height: 1px; }')).not.toContain('CSS-12');
    expect(rulesOf('.sz-visually-hidden, .a { height: 1px; }')).toContain('CSS-12');
    expect(rulesOf('.a { min-height: 40px; height: auto; height: 0; max-height: calc(100vh - var(--sz-s4)); }')).not.toContain('CSS-12');
  });

  it('CSS-13 a colour and background pair must be in the matrix', () => {
    expect(rulesOf('.a { color: var(--sz-text-muted); background: var(--sz-accent); }')).toContain('CSS-13');
    expect(rulesOf('.a { color: var(--sz-text); background-color: var(--sz-hud-plate); }')).not.toContain('CSS-13');
    expect(rulesOf('.a { color: var(--sz-text); background: var(--sz-panel); }')).not.toContain('CSS-13');
    expect(rulesOf('.a { color: var(--sz-text); background: transparent; }')).not.toContain('CSS-13');
  });

  it('CSS-14 no filter, blend or will-change over the canvas', () => {
    for (const property of ['backdrop-filter', '-webkit-backdrop-filter', 'filter', 'mix-blend-mode', 'will-change']) {
      expect(rulesOf(`.a { ${property}: x; }`), property).toContain('CSS-14');
    }
    expect(rulesOf('.a::backdrop { background: var(--sz-scrim); }')).not.toContain('CSS-14');
  });

  it('CSS-15 transitions only on compositor-friendly properties', () => {
    expect(rulesOf('.a { transition: all var(--sz-t) var(--sz-ease); }')).toContain('CSS-15');
    expect(rulesOf('.a { transition: width var(--sz-t); }')).toContain('CSS-15');
    expect(rulesOf('.a { transition: color var(--sz-t), margin var(--sz-t); }')).toContain('CSS-15');
    for (const property of TRANSITION_PROPERTIES) {
      expect(rulesOf(`.a { transition: ${property} var(--sz-t); }`), property).not.toContain('CSS-15');
    }
  });

  it('CSS-16 no color-mix', () => {
    expect(rulesOf('.a { border-color: color-mix(in srgb, red, blue); }')).toContain('CSS-16');
    expect(rulesOf('.a { border-color: var(--sz-line); }')).not.toContain('CSS-16');
  });
});

describe('CSS-17 selector complexity (T-SZD-03, T-SZD-04)', () => {
  const HAS = (extra: string): boolean => rulesOf(extra).includes('CSS-17');
  const MEDIA = '@media (min-width: 768px)';

  // Each case is one fixture; `flagged` says whether CSS-17 must fire. Look-alikes that must pass
  // sit next to the fixture they resemble.
  const CASES: readonly { readonly css: string; readonly flagged: boolean }[] = [
    { css: '.a .b .c { color: var(--sz-text); }', flagged: true },
    { css: '.a .b { color: var(--sz-text); }', flagged: false },
    { css: '.a > .b ~ .c { color: var(--sz-text); }', flagged: true },
    { css: '.a > .b { color: var(--sz-text); }', flagged: false },
    { css: '[data-x="a b"] .c { color: var(--sz-text); }', flagged: false },
    { css: '* { color: var(--sz-text); }', flagged: true },
    { css: '.a > * { color: var(--sz-text); }', flagged: true },
    { css: '.a { color: var(--sz-text) !important; }', flagged: true },
    { css: `${MEDIA} { .a .b .c { color: var(--sz-text); } }`, flagged: true },
    { css: '.a, .b .c .d { color: var(--sz-text); }', flagged: true },
    { css: ':where(a, button, input, select, textarea, [tabindex]):focus-visible { color: var(--sz-text); }', flagged: false },
    { css: '.a:not(.b .c) .d { color: var(--sz-text); }', flagged: true },
    { css: '.a:not(.b > .c) { color: var(--sz-text); }', flagged: true },
    { css: '.a:not(.b), .a:is(.b, .c) .d { color: var(--sz-text); }', flagged: false },
    { css: `${MEDIA} and (prefers-reduced-motion: reduce) { .a { color: var(--sz-text); } }`, flagged: false },
    { css: '[data-x="a>b"] { color: var(--sz-text); }', flagged: false },
  ];

  it('T-SZD-03 flags the 16 fixtures that must fail and passes their look-alikes', () => {
    expect(CASES).toHaveLength(16);
    expect(CASES.filter((c) => c.flagged)).toHaveLength(9);
    for (const entry of CASES) {
      expect(HAS(entry.css), entry.css).toBe(entry.flagged);
    }
  });

  it('T-SZD-03 evaluates the real stylesheet: at least 60 selectors, no finding', () => {
    expect(countEvaluatedSelectors(componentsCss)).toBeGreaterThanOrEqual(60);
    expect(checkComponentCss(componentsCss, TOKEN_NAMES, PAIR_IDS).filter((v) => v.rule === 'CSS-17')).toEqual([]);
    expect(checkComponentCss(tokensCss, TOKEN_NAMES, PAIR_IDS).filter((v) => v.rule === 'CSS-17')).toEqual([]);
  });

  it('T-SZD-03 does not count an at-rule prelude as a selector', () => {
    const css = `${MEDIA} and (prefers-reduced-motion: reduce) { .a { color: red; } }`;
    expect(countEvaluatedSelectors(css)).toBe(1);
  });

  it('T-SZD-04 counts a :where list as one selector (guards the naive comma split)', () => {
    const css = ':where(a, b) { color: red; }';
    expect(css.slice(css.indexOf('(') + 1, css.indexOf(')')).split(',')).toHaveLength(2);
    expect(countEvaluatedSelectors(css)).toBe(1);
    expect(countEvaluatedSelectors('.a, .b { color: red; }')).toBe(2);
  });

  it('exempts the an+b argument of :nth-child but not a combinator in :not', () => {
    expect(HAS('.a:nth-child(2n + 1) { color: var(--sz-text); }')).toBe(false);
    expect(HAS('.a:not(:nth-child(2n + 1)) { color: var(--sz-text); }')).toBe(false);
    expect(HAS('.a:not(.b + .c) { color: var(--sz-text); }')).toBe(true);
  });

  it('never throws for a hostile selector and reports a non-string input', () => {
    for (const hostile of ['(', ')', '[', ']', '"', "'", '((((', '))))', '[[[[', '::::', '>>>>', '    ']) {
      expect(Array.isArray(checkComponentCss(`${hostile} { color: red; }`, TOKEN_NAMES, PAIR_IDS))).toBe(true);
    }
    expect(() => countEvaluatedSelectors(5 as unknown as string)).toThrow(SzUiInvariantError);
  });
});

describe('robustness', () => {
  it('throws SzUiInvariantError for a non-string input and nothing else', () => {
    expect(() => checkComponentCss(5 as unknown as string, TOKEN_NAMES, PAIR_IDS)).toThrow(SzUiInvariantError);
    expect(() => checkCssShape(null as unknown as string)).toThrow(SzUiInvariantError);
  });

  it('finishes quickly on 256 KiB of hostile input (PF-SZ-17 hang guard, not a performance figure)', () => {
    const inputs = [
      '{'.repeat(262144),
      '('.repeat(262144),
      'a{'.repeat(131072),
      `.a { x: ${'red '.repeat(65536)}; }`,
      `.a { x: ${'var(--sz-'.repeat(29127)}; }`,
      '"'.repeat(262144),
      '/*'.repeat(131072),
      `${'url('.repeat(65536)}`,
    ];
    for (const input of inputs) {
      expect(Array.isArray(checkComponentCss(input, TOKEN_NAMES, PAIR_IDS))).toBe(true);
    }
  }, 2000);
});
