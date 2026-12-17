# QA checks (Playwright)

The QA agent writes and keeps these checks. They test the HTML designs in `docs/ui/<feature>/` and, once the Build agents have made them, the running apps. Every run is saved in `docs/qa/<feature>/runs/` so you can look at the results later.

## Layout

| Path | What it is | Who changes it |
| --- | --- | --- |
| `tests/qa/<feature>/*.spec.ts` | The checks for one feature, one spec per screen (for example `tests/qa/sign-up/form.spec.ts`). The feature name matches `docs/ux/<feature>/` and `docs/ui/<feature>/`. | QA |
| `tests/qa/lib/checks.ts` | Shared checks: axe-core WCAG 2.2 AA scan, target size, visible focus, reflow at 320 px, state frames, copy, external requests. | Fixed setup (ask the Chief of Staff) |
| `tests/qa/lib/summary-reporter.ts` | Writes each run's `summary.md` and the run index. | Fixed setup |
| `tests/qa/playwright.config.ts`, `run.mjs`, `package.json`, `package-lock.json` | Runner, versions and settings. | Fixed setup |
| `docs/qa/<feature>/runs/<run-id>/` | One folder per run: `summary.md` (readable), `results.json` (full Playwright results), and `artifacts/` (screenshots and axe output for failures). | Written by the runner |
| `docs/qa/<feature>/runs/index.md` | One line per run, newest last, linking each summary. | Written by the runner |
| `docs/qa/<feature>/reviews/<YYYY-MM-DD>-<what>.md` | QA's review: verdict, issues table with owners, and the run it relied on. | QA |

The QA agent's guard (`.claude/hooks/qa-guard.mjs`) lets it write only in `tests/qa/<feature>/` and `docs/qa/`, and run only the commands below.

## Feature folders

One folder per feature, `tests/qa/<feature>/`, named like `docs/ux/<feature>/` and `docs/ui/<feature>/`. There are none yet: QA adds the first one when it reviews the first feature's designs.

## Checking the running app

The checks open the HTML designs straight from disk, so they need no server. To check the running app, start it and pass its address in `QA_BASE_URL` (see "Commands").

When a project wants each check to start its own copy of the app (a fresh database per test, a fixed clock, nothing to start by hand), add a Playwright fixture in `tests/qa/lib/` that builds and starts the app on free ports and stops it afterwards. That file is fixed setup, so ask the Chief of Staff, who briefs the Build agent that owns the app. The fixture should add the annotation `{ type: 'target', description: 'real stack' }` to each test that uses it, so the run's summary says what was tested. If its tests must run one at a time, add the feature to `serialFeatures` in `playwright.config.ts`.

### Target-size rule (`findSmallTargets`, `expectTargetSizes`)

Every visible interactive element must be at least 24 px (WCAG 2.5.8) and the design system's minimum (44 px unless a check passes another, `expectTargetSizes(page, n)`) in both directions. One exception: a radio or checkbox that is visually hidden (at most 2 x 2 px, an `sr-only` input) is skipped when its visible label (a wrapping `<label>` or `label[for]`) meets the same size. Ordinary controls, and small inputs without a big enough label, are still reported.

## Commands

Run from the repo root. You need Node.js 20 or later.

```sh
npm --prefix tests/qa ci                          # install, first time only
npm --prefix tests/qa run setup                   # download Chromium for Playwright, first time only
npm --prefix tests/qa run qa -- sign-up            # run one feature's checks and save the results
npm --prefix tests/qa run list                    # list every check without running it
```

To check a running app instead of the designs, start the app and pass its address:

```sh
QA_BASE_URL=http://localhost:5173 npm --prefix tests/qa run qa -- sign-up
```

Anything after the feature name goes to Playwright, for example `--grep "Form"` to run some checks only.

## Writing a check

```ts
import { test, expect } from '@playwright/test';
import {
  designUrl, VIEWPORTS, trackExternalRequests, expectNoAxeViolations,
  expectNoHorizontalScroll, expectTargetSizes, expectVisibleFocus, expectStateFrames, expectCopy,
} from '../lib/checks';

// Source: docs/ux/sign-up/flow.md, state inventory "Form"
test.describe('Sign-up form (design)', () => {
  test('every state in the inventory is designed, with the copy deck text', async ({ page }) => {
    const external = await trackExternalRequests(page);
    await page.goto(designUrl('sign-up', 'form'));
    await expectStateFrames(page, ['Form: Empty', 'Form: Invalid email', 'Form: Sending']);
    await expectCopy(page, ['Create account']);
    expect(external, 'design loads nothing from the network').toEqual([]);
  });

  test('accessibility at phone size', async ({ page }, testInfo) => {
    await page.setViewportSize(VIEWPORTS.phone);
    await page.goto(designUrl('sign-up', 'form'));
    await expectNoAxeViolations(page, testInfo);
    await expectTargetSizes(page);
    await expectVisibleFocus(page);
  });

  test('reflows at 320 px', async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.narrow);
    await page.goto(designUrl('sign-up', 'form'));
    await expectNoHorizontalScroll(page);
  });
});
```

Checks use `expect.soft`, so one run reports every problem on a page rather than stopping at the first.

## What these checks don't cover

Automated checks find a share of accessibility problems, not all of them. They don't replace a screen reader pass, real zoom to 200%, or judging whether copy and alt text make sense. QA lists those under "Not checked" in each review.
