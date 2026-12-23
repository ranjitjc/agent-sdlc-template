# The agent team

> Part of the [README](../../README.md). How to run the agents, what each one owns, where its work goes, and how to add one.

## Contents

- [How to use them](#how-to-use-them)
- [Set the layout](#set-the-layout)
- [The agents](#the-agents)
- [Where the work goes](#where-the-work-goes)
- [Adding a new agent](#adding-a-new-agent)

For diagrams of how the agents work together, and who decides what, see [How the agents work together](how-the-agents-work.md). For where you sign off, milestones and what the hooks enforce, see [Checkpoints, milestones and guards](checkpoints.md).

To watch the agents while they work (each one's status, its live log and a timeline of the run), see the [Agent dashboard](agent-dashboard.md).

## How to use them

1. Install [Claude Code](https://code.claude.com/docs) and clone this repo.
2. From the repo root, start Claude Code with the Orchestrator as the main session:

   ```sh
   cd <your-repo>
   claude --agent orchestrator
   ```

3. Describe what you want. The Orchestrator will ask its questions first, show you a short plan with its tier, and wait for your yes before it runs the specialists. It stops again at the checkpoints in [Checkpoints, milestones and guards](checkpoints.md).

**Why run it as the main session?** Ordinary subagents can't start other agents, and they can't ask you questions directly. The orchestrator needs to do both, so it has to be the session you talk to, not a subagent called from another session.

**Guard hooks need a trusted folder.** Every agent except the Orchestrator (which has no write tools) has a guard hook in its frontmatter: QA's is `.claude/hooks/qa-guard.mjs`, and the rest use `.claude/hooks/role-guard.mjs`, each limited to its own folders. The Build agents' shell is also kept from deleting, pushing, rewriting git history and using GitHub, Housekeeping's from deleting, force-pushing, pushing to `main`, tagging and merging pull requests, and the Build agents have a Stop hook that won't let them finish while typecheck, lint or tests fail. Claude Code only runs a project agent's hooks after you accept the workspace trust dialog for this repo; without that, the agents still run but nothing enforces these limits. The full list is in [What the hooks enforce](checkpoints.md#what-the-hooks-enforce).

You can also call a specialist on its own from a normal `claude` session in this repo, for example "use the ux agent to map the onboarding flow", then "use the design-systems agent to spec the onboarding components", then "use the ui agent to design the onboarding screens", then "use the frontend-build agent to implement the onboarding screens", then "use the qa agent to review the onboarding work".

## Set the layout

The guard hooks need to know which folders each Build agent owns. That list is in [`.claude/hooks/layout.json`](../../.claude/hooks/layout.json), and `role-guard.mjs` reads it every time a Build agent writes:

```json
{
  "frontend": ["packages/design-system/", "apps/web/"],
  "backend": ["apps/api/", "packages/shared/", "scripts/", ".github/workflows/"]
}
```

The defaults suit a web app with an API and a shared package. Once you and the Orchestrator have agreed the stack (and the Architect has written it up as ADR 0001), change the folders to match, before the first build. For example, a mobile app and a worker might be `"frontend": ["packages/design-system/", "apps/mobile/"]` and `"backend": ["apps/api/", "apps/worker/", "packages/shared/", "scripts/", ".github/workflows/"]`.

- End each folder with `/`. A path is owned if it starts with one of these.
- Keep `scripts/` and `.github/workflows/` with Backend Build unless you want another owner for the tooling and CI.
- The Build agents can't edit this file (it's under `.claude/`); you do. `pnpm test:scripts` checks that the guard reads it.

## The agents

| Agent | File | Role |
| --- | --- | --- |
| Orchestrator | [`orchestrator.md`](../../.claude/agents/orchestrator.md) | Coordinator. Clarifies the request in one batch of questions, plans the order of work, briefs and delegates to specialists, answers or escalates their questions, sends issues back to the agent responsible, and closes with a short summary. It coordinates only and never does design or implementation itself. |
| UX | [`ux.md`](../../.claude/agents/ux.md) | UX specialist. Covers who the users are and what they want, user journeys and flows, screen states (empty, loading, error, success, partial, permission denied), and interface copy. Produces user and flow specs, state inventories, and copy decks. Returns open questions instead of guessing. |
| UI | [`ui.md`](../../.claude/agents/ui.md) | Visual design specialist. Turns the UX docs (flows, state inventory, copy deck) into visual designs for every state. Follows the design system in `docs/design-system/` and the Design Systems agent's component spec for the feature. It doesn't edit the system: anything new it needs is marked **Proposed addition** for the Design Systems agent to decide on. Delivers each screen as a self-contained HTML file in `docs/ui/<feature>/` that you can open in a browser to preview. Returns open questions instead of guessing. |
| Design Systems | [`design-systems.md`](../../.claude/agents/design-systems.md) | Design-system expert and owner of `docs/design-system/`: tokens, components, patterns and usage rules. Sets up the system when there isn't one, tells UI which existing components and tokens to use for each screen and state of a feature (and how), reviews HTML designs for correct use of the system, and accepts or rejects proposed additions. Always checks what already exists before proposing anything new, following a reuse ladder (existing part, then a variant, then a combination, and only then something new). Returns open questions instead of guessing. |
| Frontend Build | [`frontend-build.md`](../../.claude/agents/frontend-build.md) | Client-side implementation. Reads the design system and the UI designs and turns them into working, tested code: first the design system's tokens and components as a code library in `packages/design-system/` (tokens kept under the same role names as `tokens.css`), then the user-facing apps built from that library, with every state from the UX state inventory and the copy deck word for word. It doesn't redesign anything: gaps go back through the Orchestrator to Design Systems, UI or UX. It uses the shared package and the API as Backend Build provides them, and asks for a change instead of making one. Reports real build and test results. Returns open questions instead of guessing. |
| Backend Build | [`backend-build.md`](../../.claude/agents/backend-build.md) | Server-side implementation. Builds and changes the server side (by default `apps/api/`: endpoints, storage and its migrations, auth) and the shared package (by default `packages/shared/`: types, rules, wording and the API contract), plus the root workspace setup, `scripts/` and CI. Follows the ADRs and the feature's contract, keeps the security rules, and goes first when the API changes, then reports exactly what changed for the clients. Returns open questions instead of guessing. |
| QA | [`qa.md`](../../.claude/agents/qa.md) | Reviewer. Checks the other agents' work, including Build's code, against the project brief, the "Done means" criteria, the UX docs, the design system, and accessibility (WCAG 2.2 AA checks on the HTML designs and the code). Writes and keeps Playwright checks for each feature in `tests/qa/<feature>/` (axe-core accessibility scan, target size, visible focus, reflow at 320 px, every state and the copy deck text), runs them against the designs or the running app, and saves every run and review in `docs/qa/<feature>/` so they can be rerun and looked up later. Gives one verdict (pass, pass with fixes, or fail) and, for each issue, says what's wrong, where it is (file and location), and which agent owns the fix, so the Orchestrator can route it. A guard hook lets it write only in `tests/qa/` and `docs/qa/` and run only its checks, so it can't change the work it reviews. |
| Housekeeping | [`housekeeping.md`](../../.claude/agents/housekeeping.md) | Git and GitHub chores on Haiku: a branch, a commit, a push, or a pull request with the title and description its brief gives. It doesn't read specs, design, write code or review anything. |
| Requirements | [`requirements.md`](../../.claude/agents/requirements.md) | Define phase. Turns the brief into numbered functional requirements (`FR-…`), non-functional requirements (`NFR-…`, including speed, offline, security, privacy, accessibility and reliability) and user stories (`US-…`) with acceptance criteria, plus a traceability table, in `docs/requirements/<feature>/`. QA checks them before design starts. |
| Architect | [`architect.md`](../../.claude/agents/architect.md) | Design phase, technical side. Keeps `docs/architecture/overview.md` and writes one ADR per technical decision in `docs/adr/`, naming the requirements each one answers and its security and privacy effects. The Code Reviewer reviews each ADR before Build relies on it. |
| Code Reviewer | [`code-reviewer.md`](../../.claude/agents/code-reviewer.md) | Reviews Build's and Test Author's code before QA: correctness, fit with the ADRs, tests and security. Reruns every check itself and gives APPROVED or CHANGES NEEDED with an owner for each issue. Also reviews ADRs. A guard hook lets it write only in `docs/reviews/`. |
| Test Author | [`test-author.md`](../../.claude/agents/test-author.md) | Writes the end-to-end acceptance tests in `e2e/` from the requirements, user stories and the feature's contract, separately from Build, so the code isn't only checked by tests its author wrote. Never weakens a test to make it pass. |
| Release | [`release.md`](../../.claude/agents/release.md) | Prepares a release: the root `CHANGELOG.md`, release notes in `docs/releases/<version>.md`, version numbers, and a deploy and rollback checklist. It never commits, tags, pushes, merges or deploys; you do. |
| Release Reviewer | [`release-reviewer.md`](../../.claude/agents/release-reviewer.md) | Release gate: eight checks (changelog against the commits, reviews passed, checks rerun, versions, no secrets and no known advisories, migrations and backup, ship and rollback steps, true notes) and a GO or NO-GO. |
| Operations | [`operations.md`](../../.claude/agents/operations.md) | Operate phase. Runs the dependency and advisory scans, reads GitHub issues, keeps the runbook in `docs/operate/`, writes incident reports, and turns what it finds into ideas for the next round. It never changes GitHub. |

The Orchestrator delegates by role, not by name. It picks whichever available agent's description best fits each task, and tells you when a role is missing instead of inventing one.

## Where the work goes

| Folder | Written by | What's in it |
| --- | --- | --- |
| `docs/ux/<feature>/` | UX | Users and goals, flow, state inventory, copy deck, open questions. `flow.md` is an index; each section is its own file in `flow/`. |
| `docs/design-system/` | Design Systems | The version and foundations (`README.md`, one file per foundation in `foundations/`), the changelog (`CHANGELOG.md`), every value as a CSS variable (`tokens.css`), the component catalogue with variants, states and usage rules (`components.md`, one file per component in `components/`), and recurring patterns such as forms and empty, loading and error states (`patterns.md`, one file per pattern in `patterns/`). Only the Design Systems agent writes here. |
| `docs/design-system/features/<feature>.md` | Design Systems | The component spec for one feature: which components, variants and tokens each screen and state should use, how to use them, and any proposed additions. UI designs from it. |
| `docs/ui/<feature>/` | UI | One HTML preview per screen, showing every state, plus an `index.html` that links them all. Open it in any browser; no build or server needed. |
| The `frontend` folders in `.claude/hooks/layout.json` (default `packages/design-system/`, `apps/web/`) | Frontend Build | The design system in code (tokens generated or copied from `docs/design-system/tokens.css`, and the components), and one folder per product app, built from it, with tests. Created only once the tech stack is confirmed. |
| The `backend` folders in `.claude/hooks/layout.json` (default `apps/api/`, `packages/shared/`, `scripts/`, `.github/workflows/`), root workspace setup, `.env.example` | Backend Build | The server, the shared types, rules, wording and API contract, and the setup every package runs on, with tests. |
| `docs/build/<feature>.md` | Frontend Build and Backend Build, each for its own sections | Implementation notes for a feature (an index; one file per section in `docs/build/<feature>/`): what was built and where, how to install, run, test and build it, how each screen and state maps to the code, the design-system version used, and open gaps and placeholders. |
| `tests/qa/<feature>/` | QA | Playwright checks, one spec per screen, built from the UX state inventory, copy deck and design system. The shared checks and runner around them are in `tests/qa/` (see [`tests/qa/README.md`](../../tests/qa/README.md)). |
| `docs/qa/<feature>/runs/` | QA (the runner) | One folder per run of the checks: `summary.md`, `results.json` and screenshots of failures, plus `index.md` listing every run. |
| `docs/qa/<feature>/reviews/` | QA | Each review: verdict, the run it relied on, and the issues table with owners. QA replies to the Orchestrator with a five-line summary and the report's path; the Orchestrator routes each issue to the owning agent. |
| `docs/requirements/<feature>/` | Requirements | `README.md`, `functional.md`, `non-functional.md`, `user-stories.md` and `traceability.md` (requirement to design, code and test). See [`docs/requirements/README.md`](../requirements/README.md). |
| `docs/architecture/overview.md`, `docs/adr/` | Architect | The system overview and one decision record per technical choice. On a new project, ADR 0001 records the stack. |
| `docs/architecture/<feature>/milestones.md` | Architect | The build split into milestones, in dependency order, each with its owner and "done means" ([Milestones](checkpoints.md#milestones)). |
| `docs/build/<feature>/milestones.md` | Frontend Build and Backend Build | One row per finished milestone, with the checks run and their result. |
| `e2e/` (not `e2e/runs/`) | Test Author | The end-to-end acceptance suite. `e2e/runs/` is written by the runner. |
| `docs/reviews/<phase>/` | Reviewers and other agents | One report per agent run, `NN-<role>-<task>.md`. |
| `CHANGELOG.md`, `docs/releases/` | Release | The changelog and one release-notes file per version. |
| `docs/operate/` | Operations | `runbook.md`, scan reports in `reports/` and incident reports in `incidents/`. |
| `.github/workflows/` | Backend Build | CI on every pull request, and a weekly dependency scan. |

**Why the big docs are split:** each agent run starts fresh and reads what it needs, so one file per section lets a run read only the part it works on. The index at the old path lists every section file.

### Who owns the design system

The Design Systems agent is the only one that writes to `docs/design-system/`, so the system has one owner and grows on purpose. UI reads it and follows it; when UI needs something the system doesn't have, it marks it **Proposed addition** in the design and the Design Systems agent accepts or rejects it. QA names Design Systems as the owner of any issue in the system itself, UI as the owner of a screen that uses the system wrongly, and Frontend Build or Backend Build as the owner of any issue in the code, by which part of the code it is in.

The Frontend Build agent implements the system in code under the same token and component names, so `docs/design-system/` stays the source and the code follows it. Frontend Build never edits the system or the designs: when it finds a gap, it returns a question naming the owner, and the Orchestrator routes it.

## Adding a new agent

1. Create a Markdown file in `.claude/agents/`, named after the role (for example `data.md`).
2. Start it with frontmatter:

   ```markdown
   ---
   name: data
   description: Data specialist. Use for ... It does not ...
   tools: Read, Glob, Grep, Write, Edit
   model: inherit
   ---
   ```

   - `name` is the agent's id, matching the file name.
   - `description` is what the Orchestrator reads to decide when to delegate to this agent. Say clearly what it handles, what it produces, and what it does not do.
   - `tools` lists only the tools the role needs.
3. Below the frontmatter, write the agent's instructions: its job, the deliverables it produces and where it saves them, and its hard rules.
4. Follow the team pattern: when something blocks it or is ambiguous, the agent stops and returns numbered questions with a recommended default for each, instead of guessing. The Orchestrator answers them or brings them to you.
5. Add the agent to the table in [The agents](#the-agents) above, and a one-line row to the README's agent table.
6. Open a pull request (see [Contributing](../../README.md#contributing)).

No change to the Orchestrator is needed. It picks up new agents from their descriptions.
