// Every row of the resolver (security-design 4.1, DS-SI-01 and DS-SI-02), the no-publish flag
// (DA-SI-15) and the real committed fixture. Every environment change goes through withEnv, which restores it.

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
  isNoPublishContext,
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

/** One literal per row of the resolver, so the code union and the rows cannot drift (T-SDSI-03). */
const ALL_CODES: readonly AssetPathErrorCode[] = [
  'PATH_WITHOUT_SKIP',
  'SKIP_WITHOUT_PATH',
  'SEAM_WITHOUT_NO_PUBLISH',
  'PATH_NOT_ABSOLUTE',
  'PATH_MISSING',
  'PATH_NOT_DIRECTORY',
  'INDEX_MISSING',
  'INDEX_UNREADABLE',
  'FIXTURE_MARKER_IN_DEPLOY',
];

describe('resolveSiteAssetPath: the four hook rows', () => {
  it('row 1: neither variable resolves web/dist from the repository root', () => {
    expect(resolveSiteAssetPath({}, ROOT, goodDist)).toBe(DIST);
  });

  it('row 2: both variables resolve the given absolute folder', () => {
    expect(
      resolveSiteAssetPath({ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: SITE }, ROOT, goodSite(), { noPublish: true }),
    ).toBe(SITE);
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
  // These rows run with the flag set, so the folder checks are the ones that fire.
  const seam = (path: string): EnvView => ({ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: path });

  it('rejects a relative path (DD-SI-4)', () => {
    expect(codeOf(seam('web/dist'), goodDist, true)).toBe('PATH_NOT_ABSOLUTE');
    expect(codeOf(seam('./dist'), goodDist, true)).toBe('PATH_NOT_ABSOLUTE');
  });

  it('rejects a folder that does not exist, so a missing web/dist is never an empty deploy', () => {
    expect(codeOf({}, memoryFs({}))).toBe('PATH_MISSING');
    expect(codeOf(seam(SITE), memoryFs({}), true)).toBe('PATH_MISSING');
  });

  it('rejects a path that is a file', () => {
    expect(codeOf(seam(SITE), memoryFs({ [SITE]: 'text' }), true)).toBe('PATH_NOT_DIRECTORY');
  });

  it('rejects an empty directory and a directory with no index.html', () => {
    expect(codeOf({}, memoryFs({ [DIST]: null }))).toBe('INDEX_MISSING');
    expect(codeOf(seam(SITE), memoryFs({ [SITE]: null, [join(SITE, 'app.js')]: 'x' }), true)).toBe('INDEX_MISSING');
  });

  it('rejects an index.html that cannot be read, without echoing the library message (DS-SI-02)', () => {
    const unreadable: FsView = {
      exists: (p) => p === DIST || p === join(DIST, 'index.html'),
      isDirectory: (p) => p === DIST,
      readText: () => {
        throw new Error('EACCES: permission denied, open /secret/location/index.html');
      },
    };
    expect(codeOf({}, unreadable)).toBe('INDEX_UNREADABLE');
    try {
      resolveSiteAssetPath({}, ROOT, unreadable);
    } catch (error) {
      expect((error as Error).message).not.toContain('secret');
      expect((error as Error).message).not.toContain('EACCES');
    }
  });
});

describe('resolveSiteAssetPath: the seam pair needs the flag, whatever the folder holds (DS-SI-01)', () => {
  const seam = (path: string): EnvView => ({ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: path });
  const staleDist = memoryFs({ [SITE]: null, [join(SITE, 'index.html')]: '<html>an old real build</html>' });

  it('refuses a stale pair on a real-looking folder without the flag (the committed gap)', () => {
    expect(codeOf(seam(SITE), staleDist)).toBe('SEAM_WITHOUT_NO_PUBLISH');
    expect(codeOf(seam(SITE), staleDist, false)).toBe('SEAM_WITHOUT_NO_PUBLISH');
  });

  it('accepts the same pair with the flag', () => {
    expect(codeOf(seam(SITE), staleDist, true)).toBe('no error');
  });

  it('evaluates the flag before the path checks (a relative path without the flag is a seam error)', () => {
    expect(codeOf(seam('relative/dir'), goodDist)).toBe('SEAM_WITHOUT_NO_PUBLISH');
    expect(codeOf(seam('relative/dir'), goodDist, true)).toBe('PATH_NOT_ABSOLUTE');
  });

  it('keeps the matrix rows first: a path without skip never reaches the flag check', () => {
    expect(codeOf({ SZ_SITE_ASSET_PATH: SITE }, staleDist, true)).toBe('PATH_WITHOUT_SKIP');
    expect(codeOf({ SZ_SKIP_WEB_BUILD: '1' }, staleDist, true)).toBe('SKIP_WITHOUT_PATH');
  });

  it('treats the flag alone as harmless: web/dist still resolves, and the marker rule still applies', () => {
    expect(codeOf({}, goodDist, true)).toBe('no error');
    const markerDist = memoryFs({ [DIST]: null, [join(DIST, 'index.html')]: MARKER });
    expect(codeOf({}, markerDist, true)).toBe('FIXTURE_MARKER_IN_DEPLOY');
  });

  it('has exactly the nine codes of the design, and not the removed one (T-SDSI-01, T-SDSI-03)', () => {
    // Every row above names a code from this list; a code that no row can reach would fail below.
    const reached = new Set<AssetPathErrorCode>();
    const record = (env: EnvView, fs: FsView, noPublish?: boolean) => {
      const code = codeOf(env, fs, noPublish);
      if (code !== 'no error') reached.add(code);
    };
    record({ SZ_SITE_ASSET_PATH: SITE }, staleDist);
    record({ SZ_SKIP_WEB_BUILD: '1' }, staleDist);
    record(seam(SITE), staleDist);
    record(seam('relative'), staleDist, true);
    record({}, memoryFs({}));
    record({}, memoryFs({ [DIST]: 'text' }));
    record({}, memoryFs({ [DIST]: null }));
    record({}, {
      exists: () => true,
      isDirectory: () => true,
      readText: () => {
        throw new Error('x');
      },
    });
    record({}, memoryFs({ [DIST]: null, [join(DIST, 'index.html')]: MARKER }));
    expect([...reached].sort()).toEqual([...ALL_CODES].sort());
    expect(ALL_CODES).toHaveLength(9);
    expect(ALL_CODES as readonly string[]).not.toContain('FIXTURE_WITHOUT_NO_PUBLISH');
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
    expect(codeOf(seam(SITE), goodSite(MARKER))).toBe('SEAM_WITHOUT_NO_PUBLISH');
    expect(codeOf(seam(SITE), goodSite(MARKER), false)).toBe('SEAM_WITHOUT_NO_PUBLISH');
  });

  it('accepts the marker only with the seam pair and the no-publish flag', () => {
    expect(codeOf(seam(SITE), goodSite(MARKER), true)).toBe('no error');
  });

  it('accepts a real folder with the seam pair only when the flag is set', () => {
    expect(codeOf(seam(SITE), goodSite())).toBe('SEAM_WITHOUT_NO_PUBLISH');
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
    ];
    for (const [env, fs] of cases) {
      // The flag is set so the folder rows are reached; the flag row is covered above.
      expect(() => resolveSiteAssetPath(env, ROOT, fs, { noPublish: true })).toThrow(AssetPathError);
      try {
        resolveSiteAssetPath(env, ROOT, fs, { noPublish: true });
      } catch (error) {
        expect((error as Error).message).not.toContain('odd-folder-name');
      }
    }
    expect(() => resolveSiteAssetPath({ SZ_SITE_ASSET_PATH: odd }, ROOT, memoryFs({}))).toThrow(/SZ_SITE_ASSET_PATH/);
    // The seam-without-flag message names the variables and the flag, never the path value.
    try {
      resolveSiteAssetPath({ SZ_SKIP_WEB_BUILD: '1', SZ_SITE_ASSET_PATH: odd }, ROOT, memoryFs({}));
      expect.unreachable('the pair without the flag must be refused');
    } catch (error) {
      expect((error as AssetPathError).code).toBe('SEAM_WITHOUT_NO_PUBLISH');
      expect((error as Error).message).not.toContain('odd-folder-name');
      expect((error as Error).message).toContain('sz-no-publish');
    }
  });
});

describe('isNoPublishContext (the value of app.node.tryGetContext)', () => {
  it('accepts the boolean true and the string "true" that `-c key=true` produces', () => {
    expect(isNoPublishContext(true)).toBe(true);
    expect(isNoPublishContext('true')).toBe(true);
  });

  it('treats anything else, including undefined, as not set (fail closed)', () => {
    for (const value of [undefined, null, false, 'false', 'TRUE', ' true', 'true ', '', 1, 0, {}, [], ['true']]) {
      expect(isNoPublishContext(value)).toBe(false);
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
    expect(codeOf(seam, real)).toBe('SEAM_WITHOUT_NO_PUBLISH');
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
