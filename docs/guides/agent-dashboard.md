# Agent dashboard

> Part of the [README](../../README.md). A local page that shows what the agent team is doing: each agent's status and progress, a timeline of where every agent is, and each agent's log as it happens.

## Contents

- [Run it](#run-it)
- [What the page shows](#what-the-page-shows)
- [How it works](#how-it-works)
- [What the log keeps, and what it doesn't](#what-the-log-keeps-and-what-it-doesnt)
- [Turning it off](#turning-it-off)
- [Limits](#limits)

## Run it

1. Start the dashboard from the repo root and leave it running:

   ```sh
   pnpm agents:dashboard
   ```

   Open http://localhost:4317. Use `--port 5000` for another port.

2. In a second terminal, run the agents as usual, for example `claude --agent orchestrator` (see [The agent team](agents.md)). Accept the workspace trust dialog: Claude Code runs a project's hooks only in a trusted folder.

The page updates as the agents work. There's nothing to refresh.

To see the page before any agent has run, replay a made-up run (a small "password reset" feature going from Define through Verify, about two minutes long):

```sh
pnpm agents:dashboard --demo
```

The demo follows the order in [How the agents work together](how-the-agents-work.md) and pauses at the checkpoints in [Checkpoints, milestones and guards](checkpoints.md):

1. **Plan** (checkpoint 1): the Orchestrator plans 13 steps.
2. **Define** (checkpoint 2): Requirements, then QA checks the requirements.
3. **Design** (checkpoint 3): UX → Design Systems → UI → Design Systems reviews the screens → QA checks the designs. Alongside this, the Architect writes the ADR and milestones, and the Code Reviewer checks them.
4. **M1** (checkpoint 4): Backend Build, then the Code Reviewer.
5. **M2**: Frontend Build and Test Author side by side, then Housekeeping merges Test Author's worktree.
6. **Verify**: the Code Reviewer, then QA. QA's fix goes to Frontend Build, then back through the Code Reviewer and QA.

Release and Operate are left out, because only you start a release with `/release`.

Playback starts when the first viewer opens the page. Use **Replay demo** in the top bar
to restart it, including after it finishes. Replay resets the demo for every
connected viewer; it never changes the real activity log.

## What the page shows

**Top bar.** The session you're looking at (the newest by default; older sessions and "All sessions" are in the menu), whether agents are running, how long the session has been going, how many agents took part, their tokens, and overall progress.

**Overview** (`esc` from anywhere):

- **Plan.** The Orchestrator's plan, as it keeps it with its to-do list: each step done, in progress or still to do, and a progress bar. Without a plan, progress counts the agents that have finished.
- **Timeline.** One lane per agent that ran, over time. A bar is one run of the agent, from start to finish (outlined green while it's running). Each tick is a tool call, coloured by kind: blue for reading or searching, orange for writing or editing, green for running a command, grey for anything else. A red × is a failed call. A solid line shows one agent starting another, and a dashed line shows it reporting back. Hover anywhere to see what every agent was doing at that moment; click a lane to open that agent's log. Time runs at a fixed 10 pixels a second, so the timeline gets longer as the session goes on; it opens at the newest activity. Zoom with **−** and **+**, with ⌘ or Ctrl + scroll (or a trackpad pinch), or with `+` and `-` when the timeline has focus. **Reset zoom** (or `0`) goes back to 10 pixels a second, and **Fit all** squeezes the whole session into the panel. Move with the scrollbar or by dragging; agent names and the time axis stay in view. **Latest** jumps to the newest activity, and a timeline left at its right edge follows it.
- **Agents.** One card per agent that ran: its status, what it was asked to do, a progress bar (from its own to-do list if it keeps one), tool calls, failed calls, files changed, time active, and what it's doing right now or how it finished. Agents in `.claude/agents/` that haven't run yet are listed under the cards.

**Agent view** (pick an agent in the sidebar, a card or a lane):

- Its status, model, phase and role, and totals: runs, tool calls, failed calls, files changed, tokens, time active and progress.
- Its plan, if it keeps one.
- Each run: when it started, how long it took, what it was asked to do and by whom, and the start of its closing message.
- Its **log**: every tool call with how long it took and whether it failed, and every start, finish and prompt. New lines appear as they happen; untick "follow new lines" to stop it scrolling. Type in the filter to find a file, a command or `failed`.

**Statuses.** _running_ (green, pulsing), _waiting for your permission_ (yellow: Claude Code is asking you something), _no activity for …_ (orange: running, but nothing logged for 5 minutes), _done_ or _turn ended_ (grey), _stopped_ (the session ended while it ran), _stopped on an error_ (red: an API error ended the turn), and _not used yet_.

## How it works

- **The hook.** `.claude/settings.json` runs `.claude/hooks/activity-log.mjs` on every agent's events: a session's start and end, each request you send (not its text), each subagent's start and finish, each tool call before and after it runs, failed tool calls, permission prompts and the end of each turn. Hooks in the project settings run in the main session and inside every subagent, so all agents are covered without changing their files. The hook runs in the background (`"async": true`), so it never slows an agent down, and it always exits 0, so it can never block one. Event names and fields are from Claude Code's [hooks reference](https://code.claude.com/docs/en/hooks).
- **The log.** One JSON line per event in `.claude/logs/activity.jsonl`. The folder is gitignored. Past 20 MB the file is renamed to `activity-<time>.jsonl` and a new one is started; delete old ones whenever you like.
- **The page.** `scripts/agent-dashboard/server.ts` serves the page in `scripts/agent-dashboard/public/`, reads the agent list from `.claude/agents/*.md`, and streams the log to the page as it grows. It listens on `127.0.0.1` only. `public/model.js` turns the log into what the page shows; `pnpm test:scripts` tests it, the hook and the server (`scripts/agent-dashboard.test.ts`).
- **Tokens** are counted from each agent's transcript when it finishes, so a running agent shows `–` until then.
- **Which agent is which.** Inside a subagent, Claude Code gives the hook the agent's name (`agent_type`) and run id (`agent_id`). The main session is named after the agent you started it with (`claude --agent orchestrator`), or `main` for a plain session. A subagent is linked to the agent that started it by matching the Agent tool call to the next start of that agent type.

## What the log keeps, and what it doesn't

It keeps: the time, the session and agent, the tool and a one-line summary of the call (a file path relative to the repo, the first 240 characters of a command, a search pattern, a web address without its query), how long the call took, the first line of an error, the steps of a to-do list, and the first 400 characters of an agent's closing message.

It never keeps: your requests, an agent's brief, file contents, tool output or environment variables. Anything in a command that looks like a secret (`TOKEN=…`, `password: …`, `Bearer …`, GitHub, Slack, AWS and API keys) is replaced with `***` before it's written. This is a best effort, not a guarantee, which is one more reason the log stays out of git.

## Turning it off

- For one session: `AGENT_ACTIVITY_LOG=off claude --agent orchestrator`.
- For good on your computer: add `"disableAllHooks": true` to `.claude/settings.local.json`. That also turns off the agents' guard hooks, so prefer the first option.

## Limits

- The dashboard shows what the hooks report. A step that runs no tool (an agent thinking) shows as the agent running with no new tick.
- An agent that's still running when Claude Code is closed shows as _stopped_ once the session-end event arrives; if Claude Code is killed, it shows _no activity for …_ instead. After 10 minutes without a recorded event, the session's timeline and run durations freeze at its last activity, even if no finish event was recorded. New activity resumes the live clock.
- Under Devin CLI, a subagent started in the background (`run_subagent` with `is_background: true`) shows as done only after its caller calls `read_subagent` for it. Devin's hooks have no subagent-finished event, and its completion notification isn't seen by any hook. The Orchestrator's Devin profile (`.devin/agents/orchestrator.md`) does this for every background run. If an agent still shows as running after its work is in, ask the caller to call `read_subagent` with that subagent's id.
- It's a local developer tool, not part of the product, so it has its own small theme instead of the product's design-system tokens. Its chart colours were chosen to stay apart for colour-blind readers, and every colour also has a label, a shape or a legend.
