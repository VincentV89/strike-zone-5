// Redactor rework (security design 5.1, 5.2): hold-back, span-aware cut, inline PEM.
// Tests T-WFN-1b, 2, 3b, 6, 7, 14, 15. Every fixture is built from fragments at run time
// (SEC-WF-22), and every "must leak" control is built inside this file.

import { describe, expect, it } from 'vitest';
import { compilePatterns, compilePemFooter, patternById } from './patterns.mjs';
import {
  HOLD, LineRedactor, MAX_SPAN, PENDING_LIMIT, RUN_LIMIT, moveOutOfSpans, redactLine,
} from './redactor.mjs';
import { fake } from './test-support.mjs';

/** Ten-line LCG so the generated fixtures are the same on every run. */
function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const B64 = `${ALNUM}abcdefghijklmnopqrstuvwxyz+/`;
const pick = (rand, alphabet, n) => Array.from({ length: n }, () => alphabet[Math.floor(rand() * alphabet.length)]).join('');

/** Split text into pieces of `size` characters ('whole' keeps one piece). */
const pieces = (text, size) => {
  if (size === 'whole') return [text];
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
};

function run(text, size, options) {
  let out = '';
  const r = new LineRedactor((t) => {
    out += t;
  }, options);
  for (const piece of pieces(text, size)) {
    r.write(piece);
    expect(r.pending.length).toBeLessThanOrEqual(PENDING_LIMIT);
  }
  r.end();
  return out;
}

/** The committed cut rule (released up to the last non-token character), test-local control. */
function oldRuleRun(text, size) {
  const token = /[A-Za-z0-9_+/=-]/;
  let pending = '';
  let out = '';
  for (const piece of pieces(text, size)) {
    pending += piece;
    if (pending.length > PENDING_LIMIT) {
      let cut = -1;
      for (let i = pending.length - 1; i >= 0; i -= 1) {
        if (!token.test(pending[i])) {
          cut = i;
          break;
        }
      }
      if (cut >= 0) {
        out += redactLine(pending.slice(0, cut + 1));
        pending = pending.slice(cut + 1);
      }
    }
  }
  return out + redactLine(pending);
}

const windows = (value, n = 8) => {
  const out = [];
  for (let i = 0; i + n <= value.length; i += 1) out.push(value.slice(i, i + n));
  return out;
};
const leaks = (out, value) => windows(value).some((w) => out.includes(w));

const rand = lcg(20261205);
const AWS_VALUE = pick(rand, `${ALNUM}abcdefghijklmnopqrstuvwxyz/+`, 40);
const AUTH_VALUE = (() => {
  // 200 characters with the non-token characters that npm-auth-line allows: . : @ and a quote.
  const raw = pick(rand, ALNUM, 200).split('');
  for (const [i, ch] of [[20, '.'], [55, ':'], [90, '@'], [120, '"'], [150, '.'], [180, ':']]) raw[i] = ch;
  return raw.join('');
})();
const PEM_BODY = pick(rand, B64, 260);

const KINDS = {
  aws: { secret: ['aws_secret', '_access_key', ' = ', AWS_VALUE].join(''), value: AWS_VALUE },
  auth: { secret: ['_auth', 'Token', '=', AUTH_VALUE].join(''), value: AUTH_VALUE },
  pem: {
    secret: `${fake.pemBegin()} ${PEM_BODY} ${fake.pemEnd()} KEEPME`,
    value: PEM_BODY,
    keep: 'KEEPME',
  },
};

/** Release length for a write size, and the total length of the text. */
function geometry(size, tail) {
  if (size === 'whole') {
    const n = PENDING_LIMIT + 1 + tail;
    return { release: n, total: n };
  }
  const release = Math.ceil((PENDING_LIMIT + 1) / size) * size;
  return { release, total: release + tail };
}

/** A text whose secret starts `k` characters after the earliest point a naive cut can reach it. */
function build(kind, size, tail, k, fill = 'x') {
  const { secret } = KINDS[kind];
  const { release, total } = geometry(size, tail);
  const start = release - (HOLD + 2) - secret.length + k;
  const lead = fill.repeat(Math.ceil(start / fill.length)).slice(0, start - 1);
  return `${lead} ${secret}${'z'.repeat(total - start - secret.length)}`;
}

const offsets = (kind, count) => {
  const span = KINDS[kind].secret.length + 40;
  const step = Math.max(1, Math.floor(span / count));
  return Array.from({ length: count }, (_, i) => -20 + i * step);
};

describe('redactor hold-back and span-aware cut (T-WFN-1b)', () => {
  it('never lets a secret value through at the release boundary, and the controls leak', () => {
    const grid = [
      { size: 'whole', tails: [0, 200, 520, 1500], count: 70 },
      { size: 4096, tails: [0, 200, 520, 1500], count: 70 },
      { size: 1, tails: [0], count: 12 },
    ];
    let evaluated = 0;
    const controlLeaks = { holdOnly: new Set(), oldRule: new Set() };
    for (const kind of Object.keys(KINDS)) {
      for (const { size, tails, count } of grid) {
        for (const tail of tails) {
          for (const k of offsets(kind, count)) {
            const text = build(kind, size, tail, k);
            const { value, keep } = KINDS[kind];
            const out = run(text, size);
            expect(leaks(out, value), `${kind} size ${size} tail ${tail} k ${k}`).toBe(false);
            if (keep) expect(out, `${kind} size ${size} k ${k}`).toContain(keep);
            evaluated += 1;
            // Controls only on the cheaper write sizes.
            if (size !== 1) {
              if (leaks(run(text, size, { spans: [] }), value)) controlLeaks.holdOnly.add(kind);
              if (leaks(oldRuleRun(text, size), value)) controlLeaks.oldRule.add(kind);
            }
          }
        }
      }
    }
    expect(evaluated).toBeGreaterThanOrEqual(3 * (2 * 4 * 70 + 12));
    // Hold-back alone still leaks for every kind (AM-WFD-1); the committed rule leaks for the
    // AWS and _authToken kinds.
    expect([...controlLeaks.holdOnly].sort()).toEqual(['auth', 'aws', 'pem']);
    expect(controlLeaks.oldRule.has('aws')).toBe(true);
    expect(controlLeaks.oldRule.has('auth')).toBe(true);
  }, 120_000);

  it('gives the same output for write sizes 1, 4096 and whole (invariant I4)', () => {
    // A filler of short words has non-token characters everywhere, so no run is ever dropped and
    // the pieces released at different cuts join to the same text.
    for (const kind of Object.keys(KINDS)) {
      for (const k of [-10, 10, 40]) {
        const text = build(kind, 'whole', 200, k, 'ab ');
        // A key cut inside its body gives a header marker plus one body marker per piece; join
        // them, because that is the only difference a cut can make.
        const joined = (out) => out.replaceAll('[redacted:pem-private-key][redacted]', '[redacted:pem-private-key]');
        const whole = joined(run(text, 'whole'));
        expect(joined(run(text, 4096)), `${kind} ${k}`).toBe(whole);
        expect(joined(run(text, 1)), `${kind} ${k}`).toBe(whole);
      }
    }
  }, 60_000);

  it('keeps the last HOLD characters pending until a newline or the end (invariant I2)', () => {
    let out = '';
    const r = new LineRedactor((t) => {
      out += t;
    });
    r.write(`${'a b '.repeat(20000)}`);
    expect(r.pending.length).toBeGreaterThanOrEqual(HOLD);
    expect(out.length).toBeGreaterThan(0);
    r.end();
    expect(r.pending).toBe('');
  });
});

describe('inline PEM key (T-WFN-2, T-WFN-3b)', () => {
  it('replaces header through footer on one line and keeps the text after the footer', () => {
    const oneLine = `{"key":"${fake.pemBegin()}\\n${PEM_BODY}\\n${fake.pemEnd()}","after":"KEEPME"}`;
    for (const size of [1, 7, 'whole']) {
      const out = run(`${oneLine}\n`, size);
      expect(out, `size ${size}`).not.toContain(PEM_BODY.slice(0, 8));
      expect(out).toContain('KEEPME');
      expect(out).toContain('[redacted:pem-private-key]');
    }
  });

  it('redacts a header with other text after it through the line end, and opens no block', () => {
    const text = `${fake.pemBegin()} ${PEM_BODY}\nnext line\n`;
    const out = run(text, 'whole');
    expect(out).not.toContain(PEM_BODY.slice(0, 8));
    expect(out).toContain('next line');
  });

  it('opens a block only for a header alone on its line, and a lone footer line closes it', () => {
    const text = [fake.pemBegin(), PEM_BODY, fake.pemEnd(), 'after', ''].join('\n');
    const out = run(text, 'whole');
    expect(out).toBe('[redacted:pem-private-key]\n[redacted]\n[redacted]\nafter\n');
  });

  it('survives a footer split by the release boundary, and the control without the footer loses text', () => {
    const body = PEM_BODY.slice(0, 100);
    const key = `${fake.pemBegin()} ${body} ${fake.pemEnd()}`;
    const footerAt = key.length - fake.pemEnd().length;
    let controlLost = false;
    let evaluated = 0;
    for (const size of [7, 4096, 'whole', 1]) {
      const { release, total } = geometry(size, 600);
      const count = size === 1 ? 6 : 25;
      for (let i = 0; i < count; i += 1) {
        // The footer starts k characters after the last point a cut can reach; its inner spaces
        // are the non-token characters, so k from -40 to 4 puts the naive cut inside it.
        const k = -40 + Math.floor((i * 44) / count);
        const start = release - (HOLD + 2) - footerAt + k;
        const text = `${'x'.repeat(start - 1)} ${key} KEEPME${'z'.repeat(total - start - key.length - 7)}`;
        const out = run(text, size);
        expect(out.includes(body.slice(0, 8)), `size ${size} k ${k}`).toBe(false);
        expect(out, `size ${size} k ${k}`).toContain('KEEPME');
        evaluated += 1;
        if (size !== 1) {
          const noFooter = run(text, size, { spans: compilePatterns().map((p) => p.re) });
          if (!noFooter.includes('KEEPME')) controlLost = true;
        }
      }
    }
    expect(evaluated).toBeGreaterThanOrEqual(25 * 3 + 6);
    expect(controlLost).toBe(true);
  }, 120_000);
});

describe('unbroken run (T-WFN-6)', () => {
  it('300,000 token characters in 4 KiB chunks, then a secret', () => {
    let out = '';
    const r = new LineRedactor((t) => {
      out += t;
    });
    const token = fake.npmToken();
    const run300 = 'x'.repeat(300000);
    let releases = 0;
    for (let i = 0; i < run300.length; i += 4096) {
      const before = r.pending.length;
      r.write(run300.slice(i, i + 4096));
      expect(r.pending.length).toBeLessThanOrEqual(PENDING_LIMIT);
      if (r.pending.length < before) {
        // Invariant I3: a release leaves at most RUN_LIMIT + HOLD characters.
        expect(r.pending.length).toBeLessThanOrEqual(RUN_LIMIT + HOLD);
        releases += 1;
      }
    }
    expect(releases).toBeGreaterThanOrEqual(4);
    r.write(` ${token}\n`);
    r.end();
    expect(out).toContain('[redacted:npm-token]');
    expect(out).not.toContain(token);
    expect(out).toContain('[redacted: unbroken run of');
    // Characters that arrived after the last release stay pending until the newline (at most
    // PENDING_LIMIT of them); the run is never released longer than that.
    const longest = Math.max(...(out.match(/[A-Za-z0-9_+/=-]+/g) ?? ['']).map((m) => m.length));
    expect(longest).toBeLessThanOrEqual(PENDING_LIMIT);
    expect(RUN_LIMIT + HOLD).toBe(4608);
  });
});

describe('constants (T-WFN-7)', () => {
  const longest = (id) => ({
    'aws-access-key-id': ['AK', 'IA', 'A'.repeat(16)].join(''),
    'aws-secret-assignment': ['aws_secret', '_access_key', '"', ' '.repeat(8), '=', ' '.repeat(8), '"', 'B'.repeat(40)].join(''),
    'pem-private-key': ['-----', 'BEGIN', ' ABCDEFGHIJKLMNOPQRST'.repeat(3), ' PRIVATE KEY', '-----'].join(''),
    'npm-auth-line': ['_auth', 'Token', '=', 'C'.repeat(255)].join(''),
    'npm-token': ['npm', '_', 'D'.repeat(36)].join(''),
    'github-token': ['gh', 'p_', 'E'.repeat(255)].join(''),
    'github-fine-grained-pat': ['github', '_pat_', 'F'.repeat(255)].join(''),
    'slack-token': ['xo', 'xb-', 'G'.repeat(255)].join(''),
  })[id];

  it('MAX_SPAN is the longest possible match of the eight patterns, and HOLD is at least 1.9 times it', () => {
    const lengths = [];
    for (const { id, re } of compilePatterns()) {
      const text = ` ${longest(id)} `;
      re.lastIndex = 0;
      const m = re.exec(text);
      expect(m, id).not.toBeNull();
      expect(m[0].length, id).toBe(longest(id).length);
      lengths.push(m[0].length);
    }
    expect(lengths).toHaveLength(8);
    expect(Math.max(...lengths)).toBe(MAX_SPAN);
    expect(HOLD).toBeGreaterThanOrEqual(1.9 * MAX_SPAN);
  });

  describe('moveOutOfSpans (T-WFN-14)', () => {
    const cases = [
      ...compilePatterns().map(({ id }) => [id, longest(id)]),
      ['pem-footer', ['-----', 'END', ' ABCDEFGHIJKLMNOPQRST'.repeat(3), ' PRIVATE KEY', '-----'].join('')],
    ];
    it.each(cases)('never ends inside a %s match', (id, match) => {
      const pad = ' '.repeat(600);
      const text = `${pad}${match}${pad}`;
      const start = pad.length;
      const end = start + match.length;
      const regexes = [...compilePatterns().map((p) => p.re), compilePemFooter()];
      for (let c = start + 1; c < end; c += 1) {
        const moved = moveOutOfSpans(text, c);
        expect(moved, `${id} cut ${c - start}`).toBe(start);
        for (const re of regexes) {
          re.lastIndex = 0;
          let m;
          while ((m = re.exec(text)) !== null) expect(moved > m.index && moved < m.index + m[0].length).toBe(false);
        }
      }
      expect(moveOutOfSpans(text, start)).toBe(start);
      expect(moveOutOfSpans(text, end)).toBe(end);
    });

    it('keeps a cut that is not inside a match', () => {
      expect(moveOutOfSpans('plain text here', 5)).toBe(5);
      expect(patternById('npm-auth-line')).not.toBeNull();
    });
  });
});

/** The committed redactor (c396d09), kept here as the reference for T-WFN-15. */
function referenceRedactor(text, size) {
  const patterns = compilePatterns();
  const pemBegin = patternById('pem-private-key');
  const redact = (line) => {
    let out = line;
    for (const { id, re } of patterns) {
      re.lastIndex = 0;
      out = out.replace(re, `[redacted:${id}]`);
    }
    return out;
  };
  let out = '';
  let pending = '';
  let inPem = false;
  const emitLine = (line) => {
    if (inPem) {
      if (line.startsWith('-----END')) inPem = false;
      out += '[redacted]\n';
      return;
    }
    const startsPem = pemBegin.test(line);
    out += `${redact(line)}\n`;
    if (startsPem) inPem = true;
  };
  for (const piece of pieces(text, size)) {
    pending += piece;
    let idx = pending.indexOf('\n');
    while (idx !== -1) {
      emitLine(pending.slice(0, idx).replace(/\r$/, ''));
      pending = pending.slice(idx + 1);
      idx = pending.indexOf('\n');
    }
  }
  return out;
}

describe('differential against the committed redactor (T-WFN-15)', () => {
  const secrets = [
    () => fake.awsKeyId(),
    () => fake.awsSecretAssignment(),
    () => fake.npmAuthLine(),
    () => fake.npmToken(),
    () => fake.githubToken(),
    () => fake.slackToken(),
  ];
  const certEnd = () => ['-----', 'END CERTIFICATE', '-----'].join('');
  const certBegin = () => ['-----', 'BEGIN CERTIFICATE', '-----'].join('');
  const lineOf = (r) => {
    const roll = Math.floor(r() * 12);
    if (roll < 4) return pick(r, 'abc defg hij', 1 + Math.floor(r() * 30));
    if (roll < 6) return `v ${secrets[Math.floor(r() * secrets.length)]()} w`;
    if (roll === 6) return fake.pemBegin();
    if (roll === 7) return fake.pemEnd();
    if (roll === 8) return certEnd();
    if (roll === 9) return certBegin();
    if (roll === 10) return pick(r, B64, 20 + Math.floor(r() * 40));
    return '';
  };

  it('is equal on newline-terminated text at write sizes 1, 7 and whole', () => {
    const r = lcg(777);
    let evaluated = 0;
    for (let i = 0; i < 2000; i += 1) {
      const lines = Array.from({ length: 1 + Math.floor(r() * 12) }, () => lineOf(r));
      const text = `${lines.join('\n')}\n`;
      const expected = referenceRedactor(text, 'whole');
      for (const size of [1, 7, 'whole']) {
        expect(run(text, size), `case ${i} size ${size}`).toBe(expected);
        evaluated += 1;
      }
    }
    expect(evaluated).toBe(6000);
  });

  it('the two intended differences have their own cases', () => {
    // 1. Text after a footer on the same line is kept (the committed redactor dropped it).
    const afterFooter = [fake.pemBegin(), PEM_BODY, `${fake.pemEnd()} KEEPME`, 'tail', ''].join('\n');
    expect(run(afterFooter, 'whole')).toContain('KEEPME');
    expect(referenceRedactor(afterFooter, 'whole')).not.toContain('KEEPME');
    // 2. A header followed by other text opens no block over the later lines.
    const headerWithText = `${fake.pemBegin()} trailing\nplain next\n`;
    expect(run(headerWithText, 'whole')).toContain('plain next');
    expect(referenceRedactor(headerWithText, 'whole')).not.toContain('plain next');
  });
});
