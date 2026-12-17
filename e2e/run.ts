/**
 * `pnpm test:e2e`: run the Playwright suite into a new, versioned folder `e2e/runs/<date>_<time>_<sha>/`
 * (counter suffix `-2`, `-3` if the name is taken) and add one line to the index `e2e/runs/README.md`.
 * Older runs are never touched. Exits with Playwright's exit code, and records a failed run too.
 * Extra arguments go to Playwright (`pnpm test:e2e -g C4`); such a run is marked "partial".
 * See docs/guides/testing.md, "The end-to-end tests".
 */
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const root = resolve(import.meta.dirname, '..');
// E2E_RUNS_DIR and E2E_CONFIG exist only to try this script out without touching the real history.
const runsDir = process.env['E2E_RUNS_DIR'] ?? join(root, 'e2e', 'runs');
const configFile = process.env['E2E_CONFIG'] ?? 'e2e/playwright.config.ts';
/** The committed HTML report (without its `data/` folder) stays under this size. */
const REPORT_LIMIT_BYTES = 2 * 1024 * 1024;

const git = (...args: string[]): string => {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};
const pad = (n: number) => String(n).padStart(2, '0');

function newRunDir(start: Date, sha: string): { dir: string; name: string } {
  mkdirSync(runsDir, { recursive: true });
  const base = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}_${pad(start.getHours())}${pad(start.getMinutes())}_${sha}`;
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}-${n}`;
    try {
      mkdirSync(join(runsDir, name)); // not recursive: fails if the folder exists, never reused
      return { dir: join(runsDir, name), name };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
}

function dirSize(dir: string, skip: (path: string) => boolean = () => false): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (skip(p)) continue;
    total += e.isDirectory() ? dirSize(p, skip) : statSync(p).size;
  }
  return total;
}

interface Row {
  rows: string;
  title: string;
  file: string;
  status: 'passed' | 'failed' | 'flaky' | 'skipped';
  ms: number;
}
interface Totals {
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
  durationMs: number;
  rows: Row[];
}

/* eslint-disable @typescript-eslint/no-explicit-any -- Playwright's JSON report shape */
function readResults(file: string): Totals | null {
  if (!existsSync(file)) return null;
  const json = JSON.parse(readFileSync(file, 'utf8')) as any;
  const rows: Row[] = [];
  const walk = (suite: any, fileName: string) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const status: Row['status'] =
          t.status === 'expected'
            ? 'passed'
            : t.status === 'flaky'
              ? 'flaky'
              : t.status === 'skipped'
                ? 'skipped'
                : 'failed';
        const colon = String(spec.title).indexOf(':');
        rows.push({
          rows: colon > 0 ? String(spec.title).slice(0, colon) : '',
          title:
            colon > 0
              ? String(spec.title)
                  .slice(colon + 1)
                  .trim()
              : String(spec.title),
          file: fileName,
          status,
          ms: (t.results ?? []).reduce((a: number, r: any) => a + (r.duration ?? 0), 0),
        });
      }
    }
    for (const s of suite.suites ?? []) walk(s, fileName);
  };
  for (const s of json.suites ?? []) walk(s, s.file ?? s.title);
  const count = (st: Row['status']) => rows.filter((r) => r.status === st).length;
  return {
    passed: count('passed'),
    failed: count('failed'),
    flaky: count('flaky'),
    skipped: count('skipped'),
    durationMs: Math.round(json.stats?.duration ?? 0),
    rows,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const cell = (s: string) => s.replace(/\|/g, '\\|');

async function browserVersion(): Promise<string> {
  try {
    const b = await chromium.launch();
    const v = b.version();
    await b.close();
    return `Chromium ${v}`;
  } catch {
    return 'Chromium (version unknown)';
  }
}

function updateIndex(line: string): void {
  const file = join(runsDir, 'README.md');
  const head = [
    '# End-to-end run history',
    '',
    'One line per `pnpm test:e2e` run, newest first. Each folder holds `summary.md`, `results.json`, `results.xml` and `report/index.html` (the Playwright HTML report). Written by `e2e/run.ts`; see `docs/guides/testing.md`.',
    '',
    '| Date | Commit | Result | Passed | Failed | Flaky | Skipped | Duration | Run |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  const old = existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter((l) => l.startsWith('| ') && !l.startsWith('| Date ') && !l.startsWith('| ---'))
    : [];
  writeFileSync(file, [...head, line, ...old].join('\n') + '\n');
}

async function main(): Promise<number> {
  const start = new Date();
  const sha = git('rev-parse', '--short', 'HEAD') || 'nogit';
  const changed = git('status', '--porcelain', '--', '.', ':!e2e/runs').split('\n').filter(Boolean);
  const { dir, name } = newRunDir(start, sha);
  const extra = process.argv.slice(2);
  console.log(`e2e run folder: ${relative(root, dir)}`);

  const bin = join(root, 'node_modules', '.bin', 'playwright');
  const code = await new Promise<number>((done) => {
    const child = spawn(bin, ['test', '--config', configFile, ...extra], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, E2E_RUN_DIR: dir },
    });
    child.on('error', () => done(1));
    child.on('exit', (c, sig) => done(c ?? (sig ? 1 : 0)));
  });

  const totals = readResults(join(dir, 'results.json'));
  const passed = code === 0 && totals !== null && totals.failed === 0;
  const result = passed ? 'passed' : 'FAILED';

  const reportBytes = dirSize(join(dir, 'report'), (p) => p === join(dir, 'report', 'data'));
  const oversize = reportBytes > REPORT_LIMIT_BYTES;
  if (oversize && existsSync(join(dir, 'report')))
    writeFileSync(join(dir, 'report', '.gitignore'), '*\n'); // too big to commit: kept locally only

  const pw = JSON.parse(
    readFileSync(join(root, 'node_modules/@playwright/test/package.json'), 'utf8'),
  ) as { version: string };
  const browser = await browserVersion();
  const date = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())} ${pad(start.getHours())}:${pad(start.getMinutes())}`;
  const tree = changed.length === 0 ? 'clean' : `not clean (${changed.length} changed files)`;
  const partial = extra.length > 0;

  const lines = [
    `# End-to-end run ${name}`,
    '',
    `- **Result:** ${result}${partial ? ' (partial: ran with arguments)' : ''}`,
    totals
      ? `- **Passed ${totals.passed}, failed ${totals.failed}, skipped ${totals.skipped}, flaky ${totals.flaky}**`
      : `- **No results were written** (Playwright exited with code ${code} before or while running; see the terminal output)`,
    `- **Duration:** ${totals ? seconds(totals.durationMs) : 'unknown'} (tests only, not the build)`,
    `- **Started:** ${date} (local time of the machine that ran it)`,
    `- **Git commit:** ${sha}, working tree ${tree}`,
    `- **Node:** ${process.version}`,
    `- **Playwright:** ${pw.version}; **browser:** ${browser}`,
    `- **Command:** \`pnpm test:e2e${extra.length ? ' ' + extra.join(' ') : ''}\`; exit code ${code}`,
    `- **HTML report:** \`report/index.html\` (${(reportBytes / 1024).toFixed(0)} KB without \`data/\`)${oversize ? `. **Over the ${REPORT_LIMIT_BYTES / 1024 / 1024} MB limit: not committed** (ignored by a \`.gitignore\` in the report folder).` : '.'}`,
    '- **Failed-test traces, videos and screenshots:** `artifacts/` and `report/data/` (local only, ignored by git).',
    '',
  ];
  if (changed.length)
    lines.push(
      '<details><summary>Changed files at the start of the run</summary>',
      '',
      ...changed.slice(0, 40).map((c) => `- \`${c}\``),
      ...(changed.length > 40 ? [`- ... and ${changed.length - 40} more`] : []),
      '',
      '</details>',
      '',
    );
  if (totals) {
    lines.push(
      '## Tests',
      '',
      '| Contract rows | Test | File | Result | Time |',
      '| --- | --- | --- | --- | --- |',
      ...totals.rows.map(
        (r) =>
          `| ${cell(r.rows || '-')} | ${cell(r.title)} | ${cell(r.file)} | ${r.status} | ${seconds(r.ms)} |`,
      ),
      '',
    );
  }
  writeFileSync(join(dir, 'summary.md'), lines.join('\n'));

  const count = (n: number | undefined) => (totals ? String(n) : '-');
  updateIndex(
    `| ${date} | ${sha}${changed.length ? ' (dirty)' : ''} | ${result}${partial ? ' (partial)' : ''} | ${count(totals?.passed)} | ${count(totals?.failed)} | ${count(totals?.flaky)} | ${count(totals?.skipped)} | ${totals ? seconds(totals.durationMs) : '-'} | [${name}](${name}/summary.md) |`,
  );
  console.log(`e2e run recorded: ${relative(root, join(dir, 'summary.md'))} (${result})`);
  return passed ? 0 : code || 1;
}

main().then(
  (c) => process.exit(c),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
