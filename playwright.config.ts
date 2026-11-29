import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const origin = process.env.CS_TEST_ORIGIN ?? 'http://127.0.0.1:5190';

export default defineConfig({
  testDir: './tests/browser',
  testMatch: '**/*.pw.ts',
  outputDir: join(tmpdir(), 'codesentinel-playwright-results'),
  reporter: 'list',
  workers: 2,
  use: {
    baseURL: origin,
    channel: 'chrome',
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  ...(!process.env.CS_TEST_ORIGIN && {
    webServer: { command: 'npm run dev -- --host 127.0.0.1', url: origin, reuseExistingServer: true },
  }),
});
