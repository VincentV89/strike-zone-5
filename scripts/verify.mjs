#!/usr/bin/env node
// `npm run verify`: the CI-equivalent script (TSD-07, TSD-12). Node built-ins only, so it can
// report an install blocker when the registry is unreachable.
// Exit codes: 0 every check passed, 1 a gating check failed, 2 none failed but some did not run.

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runVerify } from './lib/orchestrator.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { report, exitCode } = await runVerify({ root });
process.stdout.write(
  `\nverify: passed ${report.summary.passed}, failed ${report.summary.failed}, not run ${report.summary.notRun}. ` +
    `Exit code ${exitCode}. Details: reports/verify.json, reports/verify.md\n`,
);
process.exit(exitCode);
