// C-2: streaming line redactor (SEC-WF-03, SEC-WF-19, SEC-WF-20).
//
// Child output is decoded with a StringDecoder and redacted before anything is printed, capped
// or stored. Complete lines are redacted whole. A token has no newline, but a run of 64 KiB or
// more without one has to be released in pieces, and then a secret can straddle the cut. Three
// rules keep that from leaking (security design 5.1, 5.2):
//
//   1. HOLD: the last 512 characters of the pending text are never released before a newline
//      or the end of the stream, so a secret that is still arriving stays whole.
//   2. SPANS: a cut is moved to the start of any secret match (the eight shared patterns, the
//      PEM header, the PEM footer) that spans it. Some patterns contain characters outside the
//      token class (a space, a dot, a colon), so "cut at a non-token character" alone is not safe.
//   3. DROP: a run that stays longer than RUN_LIMIT + HOLD is dropped, leaving the last HOLD
//      characters, and one marker line says so.
//
// A key serialised on one line (JSON with escaped newlines) is replaced from its header through
// its footer. State across segments is `open`: none, block (header was alone on its line) or
// inline (header inside a line that has not ended).

import { StringDecoder } from 'node:string_decoder';
import { compilePatterns, compilePemFooter, patternById } from './patterns.mjs';

const PATTERNS = compilePatterns();
const PEM_BEGIN = patternById('pem-private-key');
const PEM_END = new RegExp(compilePemFooter().source);
const SPAN_REGEXES = [...compilePatterns().map((p) => p.re), compilePemFooter()];

export const PENDING_LIMIT = 64 * 1024;
export const RUN_LIMIT = 4096;
export const HOLD = 512;
/** Longest possible match of the shared patterns (an npm auth key, its equals sign and 255 characters). */
export const MAX_SPAN = 266;

const isTokenCode = (c) =>
  (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) ||
  c === 95 || c === 43 || c === 47 || c === 61 || c === 45; // _ + / = -

/** Replace every secret shape in one line of text. */
export function redactLine(line) {
  let out = line;
  for (const { id, re } of PATTERNS) {
    re.lastIndex = 0;
    out = out.replace(re, `[redacted:${id}]`);
  }
  return out;
}

/** Index of the last non-token character at or before `from`, or -1. */
function lastNonToken(text, from) {
  for (let i = Math.min(from, text.length - 1); i >= 0; i -= 1) {
    if (!isTokenCode(text.charCodeAt(i))) return i;
  }
  return -1;
}

/**
 * Move a cut position to the start of any match that spans it. Each move lowers the position, so
 * the loop ends; 0 means "no safe cut". The window is re-based at every move, so a match that a
 * previous window cut off at its start is still seen.
 */
export function moveOutOfSpans(text, position, regexes = SPAN_REGEXES) {
  let c = position;
  while (c > 0) {
    const lo = Math.max(0, c - 2 * MAX_SPAN);
    const window = text.slice(lo, c + 2 * MAX_SPAN);
    let moved = -1;
    for (const re of regexes) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(window)) !== null) {
        const start = lo + m.index;
        if (start >= c) break;
        if (c < start + m[0].length && (moved === -1 || start < moved)) moved = start;
        if (m[0].length === 0) re.lastIndex += 1;
      }
    }
    if (moved === -1) return c;
    c = moved;
  }
  return 0;
}

export class LineRedactor {
  /**
   * @param {(text: string) => void} emit receives redacted text (complete lines end in a newline).
   * @param {{ spans?: RegExp[] }} [options] `spans` is a test seam: the global regular expressions
   *   a release cut must not split. The default is the shared patterns plus the PEM footer.
   */
  constructor(emit, { spans = SPAN_REGEXES } = {}) {
    this.emit = emit;
    this.spans = spans;
    this.decoder = new StringDecoder('utf8');
    this.pending = '';
    this.open = 'none';
    this.blank = false;
    this.lineStart = true;
  }

  write(chunk) {
    const text = typeof chunk === 'string' ? chunk : this.decoder.write(chunk);
    let start = 0;
    for (;;) {
      const nl = text.indexOf('\n', start);
      if (nl === -1) break;
      this.pending += text.slice(start, nl);
      this.#completeLine();
      start = nl + 1;
    }
    this.pending += text.slice(start);
    if (this.pending.length > PENDING_LIMIT) this.#release();
  }

  end() {
    this.pending += this.decoder.end();
    if (this.pending.length > 0) {
      const out = this.#segment(this.pending, this.lineStart, true);
      this.pending = '';
      this.emit(out);
    }
  }

  #completeLine() {
    const line = this.pending.replace(/\r$/, '');
    this.pending = '';
    this.emit(`${this.#segment(line, this.lineStart, true)}\n`);
    this.lineStart = true;
  }

  /** A long run without a newline: release up to a safe cut, keep HOLD, drop what stays too long. */
  #release() {
    const len = this.pending.length;
    let cut = lastNonToken(this.pending, len - HOLD - 1) + 1;
    cut = moveOutOfSpans(this.pending, cut, this.spans);
    if (cut > 0) {
      const released = this.pending.slice(0, cut);
      this.pending = this.pending.slice(cut);
      this.emit(this.#segment(released, this.lineStart, false));
      this.lineStart = false;
    }
    if (this.pending.length > RUN_LIMIT + HOLD) {
      const drop = moveOutOfSpans(this.pending, this.pending.length - HOLD, this.spans);
      if (drop > 0) {
        const dropped = this.pending.slice(0, drop);
        this.pending = this.pending.slice(drop);
        this.#segment(dropped, this.lineStart, false); // state only; the text is not released
        this.lineStart = false;
        this.emit(`[redacted: unbroken run of ${dropped.length} characters]`);
      }
    }
  }

  /**
   * One segment of text (a whole line, or a piece of a long line). The table is in the security
   * design 5.2. Updates `open` and `blank`.
   */
  #segment(text, atLineStart, atLineEnd) {
    let out = '';
    let rest = text;
    let first = true;
    for (;;) {
      if (this.open !== 'none') {
        const footer = PEM_END.exec(rest);
        if (footer) {
          out += '[redacted]';
          rest = rest.slice(footer.index + footer[0].length);
          this.open = 'none';
          first = false;
          continue;
        }
        out += '[redacted]';
        if (this.open === 'block' && atLineStart && first && rest.startsWith('-----END')) {
          this.open = 'none';
        } else if (this.open === 'inline') {
          if (rest.trim() !== '') this.blank = false;
          if (atLineEnd) this.open = this.blank ? 'block' : 'none';
        }
        return out;
      }
      const header = PEM_BEGIN === null ? null : PEM_BEGIN.exec(rest);
      if (header === null) return out + redactLine(rest);
      out += redactLine(rest.slice(0, header.index));
      const after = rest.slice(header.index + header[0].length);
      const footer = PEM_END.exec(after);
      out += '[redacted:pem-private-key]';
      if (footer) {
        rest = after.slice(footer.index + footer[0].length);
        first = false;
        continue;
      }
      const blank = after.trim() === '';
      if (blank) {
        this.open = atLineEnd ? 'block' : 'inline';
        this.blank = true;
      } else {
        this.open = atLineEnd ? 'none' : 'inline';
        this.blank = false;
      }
      return out;
    }
  }
}

/** Redact a whole string (used for report fields). */
export function redactText(text) {
  let out = '';
  const redactor = new LineRedactor((t) => {
    out += t;
  });
  redactor.write(text);
  redactor.end();
  return out;
}

/** Capture redacted output with a whole-line cap, a head excerpt and a rolling tail. */
export class OutputCapture {
  constructor({ capBytes = 1024 * 1024, headChars = 1024, tailChars = 3072 } = {}) {
    this.capBytes = capBytes;
    this.headChars = headChars;
    this.tailChars = tailChars;
    this.text = '';
    this.size = 0;
    this.droppedPieces = 0;
    this.head = '';
    this.tail = '';
    this.total = 0;
  }

  add(redactedText) {
    this.total += redactedText.length;
    if (this.head.length < this.headChars) {
      this.head += redactedText.slice(0, this.headChars - this.head.length);
    }
    this.tail = (this.tail + redactedText).slice(-this.tailChars);
    const bytes = Buffer.byteLength(redactedText);
    if (this.size + bytes > this.capBytes) {
      this.droppedPieces += 1;
      return;
    }
    this.text += redactedText;
    this.size += bytes;
  }

  get truncated() {
    return this.droppedPieces > 0;
  }

  /** First 1 KiB and last 3 KiB of the redacted output. */
  get excerpt() {
    if (this.total <= this.headChars + this.tailChars) return this.text || this.head + this.tail;
    return `${this.head}\n[... output omitted ...]\n${this.tail}`;
  }
}
