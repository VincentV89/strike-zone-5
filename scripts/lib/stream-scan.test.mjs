// Streaming scanner (security design 5.4, AM-WFD-7): T-WFN-19 (linearity by step count) and
// T-WFN-20 (differential against the committed scanner, tick cadence, early stop).

import { open } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { compilePatterns } from './patterns.mjs';
import { CHUNK_BYTES, OVERLAP_BYTES, scanFileBytes } from './stream-scan.mjs';
import { cleanupRepos, fake, makeRepo } from './test-support.mjs';

afterEach(cleanupRepos);

/** Ten-line LCG so the generated files are the same on every run. */
function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const fileIn = (name, data) => {
  const root = makeRepo({});
  const abs = join(root, name);
  writeFileSync(abs, data);
  return abs;
};

const stepsFor = async (abs) => {
  let total = 0;
  await scanFileBytes(abs, compilePatterns(), { onStep: (k) => (total += k) });
  return total;
};

describe('stream scanner is linear in matches (T-WFN-19)', () => {
  const dense = (n) => Buffer.from(`${fake.awsKeyId()}\n`.repeat(n));

  it('steps(4n) <= 4 * steps(n) + 64 for 5,000 and 20,000 matches in one window', async () => {
    const small = await stepsFor(fileIn('a.txt', dense(5000)));
    const big = await stepsFor(fileIn('b.txt', dense(20000)));
    expect(small).toBeGreaterThan(5000);
    expect(big).toBeLessThanOrEqual(4 * small + 64);
  });

  it('the committed accounting (newlines counted from byte 0 per match) fails the same assertion', () => {
    // The committed record() charged `byteIndex` bytes for every new match.
    const committedCharge = (n) => {
      const text = dense(n).toString('latin1');
      const re = compilePatterns().find((p) => p.id === 'aws-access-key-id').re;
      let total = 0;
      let m;
      while ((m = re.exec(text)) !== null) total += m.index;
      return total;
    };
    expect(committedCharge(20000)).toBeGreaterThan(4 * committedCharge(5000) + 64);
  });

  it('still gives the line of every match', async () => {
    const lines = Array.from({ length: 300 }, (_, i) => (i % 7 === 0 ? `k ${fake.awsKeyId()}` : `plain ${i}`));
    const hits = await scanFileBytes(fileIn('c.txt', Buffer.from(lines.join('\n'))), compilePatterns());
    expect(hits.map((h) => h.line)).toEqual(lines.flatMap((l, i) => (i % 7 === 0 ? [i + 1] : [])));
  });
});

/** The committed scanner (c396d09), the reference of T-WFN-20. */
async function committedScan(absPath, matchers) {
  const countNewlines = (buf, end) => {
    let n = 0;
    for (let i = 0; i < end; i += 1) if (buf[i] === 0x0a) n += 1;
    return n;
  };
  const looksUtf16 = (head) => {
    if (head.length >= 2) {
      const bom = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff);
      if (bom) return true;
    }
    return head.includes(0);
  };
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
        found.set(key, { id, line: newlinesBeforeCarry + countNewlines(windowBuf, byteIndex) + 1 });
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
      carry = Buffer.from(windowBuf.subarray(windowBuf.length - keep));
      newlinesBeforeCarry += countNewlines(windowBuf, windowBuf.length - keep);
      chunkStart += bytesRead;
    }
    return [...found.values()];
  } finally {
    await handle.close();
  }
}

const keyOf = (hits) => hits.map((h) => `${h.id}:${h.line}`).sort();

describe('stream scanner against the committed scanner (T-WFN-20)', () => {
  const SECRETS = [() => fake.awsKeyId(), () => fake.githubToken(), () => fake.npmToken(), () => fake.slackToken()];

  /** A generated file: words and newlines, secrets at random places and across chunk edges. */
  function generate(rand, index) {
    const crlf = index % 5 === 4;
    const utf16 = index % 5 === 2 || index % 5 === 3; // 8 of 20
    const unit = utf16 ? 2 : 1;
    const targetChars = Math.floor((CHUNK_BYTES * (1 + rand() * 1.4)) / unit);
    const parts = [];
    let chars = 0;
    const eol = crlf ? '\r\n' : '\n';
    const planted = [CHUNK_BYTES / unit - 7, CHUNK_BYTES / unit - OVERLAP_BYTES / unit - 3, CHUNK_BYTES / unit + 200];
    let nextPlant = 0;
    while (chars < targetChars) {
      if (nextPlant < planted.length && chars >= planted[nextPlant]) {
        const secret = ` ${SECRETS[nextPlant % SECRETS.length]()} `;
        parts.push(secret);
        chars += secret.length;
        nextPlant += 1;
        continue;
      }
      const roll = rand();
      let piece;
      if (roll < 0.0004) piece = ` ${SECRETS[Math.floor(rand() * SECRETS.length)]()} `;
      else if (roll < 0.15) piece = eol;
      else piece = `word${Math.floor(rand() * 1000)} `;
      parts.push(piece);
      chars += piece.length;
    }
    const text = parts.join('');
    return utf16 ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]) : Buffer.from(text, 'latin1');
  }

  it('gives the same (id, line) sets for 20 generated files of 1 to 2.5 MiB', async () => {
    const rand = lcg(31337);
    let hitsSeen = 0;
    for (let i = 0; i < 20; i += 1) {
      const data = generate(rand, i);
      expect(data.length, `file ${i}`).toBeGreaterThan(CHUNK_BYTES);
      const abs = fileIn(`gen-${i}.txt`, data);
      const expected = keyOf(await committedScan(abs, compilePatterns()));
      const actual = keyOf(await scanFileBytes(abs, compilePatterns()));
      expect(actual, `file ${i}`).toEqual(expected);
      hitsSeen += expected.length;
    }
    expect(hitsSeen).toBeGreaterThanOrEqual(60);
  }, 120_000);

  const denseFile = (mib) => {
    const piece = `${fake.awsKeyId()}${' '.repeat(4096 - fake.awsKeyId().length)}`;
    return Buffer.from(piece.repeat((mib * 1024 * 1024) / 4096));
  };

  it('ticks at least 15 times per MiB on a file with a match every 4,096 bytes', async () => {
    let ticks = 0;
    await scanFileBytes(fileIn('dense.txt', denseFile(2)), compilePatterns(), { onTick: () => (ticks += 1) });
    expect(ticks).toBeGreaterThanOrEqual(30);
  });

  it('a tick that throws stops the scan before it ends', async () => {
    let ticks = 0;
    let steps = 0;
    const abs = fileIn('dense3.txt', denseFile(3));
    const failing = scanFileBytes(abs, compilePatterns(), {
      onStep: (k) => (steps += k),
      onTick: () => {
        ticks += 1;
        if (ticks === 3) throw Object.assign(new Error('deadline'), { code: 'DEADLINE' });
      },
    });
    await expect(failing).rejects.toThrow('deadline');
    expect(ticks).toBe(3);
    expect(steps).toBeLessThan(await stepsFor(abs));
  });

  it('keeps the chunk size and overlap of the committed scanner', () => {
    expect(CHUNK_BYTES).toBe(1024 * 1024);
    expect(OVERLAP_BYTES).toBe(512);
  });
});
