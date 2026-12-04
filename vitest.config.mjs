// Vitest configuration (TSD-04, TSD-08). The coverage scope comes from config/coverage-scope.json,
// the same file `npm run verify` and the scope test read. This file is plain JavaScript on
// purpose: it loads even when no dependency has been installed.
//
// - environment is node, which proves core code loads without a DOM
// - passWithNoTests is false, so a run with no test files fails instead of passing
// - the 80 percent line floor applies to the core scope only, and only once a core directory is
//   active (a floor over zero files would measure nothing)

import { readFileSync } from 'node:fs';

const scope = JSON.parse(
  readFileSync(new URL('./config/coverage-scope.json', import.meta.url), 'utf8'),
);

const activeCore = scope.entries.filter((e) => e.kind === 'core' && e.status === 'active');
// With no active core directory, include one path that matches nothing so Vitest does not fall
// back to its default of "every file".
const include = activeCore.length
  ? activeCore.map((e) => `web/src/${e.dir}/**/*.{ts,tsx}`)
  : ['web/src/__no_core_files_yet__/**/*.ts'];

export default {
  test: {
    environment: 'node',
    passWithNoTests: false,
    testTimeout: 30000,
    include: [
      'web/src/**/*.test.{ts,tsx}',
      'infra/**/*.test.ts',
      'scripts/**/*.test.mjs',
      'config/**/*.test.mjs',
    ],
    exclude: ['**/node_modules/**', '**/dist/**', '**/cdk.out/**', '.aidlc/**'],
    coverage: {
      provider: 'v8',
      include,
      exclude: [
        ...scope.excludedSuffixes.map((s) => `**/*${s}`),
        ...scope.excludedFiles,
      ],
      reporter: ['text', 'json-summary'],
      reportsDirectory: 'coverage',
      ...(activeCore.length ? { thresholds: { lines: 80 } } : {}),
    },
  },
};
