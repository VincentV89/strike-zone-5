// Import-boundary rules (TSD-05, contract-lint-and-verify), generated from config/layers.json.
// Kept free of plugin imports so a plain Node test can check the generated rule shape.
//
// Core-kind files (the default for feature code) may not import three, react or react-dom, may not
// import a browser-bound file, may not touch DOM globals, and may not read real time or unseeded
// randomness. Browser-bound files (.dom.ts, .three.ts, .react.tsx and web/src/main.ts) are exempt
// from those bans. Every file, core or not, may not import from a higher layer.
// Imports between features are relative only (no path alias), so the layer patterns can match the
// specifier text. Adding a unit adds one row to config/layers.json and none here.

export const BROWSER_BOUND_FILES = ['**/*.dom.ts', '**/*.three.ts', '**/*.react.tsx'];

const BROWSER_BOUND_IMPORTS = [
  '**/*.dom',
  '**/*.dom.*',
  '**/*.three',
  '**/*.three.*',
  '**/*.react',
  '**/*.react.*',
];

export const RESTRICTED_GLOBALS = [
  'window',
  'document',
  'localStorage',
  'navigator',
  'AudioContext',
].map((name) => ({
  name,
  message: 'Core files must not use browser globals. Move this to a .dom.ts, .three.ts or .react.tsx file.',
}));

export const RESTRICTED_PROPERTIES = [
  { object: 'Math', property: 'random', message: 'Use the seeded Rng that is passed in.' },
  { object: 'Date', property: 'now', message: 'Use the injected Clock port or the tick count.' },
  { object: 'performance', property: 'now', message: 'Use the injected Clock port or the tick count.' },
];

const CORE_IMPORT_PATHS = ['three', 'react', 'react-dom'].map((name) => ({
  name,
  message: 'Core files must not import browser libraries.',
}));

export const NETWORK_MODULES = ['http', 'https', 'http2', 'net', 'dgram', 'dns', 'tls'];

function layerPatterns(layers, dir) {
  const rank = layers.findIndex((l) => l.dirs.includes(dir));
  const upper = layers.filter((_, i) => i > rank).flatMap((l) => l.dirs);
  return upper.map((d) => ({
    group: [`**/${d}`, `**/${d}/**`],
    message: `${dir} is in a lower layer than ${d}. Imports may only point down.`,
  }));
}

const coreImports = (upperPatterns) => [
  'error',
  {
    paths: CORE_IMPORT_PATHS,
    patterns: [
      { group: ['three/**', 'react/**', 'react-dom/**'], message: 'Core files must not import browser libraries.' },
      { group: BROWSER_BOUND_IMPORTS, message: 'Core files must not import browser-bound files.' },
      ...upperPatterns,
    ],
  },
];

/** @param {{ layers: { id: string, dirs: string[] }[] }} layersConfig */
export function buildBoundaryConfigs(layersConfig) {
  const { layers } = layersConfig;
  const configs = [
    {
      name: 'strikezone/core-default',
      files: ['web/src/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': coreImports([]),
        'no-restricted-globals': ['error', ...RESTRICTED_GLOBALS],
        'no-restricted-properties': ['error', ...RESTRICTED_PROPERTIES],
      },
    },
  ];
  for (const dir of layers.flatMap((l) => l.dirs)) {
    const upper = layerPatterns(layers, dir);
    configs.push({
      name: `strikezone/layer/${dir}`,
      files: [`web/src/${dir}/**/*.{ts,tsx}`],
      rules: { 'no-restricted-imports': coreImports(upper) },
    });
    configs.push({
      name: `strikezone/browser-bound/${dir}`,
      files: BROWSER_BOUND_FILES.map((g) => `web/src/${dir}/${g}`),
      rules: {
        'no-restricted-imports': ['error', { patterns: upper }],
        'no-restricted-globals': 'off',
        'no-restricted-properties': 'off',
      },
    });
  }
  configs.push({
    name: 'strikezone/browser-bound/entry',
    files: ['web/src/main.ts'],
    rules: {
      'no-restricted-imports': 'off',
      'no-restricted-globals': 'off',
      'no-restricted-properties': 'off',
    },
  });
  return configs;
}

export const NETWORK_GLOBALS = ['fetch', 'WebSocket', 'XMLHttpRequest', 'EventSource'];

/**
 * Network modules and network globals are banned in scripts/ so verify makes no network call of
 * its own (SEC-WF-12). Not covered, and recorded as RR-WF-8: dynamic import(), require, and a
 * child process that runs an arbitrary program. `npm ci` and `npm audit` are the only child
 * processes that use the network, and both are static catalogue rows.
 */
export function buildScriptNetworkBan() {
  const names = NETWORK_MODULES.flatMap((m) => [m, `node:${m}`]);
  return {
    name: 'strikezone/scripts-no-network',
    files: ['scripts/**/*.mjs'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: names.map((name) => ({ name, message: 'verify must make no network call.' })) },
      ],
      'no-restricted-globals': [
        'error',
        ...NETWORK_GLOBALS.map((name) => ({ name, message: 'verify must make no network call.' })),
      ],
    },
  };
}
