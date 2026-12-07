import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { AssetHashType, DockerImage } from 'aws-cdk-lib';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';

/** Files and directories that determine the built frontend. Everything else is ignored. */
const FRONTEND_INPUTS = ['index.html', 'src', 'package.json', 'package-lock.json', 'vite.config.ts', 'tsconfig.json'];

function collectFiles(root: string, entry: string, out: string[]): void {
  const full = join(root, entry);
  if (!existsSync(full)) return;
  const stats = statSync(full);
  if (stats.isDirectory()) {
    for (const child of readdirSync(full).sort()) collectFiles(root, join(entry, child), out);
  } else if (stats.isFile()) {
    out.push(full);
  }
}

/**
 * Content hash of the frontend sources. Used as a custom asset hash so CDK never fingerprints
 * unrelated files in the repository root, and redeploys only when the game changes.
 */
export function frontendSourceHash(projectRoot: string): string {
  const hash = createHash('sha256');
  const files: string[] = [];
  for (const entry of FRONTEND_INPUTS) collectFiles(projectRoot, entry, files);
  if (files.length === 0) throw new Error(`No frontend sources found under ${projectRoot}`);
  for (const file of files) {
    hash.update(relative(projectRoot, file));
    hash.update(readFileSync(file));
  }
  return hash.digest('hex');
}

/**
 * Deployment source that builds the game with Vite during `cdk deploy` / `cdk synth`.
 * Local bundling (npm on the host) is preferred; Docker is the fallback.
 * CDK skips bundling for `cdk destroy`, so teardown never needs a build.
 */
export function frontendSource(projectRoot: string): s3deploy.ISource {
  return s3deploy.Source.asset(projectRoot, {
    assetHashType: AssetHashType.CUSTOM,
    assetHash: frontendSourceHash(projectRoot),
    bundling: {
      image: DockerImage.fromRegistry('public.ecr.aws/docker/library/node:22-bookworm'),
      command: ['bash', '-c', 'npm install --no-audit --no-fund && npx vite build --outDir /asset-output --emptyOutDir'],
      user: 'root',
      local: {
        tryBundle(outputDir: string): boolean {
          try {
            execFileSync('npx', ['vite', 'build', '--outDir', outputDir, '--emptyOutDir'], {
              cwd: projectRoot,
              stdio: 'inherit',
            });
            if (!existsSync(join(outputDir, 'index.html'))) {
              throw new Error('Vite build finished but produced no index.html');
            }
            return true;
          } catch (err) {
            console.error('[infra] local frontend build failed; falling back to Docker bundling', err);
            return false;
          }
        },
      },
    },
  });
}
