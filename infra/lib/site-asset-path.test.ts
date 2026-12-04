// All nine rows of the resolver (security-design 5.7), the no-publish flag (DA-SI-15) and the
// real committed fixture. Every environment change goes through withEnv, which restores it.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXTURE_DIR, REPO_ROOT, withEnv } from '../test/support.js';
import { SYNTH_FIXTURE_MARKER } from './policy.js';
import {
  AssetPathError,
  type AssetPathErrorCode,
  type EnvView,
  type FsView,
  parseNoPublishFlag,
  resolveSiteAssetPath,
} from './site-asset-path.js';

const ROOT = resolve('/repo');
const DIST = join(ROOT, 'web', 'dist');
const SITE = resolve('/work/site');
const MARKER = SYNTH_FIXTURE_MARKER;

/** A tiny in-memory file system: a path maps to a directory marker or to file text. */
function memoryFs(entries: Record<string, string | null>): FsView {
  return {
    exists: (p) => p in entries,
    isDirectory: (p) => entries[p] === null,
    readText: (p) => {
      const text = entries[p];
      if (typeof text !== 'string') throw new Error('not a file');
      return text;
    },
  };
}

const goodDist = memoryFs({ [DIST]: null, [join(DIST, 'index.html')]: '<html></html>' });
const goodSite = (text = '<html></html>') => memoryFs({ [SITE]: null, [join(SITE, 'index.html')]: text });

function codeOf(env: EnvView, fs: FsView, noPublish?: boolean): AssetPathErrorCode | 'no error' {
  try {
    resolveSiteAssetPath(env, ROOT, fs, noPublish === undefined ? {} : { noPublish });
    return 'no error';
  } catch (error) {
    if (error instanceof AssetPathError) return error.code;
    throw error;
  }
}

describe('resolveSiteAssetPath: the four hook rows', () => {
  it('row 1: neither variable resolves web/dist from the repository root', () => {
    expect(resolveSiteAssetPath({}, ROOT, goodDist)).toBe(DIST);
  });

  it('row 2: both variables resolve the given absolute folder', () => {
    expect(resolveSiteAssetPath({ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: SITE }, ROOT, goodSite())).toBe(SITE);
  });

  it('row 3: skip without a path is refused', () => {
    expect(codeOf({ SZ_SKIP_WEB_BUILD: '1' }, goodDist)).toBe('SKIP_WITHOUT_PATH');
    expect(codeOf({ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: '' }, goodDist)).toBe('SKIP_WITHOUT_PATH');
  });

  it('row 4: a path without skip is refused, and skip must be exactly "1"', () => {
    expect(codeOf({ SZ_SITE_ASSET_PATH: SITE }, goodSite())).toBe('PATH_WITHOUT_SKIP');
    for (const skip of ['0', 'true', ' 1', '1 ', 'yes', '']) {
      expect(codeOf({ SZ_SKIP_WEB_BUILD: skip, SZ_SITE_ASSET_PATH: SITE }, goodSite())).toBe('PATH_WITHOUT_SKIP');
    }
  });

  it('evaluates the matrix before the path checks (first failure wins)', () => {
    expect(codeOf({ SZ_SITE_ASSET_PATH: 'relative/dir' }, goodDist)).toBe('PATH_WITHOUT_SKIP');
  });
});

describe('resolveSiteAssetPath: the folder checks', () => {
  const seam = (path: string): EnvView => ({ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: path });

  it('rejects a relative path (DD-SI-4)', () => {
    expect(codeOf(seam('web/dist'), goodDist)).toBe('PATH_NOT_ABSOLUTE');
    expect(codeOf(seam('./dist'), goodDist)).toBe('PATH_NOT_ABSOLUTE');
  });

  it('rejects a folder that does not exist, so a missing web/dist is never an empty deploy', () => {
    expect(codeOf({}, memoryFs({}))).toBe('PATH_MISSING');
    expect(codeOf(seam(SITE), memoryFs({}))).toBe('PATH_MISSING');
  });

  it('rejects a path that is a file', () => {
    expect(codeOf(seam(SITE), memoryFs({ [SITE]: 'text' }))).toBe('PATH_NOT_DIRECTORY');
  });

  it('rejects an empty directory and a directory with no index.html', () => {
    expect(codeOf({}, memoryFs({ [DIST]: null }))).toBe('INDEX_MISSING');
    expect(codeOf(seam(SITE), memoryFs({ [SITE]: null, [join(SITE, 'app.js')]: 'x' }))).toBe('INDEX_MISSING');
  });
});

describe('resolveSiteAssetPath: the synth fixture marker (SEC-SI-10 d, DA-SI-15)', () => {
  const fixtureDist = memoryFs({ [DIST]: null, [join(DIST, 'index.html')]: `<html>${MARKER}</html>` });
  const seam = (path: string): EnvView => ({ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: path });

  it('refuses the marker in a normal deploy (no variables)', () => {
    expect(codeOf({}, fixtureDist)).toBe('FIXTURE_MARKER_IN_DEPLOY');
    expect(codeOf({}, fixtureDist, true)).toBe('FIXTURE_MARKER_IN_DEPLOY');
  });

  it('refuses the marker with the seam pair but without the no-publish flag (the stale shell case)', () => {
    expect(codeOf(seam(SITE), goodSite(MARKER))).toBe('FIXTURE_WITHOUT_NO_PUBLISH');
    expect(codeOf(seam(SITE), goodSite(MARKER), false)).toBe('FIXTURE_WITHOUT_NO_PUBLISH');
  });

  it('accepts the marker only with the seam pair and the no-publish flag', () => {
    expect(codeOf(seam(SITE), goodSite(MARKER), true)).toBe('no error');
  });

  it('accepts a real folder with the seam pair whether or not the flag is set', () => {
    expect(codeOf(seam(SITE), goodSite())).toBe('no error');
    expect(codeOf(seam(SITE), goodSite(), true)).toBe('no error');
  });
});

describe('resolveSiteAssetPath: messages (DD-SI-11)', () => {
  it('names the variable and never prints its value', () => {
    const odd = resolve('/very/odd-folder-name');
    const cases: [EnvView, FsView][] = [
      [{ SZ_SITE_ASSET_PATH: odd }, memoryFs({})],
      [{ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: odd }, memoryFs({})],
      [{ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: odd }, memoryFs({ [odd]: 'file' })],
      [{ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: odd }, memoryFs({ [odd]: null })],
      [{ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: odd }, memoryFs({ [odd]: null, [join(odd, 'index.html')]: MARKER })],
    ];
    for (const [env, fs] of cases) {
      expect(() => resolveSiteAssetPath(env, ROOT, fs)).toThrow(AssetPathError);
      try {
        resolveSiteAssetPath(env, ROOT, fs);
      } catch (error) {
        expect((error as Error).message).not.toContain('odd-folder-name');
      }
    }
    expect(() => resolveSiteAssetPath({ SZ_SITE_ASSET_PATH: odd }, ROOT, memoryFs({}))).toThrow(/SZ_SITE_ASSET_PATH/);
  });
});

describe('parseNoPublishFlag', () => {
  it('reads the context flag as the boolean true or the string "true"', () => {
    expect(parseNoPublishFlag('{"sz-no-publish":"true"}')).toBe(true);
    expect(parseNoPublishFlag('{"sz-no-publish":true}')).toBe(true);
  });

  it('treats anything else, including unreadable input, as not set (fail closed)', () => {
    for (const text of [undefined, '', '{', 'null', '[]', '{}', '{"sz-no-publish":"false"}', '{"sz-no-publish":1}', '{"sz-no-publish":"TRUE"}']) {
      expect(parseNoPublishFlag(text)).toBe(false);
    }
  });
});

describe('the committed fixture folder', () => {
  const real: FsView = {
    exists: (p) => existsSync(p),
    isDirectory: (p) => statSync(p).isDirectory(),
    readText: (p) => readFileSync(p, 'utf8'),
  };
  const seam: EnvView = { SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: FIXTURE_DIR };

  it('holds the marker the resolver looks for', () => {
    expect(readFileSync(join(FIXTURE_DIR, 'index.html'), 'utf8')).toContain(MARKER);
  });

  it('is refused with the seam pair alone and accepted with the no-publish flag', () => {
    expect(codeOf(seam, real)).toBe('FIXTURE_WITHOUT_NO_PUBLISH');
    expect(codeOf(seam, real, true)).toBe('no error');
  });

  it('resolves to the fixture folder itself, independent of the repository root', () => {
    expect(resolveSiteAssetPath(seam, REPO_ROOT, real, { noPublish: true })).toBe(FIXTURE_DIR);
  });

  it('restores the seam variables after a test that sets them', () => {
    const before = { skip: process.env.SZ_SKIP_WEB_BUILD, path: process.env.SZ_SITE_ASSET_PATH };
    withEnv({ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: FIXTURE_DIR }, () => {
      expect(process.env.SZ_SKIP_WEB_BUILD).toBe('1');
    });
    expect({ skip: process.env.SZ_SKIP_WEB_BUILD, path: process.env.SZ_SITE_ASSET_PATH }).toEqual(before);
  });

  it('restores them even when the callback throws', () => {
    const before = process.env.SZ_SKIP_WEB_BUILD;
    expect(() =>
      withEnv({ SZ_SKIP_WEB_BUILD: '1' }, () => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(process.env.SZ_SKIP_WEB_BUILD).toBe(before);
  });
});
