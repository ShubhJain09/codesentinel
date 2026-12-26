import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import connected from './playwright.academic.config';

export default defineConfig({...connected,testDir:'./tests/studio',outputDir:join(tmpdir(),'codesentinel-studio-playwright'),timeout:55_000});
