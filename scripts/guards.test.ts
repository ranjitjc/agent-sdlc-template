// Tests for the agent guard hooks in .claude/hooks/: each is run as Claude Code runs it,
// with the tool call as JSON on stdin, and must exit 0 (allowed) or 2 (blocked).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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

  it("lets Housekeeping save only the Orchestrator's agent briefs and progress tracker", () => {
    const edit = (file_path: string): Call => ({
      tool_name: 'Edit',
      tool_input: { file_path, old_string: 'a', new_string: 'b' },
    });
    for (const path of [
      'docs/briefs/sign-up/agents/01-requirements-define.md',
      'docs/briefs/sign-up/agents/12-frontend-build-m2.md',
      'docs/briefs/sign-up/progress.md',
      `${root}/docs/briefs/pr30-port/progress.md`,
    ]) {
      assert.equal(as('housekeeping', write(path)), 0, path);
      assert.equal(as('housekeeping', edit(path)), 0, path);
    }
    for (const path of [
      'docs/briefs/sign-up.md',
      'docs/briefs/progress.md',
      'docs/briefs/sign-up/notes.md',
      'docs/briefs/sign-up/agents/01-ux.txt',
      'docs/briefs/sign-up/agents/nested/01-ux.md',
      'docs/briefs/sign-up/agents/../../../apps/api/src/server.ts',
      'docs/reviews/define/01-x.md',
      'apps/web/src/main.tsx',
    ]) {
      assert.equal(as('housekeeping', write(path)), 2, path);
    }
    assert.equal(as('housekeeping', bash('echo x > docs/briefs/sign-up/progress.md')), 2);
    const reason = check('housekeeping', write('README.md'), root, 'claude/feature');
    assert.match(reason ?? '', /docs\/briefs\/<feature>\/progress\.md/);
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

describe('checks-before-done: untracked files and the loop guard', () => {
  it('counts an untracked path only when it is real code', () => {
    assert.deepEqual(changedCode('?? tests/qa/docs/shots/phone-blocked-option.jpg\n'), []);
    assert.deepEqual(
      changedCode('?? tests/qa/notes.md\n?? scratch.txt\n?? apps/phone/logo.png\n'),
      [],
    );
    assert.deepEqual(changedCode('?? apps/phone/src/new.tsx\n?? e2e/specs/a.spec.ts\n'), [
      'apps/phone/src/new.tsx',
      'e2e/specs/a.spec.ts',
    ]);
    assert.deepEqual(
      changedCode('?? packages/orders/src/x.mjs\n?? scripts/y.ts\n?? tests/qa/z.js\n'),
      ['packages/orders/src/x.mjs', 'scripts/y.ts', 'tests/qa/z.js'],
    );
  });
  it('still counts every tracked change outside docs/', () => {
    assert.deepEqual(changedCode(' M README.md\nA  package.json\n'), ['README.md', 'package.json']);
  });

  // A throwaway git repo with one untracked source file and no package.json, so `pnpm
  // typecheck` fails: without the guard the hook blocks (2); with stop_hook_active it must not.
  const stop = (input: object) => {
    const dir = mkdtempSync(join(tmpdir(), 'stop-hook-'));
    spawnSync('git', ['init', '-q'], { cwd: dir });
    mkdirSync(join(dir, 'apps'), { recursive: true });
    writeFileSync(join(dir, 'apps', 'x.ts'), 'export {};\n');
    return spawnSync(process.execPath, [resolve(root, '.claude/hooks/checks-before-done.mjs')], {
      input: JSON.stringify({ cwd: dir, ...input }),
      encoding: 'utf8',
    }).status;
  };
  it('blocks a failing run once, then lets the agent finish when stop_hook_active is true', () => {
    assert.equal(stop({ stop_hook_active: false }), 2);
    assert.equal(stop({ stop_hook_active: true }), 0);
  });
});

describe('housekeeping guard: heredocs, merge and settings', () => {
  const as = (command: string) => run(roleGuard, ['housekeeping'], bash(command));
  const body =
    'Finding: git restore and gh issue are blocked; a -> b; git push origin main is not allowed.';

  it('ignores heredoc body text but still checks the redirect target', () => {
    assert.equal(
      as(`cat <<'EOF' > /tmp/body.md\n${body}\nEOF\ngh pr create --body-file /tmp/body.md`),
      0,
    );
    assert.equal(
      as(`cat <<EOF > /tmp/body.md && gh pr create --body-file /tmp/body.md\n${body}\nEOF`),
      0,
    );
    assert.equal(
      as(`cat <<-EOF > /tmp/body.md\n\t${body}\n\tEOF\ngh pr create --body-file /tmp/body.md`),
      0,
    );
    assert.equal(as(`cat <<'EOF' > docs/x.md\n${body}\nEOF`), 2);
    assert.equal(as(`cat <<'EOF'\nline with a -> b and > notes.md\nEOF`), 0);
  });
  it('cannot be used to smuggle a real command after the terminator', () => {
    assert.equal(as(`cat <<EOF > /tmp/f\nbody\nEOF\ngit push origin main`), 2);
    assert.equal(as(`cat <<'EOF' > /tmp/f\nbody\nEOF\ngit restore .`), 2);
    assert.equal(as(`cat <<-EOF > /tmp/f\n\tbody\n\tEOF\ngh issue close 1`), 2);
    assert.equal(as(`cat <<'EOF' > /tmp/f\nbody\nEOF\necho x > README.md`), 2);
    // a terminator indented without <<- does not end the heredoc, but nothing runs after it
    // (fail closed: no terminator means the body is checked as part of the command)
    assert.equal(as(`cat <<EOF > /tmp/f\nbody\n  EOF\ngit push origin main`), 2);
    // <<EOF inside quotes is not a heredoc, so the next line is a real command
    assert.equal(as(`echo "<<EOF"\ngit push origin main\nEOF`), 2);
    // an unquoted heredoc expands $( ) and backticks, so those lines stay checked
    assert.equal(as(`cat <<EOF > /tmp/f\n$(git push origin main)\nEOF`), 2);
    assert.equal(as(`cat <<'EOF' > /tmp/f\n$(git push origin main)\nEOF`), 0);
  });
  it('still blocks the real commands', () => {
    assert.equal(as('git restore .'), 2);
    assert.equal(as('git restore --staged x'), 2);
    assert.equal(as('gh issue close 1'), 2);
    assert.equal(as('cat <<EOF > docs/x.md'), 2);
  });

  it('allows only a fast-forward-only pull', () => {
    for (const command of [
      'git pull --ff-only',
      'git pull --ff-only origin main',
      'git pull --ff-only origin claude/sdlc-gap-fixes',
      'git -C . pull --ff-only origin main',
      'git --no-pager pull --ff-only',
    ]) {
      assert.equal(as(command), 0, command);
    }
    for (const command of [
      'git pull',
      'git pull origin main',
      'git pull --rebase',
      'git pull --ff-only --rebase',
      'git pull --rebase --ff-only',
      'git pull --no-ff',
      'git pull --squash',
      'git pull --ff',
      'git pull --no-ff --ff-only',
      'git pull --ff-only origin main extra',
      'git pull --ff-only --no-rebase origin main',
      'git pull --ff-only -s ours',
      'git pull --ff-only --strategy-option=theirs',
      'git pull --ff-only origin -f',
      'git pull --ff-only origin main && git pull',
      'git pull --ff-only origin main; git pull --rebase',
      'echo $(git pull)',
    ]) {
      assert.equal(as(command), 2, command);
    }
  });

  it('limits git merge to --no-ff of a worktree-<name> branch', () => {
    for (const command of [
      'git merge --no-ff worktree-agent-a1b2c3',
      'git merge --no-ff --no-edit worktree-agent-a1b2c3',
      'git merge --no-ff worktree-feature-x',
      'git merge --no-ff --no-edit worktree-my.name_2',
      'git merge --abort',
    ]) {
      assert.equal(as(command), 0, command);
    }
    for (const command of [
      'git merge --no-ff worktree-',
      'git merge --no-ff worktree-x --strategy-option theirs',
      'git merge --no-ff worktree-x -Xtheirs',
      'git merge --no-ff worktree-x main',
      'git merge --no-ff worktree-x/y',
      'git merge --no-ff worktree--x --squash',
      'git merge --no-ff --no-edit --squash worktree-x',
      'git merge --no-ff mytree-x',
      'git merge --no-ff -worktree-x',
      'git merge --no-ff worktree',
      'git merge main',
      'git merge origin/main',
      'git merge --no-ff main',
      'git merge --squash worktree-agent-a1b2c3',
      'git merge worktree-agent-a1b2c3',
      'git merge --ff-only worktree-agent-a1b2c3',
      'git merge --no-ff claude/other-branch',
      'git merge --no-ff worktree-agent-a1 main',
      'git -C . merge main',
      'git status && git merge main',
      'echo $(git merge main)',
    ]) {
      assert.equal(as(command), 2, command);
    }
    assert.equal(as('git merge-base main HEAD'), 0);
  });

  it('keeps a heredoc body checked when an interpreter reads it', () => {
    for (const receiver of [
      "sh <<'EOF'",
      'bash <<EOF',
      'zsh <<EOF',
      'eval <<EOF',
      'source /dev/stdin <<EOF',
      'python3 <<EOF',
      'node <<EOF',
      'xargs -I{} sh -c {} <<EOF',
      'cat <<EOF | sh',
      'cat <<EOF | bash -s',
    ]) {
      assert.equal(as(`${receiver}\ngit push origin main\nEOF`), 2, receiver);
    }
    assert.equal(as(`bash <<EOF\ngh issue close 1\nEOF`), 2);
  });
  it('parses the heredoc delimiter as the shell does', () => {
    const attack = (header: string, term: string, nl = '\n') =>
      as(`${header}${nl}b${nl}${term}${nl}git push origin main`);
    assert.equal(attack('cat <<EOF-x > /tmp/f', 'EOF-x'), 2);
    assert.equal(attack('cat <<EOF. > /tmp/f', 'EOF.'), 2);
    assert.equal(attack('cat <<E"O"F > /tmp/f', 'EOF'), 2);
    assert.equal(attack("cat <<E'O'F > /tmp/f", 'EOF'), 2);
    assert.equal(attack('cat <<EOF > /tmp/f', 'EOF', '\r\n'), 2);
    // no terminator: the rest is the body, and it is checked
    assert.equal(as(`cat <<EOF > /tmp/f\ngit push origin main`), 2);
    assert.equal(as(`cat <<EOF > /tmp/f\nb\nEOFX\ngit push origin main\nEOFX`), 2);
    // honest hyphen, dot, quoted and spaced delimiters are plain text and stay allowed
    for (const [header, term] of [
      ['cat <<END-OF-BODY > /tmp/f', 'END-OF-BODY'],
      ['cat <<"EOF" > /tmp/f', 'EOF'],
      ['cat << EOF > /tmp/f', 'EOF'],
      ['cat <<E"O"F > /tmp/f', 'EOF'],
    ]) {
      assert.equal(as(`${header}\n${body}\n${term}\ngh pr create --body-file /tmp/f`), 0, header);
    }
  });
  it('keeps multi-line substitutions in an unquoted heredoc checked', () => {
    assert.equal(as(`cat <<EOF > /tmp/f\n$(\ngit push origin main\n)\nEOF`), 2);
    assert.equal(as('cat <<EOF > /tmp/f\n`\ngit push origin main\n`\nEOF'), 2);
    assert.equal(as(`cat <<'EOF' > /tmp/f\n$(\ngit push origin main\n)\nEOF`), 0);
  });
  it('does not mistake a comment, arithmetic or $-quote for a heredoc', () => {
    assert.equal(as(`echo hi # <<EOF\ngit push origin main`), 2);
    assert.equal(as(`echo $((1 << N))\ngit push origin main`), 2);
    assert.equal(as(`echo $'a\\'b <<EOF'\ngit push origin main`), 2);
    assert.equal(as(`echo hi # <<EOF`), 0);
    assert.equal(as(`echo $((1 << 2))`), 0);
  });
  it('allows tee with a heredoc to a file outside the repo', () => {
    assert.equal(as(`tee /tmp/body.md <<EOF\n${body}\nEOF`), 0);
    assert.equal(as(`tee docs/x.md <<EOF\nb\nEOF`), 2);
  });

  it('blocks pushes and merges to main however the command is spelled', () => {
    for (const command of [
      'git push origin HEAD:refs/heads/main',
      'git push origin refs/heads/main',
      'git push origin "main"',
      "git push origin 'main'",
      'git push origin HEAD:"main"',
      'git -C . push origin main',
      'git -C. push origin main',
      'git --no-pager push origin main',
      'git -c user.name=x push origin main',
      'git --git-dir=.git --work-tree=. push origin main',
      'git push --all origin',
      'git push --tags origin',
      'git -C . reset --hard',
      'git -c k=v rebase main',
      'git --no-pager merge main',
      'git -C. merge main',
      'git -C . merge main',
      'git -c k=v merge main',
      'git --git-dir=.git merge main',
      'git -C /other merge --no-ff worktree-agent-1',
      'git pull origin main',
      'git pull',
      'git --no-pager pull origin main',
      'git -C . pull --rebase',
    ]) {
      assert.equal(as(command), 2, command);
    }
    for (const command of [
      'git push -u origin claude/maintenance',
      'git push -u origin feature/main',
      'git push origin main-fix',
      'git push origin domain/maintain',
      'git -C . push -u origin claude/x',
      'git --no-pager log --oneline',
      'git -C . status',
    ]) {
      assert.equal(as(command), 0, command);
    }
  });

  it('settings.json denies each listed .env variant, leaves .env.example unlisted and has no ! entries', () => {
    const deny: string[] = JSON.parse(readFileSync(resolve(root, '.claude/settings.json'), 'utf8'))
      .permissions.deny;
    const names = [
      '.env',
      '.env.local',
      '.env.test',
      '.env.staging',
      '.env.production',
      '.env.development',
      '.env.ci',
      '.env.*.local',
    ];
    for (const tool of ['Read', 'Edit'])
      for (const name of names) assert.ok(deny.includes(`${tool}(**/${name})`), `${tool} ${name}`);
    assert.deepEqual(
      deny.filter((r) => r.includes('!')),
      [],
      'the permissions syntax has no negation',
    );
    // no deny entry's glob may match .env.example (deny always wins, so it would lock the file)
    const globToRegExp = (g: string) =>
      new RegExp(
        '^' +
          g
            .replace(/^\*\*\//, '')
            .replace(/[.+^${}()|[\]\\]/g, '\\$&')
            .replace(/\*/g, '[^/]*') +
          '$',
      );
    for (const rule of deny) {
      const m = /^(?:Read|Edit)\((.*)\)$/.exec(rule);
      if (m?.[1] !== undefined) assert.equal(globToRegExp(m[1]).test('.env.example'), false, rule);
    }
  });
});

describe('Devin CLI settings', () => {
  type Hook = { matcher?: string; hooks: { command: string }[] };
  const read = (file: string) => JSON.parse(readFileSync(resolve(root, file), 'utf8'));
  const claude = read('.claude/settings.json');
  const devin = read('.devin/config.json');
  const commands = (hooks: Record<string, Hook[]>, event: string) =>
    (hooks[event] ?? []).flatMap((group) => group.hooks.map((h) => h.command));

  it(".devin/config.json denies what .claude/settings.json does, in Devin's syntax", () => {
    // Claude Code's Edit(…) is Devin's Write(…), and Devin's paths have no leading /.
    const translated = (claude.permissions.deny as string[]).map((rule) =>
      rule.replace(/^Edit\(/, 'Write(').replace(/\(\//, '('),
    );
    assert.deepEqual([...devin.permissions.deny].sort(), translated.sort());
  });

  it('runs the activity log on every Devin event, and the release gate on run_subagent', () => {
    for (const event of [
      'SessionStart',
      'UserPromptSubmit',
      'PreToolUse',
      'PostToolUse',
      'PermissionRequest',
      'Stop',
      'SessionEnd',
    ]) {
      assert.ok(
        commands(devin.hooks, event).some((c) => c.includes('activity-log.mjs')),
        `${event} logs activity`,
      );
    }
    assert.ok(
      commands(devin.hooks, 'UserPromptSubmit').some((c) => /release-gate\.mjs" mark$/.test(c)),
    );
    const gate = (devin.hooks.PreToolUse as Hook[]).find((g) =>
      g.hooks.some((h) => h.command.includes('release-gate.mjs" check')),
    );
    assert.ok(gate?.matcher && new RegExp(gate.matcher).test('run_subagent'));
    for (const event of Object.keys(devin.hooks))
      for (const command of commands(devin.hooks, event))
        assert.match(command, /^node "\$DEVIN_PROJECT_DIR\/\.claude\/hooks\//, command);
  });

  it(".claude/settings.json's hooks step aside under Devin, which reads them too", () => {
    for (const event of Object.keys(claude.hooks)) {
      for (const command of commands(claude.hooks, event)) {
        assert.match(command, /^\[ -n "\$DEVIN_PROJECT_DIR" \] \|\| node /, command);
        const shell = (env: Record<string, string>) =>
          spawnSync('sh', ['-c', command.replace(/^(.*?\|\| )node /, '$1echo ran ')], {
            env: { PATH: process.env.PATH ?? '', ...env },
            encoding: 'utf8',
          });
        const underDevin = shell({ DEVIN_PROJECT_DIR: root });
        assert.deepEqual(
          [underDevin.status, underDevin.stdout],
          [0, ''],
          `${event} skipped under Devin`,
        );
        assert.match(
          shell({ CLAUDE_PROJECT_DIR: root }).stdout,
          /^ran /,
          `${event} runs under Claude Code`,
        );
      }
    }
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

  it("blocks Devin's run_subagent call for the release profile, in the project Devin names", () => {
    const dir = mkdtempSync(join(tmpdir(), 'release-gate-devin-'));
    const gate = resolve(root, '.claude/hooks/release-gate.mjs');
    const env: Record<string, string | undefined> = { ...process.env, DEVIN_PROJECT_DIR: dir };
    delete env.CLAUDE_PROJECT_DIR;
    const start = (mode: string, input: object) =>
      spawnSync(process.execPath, [gate, mode], {
        input: JSON.stringify(input),
        env,
        cwd: tmpdir(),
        encoding: 'utf8',
      });
    const call = { tool_name: 'run_subagent', tool_input: { profile: 'release', title: 'x' } };
    const blocked = start('check', call);
    assert.equal(blocked.status, 2);
    assert.match(blocked.stderr, /release gate/);
    assert.equal(
      start('check', { tool_name: 'run_subagent', tool_input: { profile: 'qa' } }).status,
      0,
    );
    assert.equal(start('mark', { prompt: '/release 0.1.0' }).status, 0);
    assert.ok(existsSync(join(dir, '.claude', 'state', 'release-requested')));
    assert.equal(start('check', call).status, 0);
  });
});

describe('housekeeping guard: final review round', () => {
  const as = (command: string) => run(roleGuard, ['housekeeping'], bash(command));
  const onBranch = (command: string, branch: string) =>
    check('housekeeping', bash(command), root, branch);

  it('blocks a merge and a bare or HEAD push while on main', () => {
    for (const command of [
      'git merge --no-ff worktree-x',
      'git merge --no-ff --no-edit worktree-agent-1',
      'git -C . merge --no-ff worktree-x',
      'git push',
      'git push origin',
      'git push origin HEAD',
      'git push -u origin HEAD',
      'git push origin @',
      'git status && git push',
    ]) {
      assert.notEqual(onBranch(command, 'main'), null, command);
    }
    // the same commands are fine on a feature branch
    for (const command of [
      'git merge --no-ff worktree-x',
      'git push',
      'git push origin',
      'git push origin HEAD',
      'git push -u origin HEAD',
    ]) {
      assert.equal(onBranch(command, 'claude/feature'), null, command);
    }
    // on main, housekeeping can still look, abort, fast-forward and push a named branch
    for (const command of [
      'git merge --abort',
      'git pull --ff-only origin main',
      'git push origin claude/feature',
      'git status',
    ]) {
      assert.equal(onBranch(command, 'main'), null, command);
    }
  });
  it('blocks switching to main in the same command as a merge or a push', () => {
    for (const command of [
      'git switch main && git merge --no-ff worktree-x',
      'git checkout main; git merge --no-ff worktree-x',
      'git checkout -f main && git push',
      'git switch main\ngit push',
      'git -C . switch main && git push origin HEAD',
      'git switch master && git merge --no-ff worktree-x',
    ]) {
      assert.equal(as(command), 2, command);
    }
    assert.equal(as('git switch main'), 0);
    assert.equal(as('git switch -c claude/x && git push -u origin claude/x'), 0);
  });
  it('treats combined short flags as force or delete', () => {
    for (const command of [
      'git push -fu origin claude/feature',
      'git push -uf origin claude/feature',
      'git push -ud origin claude/feature',
      'git push --force-with-lease origin claude/feature',
      'git push --mirror',
      'git push origin --delete claude/feature',
      'git push origin :claude/feature',
      'git push origin +claude/feature',
    ]) {
      assert.equal(as(command), 2, command);
    }
    assert.equal(as('git push -u origin claude/feature'), 0);
    assert.equal(as('git push origin domain/maintain'), 0);
    assert.equal(as('git push origin claude/fix-d'), 0);
  });
  it('resolves every refspec whose destination is main', () => {
    for (const command of [
      'git push origin HEAD:heads/main',
      'git push origin HEAD:refs/heads/main',
      'git push origin heads/main',
      'git push origin +x:main',
      'git push origin x:main',
      'git push origin :main',
      'git push origin --delete main',
      'git push origin HEAD:master',
    ]) {
      assert.equal(as(command), 2, command);
    }
    assert.equal(as('git push origin HEAD:claude/feature'), 0);
  });
  it('blocks the long forms of branch delete, move and force', () => {
    for (const command of [
      'git branch --delete claude/feature',
      'git branch --delete --force claude/feature',
      'git branch --move a b',
      'git branch -f main HEAD~5',
      'git branch --force main HEAD~5',
      'git branch -rd origin/x',
    ]) {
      assert.equal(as(command), 2, command);
    }
    assert.equal(as('git branch --show-current'), 0);
    assert.equal(as('git branch -a'), 0);
    assert.equal(as('git branch worktree-m main'), 0);
  });
  it('normalises a quoted command word, command, env and a backslash', () => {
    for (const command of [
      '"git" push origin main',
      "'git' push origin main",
      '\\git push origin main',
      'command git push origin main',
      'env git push origin main',
      'git status && "git" push origin main',
      '"git" merge main',
      'command git branch -D x',
    ]) {
      assert.equal(as(command), 2, command);
    }
    assert.equal(as('"git" status'), 0);
  });
  it('blocks interpreters and indirection, not their names in text', () => {
    for (const command of [
      'sh /tmp/x',
      'bash /tmp/x',
      'zsh -c "git push origin main"',
      'eval "git push origin main"',
      'source /tmp/x',
      '. /tmp/x',
      'xargs git push',
      'exec git push',
      'python3 /tmp/x.py',
      'node /tmp/x.js',
      'perl /tmp/x.pl',
      'ruby /tmp/x.rb',
      'env sh /tmp/x',
      'echo hi; sh /tmp/x',
      'git status && bash /tmp/x',
      'FOO=1 bash /tmp/x',
      '"sh" /tmp/x',
      'command bash /tmp/x',
      'echo a | sh',
      'echo $(sh /tmp/x)',
      'echo ${x:-a;cat <<E}\ngit push origin main\nE}',
      'bash -s \\\ncat <<E\ngit push origin main\nE',
      'cat() { sh; }; cat <<E\ngit push origin main\nE',
    ]) {
      assert.equal(as(command), 2, command);
    }
    assert.equal(as('git commit -m "bump node and python versions, source of sh"'), 0);
    assert.equal(as('gh pr create --title "Use bash and node" --body-file /tmp/body.md'), 0);
    assert.equal(
      as(
        'cat <<EOF > /tmp/body.md\nrun sh and node here\nEOF\ngh pr create --body-file /tmp/body.md',
      ),
      0,
    );
    assert.equal(as('git log --oneline | tee /tmp/log.txt'), 0);
  });
  it('blocks git aliases and config that change what a command does', () => {
    assert.equal(as('git -c alias.p=push p origin main'), 2);
    assert.equal(as('git config alias.p push'), 2);
    assert.equal(as('git -c core.sshCommand=x push origin claude/x'), 2);
    assert.equal(as('git config user.name'), 0);
  });
});
