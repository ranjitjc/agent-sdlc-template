# agent-sdlc-template

A starting point for building software with a team of [Claude Code](https://code.claude.com/docs) agents. An **Orchestrator** agent takes your request, asks its questions up front, and hands each piece to the right specialist across seven phases, from requirements to operations. The author of a piece of work never approves it, and guard hooks keep each agent to its own folders.

There is no app here yet: the agents build it with you. What you get is the team, its guards, CI, a local dashboard to watch the agents work, and the folders and docs they write into.

## Quick start

Needs Node.js 22 (`nvm use`) and pnpm 12 (`corepack enable`).

1. Create a repo from this template (**Use this template** on GitHub) and clone it.
2. Rename the project in `package.json` and fill in the placeholders at the top of [`CLAUDE.md`](CLAUDE.md).
3. Install and check that everything passes:

   ```sh
   pnpm install
   pnpm typecheck && pnpm lint && pnpm test
   ```

4. Start the team and describe what you want to build:

   ```sh
   claude --agent orchestrator
   ```

   Devin CLI can use the equivalent project subagents in [`.devin/agents/`](.devin/agents/). Start it with `devin` and ask for the `orchestrator` profile. The Devin profiles preserve the same role boundaries and point to the canonical role instructions in [`.claude/agents/`](.claude/agents/).

   On a new project the Orchestrator settles the stack with you first. Then set which folders each Build agent owns in [`.claude/hooks/layout.json`](.claude/hooks/layout.json) (see [Set the layout](docs/guides/agents.md#set-the-layout)).

5. In another terminal, watch the agents: `pnpm agents:dashboard`, then open http://localhost:4317.

## The agents

All in [`.claude/agents/`](.claude/agents/). Each one's full role, and the folder it writes to, is in [The agent team](docs/guides/agents.md).

| Agent | Phase | What it does |
| --- | --- | --- |
| [Orchestrator](.claude/agents/orchestrator.md) | All | Clarifies, plans, briefs the others and routes issues; never does the work itself |
| [Requirements](.claude/agents/requirements.md) | Define | Functional and non-functional requirements and user stories |
| [UX](.claude/agents/ux.md) | Design | Users, flows, screen states and copy |
| [Design Systems](.claude/agents/design-systems.md) | Design | Owns `docs/design-system/`: tokens, components, patterns |
| [UI](.claude/agents/ui.md) | Design | HTML designs for every screen and state |
| [Architect](.claude/agents/architect.md) | Design | Architecture overview and decision records (ADRs) |
| [Backend Build](.claude/agents/backend-build.md) | Develop | The API, the shared package, the workspace and CI |
| [Frontend Build](.claude/agents/frontend-build.md) | Develop | The design system in code and the user-facing apps |
| [Test Author](.claude/agents/test-author.md) | Develop | End-to-end acceptance tests in `e2e/` |
| [Code Reviewer](.claude/agents/code-reviewer.md) | Develop | Reviews code and ADRs; reruns every check |
| [QA](.claude/agents/qa.md) | Verify | Checks the work against the brief, designs and WCAG 2.2 AA |
| [Release](.claude/agents/release.md) | Release | Changelog, release notes, versions and a rollback plan |
| [Release Reviewer](.claude/agents/release-reviewer.md) | Release | Eight-check release gate: GO or NO-GO |
| [Operations](.claude/agents/operations.md) | Operate | Dependency scans, issues, runbook and incident reports |
| [Housekeeping](.claude/agents/housekeeping.md) | Any | Branch, commit, push and pull-request chores on Haiku, and saving the Orchestrator's briefs and tracker |

## The life cycle

| Phase | Agents | Checkpoint before moving on |
| --- | --- | --- |
| Prepare | Orchestrator, using `CLAUDE.md` | You approve the plan and its tier (Small, Standard or Risky), and on a new project the stack |
| Define | Requirements | QA passes the requirements; you approve the acceptance criteria |
| Design | UX, Design Systems, UI; Architect for technical decisions and the milestones | QA passes the designs; Code Reviewer approves the ADRs; you approve the ADRs and milestones before code |
| Develop | One milestone at a time, tests first: Backend Build first when the API or shared package changes, then Frontend Build and Test Author side by side | The checks pass; you look at each milestone; Code Reviewer approves |
| Verify | QA (reruns the suite, accessibility, the running app) | QA passes |
| Release | Release, only when you type `/release` | Release Reviewer says GO; you tag and merge |
| Operate | Operations, on a schedule | Findings go back to the Orchestrator as new work |

For a new feature the design work usually runs: UX (flows, states, copy), then Design Systems (component spec), then UI (HTML designs), then Design Systems (review and decisions on proposed additions), then QA. The Orchestrator plans the order from the agents' descriptions.

## Docs

| Read this | For |
| --- | --- |
| [The agent team](docs/guides/agents.md) | How to run the agents, setting the layout, each role in full, where each one's work goes, adding an agent |
| [How the agents work together](docs/guides/how-the-agents-work.md) | Diagrams of one step, the whole life cycle and how decisions are made, and who decides what |
| [Checkpoints, milestones and guards](docs/guides/checkpoints.md) | The three tiers, where you sign off, milestones, what the hooks enforce and what happens when one blocks |
| [Agent dashboard](docs/guides/agent-dashboard.md) | A local page with each agent's status, progress, live log and a timeline of the whole run |
| [Testing and QA](docs/guides/testing.md) | The automated checks, CI, the end-to-end suite, running QA, checks only a person can do |
| [`CLAUDE.md`](CLAUDE.md) | The short rules every agent session reads first |
| [Requirements](docs/requirements/README.md) | How each feature's requirements are laid out |
| [Decision records](docs/adr/README.md) | How decisions are recorded, and the ADR template |
| [Runbook](docs/operate/runbook.md) | What to do when something goes wrong (fill in as the product grows) |

## Contributing

Every change goes through a pull request. Never commit or push directly to `main`: create a branch, push it, and open a PR for review.

## License

Licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
