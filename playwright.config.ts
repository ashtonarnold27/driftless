import { defineConfig, devices } from '@playwright/test';

const PORT = 8790;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    viewport: { width: 1280, height: 800 },
    // The version this container ships is used when a matching one has not been downloaded.
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: 'touch.spec.ts',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'firefox',
      testIgnore: 'touch.spec.ts',
      use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'webkit',
      testIgnore: 'touch.spec.ts',
      use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 800 } },
    },
    { name: 'android', testMatch: 'touch.spec.ts', use: devices['Pixel 7'] },
    { name: 'iphone', testMatch: 'touch.spec.ts', use: devices['iPhone 15'] },
    { name: 'ipad', testMatch: 'touch.spec.ts', use: devices['iPad Pro 11'] },
  ],
  webServer: {
    // The relay serves the built app too, so this is the whole product in one process.
    command: 'npm run build && node apps/relay/src/main.ts',
    env: { PORT: String(PORT), DATA_DIR: 'test-results/boards' },
    url: `http://localhost:${PORT}/healthz`,
    reuseExistingServer: false,
  },
});
