// Entry point run by `npx --no-install tsx bin/app.ts` (infra/cdk.json). The only file that reads
// process.env (DP-6). It resolves the folder to publish, then synthesizes the one stack. A failed
// resolution prints its cause and exits 1 before any construct exists, so nothing is published
// from the wrong folder (SEC-SI-10).

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AssetPathError, parseNoPublishFlag, resolveSiteAssetPath, type FsView } from '../lib/site-asset-path.js';
import { createSiteApp } from '../lib/strikezone-site-stack.js';

const fsView: FsView = {
  exists: (path) => existsSync(path),
  isDirectory: (path) => {
    try {
      return statSync(path).isDirectory();
    } catch {
      return false;
    }
  },
  readText: (path) => readFileSync(path, 'utf8'),
};

// infra/bin/app.ts: two directories up is the repository root, never the working directory.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

try {
  const siteAssetPath = resolveSiteAssetPath(process.env, repoRoot, fsView, {
    noPublish: parseNoPublishFlag(process.env.CDK_CONTEXT_JSON),
  });
  console.log(`site asset path: ${siteAssetPath}`);
  createSiteApp(siteAssetPath).synth();
} catch (error) {
  if (error instanceof AssetPathError) {
    console.error(`${error.code}: ${error.message}`);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
