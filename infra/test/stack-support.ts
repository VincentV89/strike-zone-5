// Test helpers that build the real stack from the committed fixture folder (TSD-SI-07). Not a
// test file. The stack is built once per test file and asserted many times, and its output
// directory is a temporary one that the caller removes in afterAll.

import { Template } from 'aws-cdk-lib/assertions';
import { createSiteAppParts, type SiteAppParts } from '../lib/strikezone-site-stack.js';
import { FIXTURE_DIR, makeTempDir } from './support.js';

export interface BuiltStack extends SiteAppParts {
  readonly outdir: string;
  readonly template: Template;
  readonly json: Record<string, unknown>;
}

export function buildStackFrom(siteAssetPath: string): BuiltStack {
  const outdir = makeTempDir('sz-cdk-out-');
  const parts = createSiteAppParts(siteAssetPath, { outdir });
  const template = Template.fromStack(parts.stack);
  return { ...parts, outdir, template, json: template.toJSON() as Record<string, unknown> };
}

export function buildFixtureStack(): BuiltStack {
  return buildStackFrom(FIXTURE_DIR);
}
