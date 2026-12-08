import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanDirectory, scanText } from '../../scripts/scan-secrets';

// Built at runtime so this file itself never contains a key-shaped literal.
const FAKE_KEY_ID = ['AKIA', 'Z'.repeat(16)].join('');

describe('bundle secret scan', () => {
  it('passes ordinary bundle code', () => {
    expect(scanText('a.js', 'const AKIA = 1; console.info("AKIAshort")')).toEqual([]);
  });

  it('flags an AWS access key id and a private key block', () => {
    expect(scanText('a.js', `k="${FAKE_KEY_ID}"`).map((f) => f.name)).toEqual([
      'AWS access key id',
    ]);
    const pem = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
    expect(scanText('b.txt', pem)).toHaveLength(1);
  });

  it('walks nested directories and reports the relative file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sz-scan-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html>');
    writeFileSync(join(dir, 'assets', 'x.js'), `var k='${FAKE_KEY_ID}'`);
    expect(scanDirectory(dir)).toEqual([
      { file: join('assets', 'x.js'), name: 'AWS access key id' },
    ]);
  });

  it('throws on a missing directory instead of passing silently', () => {
    expect(() => scanDirectory(join(tmpdir(), 'sz-does-not-exist-xyz'))).toThrow();
  });
});
