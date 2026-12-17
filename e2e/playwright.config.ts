import { defineConfig, type ReporterDescription } from '@playwright/test';
import { join } from 'node:path';

/**
 * `pnpm test:e2e` (e2e/run.ts) sets E2E_RUN_DIR to a new folder under e2e/runs/: the HTML report,
 * the JSON and JUnit results and (for failed tests only) traces and screenshots go there. Without
 * it (plain `playwright test`), only the list output and the old test-results folder are used.
 */
const runDir = process.env['E2E_RUN_DIR'];
const reporter: ReporterDescription[] = runDir
  ? [
      ['list'],
      ['html', { outputFolder: join(runDir, 'report'), open: 'never' }],
      ['json', { outputFile: join(runDir, 'results.json') }],
      ['junit', { outputFile: join(runDir, 'results.xml') }],
    ]
  : [['list']];

/**
 * End-to-end acceptance tests, written by the Test Author agent from the requirements (e2e/README.md).
 * Once the stack exists, start the real app for the tests here: either a `webServer` entry (one
 * command that serves the app) or a `globalSetup` file that builds and starts it, and point
 * `baseURL` at it. E2E_BASE_URL runs the suite against an app that is already running.
 */
export default defineConfig({
  testDir: './tests',
  outputDir: runDir ? join(runDir, 'artifacts') : './test-results',
  fullyParallel: true,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter,
  use: {
    browserName: 'chromium',
    baseURL: process.env['E2E_BASE_URL'],
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'en-US',
  },
});
