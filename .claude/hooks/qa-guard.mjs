#!/usr/bin/env node
// PreToolUse hook for the QA agent (.claude/agents/qa.md).
//
// QA may write its own Playwright checks and its results, and nothing else:
//   - Write and Edit only inside tests/qa/ and docs/qa/, and not the fixed setup files
//     in tests/qa/ (package.json, package-lock.json, run.mjs, playwright.config.ts, lib/).
//   - Bash only for the commands that install and run those checks, and the project's
//     own checks (install, typecheck, lint, unit tests, build, end-to-end tests),
//     so QA can rerun the suite itself instead of relying on the author's results.
// Anything else is blocked (exit code 2), and the reason is shown to the agent.
//
// This is a guard against mistakes, not a security boundary: the checks are code, and
// they run with the user's permissions.
import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const input = JSON.parse(readFileSync(0, 'utf8'));
const tool = input.tool_name;
const args = input.tool_input ?? {};
const root = resolve(process.env.CLAUDE_PROJECT_DIR ?? input.cwd ?? process.cwd());

const block = (reason) => {
  process.stderr.write(`Blocked by the QA guard: ${reason}\n`);
  process.exit(2);
};

if (tool === 'Write' || tool === 'Edit' || tool === 'MultiEdit' || tool === 'NotebookEdit') {
  const target = args.file_path ?? args.notebook_path;
  if (!target) block('no file path given.');
  const abs = isAbsolute(target) ? resolve(target) : resolve(input.cwd ?? root, target);
  const rel = relative(root, abs).split(sep).join('/');
  if (rel.startsWith('..') || isAbsolute(rel)) block(`${target} is outside the repository.`);

  const fixedSetup = [
    'tests/qa/package.json',
    'tests/qa/package-lock.json',
    'tests/qa/run.mjs',
    'tests/qa/playwright.config.ts',
    'tests/qa/.gitignore',
    'tests/qa/README.md',
  ];
  if (fixedSetup.includes(rel) || rel.startsWith('tests/qa/lib/') || rel.startsWith('tests/qa/node_modules/')) {
    block(`${rel} is part of the fixed QA setup. Ask the Chief of Staff to change it.`);
  }
  if (rel.startsWith('tests/qa/') || rel.startsWith('docs/qa/')) process.exit(0);
  block(`QA can only write in tests/qa/ (its checks) and docs/qa/ (its reports). ${rel} is work under review: report the issue and name its owner instead.`);
}

if (tool === 'Bash') {
  const command = String(args.command ?? '').trim();
  const allowed = [
    /^npm --prefix tests\/qa ci$/,
    /^npm --prefix tests\/qa run setup$/,
    /^npm --prefix tests\/qa run list$/,
    /^(QA_BASE_URL=https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?\S* )?npm --prefix tests\/qa run qa -- [a-z0-9][a-z0-9-]*( [A-Za-z0-9_.\/=:@"' -]+)?$/,
    // The project's checks (docs/guides/testing.md, "The automated checks" and "The
    // end-to-end tests"). They read the code and write only build output and e2e run records.
    /^pnpm install --frozen-lockfile$/,
    /^pnpm (test|typecheck|lint|build|test:scripts|test:e2e:install|test:e2e:latest)$/,
    /^pnpm test:e2e( -g "[A-Za-z0-9 _.:()'-]+")?$/,
    /^pnpm --filter [@a-z0-9][a-z0-9@\/._-]* (test|typecheck|build)$/,
  ];
  const chained = /[;&|`<>]|\$\(|\n/.test(command);
  if (!chained && allowed.some((re) => re.test(command))) process.exit(0);
  block(
    'QA can only run its Playwright checks: "npm --prefix tests/qa ci", "npm --prefix tests/qa run setup", ' +
      '"npm --prefix tests/qa run list", or "npm --prefix tests/qa run qa -- <feature> [Playwright options]" ' +
      '(optionally prefixed with QA_BASE_URL=http://localhost:<port>), and the project\'s checks: ' +
      '"pnpm install --frozen-lockfile", "pnpm typecheck", "pnpm lint", "pnpm test", ' +
      '"pnpm build", "pnpm test:e2e" (with an optional -g "<name>"), "pnpm test:e2e:install" ' +
      'and "pnpm --filter <package> test|typecheck|build". ' +
      'Use Read, Glob and Grep to look at files.',
  );
}

process.exit(0);
