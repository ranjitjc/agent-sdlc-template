#!/usr/bin/env node
// Release starts only when you type /release. Two hooks in .claude/settings.json run this:
//
//   UserPromptSubmit:  node release-gate.mjs mark
//     When the prompt you typed starts with /release, it writes the time to
//     .claude/state/release-requested.
//   PreToolUse on Agent:  node release-gate.mjs check
//     When anything starts the release agent, it blocks the call (exit code 2) unless you
//     typed /release in the last 6 hours.
//
// .devin/config.json runs the same two hooks for Devin CLI, on its run_subagent call.
//
// Only your own prompt can write the marker: the model never types a user prompt, and a
// deny rule in settings.json keeps Write and Edit out of .claude/state/. Like the other
// guards, it stops mistakes; it is not a security boundary.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const WINDOW_MS = 6 * 60 * 60 * 1000;
export const GATED = ['release'];

export const isReleasePrompt = (prompt) => /^\/release(\s|$)/.test(String(prompt ?? '').trim());

// The reason to block, or null to let the call through.
export function checkStart(subagent, markedAt, now = Date.now()) {
  if (!GATED.includes(subagent)) return null;
  if (Number.isFinite(markedAt) && now - markedAt >= 0 && now - markedAt < WINDOW_MS) return null;
  return (
    'a release starts only when the user types /release. Don\'t start the release agent yourself: ' +
    'tell the user the work is ready and that they can run /release when they want to cut one.'
  );
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const mode = process.argv[2];
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
  // Claude Code sets CLAUDE_PROJECT_DIR; Devin CLI (.devin/config.json) sets DEVIN_PROJECT_DIR.
  const root =
    process.env.CLAUDE_PROJECT_DIR || process.env.DEVIN_PROJECT_DIR || input.cwd || process.cwd();
  const marker = join(root, '.claude', 'state', 'release-requested');
  if (mode === 'mark') {
    if (isReleasePrompt(input.prompt)) {
      mkdirSync(join(root, '.claude', 'state'), { recursive: true });
      writeFileSync(marker, `${Date.now()}\n`);
    }
    process.exit(0);
  }
  if (mode === 'check') {
    let markedAt = NaN;
    try {
      markedAt = Number(readFileSync(marker, 'utf8').trim());
    } catch {
      // no marker: /release hasn't been typed
    }
    // Claude Code's Agent call names the agent in subagent_type, Devin's run_subagent in profile.
    const reason = checkStart(input.tool_input?.subagent_type ?? input.tool_input?.profile, markedAt);
    if (reason) {
      process.stderr.write(`Blocked by the release gate: ${reason}\n`);
      process.exit(2);
    }
  }
  process.exit(0);
}
