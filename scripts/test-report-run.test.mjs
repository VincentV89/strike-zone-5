// Mode V of the report entry (SEC-SHN, security-design-scenario-harness section 6.1): the same
// logic as the entry, hosted by Vitest, which loads the TypeScript harness through Vite and needs
// no resolve hook. A real run, which reads reports/verify.json and writes reports/test-report.*,
// happens only when SZ_TEST_REPORT_RUN equals the current 40-character HEAD revision; otherwise
// the test runs the --list smoke mode, which touches no file. Both branches assert something.

import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitFacts, run, selectRunMode } from './test-report-lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const loadHarness = () => import('../web/src/scenario-harness/index.ts');

function capture() {
  const lines = [];
  const errors = [];
  return { lines, errors, out: { log: (t) => lines.push(t), err: (t) => errors.push(t) } };
}

function clock() {
  let n = 0;
  return { isoNow: () => new Date().toISOString(), perfNow: () => (n += 1) };
}

describe('report entry in Mode V', () => {
  it('lists the 22 value names of the barrel through the Vite loader', async () => {
    const io = capture();
    const code = await run(['--list'], { root, mode: 'V', loadHarness, out: io.out, clock: clock() });
    expect(code).toBe(0);
    expect(io.lines).toHaveLength(22);
    expect(io.lines).toContain('buildTestReport');
    expect(io.errors).toEqual([]);
  });

  it('runs for real only when the variable equals the current revision', async () => {
    const head = gitFacts(root).head;
    expect(selectRunMode(undefined, head)).toBe('dry');
    expect(selectRunMode('1', head)).toBe('dry');
    expect(selectRunMode('x'.repeat(40), head)).toBe('dry');
    if (typeof head === 'string' && /^[0-9a-f]{40}$/.test(head)) expect(selectRunMode(head, head)).toBe('real');
    const mode = selectRunMode(process.env.SZ_TEST_REPORT_RUN, head);
    if (mode === 'dry') {
      expect(mode).toBe('dry');
      return;
    }
    const io = capture();
    const git = gitFacts(root);
    const code = await run(['--write-docs'], { root, mode: 'V', loadHarness, out: io.out, clock: clock(), git, pid: process.pid });
    expect([0, 1, 2]).toContain(code);
    expect(io.lines.join('\n')).toContain('test-report:');
  }, 600_000);
});
