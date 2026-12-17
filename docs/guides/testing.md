# Testing and QA

> Part of the [README](../../README.md). The automated checks, CI, the end-to-end suite, how to run QA, and the checks only a person can do.

## Contents

- [The automated checks](#the-automated-checks)
- [The end-to-end tests](#the-end-to-end-tests)
- [Running QA](#running-qa)

## The automated checks

From the repo root, after `nvm use` and `pnpm install`:

| Command | What it covers |
| --- | --- |
| `pnpm typecheck` | TypeScript in the root scripts and in every package and app |
| `pnpm lint` | ESLint, then Prettier (`--check`) |
| `pnpm test` | Unit tests in every package, one package at a time, then the root scripts (`pnpm test:scripts`: the guard hooks and the agent dashboard) |
| `pnpm build` | Builds every package and app |

Add your project's own checks (for example a check that generated design tokens still match `docs/design-system/tokens.css`) as root scripts, to CI, and to the list of commands in `.claude/hooks/role-guard.mjs` and `qa-guard.mjs` so the agents may run them.

**In CI.** `.github/workflows/ci.yml` runs install, typecheck, lint, test and build on every pull request, and the end-to-end suite once `e2e/tests/` has specs; it keeps each e2e run's records for 14 days. `.github/workflows/dependency-scan.yml` runs `pnpm audit` every Monday and fails on a high or critical advisory.

To run one package, filter by its `name` in `package.json`: `pnpm --filter <name> test` (also `typecheck` and `build`).

## The end-to-end tests

A Playwright suite in `e2e/tests/`, written by the Test Author from the requirements and user stories, drives the real app. It's empty until the first feature; [`e2e/README.md`](../../e2e/README.md) says how to point it at your app.

```sh
nvm use                       # Node 22
pnpm install
pnpm test:e2e:install         # once: downloads Chromium
pnpm test:e2e                 # whole suite
pnpm test:e2e -g "US-01"      # only tests whose name matches; the run is marked "partial"
pnpm test:e2e:latest          # print the summary of the newest recorded run
```

**Where results go.** Every `pnpm test:e2e` creates a new folder, `e2e/runs/<date>_<time>_<sha>/` (a `-2`, `-3` suffix if the name is taken), and adds a row at the top of the index, `e2e/runs/README.md`. Runs are never overwritten or deleted. Each folder holds `summary.md`, `results.json`, `results.xml` and an HTML report (`report/index.html`), and these are committed. Traces, videos and screenshots of failed tests stay local and are ignored by git; open a failed run's report with `pnpm exec playwright show-report e2e/runs/<folder>/report`. The command exits non-zero if any test fails, and still records the run. To keep a run, `git add` the new folder and the index, and commit. A run on a clean tree after the code is committed is the most useful, because the commit in its name is then the code that ran.

**What it covers.** Keep a coverage table in each feature's build notes (`docs/build/<feature>.md`): which requirement or story each test checks, and which are left to unit tests or a person.

## Running QA

The QA agent ([`qa.md`](../../.claude/agents/qa.md)) reviews the work against the brief, the requirements, the feature's contract, the design system and WCAG 2.2 AA, and gives a verdict. It can write only in `tests/qa/` and `docs/qa/` (see the guard-hook note in [The agent team](agents.md#how-to-use-them)), so it can't change the work it reviews.

**Start a review.** Either call it from a normal `claude` session in this repo, or ask the Chief of Staff, which routes each issue to its owner:

```sh
claude                              # then: "use the qa agent to review the sign-up code"
claude --agent chief-of-staff       # then: "run QA on sign-up"
```

**What to give it:** the brief (`docs/briefs/<feature>.md`), the requirements (`docs/requirements/<feature>/`), the contract (`docs/ux/<feature>/contract.md`, where there is one), the build notes (`docs/build/<feature>.md`) and the e2e history (`e2e/runs/README.md`), so it knows which rows are already checked. To check the running app, tell it the address (`QA_BASE_URL`).

**What it returns.** One verdict (pass, pass with fixes, or fail) and an issues table: what is wrong, where (file and location), and which agent owns the fix. The review is saved in `docs/qa/<feature>/reviews/`. The Chief of Staff sends each issue back to its owner.

**Checks only a person can do.** QA can't do these, so list them in each feature's QA review and tick them yourself before a release:

- [ ] The real app on the devices and screen sizes your users have
- [ ] Keyboard use: focus is never hidden under sticky parts
- [ ] Screen readers: VoiceOver, TalkBack and NVDA on the browsers you support
- [ ] Voice control on the main actions
- [ ] 200% text, 320 px width and reduced motion
- [ ] Anything that needs a real device or service (push, payments, email)

**Running the QA checks yourself.** From the repo root, with Node.js 20 or later: `npm --prefix tests/qa ci` and `npm --prefix tests/qa run setup` once, then `npm --prefix tests/qa run qa -- <feature>`. Results land in `docs/qa/<feature>/runs/`. See [`tests/qa/README.md`](../../tests/qa/README.md).
