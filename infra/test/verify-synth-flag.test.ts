// Drift guard for the merge gate (review round 1, finding 1; DA-SI-15; R-WF-1).
//
// The resolver refuses the synth fixture unless the run carries `-c sz-no-publish=true`. The
// `cdk-synth` row of `verify` is the only caller that uses the fixture, so if its command ever
// loses the flag, the row fails at the first real synth and the Bolt can never merge. This test
// fails first, in `npm test`, with a message that names the cause, so the drift is never silent.
// It reads the real catalogue and the README, and it has crafted negative cases (DP-3).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NO_PUBLISH_CONTEXT_KEY } from '../lib/policy.js';
import { REPO_ROOT } from './support.js';

interface CatalogueCommand {
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
}

interface CatalogueRow {
  readonly id: string;
  readonly commands?: readonly CatalogueCommand[];
}

/** True when the argument list holds `-c <key>=true` (the pair, in that order, with that value). */
function carriesNoPublishFlag(args: readonly string[]): boolean {
  const wanted = `${NO_PUBLISH_CONTEXT_KEY}=true`;
  return args.some((arg, index) => arg === '-c' && args[index + 1] === wanted);
}

async function loadSynthRow(): Promise<CatalogueRow> {
  const url = pathToFileURL(join(REPO_ROOT, 'scripts', 'lib', 'catalogue.mjs')).href;
  const module = (await import(url)) as { CATALOGUE: readonly CatalogueRow[] };
  const rows = module.CATALOGUE.filter((row) => row.id === 'cdk-synth');
  expect(rows).toHaveLength(1);
  return rows[0] as CatalogueRow;
}

describe('the cdk-synth row of verify carries the no-publish flag', () => {
  it('runs `cdk synth` from infra/ with `-c sz-no-publish=true`', async () => {
    const row = await loadSynthRow();
    expect(row.commands).toHaveLength(1);
    const command = row.commands?.[0] as CatalogueCommand;
    expect(command.file).toBe('npx');
    expect(command.cwd).toBe('infra');
    expect(command.args).toEqual(expect.arrayContaining(['cdk', 'synth']));
    expect(carriesNoPublishFlag(command.args)).toBe(true);
  });

  it('keeps `--no-install`, so a synth never downloads code', async () => {
    const command = (await loadSynthRow()).commands?.[0] as CatalogueCommand;
    expect(command.args).toContain('--no-install');
  });
});

describe('carriesNoPublishFlag fires on crafted bad commands (DP-3)', () => {
  const good = ['--no-install', 'cdk', 'synth', '--quiet', '-c', 'sz-no-publish=true'];

  it('accepts the good command, and the flag in any position', () => {
    expect(carriesNoPublishFlag(good)).toBe(true);
    expect(carriesNoPublishFlag(['-c', 'sz-no-publish=true', 'cdk', 'synth'])).toBe(true);
  });

  it.each([
    ['no flag at all', ['--no-install', 'cdk', 'synth', '--quiet']],
    ['the value without -c', ['cdk', 'synth', 'sz-no-publish=true']],
    ['-c with another key', ['cdk', 'synth', '-c', 'other=true']],
    ['the flag set to false', ['cdk', 'synth', '-c', 'sz-no-publish=false']],
    ['-c as the last argument', ['cdk', 'synth', 'sz-no-publish=true', '-c']],
    ['an empty list', []],
  ])('rejects %s', (_name, args) => {
    expect(carriesNoPublishFlag(args)).toBe(false);
  });
});

describe('the README states the real protection (R-WF-2)', () => {
  const readme = readFileSync(join(REPO_ROOT, 'README.md'), 'utf8');

  it('names the context flag, and no longer claims a stale variable alone is covered', () => {
    expect(readme).toContain(NO_PUBLISH_CONTEXT_KEY);
    expect(readme).not.toContain('so a stale shell variable cannot publish the wrong folder.');
  });

  it('points MS-VERIFY-INSTALL at MS-SITE-PINS', () => {
    expect(readme).toContain('MS-SITE-PINS');
  });
});
