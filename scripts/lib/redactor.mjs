// C-2: streaming line redactor (SEC-WF-03, DS-2).
//
// Child output is decoded with a StringDecoder, split into lines, and only complete lines are
// redacted and released. A token has no newline, so it can never be split across two released
// units. Redaction runs before anything is printed, capped or stored.

import { StringDecoder } from 'node:string_decoder';
import { compilePatterns, patternById } from './patterns.mjs';

const PATTERNS = compilePatterns();
const PEM_BEGIN = patternById('pem-private-key');
const TOKEN_CLASS = /[A-Za-z0-9_+/=-]/;
const PENDING_LIMIT = 64 * 1024;
const RUN_LIMIT = 4096;

/** Replace every secret shape in one line of text. */
export function redactLine(line) {
  let out = line;
  for (const { id, re } of PATTERNS) {
    re.lastIndex = 0;
    out = out.replace(re, `[redacted:${id}]`);
  }
  return out;
}

export class LineRedactor {
  /** @param {(text: string) => void} emit receives redacted text (lines end in a newline). */
  constructor(emit) {
    this.emit = emit;
    this.decoder = new StringDecoder('utf8');
    this.pending = '';
    this.inPem = false;
    this.discarding = false;
  }

  write(chunk) {
    this.pending += typeof chunk === 'string' ? chunk : this.decoder.write(chunk);
    this.#drain();
  }

  end() {
    this.pending += this.decoder.end();
    this.#drain();
    if (this.pending.length > 0) {
      this.#emitLine(this.pending, false);
      this.pending = '';
    }
  }

  #stripDiscarded() {
    if (!this.discarding) return;
    let i = 0;
    while (i < this.pending.length && TOKEN_CLASS.test(this.pending[i])) i += 1;
    this.pending = this.pending.slice(i);
    if (this.pending.length > 0) this.discarding = false;
  }

  #drain() {
    this.#stripDiscarded();
    let idx = this.pending.indexOf('\n');
    while (idx !== -1) {
      const line = this.pending.slice(0, idx).replace(/\r$/, '');
      this.pending = this.pending.slice(idx + 1);
      this.#emitLine(line, true);
      this.#stripDiscarded();
      idx = this.pending.indexOf('\n');
    }
    if (this.pending.length > PENDING_LIMIT) this.#releaseUnbroken();
  }

  /** A long run without a newline: release up to the last non-token character, keep the rest. */
  #releaseUnbroken() {
    let cut = -1;
    for (let i = this.pending.length - 1; i >= 0; i -= 1) {
      if (!TOKEN_CLASS.test(this.pending[i])) {
        cut = i;
        break;
      }
    }
    if (cut >= 0) {
      const released = this.pending.slice(0, cut + 1);
      this.pending = this.pending.slice(cut + 1);
      this.#emitLine(released, false);
    }
    if (this.pending.length > RUN_LIMIT) {
      this.emit(`[redacted: unbroken run of ${this.pending.length} characters]\n`);
      this.pending = '';
      this.discarding = true;
    }
  }

  #emitLine(line, withNewline) {
    const tail = withNewline ? '\n' : '';
    if (this.inPem) {
      if (line.startsWith('-----END')) this.inPem = false;
      this.emit(`[redacted]${tail}`);
      return;
    }
    const startsPem = PEM_BEGIN !== null && PEM_BEGIN.test(line);
    this.emit(redactLine(line) + tail);
    if (startsPem) this.inPem = true;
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
