# Port of cafe-apps PR #30 to agent-sdlc-template

Branch: `claude/sdlc-gap-fixes` (29f422d, one commit on template main 4f84348). Source: cafe-apps `origin/main`.

## Finding

The branch is a port of cafe-apps commit da537e5 (the agents, sign-offs, milestones, guards, guides). PR #30 reached cafe-apps main through later fixes. Between da537e5 and cafe-apps main only six PR #30 files differ, so only those were missing here. The method: take `git diff da537e5 origin/main` for `.claude`, `docs/guides` and `scripts`, apply it to this branch, and hand-merge what the template changed on purpose.

## Mapping

| File | Action | Reason |
| --- | --- | --- |
| `.claude/hooks/role-guard.mjs` | hand-merge | Applied the delta (ff-only pull, `worktree-<name>` merge rule, heredoc stripping, git option normalisation, main push/merge hazard, interpreter blocking, wider push/branch patterns). Two hunks were rejected because the template says Orchestrator and keeps `CHECKS`, `layout.json` and `writeMatch`; merged by hand with Orchestrator wording. |
| `.claude/hooks/checks-before-done.mjs` | copy | Identical to cafe-apps main after the delta (stop_hook_active loop guard, untracked-file rule, `-uall`). |
| `.claude/settings.json` | copy | Identical to cafe-apps main: explicit `.env` list for Read and Edit, no `!` entries, `.env.example` not matched, `.claude/state/` deny kept. |
| `.claude/agents/housekeeping.md` | copy | Delta applied cleanly (ff-only pull, worktree merge rule, `--body-file`, blocked shells). |
| `docs/guides/checkpoints.md` | hand-merge | Three guard rows replaced with the cafe-apps wording; the template's Orchestrator naming and generic risky-tier text kept. |
| `scripts/guards.test.ts` | adapt | Applied the cafe-apps tests with offset. Template-only test (layout.json) and generic paths kept. One type fix: `if (m?.[1] !== undefined)` so the template's strict typecheck passes. |
| `.claude/hooks/release-gate.mjs`, `.worktreeinclude`, release skill, other 14 agents, `orchestrator.md`, `.gitignore`, `CLAUDE.md`, `README.md`, `agents.md`, `how-the-agents-work.md` | already present | Unchanged by PR #30 since da537e5, already ported in 29f422d. Template differences (orchestrator name, generic layout) are on purpose. |
| docs/reviews, e2e, QA runs, LEVEL Brew or cafe content | skip | Cafe specific. |

## Validation (Node 22.23.5)

- `pnpm test:scripts`: 64 pass, 0 fail (44 guard tests plus the dashboard tests). Every one of the 43 cafe-apps guard tests is present, plus one template-only test. The 70 in cafe-apps counts the whole repo, not only this file.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`: pass.
- `node --check` on all 5 hooks, `settings.json` and `layout.json` valid JSON, every agent has valid frontmatter and references only hooks that exist.
