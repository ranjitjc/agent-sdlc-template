# Architecture decision records

One file per technical decision, `NNNN-<short-title>.md`, numbered in order and never reused. The Architect agent writes them; the Code Reviewer reviews each one before Build depends on it.

A decision that changes is not rewritten: a new ADR supersedes it, and the old one's Status says `Superseded by NNNN`.

On a new project, ADR 0001 records the stack the Chief of Staff agreed with you (languages, frameworks, package layout, where it runs). Then set the Build agents' folders to match in `.claude/hooks/layout.json` (see [Set the layout](../guides/agents.md#set-the-layout)).

| ADR | Decision | Status |
| --- | --- | --- |
| _none yet_ | | |

## Template

```markdown
# NNNN. <Decision in a few words>

- Status: Proposed | Accepted | Superseded by NNNN
- Date: YYYY-MM-DD
- Requirements: FR-… / NFR-… this answers

## Context
## Decision
## Options considered
## Consequences
## Security and privacy
```
