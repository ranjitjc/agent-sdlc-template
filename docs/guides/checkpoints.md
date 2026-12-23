# Checkpoints, milestones and guards

> Part of [The agent team](agents.md). Where you sign off, how big each step is, and what the hooks enforce. Based on Thoughtworks' review gates for AI-assisted development, GitLab's human checkpoints and Anthropic's Claude Code best practices.

## Contents

- [Three tiers](#three-tiers)
- [Your checkpoints](#your-checkpoints)
- [Milestones](#milestones)
- [What the hooks enforce](#what-the-hooks-enforce)
- [When a guard or a review fails](#when-a-guard-or-a-review-fails)
- [Agents that run side by side](#agents-that-run-side-by-side)
- [Run limits](#run-limits)
- [Releases](#releases)
- [Your GitHub settings](#your-github-settings)

## Three tiers

The Orchestrator puts every request in a tier, says which in the plan, and takes the heavier one when in doubt. The heavier the tier, the more you sign off.

| Tier | What counts | Phases | Your checkpoints |
| --- | --- | --- | --- |
| **Small** | Easy to undo and inside one owner's code or docs: copy, a style fix, a one-file bug fix with its test | Build, Code Reviewer | The plan, then the one milestone |
| **Standard** | A new feature, or a change to how one works | The whole life cycle | The plan, the requirements, before code, each milestone |
| **Risky** | The API contract or the shared package, a data migration, sign-in or other security, deleting or rewriting stored data, CI, a major dependency upgrade | The whole life cycle | As Standard, plus the Code Reviewer reviews each milestone before you do |

## Your checkpoints

At each checkpoint the Orchestrator stops, shows you what you're signing off (with the files to open) and briefs no one until you say yes. Showing you is not the same as your yes. The biggest checkpoints come before any code, because a review of the result rarely reverses a bad plan.

```mermaid
flowchart TD
    ask(["You ask for a change"]) --> tier["Orchestrator picks the tier and plans"]
    tier --> c1{{"1. You approve the plan"}}
    c1 -- "Small" --> build
    c1 -- "Standard or Risky" --> define["Requirements, checked by QA"]
    define --> c2{{"2. You approve the acceptance criteria and edge cases"}}
    c2 --> design["UX, Design Systems, UI; Architect writes the ADRs and the milestones"]
    design --> c3{{"3. You approve the ADRs and milestones, before code"}}
    c3 --> build["Build one milestone: tests first, checks pass"]
    build --> risky{"Risky?"}
    risky -- "Yes" --> cr["Code Reviewer reviews the milestone"] --> c4
    risky -- "No" --> c4{{"4. You look at the milestone"}}
    c4 -- "More milestones" --> build
    c4 -- "Last one" --> verify["Code Reviewer, then QA"]
    verify --> ready(["Ready: you type /release when you want to ship"])

    classDef you fill:#EFEFEF,stroke:#5E5E5E,color:#444444
    class c1,c2,c3,c4,ready you
```

| Checkpoint | Tier | What you sign off |
| --- | --- | --- |
| 1. The plan | All | The tier, the phases run and skipped, the agents |
| 2. The requirements | Standard, Risky | The acceptance criteria and edge cases every check is held to |
| 3. Before code | Standard, Risky | The ADRs and the milestones |
| 4. Each milestone | All | The diff summary, the checks' output and, for Risky, the Code Reviewer's verdict |

At checkpoint 4 you can say "go through the rest" to let the remaining milestones of that feature run without stopping.

## Milestones

For a Standard or Risky change, the Architect writes `docs/architecture/<feature>/milestones.md`: the build split into milestones in dependency order, each small enough to review in one sitting, each leaving the repo building and tested, each with its owner, requirement IDs and "done means". A feature is never one milestone.

Within a milestone, the Build agents work test first: a failing unit test for each new behaviour, then just enough code to pass it. When a milestone is done they log it in `docs/build/<feature>/milestones.md` with the checks they ran, and update `CLAUDE.md` if a command, folder or rule in it changed (Backend Build owns `CLAUDE.md`; Frontend Build reports its changes for Backend Build to make).

## What the hooks enforce

`CLAUDE.md` and the agent files are guidelines the model follows nearly every time. The rules that can't have exceptions are hooks and deny rules, which Claude Code runs whatever the model decides. Claude Code runs a project's hooks only after you accept the workspace trust dialog for the folder.

| Rule | Where |
| --- | --- |
| Each agent writes only in its own folders | `.claude/hooks/role-guard.mjs` (every agent but the Orchestrator, which has no write tools, and QA, which has `qa-guard.mjs`) |
| The Build agents don't delete, push, rewrite history or use GitHub | `role-guard.mjs` |
| Housekeeping doesn't delete, force-push, push to `main`, rewrite history, tag, merge a pull request or write files, its only `git merge` is `--no-ff` of a `worktree-<name>` branch (or `--abort`; `git worktree list` shows the name), and its only `git pull` is `--ff-only`; on `main` it runs no `git merge` and no push without a named branch; it runs no shell or interpreter (`sh`, `bash`, `eval`, `node`, `python` ...); heredoc text such as a pull-request body is not read as commands | `role-guard.mjs` |
| The Build agents can't finish while typecheck, lint or tests fail (blocked once per turn: when Claude Code is already continuing after a block, the hook lets the agent report. Claude Code is also reported to cap consecutive Stop-hook continuations at 8 (`CLAUDE_CODE_STOP_HOOK_BLOCK_CAP`; read, not tested here, and the hook does not rely on it); an untracked file counts as code only if it is source under `apps/`, `packages/`, `scripts/`, `e2e/` or `tests/`) | `.claude/hooks/checks-before-done.mjs`, a Stop hook in both Build agents |
| No agent reads or edits `.env` or these variants: `.env.local`, `.env.test`, `.env.staging`, `.env.production`, `.env.development`, `.env.ci`, `.env.*.local`. `.env.example` is deliberately not listed, so it stays readable and Backend Build can edit it. Trade-off: the permission syntax has no exceptions (deny always wins), so a name not on the list, such as `.env.foo`, is not blocked; add it to the list when you start using it | Deny rules in `.claude/settings.json` |
| Only you start a release | `.claude/hooks/release-gate.mjs` |
| No agent opens QA's or e2e's `results.json` | Deny rule in `.claude/settings.json` |

They guard against mistakes, not against a determined script: a check an agent is allowed to run executes code with your permissions. Keep the enforced set small; a preference belongs in an agent file, not a hook.

## When a guard or a review fails

Decided ahead of time, so nobody improvises:

1. **Who is told:** the Orchestrator tells you at once, with the agent, the step and the hook's reason (or the finding that failed review twice).
2. **How the agent is paused:** that agent's work stops. The Orchestrator doesn't rerun it, and never hands the blocked step to another agent or finds another route.
3. **How the rule is tightened:** if the block shows a gap (a rule that's wrong, too loose or too tight), the fix to the hook, the deny rule or the agent file goes on a branch, is reviewed like code, and is merged by you before the work resumes. If the rule was right, the brief changes instead.

## Agents that run side by side

Test Author runs in its own git worktree (`isolation: worktree`), so it never edits the same checkout as Frontend Build. A worktree starts without `node_modules`, so it runs `pnpm install --frozen-lockfile` first; `.worktreeinclude` copies `.env` in if you have one. When it finishes, Housekeeping merges its worktree branch into the feature branch with `git merge --no-ff`, and stops on a conflict.

## Run limits

Each agent file sets `maxTurns`: 20 for Housekeeping, 60 to 120 for the reviewers, spec writers and Test Author, 150 for the Build agents and 300 for the Orchestrator. An agent that reaches its limit hands back partial work, which the Orchestrator can resume.

For a scheduled Operations run with nobody watching, add a turn and spend cap on the command line and pre-approve only the tools it needs; its guard still keeps its writes to its own folders:

```sh
claude -p "Run the weekly Operate checks" --agent operations \
  --max-turns 60 --max-budget-usd 5 --permission-mode dontAsk \
  --allowedTools "Read,Glob,Grep,Write,Edit,Bash(git log *),Bash(pnpm audit *),Bash(pnpm outdated *),Bash(gh issue *)"
```

Watch its first few runs before you leave it alone.

## Releases

A release starts only when you type `/release` (optionally with a version, such as `/release 0.1.0`). The skill in `.claude/skills/release/` runs the Release agent and then the Release Reviewer, and gives you the GO or NO-GO with the commands to commit, tag and open the pull request. The model can't start the skill, and a hook blocks the Release agent unless you typed `/release` in the last six hours.

## Your GitHub settings

Some rules live in GitHub, not in the repo, and a repo made from this template doesn't copy them, so set them once in each new repo. Only you can change them. On a private repo, rulesets need a paid GitHub plan; on the free plan they work on public repos.

1. On GitHub, open **Settings**, then **Rules**, then **Rulesets**, and add a ruleset for the default branch.
2. Turn on **Require a pull request before merging**, **Block force pushes** and **Restrict deletions**.
3. Turn on **Require status checks to pass** and add the CI workflow's `checks` job.
4. Leave no bypass for admins if you can, since a session working with your access can use it too.
