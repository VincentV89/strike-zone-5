// DA-SI-9 and OI-ID-4: the template does not depend on which folder is published, apart from the
// asset hash. This is the only evidence that the `verify` cdk-synth row, which uses the synth
// fixture, is representative of a real deploy of web/dist.
//
// Part 1 tests the helpers on crafted JSON, with a negative case for each way parity can fail, and
// needs no CDK. Part 2 builds the real stack from two different folders and is not run until
// aws-cdk-lib is installed. Where the asset hash sits in the template is recalled (OI-SD-8).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { clone } from './good-template.js';
import {
  HASH_MASK,
  countAssetHashes,
  diffPaths,
  maskAssetHashes,
  parityDifferences,
} from './parity.js';
import { FIXTURE_DIR, makeTempDir, removeTempDirs } from './support.js';

afterAll(removeTempDirs);

// Built by repetition at run time: no literal hash is held in a tracked file.
const hashA = 'a1'.repeat(32);
const hashB = 'b2'.repeat(32);
type Json = Record<string, unknown>;

function template(hash: string): Json {
  return {
    Resources: {
      Deployment: {
        Type: 'Custom::CDKBucketDeployment',
        Properties: { SourceObjectKeys: [`${hash}.zip`], Prune: false, DistributionPaths: ['/*'] },
      },
      Layer: { Type: 'AWS::Lambda::LayerVersion', Properties: { Content: { S3Key: `${hash}.zip` } } },
    },
    Outputs: { SiteUrl: { Value: 'https://example.invalid' } },
  };
}

describe('maskAssetHashes and countAssetHashes', () => {
  it('replaces a 64-character hash in values, nested arrays and keys', () => {
    const masked = maskAssetHashes({ [`k-${hashA}`]: [`${hashA}.zip`, { x: `p/${hashA}/q` }] });
    expect(JSON.stringify(masked)).not.toContain(hashA);
    expect(masked).toEqual({ [`k-${HASH_MASK}`]: [`${HASH_MASK}.zip`, { x: `p/${HASH_MASK}/q` }] });
  });

  it('leaves shorter hexadecimal strings and other values alone', () => {
    const value = { id: 'ab12cd34', n: 3, b: true, none: null, short: 'f'.repeat(63) };
    expect(maskAssetHashes(value)).toEqual(value);
  });

  it('counts hashes, so a test can prove the mask had something to do (no-vacuous-pass)', () => {
    expect(countAssetHashes(template(hashA))).toBe(2);
    expect(countAssetHashes({})).toBe(0);
    expect(countAssetHashes(undefined)).toBe(0);
  });
});

describe('diffPaths', () => {
  it('returns nothing for equal values', () => {
    expect(diffPaths(template(hashA), clone(template(hashA)))).toEqual([]);
  });

  it('names the paths of changed values, added keys, removed keys and length changes', () => {
    const a = { x: 1, list: [1, 2], gone: true, same: 'a' };
    const b = { x: 2, list: [1, 2, 3], added: true, same: 'a' };
    expect(diffPaths(a, b)).toEqual(['$.added', '$.gone', '$.list.length', '$.x']);
  });

  it('tells apart a value and a different type', () => {
    expect(diffPaths({ x: 1 }, { x: '1' })).toEqual(['$.x']);
    expect(diffPaths({ x: [] }, { x: {} })).toEqual(['$.x']);
  });

  it('is bounded', () => {
    const wide = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, i]));
    const other = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, i + 1]));
    expect(diffPaths(wide, other, 10).length).toBeLessThanOrEqual(10);
  });
});

describe('parityDifferences', () => {
  it('is empty when the templates differ only by the asset hash', () => {
    expect(JSON.stringify(template(hashA))).not.toBe(JSON.stringify(template(hashB)));
    expect(parityDifferences(template(hashA), template(hashB))).toEqual([]);
  });

  it('fails when a property depends on the folder (negative case)', () => {
    const b = template(hashB);
    ((b.Resources as Json).Deployment as Json).Properties = { ...(((b.Resources as Json).Deployment as Json).Properties as Json), FileCount: 12 };
    expect(parityDifferences(template(hashA), b)).toEqual(['$.Resources.Deployment.Properties.FileCount']);
  });

  it('fails when a value that is not a hash depends on the folder (negative case)', () => {
    const b = template(hashB);
    ((b.Outputs as Json).SiteUrl as Json).Value = 'https://other.invalid';
    expect(parityDifferences(template(hashA), b)).toEqual(['$.Outputs.SiteUrl.Value']);
  });

  it('fails when a whole resource appears for one folder only (negative case)', () => {
    const b = template(hashB);
    (b.Resources as Json).Extra = { Type: 'AWS::S3::Bucket' };
    expect(parityDifferences(template(hashA), b)).toEqual(['$.Resources.Extra']);
  });

  it('fails when a hash-looking value is shorter than a real hash, so the mask is not too greedy', () => {
    const a = template(hashA);
    const b = template(hashA);
    ((a.Outputs as Json).SiteUrl as Json).Value = 'c3'.repeat(31);
    ((b.Outputs as Json).SiteUrl as Json).Value = 'd4'.repeat(31);
    expect(parityDifferences(a, b)).toEqual(['$.Outputs.SiteUrl.Value']);
  });
});

/** A folder shaped like a Vite build: hashed file names, a nested folder, different sizes. */
function writeBuildLikeFolder(): string {
  const dir = makeTempDir('sz-parity-site-');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><body><script type="module" src="/assets/index-Ab12Cd34.js"></script></body></html>\n');
  writeFileSync(join(dir, 'assets', 'index-Ab12Cd34.js'), 'export const a = 1;\n'.repeat(50));
  writeFileSync(join(dir, 'assets', 'vendor-Ef56Gh78.js'), 'export const b = 2;\n'.repeat(300));
  writeFileSync(join(dir, 'assets', 'index-Ij90Kl12.css'), 'body{margin:0}\n');
  return dir;
}

describe('the real stack, built from two different folders (not run until install)', () => {
  it('has the same template apart from asset hashes, and the mask had hashes to mask', async () => {
    // Imported here so Part 1 does not need aws-cdk-lib.
    const { buildFixtureStack, buildStackFrom } = await import('./stack-support.js');
    const fixture = buildFixtureStack();
    const other = buildStackFrom(writeBuildLikeFolder());

    expect(countAssetHashes(fixture.json)).toBeGreaterThan(0);
    expect(countAssetHashes(other.json)).toBeGreaterThan(0);
    expect(JSON.stringify(fixture.json)).not.toBe(JSON.stringify(other.json));
    expect(parityDifferences(fixture.json, other.json)).toEqual([]);
  });

  it('would report a template property that depends on the folder', async () => {
    const { buildFixtureStack, buildStackFrom } = await import('./stack-support.js');
    const fixture = buildFixtureStack();
    const other = buildStackFrom(writeBuildLikeFolder());
    const tampered = clone(other.json) as Json;
    const deploymentId = Object.keys(tampered.Resources as Json).find(
      (id) => ((tampered.Resources as Json)[id] as Json).Type === 'Custom::CDKBucketDeployment',
    );
    expect(deploymentId).toBeDefined();
    (((tampered.Resources as Json)[deploymentId as string] as Json).Properties as Json).FileCount = 4;
    expect(parityDifferences(fixture.json, tampered).length).toBe(1);
  });

  it('uses the committed fixture as one of the two folders', () => {
    expect(FIXTURE_DIR.endsWith('site-asset')).toBe(true);
  });
});
