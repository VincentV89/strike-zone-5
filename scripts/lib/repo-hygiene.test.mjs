import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import vitestConfig from '../../vitest.config.mjs';
import { bundleScanSource } from './bundle-scan.mjs';
import { CONFIG_NAMES_FOR_TESTS } from './test-support.mjs';
import { loadConfig } from './config.mjs';
import { buildFileList } from './filelist.mjs';
import { importGraph } from './import-graph.mjs';
import { secretScan } from './secret-scan.mjs';
import {
  configScan, forbiddenTerms, ignoreRules, manifestPins, manifestSpecifiers, nodeEngine,
  scopeConsistency,
} from './static-scans.mjs';

const ROOT = new URL('../..', import.meta.url).pathname;

function repoContext() {
  const list = buildFileList(ROOT);
  const configs = Object.fromEntries(CONFIG_NAMES_FOR_TESTS.map((n) => [n, loadConfig(ROOT, n)]));
  return {
    root: ROOT,
    files: list.files,
    skippedFromList: list.skipped,
    configs,
    now: new Date(),
    skipList: configs['scan-limits'].value.skipList,
  };
}

// VT-12: the repository itself must pass its own scans. A tracked file that holds a literal
// matching a secret shape or a forbidden term would fail here, which is why fixtures are built
// at run time (DS-6).
describe('the repository passes its own dependency-free checks (VT-12)', () => {
  const ctx = repoContext();
  const rows = {
    'node-engine': () => nodeEngine(ctx),
    'ignore-rules': () => ignoreRules(ctx),
    'manifest-pins': () => manifestPins(ctx),
    'manifest-specifiers': () => manifestSpecifiers(ctx),
    'config-scan': () => configScan(ctx),
    'secret-scan': () => secretScan(ctx),
    'forbidden-terms': () => forbiddenTerms(ctx),
    'bundle-scan-source': () => bundleScanSource(ctx),
    'import-graph': () => importGraph(ctx),
    'scope-consistency': () => scopeConsistency(ctx),
  };
  for (const [id, run] of Object.entries(rows)) {
    it(`${id} passes`, async () => {
      const result = await run();
      expect([id, result.status, result.notes.filter((n) => n.startsWith('finding:'))]).toEqual([id, 'passed', []]);
    });
  }

  it('lists no runtime file or secret-bearing path in the scan list', () => {
    expect(ctx.files).not.toContain('node_modules');
    expect(ctx.files.some((f) => f.startsWith('node_modules/'))).toBe(false);
    expect(ctx.files.some((f) => /^\.env/.test(f))).toBe(false);
  });
});

describe('skeleton files (TSD-01, TSD-09, TSD-10)', () => {
  const text = (rel) => readFileSync(join(ROOT, rel), 'utf8');
  it('has the workspace manifest, exact pins and the engine range', () => {
    const pkg = JSON.parse(text('package.json'));
    expect(pkg.workspaces).toEqual(['web', 'infra']);
    expect(pkg.engines.node).toBe('^22.12.0 || >=24.0.0');
    expect(pkg.scripts.verify).toBe('node scripts/verify.mjs');
    expect(pkg.private).toBe(true);
    expect(text('.npmrc')).toContain('save-exact=true');
    expect(text('.npmrc')).toContain('engine-strict=true');
    expect(text('.npmrc')).toContain('ignore-scripts=true');
  });
  it('has the infra cdk.json of deployment-architecture 4.1', () => {
    expect(JSON.parse(text('infra/cdk.json'))).toEqual({
      app: 'npx --no-install tsx bin/app.ts',
      build: 'node ../scripts/cdk-build-hook.mjs',
    });
  });
  it('has the synth fixture with its marker', () => {
    expect(text('infra/test/fixtures/site-asset/index.html')).toContain('<!-- sz-synth-fixture -->');
  });
  it('has a .gitkeep in every planned feature directory', () => {
    const scope = JSON.parse(text('config/coverage-scope.json'));
    for (const e of scope.entries.filter((x) => x.status === 'planned')) {
      expect(existsSync(join(ROOT, 'web/src', e.dir, '.gitkeep'))).toBe(true);
    }
  });
  it('builds to web/dist with a relative base and no source maps', () => {
    const vite = text('web/vite.config.ts');
    expect(vite).toContain("base: './'");
    expect(vite).toContain("outDir: 'dist'");
    expect(vite).toContain('sourcemap: false');
  });
  it('serves index.html from the web root with no third-party URL', () => {
    const html = text('web/index.html');
    expect(html).toContain('src="/src/main.ts"');
    expect(html).not.toMatch(/https?:\/\//);
  });
});

describe('vitest configuration (TSD-04)', () => {
  it('runs in node, fails when no test exists, and measures v8 line coverage for the core scope', () => {
    expect(vitestConfig.test.environment).toBe('node');
    expect(vitestConfig.test.passWithNoTests).toBe(false);
    expect(vitestConfig.test.coverage.provider).toBe('v8');
    expect(vitestConfig.test.coverage.reporter).toContain('json-summary');
  });
  it('sets no 80 percent threshold while no core directory is active, and never widens the scope', () => {
    const scope = JSON.parse(text());
    const active = scope.entries.some((e) => e.kind === 'core' && e.status === 'active');
    expect('thresholds' in vitestConfig.test.coverage).toBe(active);
    expect(vitestConfig.test.coverage.include.every((g) => g.startsWith('web/src/'))).toBe(true);
    function text() {
      return readFileSync(join(ROOT, 'config/coverage-scope.json'), 'utf8');
    }
  });
});

describe('README seam text (T-WFN-11)', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const seam = readme.slice(readme.indexOf('## Test-only variables for the CDK build'), readme.indexOf('## Adding a unit'));

  it('has the seam section and names the nonce, its file and the hook', () => {
    expect(seam.length).toBeGreaterThan(200);
    expect(seam).toContain('SZ_SEAM_NONCE');
    expect(seam).toContain('reports/.seam-nonce-<nonce>');
    expect(seam).toContain('scripts/cdk-build-hook.mjs');
    expect(seam).toContain('SZ_SKIP_WEB_BUILD');
    expect(seam).toContain('SZ_SITE_ASSET_PATH');
  });

  it('no longer tells operators to prefix the pair by hand', () => {
    for (const stale of ['as a prefix of one command', 'never export them', 'They must be set together', 'a stale shell variable cannot publish the wrong folder']) {
      expect(readme, stale).not.toContain(stale);
    }
    expect(seam).toContain('Do not set them yourself');
  });

  it('keeps the strings the site-infrastructure test asserts (the context flag and the install script)', () => {
    expect(readme).toContain('-c sz-no-publish=true');
    expect(readme).toContain('MS-VERIFY-INSTALL');
    expect(readme).toContain('site-infrastructure');
  });

  it('states the cleanup cases and the sweep age', () => {
    for (const word of ['SIGINT', 'SIGTERM', 'four hours', 'SIGKILL']) expect(seam).toContain(word);
  });
});
