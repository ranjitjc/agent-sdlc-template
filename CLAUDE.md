# CLAUDE.md

This project is built by a team of Claude Code agents in `.claude/agents/`. `README.md` has the full detail; this file is what every session and agent needs first.

> **New project from this template?** Fill in the two placeholders below (what the product is, and the app commands), set the Build agents' folders in `.claude/hooks/layout.json`, and record the stack as ADR 0001. The Orchestrator asks about the stack first if you haven't.

**What this is:** _one or two sentences on the product and who uses it._

## Commands (repo root, Node 22 from `.nvmrc`, pnpm from `packageManager`)

| Command | What it does |
| --- | --- |
| `pnpm install --frozen-lockfile` | Install everything |
| `pnpm typecheck` / `pnpm lint` / `pnpm test` | TypeScript, ESLint and Prettier, unit tests (every workspace package, then the root scripts) |
| `pnpm build` | Build every package and app |
| `pnpm agents:dashboard` | Agent dashboard at http://localhost:4317: each agent's status, live log and a timeline (`docs/guides/agent-dashboard.md`) |
| `pnpm test:e2e:install`, then `pnpm test:e2e` | End-to-end suite in `e2e/` against the real app |
| _`pnpm dev`_ | _Add once the apps exist: what it starts and where_ |

CI (`.github/workflows/ci.yml`) runs all of these on every pull request.

## Layout

- `apps/` the product apps and services, `packages/` shared code (by default `packages/shared` for shared types and rules, `packages/design-system` for tokens and components in code). Which agent owns which folder is set in `.claude/hooks/layout.json`.
- `docs/`: `briefs/`, `requirements/`, `ux/`, `design-system/`, `ui/`, `architecture/` and `adr/`, `build/`, `qa/`, `reviews/`, `releases/`, `operate/`, `ideas/`
- `e2e/` acceptance tests, `tests/qa/` QA's own checks, `scripts/` dev tooling (the agent dashboard and the guard tests)

## Rules

- **The user signs off at checkpoints.** The plan (with its tier: Small, Standard or Risky), the requirements, the ADRs and milestones before code, and each milestone. Showing the user is not their yes. See `docs/guides/checkpoints.md`.
- **Build one milestone at a time, tests first.** Each milestone leaves the repo building and tested.
- **Only the user starts a release,** by typing `/release`.
- **Never commit or push to `main`.** Work on a branch; every change reaches `main` through a pull request that the user merges.
- **One owner per folder.** Each agent writes only where its file says (`docs/guides/agents.md`, "The agents" and "Where the work goes"). Report a problem in someone else's work and name its owner; don't fix it yourself. `docs/design-system/` has one writer: the Design Systems agent.
- **Build is two agents.** `frontend-build` and `backend-build` each own the folders listed for them in `.claude/hooks/layout.json` (by default the web app and the design-system package for frontend; the API, the shared package, `scripts/` and CI for backend). Where a doc says "Build", it means whichever of the two owns that code.
- **The author never approves their own work.** Code is reviewed by the Code Reviewer, then QA; ADRs by the Code Reviewer; requirements by QA; releases by the Release Reviewer.
- **A feature's contract is the source of truth** for its statuses, rules and wording (`docs/ux/<feature>/contract.md`, where there is one). Code uses the shared package, never a local copy.
- **Technical decisions get an ADR** in `docs/adr/` before code depends on them.
- **Values come from tokens.** `docs/design-system/tokens.css` is the only place raw design values live.
- **Copy is word for word** from the UX copy decks.
- **No secrets in the repo.** `.env` is gitignored; `.env.example` holds placeholders only.
- **Never skip, loosen or delete a test** to get a green run.
- **Ask before deleting anything.**

## Reading the big docs

The UX flows, the contracts, the build notes, `docs/design-system/components.md`, `patterns.md` and the design-system README are an index plus one file per section. Read the index's Contents list, then only the sections you need, and edit the section file, not the index. Never open QA's or e2e's `results.json` files; read the run's `summary.md`.
