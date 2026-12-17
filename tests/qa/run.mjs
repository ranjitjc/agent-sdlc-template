// Runs the QA Playwright checks for one feature and saves the results in the repo.
//
//   npm --prefix tests/qa run qa -- <feature> [extra Playwright options]
//
// Example: npm --prefix tests/qa run qa -- sign-up
// Results go to docs/qa/<feature>/runs/<run-id>/ (see tests/qa/README.md).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [feature, ...rest] = process.argv.slice(2);

if (!feature || !/^[a-z0-9][a-z0-9-]*$/.test(feature)) {
  console.error('Usage: npm --prefix tests/qa run qa -- <feature> [Playwright options]');
  console.error('<feature> is the folder name under tests/qa/, for example sign-up.');
  process.exit(2);
}
if (!existsSync(join(here, feature))) {
  console.error(`No checks yet for "${feature}": tests/qa/${feature}/ does not exist.`);
  process.exit(2);
}

const pad = (n) => String(n).padStart(2, '0');
const d = new Date();
const runId = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

const result = spawnSync('npx', ['playwright', 'test', `${feature}/`, ...rest], {
  cwd: here,
  stdio: 'inherit',
  env: { ...process.env, QA_FEATURE: feature, QA_RUN_ID: runId },
  shell: process.platform === 'win32',
});
console.log(`\nResults saved in docs/qa/${feature}/runs/${runId}/ (summary.md, results.json).`);
process.exit(result.status ?? 1);
