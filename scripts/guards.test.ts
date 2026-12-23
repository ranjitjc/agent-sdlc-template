// Tests for the agent guard hooks in .claude/hooks/: each is run as Claude Code runs it,
// with the tool call as JSON on stdin, and must exit 0 (allowed) or 2 (blocked).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';

import { changedCode, firstFailure } from '../.claude/hooks/checks-before-done.mjs';
import { checkStart, isReleasePrompt, WINDOW_MS } from '../.claude/hooks/release-gate.mjs';
import { check, LAYOUT } from '../.claude/hooks/role-guard.mjs';

const root = resolve(import.meta.dirname, '..');
const qaGuard = resolve(root, '.claude/hooks/qa-guard.mjs');
const roleGuard = resolve(root, '.claude/hooks/role-guard.mjs');

type Call = { tool_name: string; tool_input: Record<string, unknown> };

function run(script: string, args: string[], call: Call): number {
  const result = spawnSync(process.execPath, [script, ...args], {
    input: JSON.stringify({ ...call, cwd: root }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    encoding: 'utf8',
  });
  return result.status ?? -1;
}

const bash = (command: string): Call => ({ tool_name: 'Bash', tool_input: { command } });
const write = (file_path: string): Call => ({
  tool_name: 'Write',
  tool_input: { file_path, content: 'x' },
});

describe('qa-guard', () => {
  const qa = (call: Call) => run(qaGuard, [], call);

  it('still allows its own checks and writes', () => {
    assert.equal(qa(bash('npm --prefix tests/qa run qa -- sign-up')), 0);
    assert.equal(qa(write('docs/qa/sign-up/reviews/2026-12-17-code.md')), 0);
  });
  it('lets QA rerun the project checks itself', () => {
    for (const command of [
      'pnpm install --frozen-lockfile',
      'pnpm typecheck',
      'pnpm lint',
      'pnpm test',
      'pnpm build',
      'pnpm test:e2e',
      'pnpm test:e2e -g "C4"',
      'pnpm --filter @acme/api test',
      'pnpm --filter web typecheck',
    ]) {
      assert.equal(qa(bash(command)), 0, command);
    }
  });
  it('still blocks writes to the work and other commands', () => {
    assert.equal(qa(write('apps/web/src/main.tsx')), 2);
    assert.equal(qa(bash('pnpm test && git push')), 2);
    assert.equal(qa(bash('pnpm add left-pad')), 2);
    assert.equal(qa(bash('pnpm --filter web exec rm -rf .')), 2);
    assert.equal(qa(bash('git commit -m x')), 2);
  });
});

describe('role-guard', () => {
  const as = (role: string, call: Call) => run(roleGuard, [role], call);

  it('blocks an unknown role', () => {
    assert.equal(as('nobody', bash('git status')), 2);
  });

  it('lets reviewers write only their reports', () => {
    for (const role of ['code-reviewer', 'release-reviewer']) {
      assert.equal(as(role, write('docs/reviews/phase7/01-code-review-x.md')), 0, role);
      assert.equal(as(role, write('apps/api/src/server.ts')), 2, role);
      assert.equal(as(role, write('docs/adr/0001-x.md')), 2, role);
      assert.equal(as(role, write('/etc/passwd')), 2, role);
      assert.equal(as(role, write('../outside.md')), 2, role);
    }
  });

  it('lets reviewers read git and run the checks, but nothing that changes the repo', () => {
    for (const command of [
      'git status',
      'git diff main...HEAD --stat',
      'git log --oneline -20',
      'git show HEAD~1:package.json',
      'pnpm test',
      'pnpm test:e2e',
      'pnpm audit',
    ]) {
      assert.equal(as('code-reviewer', bash(command)), 0, command);
    }
    for (const command of [
      'git commit -m x',
      'git push',
      'git checkout main',
      'git tag v1.0.0',
      'git diff --output=patch.txt',
      'git diff > patch.txt',
      'pnpm test; rm -rf docs',
      'git log $(whoami)',
      'sed -i s/a/b/ README.md',
      'pnpm add left-pad',
    ]) {
      assert.equal(as('code-reviewer', bash(command)), 2, command);
    }
  });

  it('keeps the test author in e2e/, away from the run records and the code', () => {
    assert.equal(as('test-author', write('e2e/tests/cancel.spec.ts')), 0);
    assert.equal(as('test-author', write('e2e/support/fixtures.ts')), 0);
    assert.equal(as('test-author', write('e2e/runs/README.md')), 2);
    assert.equal(as('test-author', write('apps/web/src/main.tsx')), 2);
    assert.equal(as('test-author', write('tests/qa/sign-up/x.spec.ts')), 2);
    assert.equal(as('test-author', bash('pnpm test:e2e')), 0);
  });

  it('lets the release agent change only release files, and never tag or push', () => {
    assert.equal(as('release', write('CHANGELOG.md')), 0);
    assert.equal(as('release', write('docs/releases/0.2.0.md')), 0);
    assert.equal(as('release', write('apps/web/package.json')), 0);
    assert.equal(as('release', write('packages/shared/package.json')), 0);
    assert.equal(as('release', write('package.json')), 2);
    assert.equal(as('release', write('apps/web/src/package.json')), 2);
    assert.equal(as('release', write('apps/web/src/main.tsx')), 2);
    assert.equal(as('release', bash('git tag --list v*')), 0);
    assert.equal(as('release', bash('git tag -a v0.2.0 -m x')), 2);
    assert.equal(as('release', bash('git push --tags')), 2);
  });

  it('lets operations read issues and scan dependencies, but not change GitHub', () => {
    assert.equal(as('operations', write('docs/operate/reports/2026-12-17-scan.md')), 0);
    assert.equal(as('operations', write('docs/ideas/new-idea.md')), 0);
    assert.equal(as('operations', write('docs/requirements/sign-up/functional.md')), 2);
    assert.equal(as('operations', bash('pnpm outdated -r')), 0);
    assert.equal(as('operations', bash('pnpm audit --json')), 0);
    assert.equal(as('operations', bash('gh issue list --state open --limit 50')), 0);
    assert.equal(as('operations', bash('gh issue view 12 --comments')), 0);
    assert.equal(as('operations', bash('gh issue close 12')), 2);
    assert.equal(as('operations', bash('gh issue comment 12 --body hi')), 2);
    assert.equal(as('operations', bash('gh api repos/x/y/issues')), 2);
  });

  it('keeps each Build agent in its own code', () => {
    assert.equal(as('frontend-build', write('apps/web/src/main.tsx')), 0);
    assert.equal(as('frontend-build', write('packages/design-system/src/button.tsx')), 0);
    assert.equal(as('frontend-build', write('docs/build/sign-up/01-new.md')), 0);
    assert.equal(as('frontend-build', write('apps/api/src/server.ts')), 2);
    assert.equal(as('frontend-build', write('packages/shared/src/protocol.ts')), 2);
    assert.equal(as('frontend-build', write('docs/design-system/tokens.css')), 2);
    assert.equal(as('frontend-build', write('e2e/tests/x.spec.ts')), 2);
    assert.equal(as('frontend-build', write('.github/workflows/ci.yml')), 2);
    assert.equal(as('backend-build', write('apps/api/src/server.ts')), 0);
    assert.equal(as('backend-build', write('packages/shared/src/protocol.ts')), 0);
    assert.equal(as('backend-build', write('.github/workflows/ci.yml')), 0);
    assert.equal(as('backend-build', write('package.json')), 0);
    assert.equal(as('backend-build', write('.env.example')), 0);
    assert.equal(as('backend-build', write('.env')), 2);
    assert.equal(as('backend-build', write('apps/web/src/main.tsx')), 2);
    assert.equal(as('backend-build', write('docs/adr/0006-x.md')), 2);
    assert.equal(as('backend-build', write('.claude/hooks/role-guard.mjs')), 2);
  });

  it('gives the Build agents a working shell, without deletes, pushes or history rewrites', () => {
    for (const command of [
      'pnpm test',
      'pnpm --filter api add ws',
      'git add apps/web && git status',
      'git switch -c claude/new-feature',
      'pnpm build 2>&1 | tail -20',
      'pnpm test > /dev/null',
      'node scripts/seed.ts > /tmp/seed.log',
    ]) {
      assert.equal(as('frontend-build', bash(command)), 0, command);
    }
    for (const command of [
      'rm -rf apps/web/dist',
      'git rm apps/web/src/old.tsx',
      'find apps -name "*.tmp" -delete',
      'git push origin HEAD',
      'git reset --hard HEAD~1',
      'git commit --amend -m x',
      'git checkout -- apps/web',
      'gh pr create --fill',
      'pnpm publish',
      'echo x > docs/design-system/tokens.css',
      "sed -i 's/a/b/' docs/ux/sign-up/flow.md",
      'cp x.ts apps/api/src/x.ts',
      'echo {} | tee e2e/data.json',
    ]) {
      assert.equal(as('frontend-build', bash(command)), 2, command);
    }
    assert.equal(as('backend-build', bash('cp x.ts apps/api/src/x.ts')), 0);
    assert.equal(as('backend-build', bash('cp x.tsx apps/web/src/x.tsx')), 2);
  });

  it('reads which code each Build agent owns from layout.json', () => {
    for (const path of LAYOUT.frontend) {
      const file = path.endsWith('/') ? `${path}x.ts` : path;
      assert.equal(
        check('frontend-build', { tool_name: 'Write', tool_input: { file_path: file } }, root),
        null,
        file,
      );
      assert.notEqual(
        check('backend-build', { tool_name: 'Write', tool_input: { file_path: file } }, root),
        null,
        file,
      );
    }
    for (const path of LAYOUT.backend) {
      const file = path.endsWith('/') ? `${path}x.ts` : path;
      assert.equal(
        check('backend-build', { tool_name: 'Write', tool_input: { file_path: file } }, root),
        null,
        file,
      );
      assert.notEqual(
        check('frontend-build', { tool_name: 'Write', tool_input: { file_path: file } }, root),
        null,
        file,
      );
    }
  });

  it('blocks a Build agent commit on main only', () => {
    const commit = { tool_name: 'Bash', tool_input: { command: 'git commit -m "x"' } };
    assert.equal(check('backend-build', commit, root, 'main') !== null, true);
    assert.equal(check('backend-build', commit, root, 'claude/feature'), null);
  });

  it('keeps Requirements in docs/requirements/', () => {
    assert.equal(as('requirements', write('docs/requirements/sign-up/functional.md')), 0);
    assert.equal(as('requirements', write('docs/reviews/define/01-requirements-x.md')), 0);
    assert.equal(as('requirements', write('docs/ux/sign-up/flow.md')), 2);
    assert.equal(as('requirements', write('apps/web/src/main.tsx')), 2);
    assert.equal(as('requirements', bash('git log --oneline -5')), 0);
    assert.equal(as('requirements', bash('pnpm test')), 2);
  });

  it('keeps UX, Design Systems, UI and the Architect in their own folders', () => {
    assert.equal(as('ux', write('docs/ux/checkout/flow/01-users.md')), 0);
    assert.equal(as('ux', write('docs/ui/checkout/index.html')), 2);
    assert.equal(as('design-systems', write('docs/design-system/tokens.css')), 0);
    assert.equal(as('design-systems', write('docs/ux/checkout/flow.md')), 2);
    assert.equal(as('ui', write('docs/ui/checkout/cart.html')), 0);
    assert.equal(as('ui', write('docs/design-system/tokens.css')), 2);
    assert.equal(as('architect', write('docs/adr/0006-x.md')), 0);
    assert.equal(as('architect', write('docs/architecture/checkout/milestones.md')), 0);
    assert.equal(as('architect', write('apps/api/src/index.ts')), 2);
    for (const role of ['ux', 'design-systems', 'ui', 'architect']) {
      assert.equal(as(role, write('docs/reviews/design/01-x.md')), 0, role);
      assert.equal(as(role, bash('git status')), 2, role);
    }
  });

  it('lets Housekeeping branch, commit, push a branch and open a pull request, and nothing more', () => {
    for (const command of [
      'git switch -c claude/feature',
      'git add -A',
      'git commit -m "Add the cart"',
      'git push -u origin claude/feature',
      'gh pr create --title "Cart" --body-file /tmp/body.md',
      'git merge --no-ff worktree-agent-1',
      'git merge --abort',
    ]) {
      assert.equal(as('housekeeping', bash(command)), 0, command);
    }
    for (const command of [
      'git push --force origin claude/feature',
      'git push -f origin claude/feature',
      'git push origin main',
      'git push origin HEAD:main',
      'git push origin :claude/feature',
      'git rebase main',
      'git tag v1.0.0',
      'git branch -D claude/feature',
      'git commit --amend -m x',
      'gh pr merge 12',
      'gh api repos/x/y',
      'rm -rf docs',
      'echo x > README.md',
    ]) {
      assert.equal(as('housekeeping', bash(command)), 2, command);
    }
    assert.equal(as('housekeeping', write('README.md')), 2);
    const commit = { tool_name: 'Bash', tool_input: { command: 'git commit -m "x"' } };
    assert.equal(check('housekeeping', commit, root, 'main') !== null, true);
  });
});

describe('checks-before-done', () => {
  it('skips a run that changed only docs', () => {
    assert.deepEqual(
      changedCode(' M docs/build/checkout.md\n?? docs/reviews/develop/01-x.md\n'),
      [],
    );
    assert.deepEqual(changedCode(' M apps/api/src/store.ts\nR  a.ts -> apps/web/b.ts\n'), [
      'apps/api/src/store.ts',
      'apps/web/b.ts',
    ]);
  });

  it('stops at the first failing check and passes its output back', () => {
    const ran: string[] = [];
    const message = firstFailure((command: string) => {
      ran.push(command);
      return command === 'pnpm lint'
        ? { status: 1, output: 'error: x is unused' }
        : { status: 0, output: '' };
    });
    assert.deepEqual(ran, ['pnpm typecheck', 'pnpm lint']);
    assert.match(message ?? '', /`pnpm lint` fails/);
    assert.match(message ?? '', /x is unused/);
    assert.equal(
      firstFailure(() => ({ status: 0, output: '' })),
      null,
    );
  });
});

describe('release-gate', () => {
  it('marks only a prompt you typed that starts with /release', () => {
    assert.equal(isReleasePrompt('/release 0.1.0'), true);
    assert.equal(isReleasePrompt('  /release'), true);
    assert.equal(isReleasePrompt('please cut a release'), false);
    assert.equal(isReleasePrompt('/releases'), false);
  });

  it('lets the release agent start only within six hours of /release', () => {
    const now = 1_000_000_000_000;
    assert.notEqual(checkStart('release', NaN, now), null);
    assert.equal(checkStart('release', now - 60_000, now), null);
    assert.notEqual(checkStart('release', now - WINDOW_MS - 1, now), null);
    assert.equal(checkStart('frontend-build', NaN, now), null);
  });

  it('blocks the Agent call as a hook', () => {
    const dir = mkdtempSync(join(tmpdir(), 'release-gate-'));
    const gate = resolve(root, '.claude/hooks/release-gate.mjs');
    const start = (mode: string, input: object) =>
      spawnSync(process.execPath, [gate, mode], {
        input: JSON.stringify(input),
        env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
        encoding: 'utf8',
      }).status;
    const call = { tool_name: 'Agent', tool_input: { subagent_type: 'release' } };
    assert.equal(start('check', call), 2);
    assert.equal(start('mark', { prompt: 'cut a release' }), 0);
    assert.equal(start('check', call), 2);
    assert.equal(start('mark', { prompt: '/release 0.1.0' }), 0);
    assert.equal(start('check', call), 0);
    mkdirSync(join(dir, '.claude', 'state'), { recursive: true });
    writeFileSync(join(dir, '.claude', 'state', 'release-requested'), '0\n');
    assert.equal(start('check', call), 2);
  });
});
