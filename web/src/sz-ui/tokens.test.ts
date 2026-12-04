import { describe, expect, it } from 'vitest';
import tokensCss from './tokens.css?raw';
import componentsCss from './components.css?raw';
import { SzUiInvariantError } from './errors';
import {
  checkTokenRules,
  getColour,
  getTokens,
  isValidTokenName,
  parseTokenCss,
} from './tokens';
import type { TokenIssueCode } from './tokens';

const VALID = [
  ':root {',
  '  --sz-bg: #0e1319;',
  '  --sz-hud-plate: rgba(8, 12, 16, 0.82);',
  '  --sz-target: 44px;',
  '  --sz-t: 200ms;',
  '  --sz-t-fast: 120ms;',
  '  --sz-font: system-ui, sans-serif;',
  '}',
  '@media (prefers-reduced-motion: reduce) {',
  '  :root {',
  '    --sz-t: 0ms;',
  '    --sz-t-fast: 0ms;',
  '  }',
  '}',
].join('\n');

function codes(css: string): TokenIssueCode[] {
  return parseTokenCss(css).issues.map((issue) => issue.code);
}

describe('parseTokenCss (TC-SZ-01)', () => {
  it('accepts a valid fixture and classifies the values', () => {
    const parsed = parseTokenCss(VALID);
    expect(parsed.ok).toBe(true);
    expect(parsed.issues).toEqual([]);
    expect(parsed.table.base.get('bg')).toEqual({ kind: 'colour', rgb: [14, 19, 25], alpha: 1, raw: '#0E1319' });
    expect(parsed.table.base.get('hud-plate')).toMatchObject({ kind: 'colour', rgb: [8, 12, 16], alpha: 0.82 });
    expect(parsed.table.base.get('target')).toMatchObject({ kind: 'length', value: 44, unit: 'px' });
    expect(parsed.table.base.get('t')).toMatchObject({ kind: 'length', value: 200, unit: 'ms' });
    expect(parsed.table.base.get('font')).toMatchObject({ kind: 'raw' });
    expect(parsed.table.reducedMotion.size).toBe(2);
  });

  it('rejects a value that is not a string', () => {
    expect(parseTokenCss(7 as unknown as string).issues[0]?.code).toBe('not-a-string');
  });

  it('reports an unterminated comment and an unterminated block', () => {
    expect(codes(':root { --sz-a: 1px; } /* open')).toContain('unterminated-block');
    expect(codes(':root { --sz-a: 1px;')).toContain('unterminated-block');
  });

  it('reports an unexpected rule and a missing :root', () => {
    expect(codes(`${VALID}\n.x { --sz-b: 1px; }`)).toContain('unexpected-rule');
    expect(codes('')).toContain('unexpected-rule');
    expect(codes('@media (min-width: 10px) { :root { --sz-a: 1px; } }')).toContain('unexpected-rule');
    expect(codes(`${VALID}\n:root { --sz-b: 1px; }`)).toContain('unexpected-rule');
  });

  it('reports each declaration issue code', () => {
    const cases: readonly (readonly [string, TokenIssueCode])[] = [
      [':root { --sz-Bad: 1px; }', 'bad-name'],
      [':root { --sz--x: 1px; }', 'bad-name'],
      [':root { --sz-x-: 1px; }', 'bad-name'],
      [':root { --sz-: 1px; }', 'bad-name'],
      [':root { color: red; }', 'foreign-property'],
      [':root { --other-x: 1px; }', 'foreign-property'],
      [':root { --sz-x: ; }', 'empty-value'],
      [':root { --sz-x: 1px; --sz-x: 2px; }', 'duplicate-token'],
      [':root { --sz-x: #12345; }', 'bad-colour'],
      [':root { --sz-x: #12345G; }', 'bad-colour'],
      [':root { --sz-x: rgba(1, 2, 3); }', 'bad-colour'],
      [':root { --sz-x: rgba(1, 2, 300, 1); }', 'bad-colour'],
      [':root { --sz-x: rgba(1, 2, 3, 2); }', 'bad-colour'],
      [':root { --sz-x: hsl(1, 2%, 3%); }', 'bad-colour'],
    ];
    for (const [css, expected] of cases) {
      expect(codes(css), css).toContain(expected);
    }
  });

  it('allows only motion tokens with 0ms in the reduced-motion block, and each must exist in :root', () => {
    const wrongName = VALID.replace('--sz-t-fast: 0ms', '--sz-target: 0ms');
    expect(codes(wrongName)).toContain('bad-reduced-motion-override');
    const wrongValue = VALID.replace('--sz-t: 0ms', '--sz-t: 10ms');
    expect(codes(wrongValue)).toContain('bad-reduced-motion-override');
    const missing = ':root { --sz-a: 1px; }\n@media (prefers-reduced-motion: reduce) { :root { --sz-t: 0ms; } }';
    expect(codes(missing)).toContain('bad-reduced-motion-override');
  });

  it('keeps comments out of the table and counts lines', () => {
    const parsed = parseTokenCss(':root {\n  /* --sz-ghost: 1px; */\n  --sz-a: 1px;\n  --sz-a: 2px;\n}');
    expect(parsed.table.base.has('ghost')).toBe(false);
    expect(parsed.issues).toEqual([{ code: 'duplicate-token', line: 4 }]);
  });

  it('returns promptly for hostile input', () => {
    const hostile = `:root { ${'--sz-a'.repeat(20000)}: 1px; ${'{'.repeat(5000)}`;
    expect(parseTokenCss(hostile).ok).toBe(false);
    expect(parseTokenCss('('.repeat(100000)).ok).toBe(false);
  });
});

describe('the real tokens.css', () => {
  it('parses with zero issues', () => {
    const parsed = getTokens();
    expect(parsed.issues).toEqual([]);
    expect(parsed.ok).toBe(true);
    expect(parsed.table.base.size).toBeGreaterThan(40);
  });

  it('is memoised', () => {
    expect(getTokens()).toBe(getTokens());
  });

  it('has the eleven additions beyond the design-system mapping', () => {
    const added = [
      'disabled-bg', 'error-bg', 'accent-hover', 'accent-active', 'line-hover', 'danger-hover',
      'focus-width', 'focus-offset', 'fs-countdown', 'bp-medium', 'bp-large',
    ];
    for (const name of added) {
      expect(getTokens().table.base.has(name), name).toBe(true);
    }
  });

  it('holds only a :root rule and the reduced-motion block (no @import, @font-face or url)', () => {
    expect(tokensCss.indexOf('@import')).toBe(-1);
    expect(tokensCss.indexOf('@font-face')).toBe(-1);
    expect(tokensCss.indexOf('url(')).toBe(-1);
  });
});

describe('isValidTokenName', () => {
  it('accepts lower-case groups joined by single hyphens', () => {
    expect(isValidTokenName('text-2')).toBe(true);
    expect(isValidTokenName('s1')).toBe(true);
    expect(isValidTokenName('')).toBe(false);
    expect(isValidTokenName('A')).toBe(false);
    expect(isValidTokenName('a_b')).toBe(false);
    expect(isValidTokenName('a'.repeat(65))).toBe(false);
  });
});

describe('getColour', () => {
  it('returns the colour of a colour token', () => {
    expect(getColour(getTokens().table, 'bg')).toEqual({ rgb: [14, 19, 25], alpha: 1 });
  });

  it('throws SzUiInvariantError with no received text for an unknown or non-colour name', () => {
    const hostile = 'attacker-supplied-name';
    let caught: unknown;
    try {
      getColour(getTokens().table, hostile);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(SzUiInvariantError);
    if (caught instanceof SzUiInvariantError) {
      expect(caught.code).toBe('unknown-token');
      expect(caught.message.indexOf('attacker')).toBe(-1);
      expect(caught.subject).toBeUndefined();
    }
    expect(() => getColour(getTokens().table, 'target')).toThrow(SzUiInvariantError);
  });
});

function withToken(name: string, value: string, remove?: string): ReturnType<typeof parseTokenCss> {
  const lines: string[] = [];
  for (const line of tokensCss.split('\n')) {
    if (remove !== undefined && line.indexOf(`--sz-${remove}:`) >= 0) {
      continue;
    }
    if (line.indexOf(`--sz-${name}:`) >= 0) {
      lines.push(`  --sz-${name}: ${value};`);
    } else {
      lines.push(line);
    }
  }
  return parseTokenCss(lines.join('\n'));
}

function rulesOf(parsed: ReturnType<typeof parseTokenCss>): string[] {
  return checkTokenRules(parsed.table).map((finding) => finding.rule);
}

describe('checkTokenRules TR-1 to TR-9 (TC-SZ-03)', () => {
  it('finds nothing on the real table', () => {
    expect(checkTokenRules(getTokens().table)).toEqual([]);
  });

  it('TR-1 target size', () => {
    expect(rulesOf(withToken('target', '40px'))).toContain('TR-1');
    expect(rulesOf(withToken('target', '3rem'))).toContain('TR-1');
    expect(rulesOf(withToken('target', '', 'target'))).toContain('TR-1');
  });

  it('TR-2 focus ring', () => {
    expect(rulesOf(withToken('focus-width', '2px'))).toContain('TR-2');
    expect(rulesOf(withToken('focus-offset', '1px'))).toContain('TR-2');
  });

  it('TR-3 label size', () => {
    expect(rulesOf(withToken('fs-label', '0.8rem'))).toContain('TR-3');
    expect(rulesOf(withToken('fs-label', '14px'))).not.toContain('TR-3');
  });

  it('TR-4 motion durations', () => {
    expect(rulesOf(withToken('t', '300ms'))).toContain('TR-4');
    expect(rulesOf(withToken('t-fast', '100ms'))).toContain('TR-4');
  });

  it('TR-5 reduced motion', () => {
    const noOverride = parseTokenCss(tokensCss.split('@media')[0] ?? '');
    expect(rulesOf(noOverride)).toContain('TR-5');
    const extra = parseTokenCss(
      `${tokensCss.split('@media')[0] ?? ''}@media (prefers-reduced-motion: reduce) { :root { --sz-t: 0ms; --sz-t-fast: 0ms; --sz-target: 0ms; } }`,
    );
    expect(rulesOf(extra)).toContain('TR-5');
  });

  it('TR-6 breakpoints', () => {
    expect(rulesOf(withToken('bp-medium', '700px'))).toContain('TR-6');
    expect(rulesOf(withToken('bp-large', '1200px'))).toContain('TR-6');
  });

  it('TR-7 layer order', () => {
    expect(rulesOf(withToken('z-hud', '0'))).toContain('TR-7');
    expect(rulesOf(withToken('z-banner', '5'))).toContain('TR-7');
  });

  it('TR-8 no network reference in a token value', () => {
    const open = 'url(';
    const closed = ')';
    expect(rulesOf(withToken('font', `${open}https://fonts.example/x.woff2${closed}`))).toContain('TR-8');
    expect(rulesOf(withToken('font', `image-set${'('}x 1x${closed}`))).toContain('TR-8');
    expect(rulesOf(withToken('font', `${open}data:image/png;base64,AAAA${closed}`))).not.toContain('TR-8');
  });

  it('TR-9 every named colour token exists', () => {
    const names = ['bg', 'text', 'no-such-token'];
    expect(checkTokenRules(getTokens().table, names).map((f) => f.rule)).toEqual(['TR-9']);
    expect(checkTokenRules(getTokens().table, ['bg', 'text'])).toEqual([]);
    expect(checkTokenRules(getTokens().table, ['target']).map((f) => f.rule)).toEqual(['TR-9']);
  });

  it('keeps @font-face and @import out of both stylesheets', () => {
    for (const css of [tokensCss, componentsCss]) {
      expect(css.indexOf('@font-face')).toBe(-1);
      expect(css.indexOf('@import')).toBe(-1);
    }
  });

  it('keeps the breakpoint literals of the media queries equal to the bp tokens', () => {
    const base = getTokens().table.base;
    expect(base.get('bp-medium')).toMatchObject({ value: 768 });
    expect(base.get('bp-large')).toMatchObject({ value: 1280 });
    expect(componentsCss).toContain('@media (min-width: 768px)');
    expect(componentsCss).toContain('@media (min-width: 1280px)');
  });
});
