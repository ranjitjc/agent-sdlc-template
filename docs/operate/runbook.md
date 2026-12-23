# Runbook

What to do when something goes wrong while people are using the product. The Operations agent keeps this file up to date as the product grows; anything that changes how to run it also goes in the feature's build notes (`docs/build/<feature>/`).

Each section says what you'll see, what to check and what to do. Fill in the placeholders once the product runs somewhere.

## Where it runs

_Where each part runs (a laptop, a server, a hosting service), how to start and stop it, and where its logs are. Until there is hosting, say so: no deploy, no rollback, no alerting._

## It won't start

Read the first log line that names a problem. The usual causes:

| What the log says | What to do |
| --- | --- |
| A missing setting | Copy `.env.example` to `.env` and fill it in. |
| Wrong Node version | Run `nvm use` (Node 22 from `.nvmrc`). |
| Port already in use | Another copy is running. Stop it, or change the port. |

## Users can't reach it, or see an error

1. Check it's running (a health endpoint, once there is one).
2. Check the logs for the first error after the last restart.
3. _Add the product's own checks here._

## Back up and restore data

_Once the product stores data: where it lives, how to back it up (stop first if needed), how to restore, and how to start empty._

Back up before any release that adds a migration (the Release agent lists them).

## A secret leaked

1. Make a new one where it was issued, and revoke the old one.
2. Put the new one in `.env` (never in the repo) and restart.
3. Check the logs for use of the old one, and write an incident report (below).

## A dependency has a security advisory

1. The weekly Dependency scan workflow fails, or `pnpm audit` lists it.
2. The Operations agent writes a report in `docs/operate/reports/` with the package, how serious it is and whether the product uses the affected part.
3. Build updates the package on a branch; the Code Reviewer and QA check it before you merge.

## An agent's guard hook blocks a step, or a review fails twice

This is about the agent team, not the product. Who is told, how the agent is paused and how the rule is tightened before work resumes are in [When a guard or a review fails](../guides/checkpoints.md#when-a-guard-or-a-review-fails).

## Write down what happened

For anything that stopped people using the product, the Operations agent writes `docs/operate/incidents/YYYY-MM-DD-<short-title>.md`: what happened, when, how long, the cause, the fix, and what would stop it happening again. New work that comes out of it goes to the Orchestrator.
