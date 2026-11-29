import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ci = process.env.CI === 'true';
const port = ci ? 5191 : 5190;
const origin = process.env.CS_TEST_ORIGIN ?? `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/browser',
  testMatch: '**/*.pw.ts',
  outputDir: join(tmpdir(), 'codesentinel-playwright-results'),
  reporter: 'list',
  workers: ci ? 1 : 2,
  use: {
    baseURL: origin,
    channel: ci ? 'chromium' : 'chrome',
    ...(ci && process.platform === 'linux' && {
      // Use software WebGL for the 3D character regressions on hosted runners.
      launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
    }),
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  ...(!process.env.CS_TEST_ORIGIN && {
    webServer: {
      command: ci ? 'npm run preview -- --host 127.0.0.1' : 'npm run dev -- --host 127.0.0.1',
      url: origin,
      reuseExistingServer: !ci,
    },
  }),
});
