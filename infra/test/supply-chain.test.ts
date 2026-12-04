// SEC-SI-13: exact pins, the closed dependency set, the floor, no lifecycle scripts and the CLI
// rule under split versioning. The committed manifest must pass, and each crafted bad manifest
// must be reported, so the checker cannot pass vacuously.

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clone } from './good-template.js';
import { compareVersions, checkInfraManifest, parseExactVersion } from '../lib/manifest-check.js';
import { CLI_MIN_FOR_LIBRARY } from '../lib/policy.js';
import { INFRA_DIR, REPO_ROOT, readJsonFile } from './support.js';

type Json = Record<string, unknown>;

const manifest = readJsonFile(join(INFRA_DIR, 'package.json')) as Json;
const floors = readJsonFile(join(REPO_ROOT, 'config', 'version-floors.json')) as Record<string, string>;

function codes(candidate: unknown, cliMin: Record<string, string> = CLI_MIN_FOR_LIBRARY): string[] {
  return checkInfraManifest(candidate, floors, cliMin).violations.map((v) => v.code);
}

function withChange(mutate: (m: Json) => void): Json {
  const copy = clone(manifest);
  mutate(copy);
  return copy;
}

describe('the committed infra manifest', () => {
  it('passes, and examined at least the four pinned packages', () => {
    const result = checkInfraManifest(manifest, floors);
    expect(result.violations).toEqual([]);
    expect(result.evaluated).toBeGreaterThanOrEqual(4);
  });

  it('has the CLI at or above the minimum for the library pin (equality is not the rule)', () => {
    const library = (manifest.dependencies as Json)['aws-cdk-lib'] as string;
    const cli = (manifest.devDependencies as Json)['aws-cdk'] as string;
    const minimum = CLI_MIN_FOR_LIBRARY[library];
    expect(minimum).toBeDefined();
    expect(compareVersions(parseExactVersion(cli) ?? [0, 0, 0], parseExactVersion(minimum) ?? [9, 9, 9])).toBeGreaterThanOrEqual(0);
  });

  it('keeps the library at or above the floor owned by workspace-foundation', () => {
    const library = parseExactVersion((manifest.dependencies as Json)['aws-cdk-lib']);
    const floor = parseExactVersion(floors['aws-cdk-lib']);
    expect(library).toBeDefined();
    expect(floor).toBeDefined();
    expect(compareVersions(library ?? [0, 0, 0], floor ?? [9, 9, 9])).toBeGreaterThanOrEqual(0);
  });
});

describe('version helpers', () => {
  it('parses exact versions only', () => {
    expect(parseExactVersion('2.170.0')).toEqual([2, 170, 0]);
    for (const bad of ['^2.170.0', '~2.170.0', '2.170', '2.170.0-beta.1', 'latest', '>=2.0.0', 'file:../x', 'git+https://x', 'workspace:*', '', 7, undefined]) {
      expect(parseExactVersion(bad)).toBeUndefined();
    }
  });

  it('compares numerically, not as text', () => {
    expect(compareVersions([2, 1000, 0], [2, 170, 0])).toBeGreaterThan(0);
    expect(compareVersions([2, 9, 0], [2, 10, 0])).toBeLessThan(0);
    expect(compareVersions([2, 170, 0], [2, 170, 0])).toBe(0);
    expect(compareVersions([3, 0, 0], [2, 999, 999])).toBeGreaterThan(0);
  });
});

describe('crafted bad manifests are reported', () => {
  it('a range operator', () => {
    expect(codes(withChange((m) => ((m.dependencies as Json)['aws-cdk-lib'] = '^2.170.0')))).toContain('DEP_NOT_EXACT');
  });

  it.each(['latest', '2.170.0-rc.1', 'file:../lib', 'git+https://host/repo', 'workspace:*'])('the specifier %s', (spec) => {
    expect(codes(withChange((m) => ((m.dependencies as Json).constructs = spec)))).toContain('DEP_NOT_EXACT');
  });

  it('an extra dependency and an alpha module', () => {
    expect(codes(withChange((m) => ((m.dependencies as Json).lodash = '4.17.21')))).toContain('DEP_NOT_ALLOWED');
    expect(codes(withChange((m) => ((m.dependencies as Json)['@aws-cdk/aws-x-alpha'] = '2.170.0')))).toContain('DEP_NOT_ALLOWED');
    expect(codes(withChange((m) => ((m.devDependencies as Json).esbuild = '0.24.0')))).toContain('DEP_NOT_ALLOWED');
  });

  it('a missing required package', () => {
    expect(codes(withChange((m) => delete (m.dependencies as Json).constructs))).toContain('DEP_MISSING');
    expect(codes(withChange((m) => delete (m.devDependencies as Json)['aws-cdk']))).toContain('DEP_MISSING');
  });

  it.each(['overrides', 'resolutions', 'bundledDependencies', 'bundleDependencies'])('the field %s', (field) => {
    expect(codes(withChange((m) => (m[field] = {})))).toContain('DEP_OVERRIDE_PRESENT');
  });

  it.each(['preinstall', 'install', 'postinstall', 'prepare', 'prepublish', 'prepublishOnly'])('the lifecycle script %s', (name) => {
    expect(codes(withChange((m) => ((m.scripts as Json)[name] = 'node x.js')))).toContain('LIFECYCLE_SCRIPT_PRESENT');
  });

  it('a library below the floor', () => {
    const low = withChange((m) => ((m.dependencies as Json)['aws-cdk-lib'] = '2.155.0'));
    expect(codes(low, { ...CLI_MIN_FOR_LIBRARY, '2.155.0': '2.155.0' })).toContain('BELOW_FLOOR');
  });

  it('a library pin with no CLI entry fails closed', () => {
    // 9.9.9 can never gain an entry, so a pin bump in policy.ts cannot make this case vacuous.
    const unlisted = withChange((m) => ((m.dependencies as Json)['aws-cdk-lib'] = '9.9.9'));
    expect(codes(unlisted)).toContain('CLI_MIN_MISSING');
    expect(CLI_MIN_FOR_LIBRARY['9.9.9']).toBeUndefined();
  });

  it('a CLI older than the minimum for its library pin', () => {
    const map = { '2.170.0': '2.1000.0' };
    expect(codes(manifest, map)).toContain('CLI_BELOW_MIN');
  });

  it('a CLI that is numbered independently and above the minimum is fine', () => {
    const newer = withChange((m) => {
      (m.dependencies as Json)['aws-cdk-lib'] = '2.174.0';
      (m.devDependencies as Json)['aws-cdk'] = '2.1000.0';
    });
    expect(codes(newer, { '2.174.0': '2.1000.0' })).toEqual([]);
  });

  it('a missing or unusable floor file', () => {
    const result = checkInfraManifest(manifest, {}, CLI_MIN_FOR_LIBRARY);
    expect(result.violations.map((v) => v.code)).toContain('FLOOR_UNREADABLE');
  });

  it('input that is not a manifest examines nothing and reports missing packages', () => {
    for (const input of [null, undefined, 4, 'x', []]) {
      const result = checkInfraManifest(input, floors);
      expect(result.evaluated).toBe(0);
      expect(result.violations.map((v) => v.code)).toContain('DEP_MISSING');
    }
  });
});
