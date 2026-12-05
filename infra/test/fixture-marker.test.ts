// SEC-SI-10, SEC-SI-18, DS-SI-04 (T-SDSI-06): the synth fixture is the only published-looking folder
// that holds the marker. web/index.html and every html file under web/dist must not, so the fixture
// can never be mistaken for, or copied into, a real site. scripts/lib/repo-hygiene.test.mjs asserts
// the fixture half in another lane; this copy keeps the two from drifting and adds the other half.
//
// Evaluated counts are asserted. When web/dist does not exist (nothing was built) the test records
// `dist-absent` and does not claim the dist case was checked; the delivery ledger records that
// check as not run, premise no build.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SYNTH_FIXTURE_MARKER } from '../lib/policy.js';
import { FIXTURE_DIR, REPO_ROOT, makeTempDir, removeTempDirs } from './support.js';

afterAll(removeTempDirs);

const MAX_FILES = 200;
const MAX_BYTES = 1024 * 1024;

interface Scan {
  /** HTML files examined. */
  readonly evaluated: number;
  /** Paths relative to the scanned root, never contents. */
  readonly withMarker: readonly string[];
}

/** Every `.html` file under `root` (bounded), and which of them hold the marker. */
function scanHtml(root: string): Scan {
  const withMarker: string[] = [];
  let evaluated = 0;
  const walk = (dir: string, prefix: string): void => {
    for (const name of readdirSync(dir).sort()) {
      if (evaluated >= MAX_FILES) return;
      const full = join(dir, name);
      const stats = statSync(full);
      if (stats.isDirectory()) walk(full, `${prefix}${name}/`);
      else if (name.toLowerCase().endsWith('.html') && stats.size <= MAX_BYTES) {
        evaluated += 1;
        if (readFileSync(full, 'utf8').includes(SYNTH_FIXTURE_MARKER)) withMarker.push(`${prefix}${name}`);
      }
    }
  };
  walk(root, '');
  return { evaluated, withMarker };
}

describe('the synth fixture holds the marker, the real web sources do not', () => {
  it('has the marker in the committed fixture index.html', () => {
    expect(readFileSync(join(FIXTURE_DIR, 'index.html'), 'utf8')).toContain(SYNTH_FIXTURE_MARKER);
  });

  it('has no marker in web/index.html', () => {
    const file = join(REPO_ROOT, 'web', 'index.html');
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8')).not.toContain(SYNTH_FIXTURE_MARKER);
  });

  it('has no marker in any html file of web/dist, or records dist-absent', () => {
    const dist = join(REPO_ROOT, 'web', 'dist');
    if (!existsSync(dist)) {
      console.log('dist-absent: web/dist does not exist, so the dist case was not checked');
      expect(existsSync(dist)).toBe(false);
      return;
    }
    const scan = scanHtml(dist);
    console.log(`distFilesEvaluated: ${scan.evaluated}`);
    // A built site always has an index.html, so zero evaluated files means the scan saw nothing.
    expect(scan.evaluated).toBeGreaterThanOrEqual(1);
    expect(scan.withMarker).toEqual([]);
  });
});

describe('scanHtml fires on a crafted directory and not on a clean one (DP-3)', () => {
  it('finds the marker in a nested html file and reports its path only', () => {
    const root = makeTempDir('sz-marker-');
    mkdirSync(join(root, 'deep', 'er'), { recursive: true });
    writeFileSync(join(root, 'index.html'), '<html></html>');
    writeFileSync(join(root, 'deep', 'er', 'page.html'), `<html>${SYNTH_FIXTURE_MARKER}</html>`);
    const scan = scanHtml(root);
    expect(scan.evaluated).toBe(2);
    expect(scan.withMarker).toEqual(['deep/er/page.html']);
  });

  it('reports nothing for a clean directory, and ignores a marker in a non-html file', () => {
    const root = makeTempDir('sz-marker-');
    writeFileSync(join(root, 'index.html'), '<html></html>');
    writeFileSync(join(root, 'notes.txt'), SYNTH_FIXTURE_MARKER);
    const scan = scanHtml(root);
    expect(scan.evaluated).toBe(1);
    expect(scan.withMarker).toEqual([]);
  });

  it('counts zero evaluated for an empty directory, so a vacuous pass is visible', () => {
    expect(scanHtml(makeTempDir('sz-marker-')).evaluated).toBe(0);
  });
});
