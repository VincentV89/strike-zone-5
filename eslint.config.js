// ESLint flat config. The import-boundary rules are generated from config/layers.json
// (see scripts/lib/boundary-rules.mjs); this file only wires plugins and file globs.

import { readFileSync } from 'node:fs';
import js from '@eslint/js';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { buildBoundaryConfigs, buildScriptNetworkBan } from './scripts/lib/boundary-rules.mjs';

const layersConfig = JSON.parse(
  readFileSync(new URL('./config/layers.json', import.meta.url), 'utf8'),
);

const TS_FILES = ['**/*.{ts,tsx}'];
const scoped = (configs, files) => configs.map((c) => ({ ...c, files }));

export default [
  {
    name: 'strikezone/ignores',
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      'coverage/**',
      'reports/**',
      '**/cdk.out/**',
      '.aidlc/**',
      'aidlc-docs/**',
      '.claude/**',
      '.kiro/**',
      '.kiro-data/**',
    ],
  },
  { ...js.configs.recommended, files: ['**/*.{js,mjs}'] },
  ...scoped(tseslint.configs.recommended, TS_FILES),
  {
    name: 'strikezone/node-files',
    files: ['**/*.{js,mjs}'],
    languageOptions: { globals: globals.node },
  },
  { ...jsxA11y.flatConfigs.recommended, files: ['**/*.react.tsx'] },
  buildScriptNetworkBan(),
  ...buildBoundaryConfigs(layersConfig),
];
