/** `pnpm test:e2e:latest`: print the summary of the newest recorded run (the first row of e2e/runs/README.md). */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const runs = resolve(import.meta.dirname, 'runs');
const index = join(runs, 'README.md');
const row = existsSync(index)
  ? readFileSync(index, 'utf8')
      .split('\n')
      .find((l) => l.startsWith('| ') && !l.startsWith('| Date ') && !l.startsWith('| ---'))
  : undefined;
const folder = row?.match(/\]\(([^/)]+)\/summary\.md\)/)?.[1];
if (!folder || !existsSync(join(runs, folder, 'summary.md'))) {
  console.error('No e2e run recorded yet. Run: pnpm test:e2e');
  process.exit(1);
}
console.log(`e2e/runs/${folder}/\n`);
console.log(readFileSync(join(runs, folder, 'summary.md'), 'utf8'));
