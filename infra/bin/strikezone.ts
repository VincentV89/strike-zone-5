import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cdk from 'aws-cdk-lib';
import { StrikeZoneStack } from '../lib/strikezone-stack';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const siteDir = resolve(repoRoot, 'dist');

/**
 * `cdk deploy --all` builds the game first (Vite, no Docker), so the deployed site is always the
 * current source. Set STRIKEZONE_SKIP_BUILD=1 to reuse an existing dist/ (e.g. for destroy).
 */
if (process.env.STRIKEZONE_SKIP_BUILD !== '1') {
  console.info('[strikezone] building the frontend (npm run build)…');
  execSync('npm run build', { cwd: repoRoot, stdio: 'inherit' });
}
if (!existsSync(resolve(siteDir, 'index.html'))) {
  throw new Error(`Built site not found at ${siteDir}. Run "npm run build" in ${repoRoot} first.`);
}

const app = new cdk.App();
const stackName = (app.node.tryGetContext('stackName') as string | undefined) ?? 'StrikeZoneWeb';
new StrikeZoneStack(app, stackName, {
  siteDir,
  description: 'StrikeZone browser FPS — static hosting (S3 + CloudFront OAC)',
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? process.env.AWS_REGION ?? 'us-east-1',
  },
  tags: { project: 'strikezone', managedBy: 'aws-cdk' },
});
app.synth();
