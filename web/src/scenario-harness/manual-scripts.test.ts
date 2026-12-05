// Tests of manual-scripts.ts (BR-SH-76 to BR-SH-80; T-SH-76 to T-SH-80).

import { describe, expect, it } from 'vitest';
import { MANUAL_SCRIPTS, renderManualScript, validateManualScripts } from './manual-scripts';
import type { ScriptProblem } from './manual-scripts';
import { buildTestReport } from './test-report';

const first = MANUAL_SCRIPTS[0];
if (first === undefined) throw new Error('no script');

describe('MANUAL_SCRIPTS (T-SH-76, T-SH-78)', () => {
  it('holds MS-SH-1 to MS-SH-9, frozen, with zero validator problems', () => {
    expect(MANUAL_SCRIPTS.map((s) => s.id)).toEqual(['MS-SH-1', 'MS-SH-2', 'MS-SH-3', 'MS-SH-4', 'MS-SH-5', 'MS-SH-6', 'MS-SH-7', 'MS-SH-8', 'MS-SH-9']);
    expect(validateManualScripts(MANUAL_SCRIPTS)).toEqual([]);
    expect(Object.isFrozen(MANUAL_SCRIPTS)).toBe(true);
    for (const script of MANUAL_SCRIPTS) {
      for (const list of [script.covers, script.stories, script.preconditions, script.steps, script.expected, script.record]) {
        expect(Object.isFrozen(list)).toBe(true);
      }
      expect(script.steps.length).toBeGreaterThan(0);
      expect(script.expected.length).toBeGreaterThan(0);
      expect(script.record.length).toBeGreaterThan(0);
      expect(script.record[script.record.length - 1]).toBe('Report the result as not run if any precondition is missing.');
    }
  });

  it('names the machine facts the performance scripts record', () => {
    for (const id of ['MS-SH-1', 'MS-SH-2']) {
      const script = MANUAL_SCRIPTS.find((s) => s.id === id);
      expect(script?.record.join(' ')).toContain('GPU name typed by the operator');
      expect(script?.record.join(' ')).toContain('average FPS');
    }
  });

  it('covers every check the report names as standing or by class', () => {
    const covers = MANUAL_SCRIPTS.flatMap((s) => s.covers).join(' | ');
    for (const word of ['perf-60fps-5-bots', 'perf-30fps-20-bots-low', 'browser-console', 'browser-bot-count', 'timeout', 'not-yet-delivered', 'prerequisite', 'no-run-record']) {
      expect(covers).toContain(word);
    }
  });
});

describe('validateManualScripts (T-SH-77)', () => {
  const problems = (list: unknown): string[] => validateManualScripts(list).map((p: ScriptProblem) => p.problem);

  it('reports a non-list', () => {
    expect(problems('x')).toEqual(['not-a-list']);
    expect(problems(null)).toEqual(['not-a-list']);
  });

  it('reports a bad id, a duplicate id, a missing field and an empty list', () => {
    expect(problems([{ ...first, id: 'ms-sh-1' }])).toEqual(['bad-id']);
    expect(problems([first, first])).toEqual(['duplicate-id']);
    expect(problems([{ ...first, title: '' }])).toEqual(['missing-field']);
    expect(problems([{ ...first, steps: 'x' }])).toEqual(['missing-field']);
    expect(problems([{ ...first, steps: [] }])).toEqual(['empty-list']);
    expect(problems([{ ...first, expected: [] }, { ...first, id: 'MS-X', record: [] }])).toEqual(['empty-list', 'empty-list']);
    expect(problems([{ ...first, steps: [5] }])).toEqual(['missing-field']);
    expect(problems([7])).toEqual(['bad-id']);
    expect(problems(new Array(501).fill(null))).toContain('too-long');
  });

  it('never throws for hostile input', () => {
    const revoked = Proxy.revocable([], {});
    revoked.revoke();
    const getter = { get id(): string { throw new Error('getter'); } };
    for (const bad of [undefined, revoked.proxy, [getter], [Object.create(first)]]) {
      expect(() => validateManualScripts(bad)).not.toThrow();
    }
  });

  it('an invalid supplied script does not resolve in a report (T-SH-80)', () => {
    const r = buildTestReport({ runs: [], notRun: [{ id: 'n', title: 't', blocker: 'environment', detail: 'd', manualScriptId: 'MS-SH-1', disclosure: null, stories: [] }], manualScripts: [{ ...first, steps: [] }] });
    expect(r.defects.map((d) => d.code)).toEqual(['invalid-manual-script', 'missing-manual-script']);
  });
});

describe('renderManualScript (T-SH-79)', () => {
  it('writes the title, covers, preconditions, numbered steps, expected and record', () => {
    const text = renderManualScript(first);
    expect(text.startsWith('# MS-SH-1 Frame rate')).toBe(true);
    const headings = text.split('\n').filter((l) => l.startsWith('## '));
    expect(headings).toEqual(['## Covers', '## Stories', '## Preconditions', '## Steps', '## Expected', '## Record']);
    expect(text).toContain('1. Open the game');
    expect(text).toContain('2. Play 60 seconds');
    expect(text.endsWith('\n')).toBe(true);
  });

  it('strips controls and escapes markup in every line, and prints none for an empty list', () => {
    const odd = { ...first, title: 'T|`<b>\u0000', covers: [], steps: ['a\nb', 'x'.repeat(2000)] };
    const text = renderManualScript(odd);
    expect(text).toContain('T\\|\\`\\<b\\> ');
    expect(text).toContain('## Covers\n\nnone\n');
    expect(text).toContain('1. a b');
    expect(text.split('\n').every((l) => l.length < 1000)).toBe(true);
  });

  it('every library script renders', () => {
    for (const script of MANUAL_SCRIPTS) expect(renderManualScript(script).length).toBeGreaterThan(200);
  });
});
