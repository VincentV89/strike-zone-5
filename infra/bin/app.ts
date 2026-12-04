// Entry point run by `npx --no-install tsx bin/app.ts` (infra/cdk.json). The only file that reads
// process.env (DP-6), and it reads only what the resolver needs: the two SZ_ seam variables. The
// no-publish flag comes through the documented CDK API, `app.node.tryGetContext`, so there is no
// second JSON parser and no extra environment read (review round 1, finding 6). The App is created
// first for that reason. It is empty until the stack is added, so a failed resolution below
// leaves nothing to synthesize.
//
// It resolves the folder to publish, then adds the one stack and synthesizes. A failed resolution
// prints its cause and exits 1 before any construct exists, so nothing is published from the
// wrong folder (SEC-SI-10).

import { App } from 'aws-cdk-lib';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NO_PUBLISH_CONTEXT_KEY } from '../lib/policy.js';
import { AssetPathError, isNoPublishContext, resolveSiteAssetPath, type EnvView, type FsView } from '../lib/site-asset-path.js';
import { createSiteAppParts } from '../lib/strikezone-site-stack.js';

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

// Only the two seam variables are passed on; the resolver reads nothing else.
const seamEnv: EnvView = {
  SZ_SKIP_WEB_BUILD: process.env.SZ_SKIP_WEB_BUILD,
  SZ_SITE_ASSET_PATH: process.env.SZ_SITE_ASSET_PATH,
};

try {
  const app = new App();
  const noPublish = isNoPublishContext(app.node.tryGetContext(NO_PUBLISH_CONTEXT_KEY));
  const siteAssetPath = resolveSiteAssetPath(seamEnv, repoRoot, fsView, { noPublish });
  console.log(`site asset path: ${siteAssetPath}`);
  createSiteAppParts(siteAssetPath, { app });
  app.synth();
} catch (error) {
  if (error instanceof AssetPathError) {
    console.error(`${error.code}: ${error.message}`);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
