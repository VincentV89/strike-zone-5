import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify('test'),
  },
  test: {
    include: [
      'tests/unit/**/*.test.ts',
      'tests/integration/**/*.test.ts',
      'infra/test/**/*.test.ts',
    ],
    environment: 'node',
    testTimeout: 60000,
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'text'],
      // Logic layer only — rendering/UI/audio are exercised by the Playwright suite.
      include: [
        'src/combat/**',
        'src/weapons/**',
        'src/ai/**',
        'src/navigation/**',
        'src/round/**',
        'src/stats/**',
        'src/settings/**',
        'src/physics/**',
        'src/player/**',
        'src/maps/**',
        'src/core/**',
        'src/game/simulation.ts',
      ],
      thresholds: { lines: 80 },
    },
  },
});
