#!/usr/bin/env node
// PreToolUse hook for every agent except the Orchestrator (which has no write tools)
// and QA (which has qa-guard.mjs): the agents that review, test or report on other
// agents' work (code-reviewer, release-reviewer, test-author, release, operations), the
// two agents that write code (frontend-build, backend-build), the agents that write the
// specs and designs (requirements, ux, design-systems, ui, architect) and housekeeping.
// Each agent's frontmatter runs it with its role name:
//   node "$CLAUDE_PROJECT_DIR/.claude/hooks/role-guard.mjs" <role>
//
// For each role, it allows Write and Edit only under the paths in ROLES below. For the
// reviewing roles, Bash is limited to the commands listed there (read-only git, the
// project's checks, and a few role-specific commands). The Build agents need a working
// shell, so for them Bash is open except for BUILD_BLOCKED (deleting, rewriting git
// history, pushing, GitHub, publishing), a commit on main, and a shell write that names
// a path another agent owns. Housekeeping's shell is open for git and pull-request chores
// except HOUSEKEEPING_BLOCKED (deleting, force-pushing, pushing to main, rewriting history,
// merging a pull request, tags and other GitHub changes) and any shell write inside the
// repository. Anything blocked exits with code 2, and the reason is shown to the agent.
//
// Like qa-guard.mjs, this is a guard against mistakes, not a security boundary: the
// checks it allows run code with the user's permissions. Claude Code runs a project
// agent's hooks only after the workspace trust dialog has been accepted.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Read-only git commands. `--output` is refused because it makes git write a file.
const GIT_READ = /^git (status|diff|log|show|rev-parse|merge-base|ls-files|blame|describe|branch --show-current|tag --list|tag -l)( [^;&|`<>$\\]*)?$/;

// The project's checks, as documented in docs/guides/testing.md, "The automated checks".
// Add a project's own check scripts (for example `pnpm tokens:check`) to the first line.
export const CHECKS = [
  /^pnpm install --frozen-lockfile$/,
  /^pnpm (test|typecheck|lint|build|test:scripts|test:e2e:install|test:e2e:latest)$/,
  /^pnpm test:e2e( -g "[A-Za-z0-9 _.:()'-]+")?$/,
  /^pnpm --filter [@a-z0-9][a-z0-9@\/._-]* (test|typecheck|build)$/,
];

const SCANS = [/^pnpm audit( --prod)?( --json)?$/, /^pnpm outdated( -r)?( --format (table|list|json))?$/];

const ISSUES_READ = [
  /^gh issue list( --state (open|closed|all))?( --limit \d+)?( --label "[A-Za-z0-9 _.:-]+")?( --json [a-zA-Z,]+)?$/,
  /^gh issue view \d+( --comments)?( --json [a-zA-Z,]+)?$/,
];

// What a Build agent may never run, even on its own branch. Deleting needs the user's
// say; pushing and pull requests are Housekeeping's; history and tags are the user's.
export const BUILD_BLOCKED = [
  /(^|[\s;&|(])(rm|rmdir|unlink|shred)(\s|$)/,
  /\bfind\b[^;&|]*\s-delete\b/,
  /\bgit\s+(rm|push|reset\s+--hard|clean|rebase|merge|tag|cherry-pick|filter-branch|update-ref|restore|reflog\s+expire)\b/,
  /\bgit\s+branch\s+-[dDmM]\b/,
  /\bgit\s+checkout\s+(--\s|\.(\s|$))/,
  /\bgit\s+stash\s+(drop|clear)\b/,
  /\bgit\s+commit\b[^;&|]*--amend\b/,
  /--no-verify\b/,
  /(^|[\s;&|(])gh\s/,
  /\b(npm|pnpm|yarn)\s+publish\b/,
  /(^|[\s;&|(])sudo\s/,
];

// What Housekeeping may never run. It branches, commits, pushes a feature branch, opens
// pull requests and merges a worktree branch the brief names; the rest is the user's.
export const HOUSEKEEPING_BLOCKED = [
  /(^|[\s;&|(])(rm|rmdir|unlink|shred)(\s|$)/,
  /\bfind\b[^;&|]*\s-delete\b/,
  /\bgit\s+push\b[^;&|]*(\s-f\b|--force|--mirror|--delete|\s-d\b|\s\+|\s:)/,
  /\bgit\s+push\b[^;&|]*[\s:](main|master)(\s|$)/,
  /\bgit\s+(reset\s+--hard|clean|rebase|tag|cherry-pick|filter-branch|update-ref|restore|reflog\s+expire)\b/,
  /\bgit\s+branch\s+-[dDmM]\b/,
  /\bgit\s+checkout\s+(--\s|\.(\s|$))/,
  /\bgit\s+stash\s+(drop|clear)\b/,
  /\bgit\s+commit\b[^;&|]*--amend\b/,
  /--no-verify\b/,
  /\bgh\s+pr\s+(merge|close)\b/,
  /\bgh\s+(repo|release|secret|variable|api|auth|ruleset|workflow|run|label|issue)\b/,
  /\b(npm|pnpm|yarn)\s+publish\b/,
  /(^|[\s;&|(])sudo\s/,
];

// Paths the Build agents must not change through the shell either.
const OTHERS = [
  '.claude/',
  'docs/ux/',
  'docs/ui/',
  'docs/design-system/',
  'docs/requirements/',
  'docs/architecture/',
  'docs/adr/',
  'docs/qa/',
  'tests/qa/',
  'e2e/',
  'docs/releases/',
  'CHANGELOG.md',
  'docs/operate/',
  '.env',
];
// Which code each Build agent owns comes from layout.json, next to this file, so a new
// project changes one file when it picks its stack (docs/guides/agents.md, "Set the layout").
const here = dirname(fileURLToPath(import.meta.url));
export const LAYOUT = JSON.parse(readFileSync(join(here, 'layout.json'), 'utf8'));
const FRONTEND = LAYOUT.frontend;
const BACKEND = LAYOUT.backend;
const ROOT_SETUP = [
  'package.json',
  'pnpm-workspace.yaml',
  'tsconfig.base.json',
  'eslint.config.js',
  '.prettierrc.json',
  '.prettierignore',
  '.gitignore',
  '.nvmrc',
  '.env.example',
];

export const ROLES = {
  'code-reviewer': {
    write: ['docs/reviews/'],
    bash: [GIT_READ, ...CHECKS, ...SCANS],
  },
  'release-reviewer': {
    write: ['docs/reviews/'],
    bash: [GIT_READ, ...CHECKS, ...SCANS],
  },
  'test-author': {
    write: ['e2e/', 'docs/reviews/'],
    deny: ['e2e/runs/'],
    bash: [GIT_READ, ...CHECKS],
  },
  release: {
    write: ['CHANGELOG.md', 'docs/releases/', 'docs/reviews/'],
    // Version numbers: the package.json of each app and package, never anything else in them.
    writeMatch: [/^(apps|packages)\/[^/]+\/package\.json$/],
    bash: [GIT_READ, ...CHECKS, ...SCANS],
  },
  operations: {
    write: ['docs/operate/', 'docs/ideas/', 'docs/reviews/'],
    bash: [GIT_READ, ...CHECKS, ...SCANS, ...ISSUES_READ],
  },
  'frontend-build': {
    write: [...FRONTEND, 'docs/build/', 'docs/reviews/', 'pnpm-lock.yaml', 'README.md'],
    shell: 'build',
    protect: [...OTHERS, ...BACKEND],
  },
  'backend-build': {
    write: [...BACKEND, ...ROOT_SETUP, 'CLAUDE.md', 'docs/build/', 'docs/reviews/', 'pnpm-lock.yaml', 'README.md', 'docs/guides/'],
    shell: 'build',
    protect: [...OTHERS, ...FRONTEND],
  },
  requirements: {
    write: ['docs/requirements/', 'docs/reviews/'],
    bash: [GIT_READ],
  },
  ux: {
    write: ['docs/ux/', 'docs/reviews/'],
  },
  'design-systems': {
    write: ['docs/design-system/', 'docs/reviews/'],
  },
  ui: {
    write: ['docs/ui/', 'docs/reviews/'],
  },
  architect: {
    write: ['docs/architecture/', 'docs/adr/', 'docs/reviews/'],
  },
  housekeeping: {
    write: [],
    shell: 'housekeeping',
  },
};

// The paths a shell command writes to: redirect targets, tee's files, sed or perl -i's
// files, cp's and ln's destination, everything mv, touch and truncate name. A guard
// against mistakes: it reads the words, it can't see every write (a script can still
// write anywhere).
export function shellTargets(command) {
  const clean = (w) => w.replace(/^['"]|['"]$/g, '').replace(/^\.\//, '');
  const targets = [];
  for (const segment of command.split(/&&|\|\||[;|\n]/)) {
    for (const m of segment.matchAll(/(?:^|[^0-9&>])>{1,2}\s*([^\s<>;&|]+)/g)) {
      if (!m[1].startsWith('&') && m[1] !== '/dev/null') targets.push(clean(m[1]));
    }
    const words = segment.replace(/\d*>{1,2}\s*\S+/g, ' ').trim().split(/\s+/).filter(Boolean);
    while (words.length && /^[A-Z_][A-Z0-9_]*=/.test(words[0])) words.shift();
    const [cmd, ...rest] = words;
    const args = rest.filter((w) => !w.startsWith('-')).map(clean);
    if (cmd === 'tee' || cmd === 'mv' || cmd === 'touch' || cmd === 'truncate') targets.push(...args);
    else if ((cmd === 'cp' || cmd === 'ln') && args.length) targets.push(args[args.length - 1]);
    else if ((cmd === 'sed' || cmd === 'perl') && rest.some((w) => /^-[a-zA-Z]*i/.test(w))) targets.push(...args);
  }
  return targets;
}

function protectedTarget(command, protect) {
  for (const t of shellTargets(command)) {
    const hit = protect.find((p) => (p.endsWith('/') ? t.startsWith(p) || t === p.slice(0, -1) : t === p || t.startsWith(p + '/')));
    if (hit) return hit;
  }
  return null;
}

function insideRepo(target, root) {
  if (!isAbsolute(target)) return true;
  const rel = relative(root, resolve(target));
  return !rel.startsWith('..') && !isAbsolute(rel);
}

export function repoRoot(cwd) {
  if (!cwd) return null;
  const r = spawnSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

function currentBranch(root) {
  const r = spawnSync('git', ['-C', root, 'branch', '--show-current'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
}

const block = (reason) => {
  process.stderr.write(`Blocked by the role guard: ${reason}\n`);
  process.exit(2);
};

const matches = (rel, entry) => (entry.endsWith('/') ? rel.startsWith(entry) : rel === entry);

export function check(role, input, rootDir, branch) {
  const rules = ROLES[role];
  if (!rules) return `unknown role "${role}". Check the hook command in the agent's frontmatter.`;
  const tool = input.tool_name;
  const args = input.tool_input ?? {};
  const root = resolve(rootDir ?? input.cwd ?? process.cwd());

  if (tool === 'Write' || tool === 'Edit' || tool === 'MultiEdit' || tool === 'NotebookEdit') {
    const target = args.file_path ?? args.notebook_path;
    if (!target) return 'no file path given.';
    const abs = isAbsolute(target) ? resolve(target) : resolve(input.cwd ?? root, target);
    const rel = relative(root, abs).split(sep).join('/');
    if (rel.startsWith('..') || isAbsolute(rel)) return `${target} is outside the repository.`;
    if ((rules.deny ?? []).some((entry) => matches(rel, entry))) {
      return `${rel} is written by a tool, not by hand.`;
    }
    if (rules.write.some((entry) => matches(rel, entry))) return null;
    if ((rules.writeMatch ?? []).some((re) => re.test(rel))) return null;
    if (!rules.write.length) return `the ${role} agent doesn't edit files. Report what needs to change instead.`;
    return (
      `the ${role} agent can write only in ${rules.write.join(', ')}. ${rel} belongs to another agent: ` +
      'report what needs to change and who owns it instead.'
    );
  }

  if (tool === 'Bash' && rules.shell === 'build') {
    const command = String(args.command ?? '').trim();
    if (BUILD_BLOCKED.some((re) => re.test(command))) {
      return (
        `the ${role} agent doesn't delete files, push, rewrite git history, use GitHub or publish. ` +
        'Ask the Orchestrator: deleting needs the user, and pushes and pull requests are Housekeeping\'s.'
      );
    }
    if (/\bgit\s+commit\b/.test(command) && (branch ?? currentBranch(root)) === 'main') {
      return 'never commit on main. Create a branch first (git switch -c <branch>).';
    }
    const owned = protectedTarget(command, rules.protect);
    if (owned) {
      return `${owned} belongs to another agent, so the ${role} agent doesn't change it. Report what needs to change and who owns it instead.`;
    }
    return null;
  }

  if (tool === 'Bash' && rules.shell === 'housekeeping') {
    const command = String(args.command ?? '').trim();
    if (HOUSEKEEPING_BLOCKED.some((re) => re.test(command))) {
      return (
        "Housekeeping doesn't delete, force-push, push to main, rewrite history, tag, merge pull requests " +
        "or change GitHub settings. Stop and report the chore to the Orchestrator: those steps are the user's."
      );
    }
    if (/\bgit\s+commit\b/.test(command) && (branch ?? currentBranch(root)) === 'main') {
      return 'never commit on main. Create a branch first (git switch -c <branch>).';
    }
    const inRepo = shellTargets(command).find((t) => insideRepo(t, root));
    if (inRepo) return `Housekeeping doesn't write files (${inRepo}). Write a pull-request body to /tmp if you need a file.`;
    return null;
  }

  if (tool === 'Bash') {
    const command = String(args.command ?? '').trim();
    if (!rules.bash) return `the ${role} agent has no shell.`;
    const chained = /[;&|`<>]|\$\(|\n/.test(command);
    const writesFile = /(^|\s)--output(=|\s|$)/.test(command);
    if (!chained && !writesFile && rules.bash.some((re) => re.test(command))) return null;
    return (
      `the ${role} agent can run only read-only git commands and the project's checks ` +
      '(see the agent file), one command at a time. Use Read, Glob and Grep to look at files.'
    );
  }

  return null;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const role = process.argv[2];
  const input = JSON.parse(readFileSync(0, 'utf8'));
  // A subagent with `isolation: worktree` (Test Author) works in its own checkout, so the
  // repository root comes from the agent's working folder, not from CLAUDE_PROJECT_DIR.
  const reason = check(role, input, repoRoot(input.cwd) ?? process.env.CLAUDE_PROJECT_DIR);
  if (reason) block(reason);
  process.exit(0);
}
