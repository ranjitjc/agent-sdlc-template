#!/usr/bin/env node
// Stop hook for the two Build agents (frontend-build, backend-build). In an agent's
// frontmatter a Stop hook runs when that agent tries to finish (Claude Code turns it into
// SubagentStop). If the agent changed any code, this runs the project's checks, and if one
// fails it exits with code 2: the agent gets the failing output and keeps working instead
// of reporting "done". Claude Code ends the turn anyway after several blocks in a row.
//
// An agent that has to stop with unfinished work (for example to return a question only
// the user can answer) stashes it first (`git stash push -m "<milestone> wip"`), so the
// tree is clean and it can report.
//
// Like the other guards, this checks the agent's work; it is not a security boundary.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const CHECKS = ['pnpm typecheck', 'pnpm lint', 'pnpm test'];

// The changed paths from `git status --porcelain`, minus docs: a run that only wrote its
// report or build notes has nothing to check.
export function changedCode(porcelain) {
  return porcelain
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(3).split(' -> ').pop().replace(/^"|"$/g, ''))
    .filter((path) => !path.startsWith('docs/'));
}

// Runs each check in order with run(command) -> { status, output } and returns null when
// all pass, or the message for the agent when one fails.
export function firstFailure(run, checks = CHECKS) {
  for (const command of checks) {
    const { status, output } = run(command);
    if (status !== 0) {
      const tail = output.trimEnd().split('\n').slice(-60).join('\n');
      return (
        `Not done yet: \`${command}\` fails. Fix it and run the checks again before you report back. ` +
        'If you are blocked by something only the user can decide, stash the unfinished work ' +
        '(git stash push -m "<milestone> wip"), say so in your report and return your questions.\n\n' +
        tail
      );
    }
  }
  return null;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  const cwd = input.cwd ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
  const top = spawnSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  const root = top.status === 0 ? top.stdout.trim() : cwd;
  const status = spawnSync('git', ['-C', root, 'status', '--porcelain'], { encoding: 'utf8' });
  if (status.status !== 0 || changedCode(status.stdout).length === 0) process.exit(0);
  const run = (command) => {
    const r = spawnSync(command, { cwd: root, shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return { status: r.status ?? 1, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
  };
  const message = firstFailure(run);
  if (message) {
    process.stderr.write(`${message}\n`);
    process.exit(2);
  }
  process.exit(0);
}
