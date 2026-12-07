import { defineConfig, devices } from '@playwright/test';

/**
 * Browser E2E configuration. By default the suite runs against `vite preview`; set BASE_URL to
 * verify a deployed CloudFront URL instead (e.g. BASE_URL=https://dxxxx.cloudfront.net).
 */
const baseURL = process.env.BASE_URL ?? 'http://localhost:4173';

export default defineConfig({
  testDir: 'e2e',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    viewport: { width: 1920, height: 1080 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] },
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 } } },
    { name: 'firefox-smoke', use: { ...devices['Desktop Firefox'] }, grep: /@smoke/ },
  ],
  webServer: process.env.BASE_URL
    ? undefined
    : { command: 'npm run build:site && npm run preview', url: baseURL, reuseExistingServer: true, timeout: 180_000 },
});
