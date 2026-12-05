// Linear scanners (security design 5.3, 5.4): T-WFN-4, 12, 13 and the tick rule of AM-WFD-8.
//
// Linearity is shown by `step`, the characters-examined counter, never by wall-clock time: a
// Vitest timeout cannot interrupt a synchronous loop, and a time ratio is noise. Every must-fail
// control is a test-local copy of the quadratic form, charged the same way.

import { afterEach, describe, expect, it } from 'vitest';
import { TICK_INTERVAL, bundleScanSource, lineColumn, lineTable, scanBundleText } from './bundle-scan.mjs';
import { cleanupRepos, makeRepo, scanContext } from './test-support.mjs';

afterEach(cleanupRepos);

const steps = (text, ext) => {
  let total = 0;
  scanBundleText(text, ext, { step: (k) => (total += k) });
  return total;
};
const linear = (family, ext = '.css', n = 5000) => {
  const small = steps(family(n), ext);
  const big = steps(family(4 * n), ext);
  return { small, big, ok: big <= 4 * small + 64 };
};

// The nine measured families of AM-WFD-3. The first four were quadratic in the committed code.
const FAMILIES = {
  'url(a': (n) => 'url(a'.repeat(n),
  'url( a': (n) => 'url( a'.repeat(n),
  'url( plus spaces': (n) => `url(${' '.repeat(8)}`.repeat(n),
  '@import url(': (n) => '@import url('.repeat(n),
  'url("a': (n) => 'url("a'.repeat(n),
  "url('a')": (n) => "url('a')".repeat(n),
  'url(a)': (n) => 'url(a)'.repeat(n),
  '@import "a";': (n) => '@import "a";'.repeat(n),
  "url('a": (n) => "url('a".repeat(n),
};
const QUADRATIC_BEFORE = ['url(a', 'url( a', 'url( plus spaces', '@import url('];

/** The same scanner with the finder cache switched off: every failing start searches again. */
function uncachedSteps(text) {
  let total = 0;
  const n = text.length;
  const search = (ch, from) => {
    const at = text.indexOf(ch, from);
    total += (at === -1 ? n : at) - from + 1;
    return at;
  };
  const starts = /url\(/gi;
  let m;
  while ((m = starts.exec(text)) !== null) {
    let p = m.index + 4;
    while (p < n && /\s/.test(text[p])) p += 1;
    if (p >= n) continue;
    const ch = text[p];
    let end = -1;
    if (ch === "'" || ch === '"') {
      const close = search(ch, p + 1);
      if (close !== -1) {
        let q = close + 1;
        while (q < n && /\s/.test(text[q])) q += 1;
        if (text[q] === ')') end = q + 1;
      }
    } else if (ch !== ')') {
      const close = search(')', p + 1);
      if (close !== -1) end = close + 1;
    }
    starts.lastIndex = end === -1 ? m.index + 1 : end;
  }
  return total;
}

describe('scanCss is linear in input characters (T-WFN-4)', () => {
  it.each(Object.keys(FAMILIES))('family %s: steps(4n) <= 4 * steps(n) + 64', (name) => {
    const { small, big, ok } = linear(FAMILIES[name]);
    expect(small, name).toBeGreaterThan(0);
    expect(ok, `${name}: ${small} -> ${big}`).toBe(true);
  });

  it('the uncached control fails the assertion for exactly the four quadratic families', () => {
    const failing = [];
    for (const [name, family] of Object.entries(FAMILIES)) {
      const small = uncachedSteps(family(5000));
      const big = uncachedSteps(family(20000));
      if (big > 4 * small + 64) failing.push(name);
    }
    expect(failing.sort()).toEqual([...QUADRATIC_BEFORE].sort());
  });

  it('still reports a bounded-length URL longer than 4,096 characters', () => {
    const url = `https://x.test/${'a'.repeat(5000)}`;
    const found = scanBundleText(`a{b:url(${url})}`, '.css');
    expect(found).toHaveLength(1);
    expect(found[0].url).toBe(url);
  });
});

describe('finding-heavy input is linear in findings too (T-WFN-12)', () => {
  const css = (n) => 'a{b:url(https://x.test/a.png)}'.repeat(n);
  const html = (n) => '<a href="https://x.test/">z</a>'.repeat(n);
  const script = (n) => 'fetch("https://x.test/a");'.repeat(n);

  it.each([
    ['css', css, '.css'],
    ['html', html, '.html'],
    ['script', script, '.js'],
  ])('%s: findings equal repetitions and steps are linear', (name, family, ext) => {
    expect(scanBundleText(family(1000), ext)).toHaveLength(1000);
    const { small, big, ok } = linear(family, ext);
    expect(ok, `${name}: ${small} -> ${big}`).toBe(true);
  });

  it('puts line and column in place for every finding', () => {
    const text = 'a{b:url(https://x.test/a.png)}\n'.repeat(50);
    const found = scanBundleText(text, '.css');
    expect(found.map((f) => f.line)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    expect(new Set(found.map((f) => f.column))).toEqual(new Set([5]));
  });

  it('control: a per-finding slice and split version is charged by characters and fails', () => {
    const perFinding = (n) => {
      const text = css(n);
      let total = 0;
      for (let i = 0; i < n; i += 1) {
        const index = i * 'a{b:url(https://x.test/a.png)}'.length + 4;
        const before = text.slice(0, index); // what the committed lineColumn did
        total += before.length;
        before.split('\n');
      }
      return total;
    };
    expect(perFinding(20000)).toBeGreaterThan(4 * perFinding(5000) + 64);
  });

  it('a text with no finding builds no line table (no step beyond the scan itself)', () => {
    const plain = 'url(a)'.repeat(100);
    let withFinding = 0;
    scanBundleText(`${plain}url(https://x.test/)`, '.css', { step: (k) => (withFinding += k) });
    expect(steps(plain, '.css')).toBeLessThan(withFinding);
  });
});

describe('lineTable and lineColumn', () => {
  /** The committed implementation, kept as the reference. */
  const reference = (text, index) => {
    const before = text.slice(0, index);
    return { line: before.split('\n').length, column: index - before.lastIndexOf('\n') };
  };

  it('equals the committed function at every position of several texts', () => {
    for (const text of ['', 'abc', '\n', 'a\nb\n\nc', '\n\n\n', 'no newline at all', 'x\r\ny\r\n']) {
      const table = lineTable(text);
      for (let i = 0; i <= text.length; i += 1) {
        expect(lineColumn(table, i), `${JSON.stringify(text)} at ${i}`).toEqual(reference(text, i));
      }
    }
  });
});

/** The committed scanCss and lineColumn (c396d09), the reference of T-WFN-13. */
function referenceScan(text) {
  const abs = (v) => /^(?:https?:|wss?:|\/\/)/i.test(String(v).trim());
  const strip = (u) => String(u).trim().replace(/[?#].*$/s, '');
  const out = [];
  const urlRe = /url\(\s*(?:'([^']*)'|"([^"]*)"|([^)'"\s][^)]*))\s*\)/gi;
  let m;
  while ((m = urlRe.exec(text)) !== null) {
    const url = m[1] ?? m[2] ?? m[3] ?? '';
    if (abs(url)) out.push({ index: m.index, context: 'css-url', url: strip(url) });
  }
  const importRe = /@import\s+(?:url\(\s*)?(?:'([^']*)'|"([^"]*)")/gi;
  while ((m = importRe.exec(text)) !== null) {
    const url = m[1] ?? m[2] ?? '';
    if (abs(url)) out.push({ index: m.index, context: 'css-import', url: strip(url) });
  }
  return out.map((f) => {
    const before = text.slice(0, f.index);
    return { ...f, line: before.split('\n').length, column: f.index - before.lastIndexOf('\n') };
  });
}

describe('differential against the committed scanCss (T-WFN-13)', () => {
  /** Ten-line LCG inside the test, so the cases are the same on every run. */
  const lcg = (seed) => {
    let state = seed >>> 0;
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  };
  const TOKENS = [
    'url(', 'URL(', 'Url(', ')', ' ', '  ', '\n', "'", '"', 'a', 'b.png', '(', ';', '@import ', '@IMPORT\n',
    'https://x.test/p', 'http://cdn.test/a?t=1#f', '//cdn.test/x', 'data:image/png;base64,AA', '../rel.png',
    'url(  ', ' )', "'https://q.test/a'", '"//q.test/b"', '\t', 'u', 'rl(',
  ];

  it('gives equal index, context, URL, line and column in 2,000 generated cases', () => {
    const rand = lcg(4242);
    let withFindings = 0;
    for (let i = 0; i < 2000; i += 1) {
      const length = 3 + Math.floor(rand() * 40);
      let text = '';
      for (let t = 0; t < length; t += 1) text += TOKENS[Math.floor(rand() * TOKENS.length)];
      const expected = referenceScan(text);
      const actual = scanBundleText(text, '.css').map(({ index, context, url, line, column }) => ({
        index, context, url, line, column,
      }));
      expect(actual, JSON.stringify(text)).toEqual(
        expected.map(({ index, context, url, line, column }) => ({ index, context, url, line, column })),
      );
      if (expected.length > 0) withFindings += 1;
    }
    expect(withFindings).toBeGreaterThanOrEqual(100);
  });

  it('matches at the delimiters of the hand-written decision (the cases that differ by one character)', () => {
    const cases = [
      "url('a')", 'url("a")', "url('a' )", "url('a'x)", 'url(a b)', 'url(a )', 'url( )', 'url()',
      'url(', 'url(  ', "url('", 'url(a', 'url(https://x.test/a\n)', "url( 'https://x.test/a' )",
      'url(url(https://x.test/a))', 'URL(HTTPS://X.TEST/a)', '@import url(https://x.test/a);',
      '@import url( "https://x.test/a" );', '@import "https://x.test/a"', 'x url(https://x.test/a)\n  url(//y.test/b)',
    ];
    for (const text of cases) {
      const expected = referenceScan(text).map(({ index, context, url }) => ({ index, context, url }));
      const actual = scanBundleText(text, '.css').map(({ index, context, url }) => ({ index, context, url }));
      expect(actual, JSON.stringify(text)).toEqual(expected);
    }
  });
});

describe('tick rule (AM-WFD-8)', () => {
  it('ticks at least once per 65,536 characters of JavaScript-visible advance, in every sub-scanner', () => {
    const cases = [
      ['.css', 'a{b:url(https://x.test/a.png)}'.repeat(8000)],
      ['.html', '<a href="https://x.test/">z</a>'.repeat(8000)],
      ['.js', 'fetch("https://x.test/a");'.repeat(10000)],
    ];
    for (const [ext, text] of cases) {
      let ticks = 0;
      scanBundleText(text, ext, { tick: () => (ticks += 1) });
      // two for the sub-scanner, plus one per 65,536 characters of advance
      expect(ticks, ext).toBeGreaterThanOrEqual(2 + Math.floor(text.length / TICK_INTERVAL) - 1);
    }
  });

  it('a tick that throws stops the scan before it ends, and the error propagates', () => {
    const text = 'a{b:url(https://x.test/a.png)}'.repeat(8000);
    let seen = 0;
    const tick = () => {
      seen += 1;
      if (seen === 3) throw Object.assign(new Error('deadline'), { code: 'DEADLINE' });
    };
    let reported = 0;
    expect(() => scanBundleText(text, '.css', { tick, step: () => (reported += 1) })).toThrow('deadline');
    expect(seen).toBe(3);
    expect(reported).toBeLessThan(steps(text, '.css'));
  });

  it('runs without hooks', () => {
    expect(scanBundleText('<a href="https://x.test/">', '.html')).toHaveLength(1);
  });
});

describe('hang guard and row deadline (T-WFN-5, T-WFN-10)', () => {
  it('T-WFN-5 (hang guard, not a performance claim): 1 MB of url(a finishes in under 2 s, median of 3', () => {
    const text = 'url(a'.repeat(200000);
    const times = [];
    for (let i = 0; i < 3; i += 1) {
      const started = Date.now();
      scanBundleText(text, '.css');
      times.push(Date.now() - started);
    }
    times.sort((a, b) => a - b);
    expect(times[1]).toBeLessThan(2000);
  });

  it('T-WFN-10: a DEADLINE from the row tick propagates out of the source scan row (it is not an unreadable file)', async () => {
    const root = makeRepo({ 'web/src/big.css': 'a{b:url(https://x.test/a.png)}'.repeat(8000), 'web/index.html': '<html></html>' });
    const ctx = {
      ...scanContext(root, ['web/index.html', 'web/src/big.css']),
      tick: () => {
        throw Object.assign(new Error('deadline: row'), { code: 'DEADLINE', kind: 'row' });
      },
    };
    await expect(bundleScanSource(ctx)).rejects.toMatchObject({ code: 'DEADLINE' });
  });
});
