#!/usr/bin/env node
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { App } from 'aws-cdk-lib';
import { frontendSource } from '../lib/frontend-asset';
import { StrikeZoneHostingStack } from '../lib/strikezone-hosting-stack';

/**
 * StrikeZone CDK application. One app, one stack today; any future stacks must be added here
 * so `cdk deploy --all` / `cdk destroy --all` keep managing their full lifecycle.
 */
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const app = new App();

new StrikeZoneHostingStack(app, 'StrikeZoneHosting', {
  description: 'StrikeZone browser FPS - private S3 + CloudFront (OAC) static hosting',
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? 'us-east-1',
  },
  siteSource: frontendSource(projectRoot),
  terminationProtection: false,
});

app.synth();
