// The nine manual scripts of this unit, their validator and their renderer (BR-SH-76 to BR-SH-80,
// section 3 of business-rules-scenario-harness). Scripts are data: authored text, never generated
// by an adapter. The unit holds no body of another unit's script (BR-SH-80). The library writes no
// file; the report entry writes docs/manual-tests/MS-SH-*.md only with --write-docs.

import { HARNESS_CONFIG, escapeMarkdown, isList, isScriptId, readOwn, singleLine } from './harness-config';
import type { ManualScript } from './harness-config';

const NOT_RUN_LINE = 'Report the result as not run if any precondition is missing.';

function script(
  id: string,
  title: string,
  covers: readonly string[],
  stories: readonly string[],
  preconditions: readonly string[],
  steps: readonly string[],
  expected: readonly string[],
  record: readonly string[],
): ManualScript {
  return Object.freeze({
    id,
    title,
    covers: Object.freeze(covers.slice()),
    stories: Object.freeze(stories.slice()),
    preconditions: Object.freeze(preconditions.slice()),
    steps: Object.freeze(steps.slice()),
    expected: Object.freeze(expected.slice()),
    record: Object.freeze(record.concat([NOT_RUN_LINE])),
  });
}

const PERF_PRECONDITIONS = [
  'Desktop Chrome, Edge or Firefox with WebGL2.',
  'A real GPU, not a software renderer.',
  'A 1920 by 1080 window.',
  'The built game, served as it is deployed.',
];
const PERF_RECORD = [
  'Browser and version, operating system, GPU name typed by the operator.',
  'Resolution, preset, bot count, duration in seconds, frames, average FPS, p95 frame time in ms.',
];

export const MANUAL_SCRIPTS: readonly ManualScript[] = Object.freeze([
  script(
    'MS-SH-1',
    'Frame rate with 5 bots at 1920 by 1080',
    ['perf-60fps-5-bots'],
    ['story-perf-60fps-5-bots'],
    PERF_PRECONDITIONS,
    [
      'Open the game, choose Desert Compound and 5 bots, preset High.',
      'Play 60 seconds of Combat with frame times captured.',
      'Repeat on preset Medium.',
      'Compute the average FPS from the frame times.',
    ],
    ['Average FPS is at least 60.'],
    PERF_RECORD,
  ),
  script(
    'MS-SH-2',
    'Frame rate with 20 bots on the Low preset',
    ['perf-30fps-20-bots-low'],
    ['story-performance-tiers-20-bots'],
    PERF_PRECONDITIONS,
    [
      'Open the game, choose Desert Compound and 20 bots, preset Low.',
      'Play 60 seconds of Combat with frame times captured.',
      'Compute the average FPS from the frame times.',
    ],
    ['Average FPS is at least 30.'],
    PERF_RECORD,
  ),
  script(
    'MS-SH-3',
    'No console errors in a full walkthrough',
    ['browser-console'],
    ['story-no-console-errors'],
    ['A desktop browser with the Console open and cleared.'],
    [
      'Open the main menu and choose Start Game.',
      'Wait for Combat to start.',
      'Pause with Esc.',
      'Choose Restart Round and confirm.',
      'Choose Return to Main Menu and confirm.',
    ],
    ['The Console shows no error.'],
    ['Browser and version.', 'Every error text, or the word none.'],
  ),
  script(
    'MS-SH-4',
    'Live bot count equals the setting, each count and map',
    ['browser-bot-count'],
    ['story-bot-count-test-runs'],
    ['A desktop browser.', 'Every available map listed on the match setup screen.'],
    [
      'For each count 1, 5, 10 and 20 and each available map: choose it and choose Start Game.',
      'After the countdown read the enemies remaining figure on the HUD.',
    ],
    ['Enemies remaining equals the chosen count.'],
    ['Map, count and the number shown, one line per combination.'],
  ),
  script(
    'MS-SH-5',
    'Re-run an inconclusive scenario',
    ['scenario results with the premise premise-not-met'],
    ['story-bot-count-test-runs'],
    ['The same repository state.'],
    [
      'Re-run the named scenario with another seed (set the seed in the test call, not in the unit).',
      'Record the outcome.',
    ],
    ['A passed or failed result, or the same premise again.'],
    ['Scenario id, the seeds tried and the results.'],
  ),
  script(
    'MS-SH-6',
    'Re-run a check that timed out',
    ['a check with the blocker class timeout'],
    ['story-truthful-test-report'],
    ['The same repository state.', 'A machine with enough time.'],
    [
      'Re-run the named command with a larger limit: for a verify row set SZ_VERIFY_TIMEOUT_<ROW>_S within 10 to 3600, for the total SZ_VERIFY_TIMEOUT_TOTAL_S within 120 to 14400.',
      'Run npm run verify and node scripts/test-report.mjs again.',
    ],
    ['The row has a recorded result, or the same timeout again.'],
    ['Row id, the limit used, the duration and the result.'],
  ),
  script(
    'MS-SH-7',
    'Run a check that was not yet delivered',
    ['a check with the blocker class not-yet-delivered'],
    ['story-map-industrial-warehouse', 'story-truthful-test-report'],
    ['The unit that owns the check has been delivered.'],
    [
      'Run the check named in the record. For Map 2 run patrolAndEngage through node scripts/test-report.mjs.',
      'Rebuild the report.',
    ],
    ['The record moves to passed or failed with run facts.'],
    ['Check id, revision, command and result.'],
  ),
  script(
    'MS-SH-8',
    'Clear the prerequisite of a check',
    ['a check with the blocker class prerequisite'],
    ['story-truthful-test-report'],
    ['Access to the verify report.'],
    [
      'Read the prerequisite named in the record detail.',
      'Follow the script of that row, for example MS-VERIFY-INSTALL for an install row.',
      'Run npm run verify.',
    ],
    ['The prerequisite row passes and the dependent row runs.'],
    ['Prerequisite row id, its result and the new status of the dependent row.'],
  ),
  script(
    'MS-SH-9',
    'Record the run of a pass that had no run record',
    ['a pass demoted with the blocker class no-run-record'],
    ['story-truthful-test-report'],
    ['The check can be run.'],
    [
      'Run the check through its command and keep the command line and the output.',
      'Rebuild the report through the entry.',
    ],
    ['The check appears with a recorded run.'],
    ['Command, start time, duration and an output excerpt.'],
  ),
]);

export type ScriptProblemCode =
  | 'not-a-list'
  | 'bad-id'
  | 'duplicate-id'
  | 'missing-field'
  | 'empty-list'
  | 'too-long';
export interface ScriptProblem {
  readonly id: string;
  readonly problem: ScriptProblemCode;
}

const LIST_FIELDS: readonly string[] = ['covers', 'stories', 'preconditions', 'steps', 'expected', 'record'];
const NON_EMPTY_FIELDS: readonly string[] = ['steps', 'expected', 'record'];

function textOk(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0 && value.length <= HARNESS_CONFIG.TEXT_CAP * 2;
}

function listOk(value: unknown): boolean {
  if (!isList(value) || value.length > HARNESS_CONFIG.LIST_CAP) return false;
  for (let i = 0; i < value.length; i++) if (!textOk(value[i])) return false;
  return true;
}

/** BR-SH-77. Never throws; reads every field through own data descriptors. */
export function validateManualScripts(scripts: unknown): readonly ScriptProblem[] {
  const out: ScriptProblem[] = [];
  if (!isList(scripts)) return Object.freeze([{ id: '', problem: 'not-a-list' as const }]);
  const seen: string[] = [];
  const n = Math.min(scripts.length, HARNESS_CONFIG.LIST_CAP);
  for (let i = 0; i < n; i++) {
    const item: unknown = scripts[i];
    const id = readOwn(item, 'id');
    const label = typeof id === 'string' ? singleLine(id, HARNESS_CONFIG.ID_MAX) : '';
    if (!isScriptId(id)) {
      out.push({ id: label, problem: 'bad-id' });
      continue;
    }
    if (seen.includes(id)) out.push({ id: label, problem: 'duplicate-id' });
    seen.push(id);
    if (!textOk(readOwn(item, 'title'))) out.push({ id: label, problem: 'missing-field' });
    for (let f = 0; f < LIST_FIELDS.length; f++) {
      const key = LIST_FIELDS[f];
      if (key === undefined) continue;
      const value = readOwn(item, key);
      if (!listOk(value)) out.push({ id: label, problem: 'missing-field' });
      else if (NON_EMPTY_FIELDS.includes(key) && isList(value) && value.length === 0) {
        out.push({ id: label, problem: 'empty-list' });
      }
    }
  }
  if (scripts.length > HARNESS_CONFIG.LIST_CAP) out.push({ id: '', problem: 'too-long' });
  return Object.freeze(out);
}

function lines(items: readonly string[], numbered: boolean): string {
  let out = '';
  for (let i = 0; i < items.length; i++) {
    const text = escapeMarkdown(singleLine(items[i] ?? '', HARNESS_CONFIG.TEXT_CAP));
    out += (numbered ? String(i + 1) + '. ' : '- ') + text + '\n';
  }
  return out === '' ? 'none\n' : out;
}

/** BR-SH-79: markdown with title, covers, preconditions, numbered steps, expected and record. */
export function renderManualScript(item: ManualScript): string {
  return (
    '# ' + escapeMarkdown(singleLine(item.id + ' ' + item.title, HARNESS_CONFIG.TITLE_CAP)) + '\n\n' +
    '## Covers\n\n' + lines(item.covers, false) + '\n' +
    '## Stories\n\n' + lines(item.stories, false) + '\n' +
    '## Preconditions\n\n' + lines(item.preconditions, false) + '\n' +
    '## Steps\n\n' + lines(item.steps, true) + '\n' +
    '## Expected\n\n' + lines(item.expected, false) + '\n' +
    '## Record\n\n' + lines(item.record, false)
  );
}
