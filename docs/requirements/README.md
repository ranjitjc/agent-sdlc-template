# Requirements

One folder per feature, `docs/requirements/<feature>/`, written by the Requirements agent from the brief and your answers. QA checks them before design starts, and every later agent cites their IDs.

## What's in a feature's folder

| File | What it holds |
| --- | --- |
| `README.md` | What the feature is, the sources used, a Contents list, a changelog, and assumptions and open questions at the end |
| `functional.md` | ID, requirement, source, priority (must, should, could), status (proposed, approved, retired) |
| `non-functional.md` | The same, plus how each one is measured (a test, a tool or a manual check) |
| `user-stories.md` | "As a … I want … so that …", the FRs it needs, and acceptance criteria in Given / When / Then form |
| `traceability.md` | Requirement, user stories, design (UX section, ADR), code and tests; later phases fill in their columns |

## IDs

- `FR-<area>-NN` for functional requirements, `NFR-<area>-NN` for non-functional ones, `US-NN` for user stories. `<area>` is a short tag for part of the feature, such as `AUTH` or `LIST`.
- An ID never changes meaning and is never reused. A retired requirement keeps its ID, marked **Retired** with the date and the reason.
- Each requirement says one thing and can be tested. "The list shows a new comment within 2 seconds of it being posted" is testable; "updates are fast" is not.

## Features

| Feature | Status |
| --- | --- |
| _none yet_ | |
