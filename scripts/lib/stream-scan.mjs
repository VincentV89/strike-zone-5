// Streamed byte scan. Reads a file in 1 MiB chunks with a 512-byte
// overlap, matches each window as latin1 (one character per byte, so ASCII patterns match inside
// any file, including files with NUL bytes), and also as UTF-16 when the file looks like UTF-16.
// There is no size cap and no binary skip. Memory use is bounded by the chunk size.

import { open } from 'node:fs/promises';
import { setImmediate as yieldToLoop } from 'node:timers/promises';

export const CHUNK_BYTES = 1024 * 1024;
export const OVERLAP_BYTES = 512;

/** The tick rule of the security design (AM-WFD-7, AM-WFD-8): at least once per this much advance. */
export const TICK_ADVANCE = 65_536;

/** Offsets of every newline byte in `buf`. */
function newlineTable(buf) {
  const table = [];
  let at = buf.indexOf(0x0a);
  while (at !== -1) {
    table.push(at);
    at = buf.indexOf(0x0a, at + 1);
  }
  return table;
}

/** Number of newlines at an offset below `end`, by binary search over the table. */
function countBefore(table, end) {
  let lo = 0;
  let hi = table.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (table[mid] < end) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function looksUtf16(head) {
  if (head.length >= 2) {
    const bom = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff);
    if (bom) return true;
  }
  return head.includes(0);
}

/**
 * Scan one file. `matchers` is `[{ id, re }]` with global regular expressions.
 * Returns `[{ id, line }]`. The matched text is never copied (P-2).
 * `onTick` is called between chunks and inside the match loop (at least once per 65,536 bytes of
 * advance), so deadlines can fire. `onStep(k)` is the characters-examined counter used by the
 * linearity test: the window bytes when its newline table is built, and 1 per recorded match (the
 * binary-search factor is excluded from the unit).
 *
 * Line numbers come from one lazily built newline table per window. The committed code counted
 * newlines from byte 0 of the window for every new match, so cost grew with matches times window
 * size (17 s for 40,000 matches in one chunk).
 */
export async function scanFileBytes(absPath, matchers, { onTick, onStep } = {}) {
  const handle = await open(absPath, 'r');
  try {
    const found = new Map();
    const chunk = Buffer.allocUnsafe(CHUNK_BYTES);
    let carry = Buffer.alloc(0);
    let chunkStart = 0;
    let newlinesBeforeCarry = 0;
    let utf16 = null;
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, CHUNK_BYTES, chunkStart);
      if (bytesRead === 0) break;
      const windowBuf = Buffer.concat([carry, chunk.subarray(0, bytesRead)]);
      const windowStart = chunkStart - carry.length;
      if (utf16 === null) utf16 = looksUtf16(windowBuf.subarray(0, 8192));
      let table = null;
      const tableOf = () => {
        if (table === null) {
          table = newlineTable(windowBuf);
          if (onStep) onStep(windowBuf.length);
        }
        return table;
      };
      const record = (id, byteIndex) => {
        const abs = windowStart + byteIndex;
        const key = `${id}:${abs}`;
        if (found.has(key)) return;
        if (onStep) onStep(1);
        found.set(key, {
          id,
          line: newlinesBeforeCarry + countBefore(tableOf(), byteIndex) + 1,
        });
      };
      const views = [{ text: windowBuf.toString('latin1'), step: 1 }];
      if (utf16) {
        const even = windowBuf.subarray(0, windowBuf.length - (windowBuf.length % 2));
        views.push({ text: Buffer.from(even).toString('utf16le'), step: 2 });
        views.push({ text: Buffer.from(even).swap16().toString('utf16le'), step: 2 });
      }
      for (const { text, step } of views) {
        for (const { id, re } of matchers) {
          re.lastIndex = 0;
          let m;
          let lastTickAt = 0;
          while ((m = re.exec(text)) !== null) {
            record(id, m.index * step);
            if (m[0].length === 0) re.lastIndex += 1;
            if (onTick && m.index - lastTickAt >= TICK_ADVANCE) {
              lastTickAt = m.index;
              onTick();
            }
          }
        }
      }
      const keep = Math.min(OVERLAP_BYTES, windowBuf.length);
      const newCarry = windowBuf.subarray(windowBuf.length - keep);
      newlinesBeforeCarry += countBefore(tableOf(), windowBuf.length - keep);
      carry = Buffer.from(newCarry);
      chunkStart += bytesRead;
      if (onTick) onTick();
      await yieldToLoop();
    }
    return [...found.values()];
  } finally {
    await handle.close();
  }
}
