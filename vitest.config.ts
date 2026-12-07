import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts', 'infra/test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/main.ts', 'src/render/renderer.ts', 'src/audio/**', 'src/ui/**', 'src/game/gameApp.ts'],
      // CI quality gate: the run fails when line coverage drops below the org floor.
      thresholds: { lines: 80 },
    },
  },
});
