// Streamed byte scan (security-design 5.1). Reads a file in 1 MiB chunks with a 512-byte
// overlap, matches each window as latin1 (one character per byte, so ASCII patterns match inside
// any file, including files with NUL bytes), and also as UTF-16 when the file looks like UTF-16.
// There is no size cap and no binary skip. Memory use is bounded by the chunk size.

import { open } from 'node:fs/promises';
import { setImmediate as yieldToLoop } from 'node:timers/promises';

export const CHUNK_BYTES = 1024 * 1024;
export const OVERLAP_BYTES = 512;

function countNewlines(buf, end) {
  let n = 0;
  for (let i = 0; i < end; i += 1) if (buf[i] === 0x0a) n += 1;
  return n;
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
 * `onTick` is called between chunks so deadlines can fire.
 */
export async function scanFileBytes(absPath, matchers, { onTick } = {}) {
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
      const record = (id, byteIndex) => {
        const abs = windowStart + byteIndex;
        const key = `${id}:${abs}`;
        if (found.has(key)) return;
        found.set(key, {
          id,
          line: newlinesBeforeCarry + countNewlines(windowBuf, byteIndex) + 1,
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
          while ((m = re.exec(text)) !== null) {
            record(id, m.index * step);
            if (m[0].length === 0) re.lastIndex += 1;
          }
        }
      }
      const keep = Math.min(OVERLAP_BYTES, windowBuf.length);
      const newCarry = windowBuf.subarray(windowBuf.length - keep);
      newlinesBeforeCarry += countNewlines(windowBuf, windowBuf.length - keep);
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
