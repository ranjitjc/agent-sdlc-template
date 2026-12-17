import { defineConfig, devices } from '@playwright/test';
import { join } from 'node:path';

// QA checks for this repo. Run them with `npm --prefix tests/qa run qa -- <feature>`,
// which sets QA_FEATURE and QA_RUN_ID so every run is saved under
// docs/qa/<feature>/runs/<run-id>/ and can be read again later.
const repoRoot = join(__dirname, '..', '..');
const feature = process.env.QA_FEATURE ?? 'adhoc';
const runId = process.env.QA_RUN_ID ?? 'local';
const runDir = join(repoRoot, 'docs', 'qa', feature, 'runs', runId);

// Features whose checks start the real app themselves and must run one at a time (for example
// because each test restarts a server on a fixed port). Add a feature's folder name here.
const serialFeatures: string[] = [];
const usesStack = serialFeatures.includes(feature);

export default defineConfig({
  testDir: __dirname,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  ...(usesStack ? { workers: 1 } : {}),
  testMatch: '**/*.spec.ts',
  testIgnore: ['node_modules/**'],
  fullyParallel: !usesStack,
  retries: 0,
  forbidOnly: true,
  // Screenshots of failures, kept next to the summary for the record.
  outputDir: join(runDir, 'artifacts'),
  // Results are saved only for real runs through run.mjs, not for `run list` or ad hoc runs.
  reporter: process.env.QA_FEATURE
    ? [
        ['list'],
        ['json', { outputFile: join(runDir, 'results.json') }],
        ['./lib/summary-reporter.ts', { runDir, feature, runId }],
      ]
    : [['list']],
  use: {
    // Running apps (from the Build agent) are tested at QA_BASE_URL.
    // HTML designs in docs/ui/ are opened straight from disk, so they need no server.
    baseURL: process.env.QA_BASE_URL,
    screenshot: 'only-on-failure',
    trace: 'off',
    video: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Lets a machine with its own Chromium (for example a CI container) use it.
        launchOptions: process.env.PW_CHROMIUM_PATH
          ? { executablePath: process.env.PW_CHROMIUM_PATH }
          : {},
      },
    },
  ],
});
