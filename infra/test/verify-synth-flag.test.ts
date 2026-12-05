// Drift guard for the merge gate (review round 1, finding 1; DA-SI-15; R-WF-1).
//
// The resolver refuses the synth fixture unless the run carries `-c sz-no-publish=true`. The
// `cdk-synth` row of `verify` is the only caller that uses the fixture, so if its command ever
// loses the flag, the row fails at the first real synth and the Bolt can never merge. This test
// fails first, in `npm test`, with a message that names the cause, so the drift is never silent.
// It reads the real catalogue and the README, and it has crafted negative cases (DP-3).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NO_PUBLISH_CONTEXT_KEY } from '../lib/policy.js';
import { INFRA_DIR, REPO_ROOT } from './support.js';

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

// SEC-SI-18, DS-SI-03 (T-SDSI-04, T-SDSI-05): the flag is never persisted. A flag stored in cdk.json
// or cdk.context.json would be present on every run, including a deploy, and together with a stale
// seam pair it would let the fixture be published. Only the command line (`-c`) may carry it.

/** JSON paths (never values) of every object key equal to `key`, at any depth, through arrays. */
function findKey(value: unknown, key: string, path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => findKey(item, key, `${path}[${index}]`));
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([name, child]) => [
    ...(name === key ? [`${path}.${name}`] : []),
    ...findKey(child, key, `${path}.${name}`),
  ]);
}

describe('findKey fires on crafted bad configuration (DP-3)', () => {
  const key = NO_PUBLISH_CONTEXT_KEY;
  it('finds the key at the top level, nested in context, and inside an array of objects', () => {
    expect(findKey({ [key]: true }, key)).toEqual([`$.${key}`]);
    expect(findKey({ context: { [key]: 'true' } }, key)).toEqual([`$.context.${key}`]);
    expect(findKey({ list: [{ a: 1 }, { deep: { [key]: false } }] }, key)).toEqual([`$.list[1].deep.${key}`]);
  });

  it('does not count the key text when it appears only as a value', () => {
    expect(findKey({ app: `npx cdk synth -c ${key}=true`, note: [key] }, key)).toEqual([]);
  });

  it('returns nothing for scalars and null', () => {
    for (const value of [null, 1, 'x', true, undefined]) expect(findKey(value, key)).toEqual([]);
  });
});

describe('the committed CDK configuration does not persist the no-publish flag', () => {
  const files = [join(INFRA_DIR, 'cdk.json'), join(INFRA_DIR, 'cdk.context.json')];
  const read = files.filter((file) => existsSync(file));

  it('reads cdk.json (required) and finds no sz-no-publish key at any depth', () => {
    // Count assertions: at least cdk.json was read, so an empty list cannot pass.
    expect(read).toContain(files[0]);
    expect(read.length).toBeGreaterThanOrEqual(1);
    for (const file of read) {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
      expect(findKey(parsed, NO_PUBLISH_CONTEXT_KEY), file).toEqual([]);
    }
  });

  it('keeps the app command exactly as documented, with no SZ_ variable or flag baked in (T-SDSI-05)', () => {
    const config = JSON.parse(readFileSync(files[0] as string, 'utf8')) as Record<string, unknown>;
    expect(typeof config.app).toBe('string');
    expect(config.app).toBe('npx --no-install tsx bin/app.ts');
    expect(String(config.app)).not.toContain('SZ_');
    expect(String(config.app)).not.toContain(NO_PUBLISH_CONTEXT_KEY);
  });
});

describe('the README does not present an SZ-prefixed teardown as normal (T-SDSI-07, SEC-SI-19)', () => {
  const readme = readFileSync(join(REPO_ROOT, 'README.md'), 'utf8');
  const destroyLines = readme.split('\n').filter((line) => line.includes('cdk destroy'));

  it('has no destroy command on a line that also sets a seam variable', () => {
    for (const line of destroyLines) expect(line).not.toMatch(/SZ_(SKIP_WEB_BUILD|SITE_ASSET_PATH)/);
  });

  it('has no destroy command line that carries the flag either', () => {
    for (const line of destroyLines) expect(line).not.toContain(NO_PUBLISH_CONTEXT_KEY);
  });

  it('describes the flag as set by verify only, and teardown as plain destroy', () => {
    expect(readme).toContain('plain `npx --no-install cdk destroy --all`');
    expect(readme).not.toContain('a teardown pass and a deploy never does');
  });
});
