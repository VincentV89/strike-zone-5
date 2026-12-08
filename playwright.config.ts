import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.STRIKEZONE_BASE_URL ?? 'http://localhost:4173';
const useLocalServer = !process.env.STRIKEZONE_BASE_URL;
// On CI keep failure evidence (trace + screenshot under test-results/, uploaded by the e2e job) and
// annotate the PR; locally stay lean. No retries anywhere: a flaky spec must fail the gate.
const onCi = Boolean(process.env.CI);

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: onCi ? [['list'], ['github']] : [['list']],
  use: {
    baseURL,
    viewport: { width: 1280, height: 720 },
    trace: onCi ? 'retain-on-failure' : 'off',
    screenshot: onCi ? 'only-on-failure' : 'off',
    launchOptions: {
      args: [
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--autoplay-policy=user-gesture-required',
      ],
    },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 } },
    },
  ],
  webServer: useLocalServer
    ? {
        command: 'npm run build && npm run preview',
        url: baseURL,
        reuseExistingServer: true,
        timeout: 180_000,
      }
    : undefined,
});
