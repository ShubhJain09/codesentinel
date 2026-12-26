import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default defineConfig({
  testDir:'./tests/connected',
  testMatch:'**/*.pw.ts',
  outputDir:join(tmpdir(),'codesentinel-academic-playwright'),
  reporter:'list',
  workers:1,
  timeout:45_000,
  use:{
    actionTimeout:8_000,
    screenshot:'only-on-failure',
    baseURL:process.env.CS_ACADEMIC_TEST_ORIGIN ?? 'http://127.0.0.1:5188',
    channel:process.env.CI==='true'?'chromium':'chrome',
    viewport:{width:1440,height:900},
    colorScheme:'dark',
    reducedMotion:'reduce',
  },
});
