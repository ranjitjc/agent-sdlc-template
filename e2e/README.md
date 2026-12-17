# End-to-end acceptance tests

Written and kept by the Test Author agent (`.claude/agents/test-author.md`) from the requirements and user stories in `docs/requirements/<feature>/`, separately from the Build agents, so the code is never checked only by tests its author wrote.

| Path | What it is | Who changes it |
| --- | --- | --- |
| `e2e/tests/*.spec.ts` | One spec per area, each test naming the FR or US IDs it checks | Test Author |
| `e2e/support/` | Fixtures and helpers (starting the app, test data) | Test Author |
| `e2e/playwright.config.ts` | Playwright settings; where the app is started for the tests | Test Author |
| `e2e/run.ts`, `e2e/latest.ts` | The runner that records every run | Fixed setup |
| `e2e/runs/` | One folder per `pnpm test:e2e` run, plus `README.md`, the index | Written by the runner |

```sh
pnpm test:e2e:install   # once: the Chromium that Playwright drives
pnpm test:e2e           # the whole suite, recorded in e2e/runs/
pnpm test:e2e -g "US-03" # only tests whose name matches
pnpm test:e2e:latest    # the newest run's summary
```

There are no tests yet: the first feature's Develop phase adds them. CI runs the suite once `e2e/tests/` has a spec file.
