// Tests for the agent dashboard: the activity-log hook in .claude/hooks/, the model that
// turns the log into agent states, and the local server (docs/guides/agent-dashboard.md).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
} from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { describe, it } from 'node:test';

import {
  redact,
  summarizeTool,
  toRecord,
  transcriptTokens,
} from '../.claude/hooks/activity-log.mjs';
import { demoRecords } from './agent-dashboard/demo.ts';
import {
  activityAt,
  buildState,
  clock,
  parseLog,
  sessionsOf,
  tokens,
  anchoredScroll,
  tickStep,
  timelineScale,
  zoomScale,
} from './agent-dashboard/public/model.js';
import {
  createDashboardServer,
  follow,
  parseAgentFile,
  projectName,
  readAgents,
} from './agent-dashboard/server.ts';

const root = resolve(import.meta.dirname, '..');
const hook = resolve(root, '.claude/hooks/activity-log.mjs');
const temp = () => mkdtempSync(join(tmpdir(), 'agent-dashboard-'));

function runHook(projectDir: string, input: unknown, env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [hook], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir, ...env },
    encoding: 'utf8',
  });
}

describe('activity-log hook', () => {
  it('appends one line per event and always exits 0', () => {
    const dir = temp();
    const pre = {
      hook_event_name: 'PreToolUse',
      session_id: 's1',
      agent_id: 'a1',
      agent_type: 'qa',
      tool_name: 'Write',
      tool_use_id: 'toolu_1',
      tool_input: { file_path: join(dir, 'docs/qa/x/review.md'), content: 'SECRET CONTENT' },
    };
    assert.equal(runHook(dir, pre).status, 0);
    assert.equal(
      runHook(dir, { ...pre, hook_event_name: 'PostToolUse', duration_ms: 12 }).status,
      0,
    );
    const lines = readFileSync(join(dir, '.claude/logs/activity.jsonl'), 'utf8').trim().split('\n');
    assert.equal(lines.length, 2);
    const first = JSON.parse(lines[0]!);
    assert.equal(first.agent, 'qa');
    assert.equal(first.agentId, 'a1');
    assert.equal(first.kind, 'edit');
    assert.equal(first.summary, 'docs/qa/x/review.md', 'paths are kept relative to the project');
    assert.ok(!lines.join('').includes('SECRET CONTENT'), 'file contents are never logged');
    assert.equal(JSON.parse(lines[1]!).ms, 12);
  });

  it('exits 0 and writes nothing for bad input, unknown events, or when turned off', () => {
    const dir = temp();
    assert.equal(runHook(dir, 'not json').status, 0);
    assert.equal(runHook(dir, { hook_event_name: 'ConfigChange' }).status, 0);
    assert.equal(
      runHook(
        dir,
        { hook_event_name: 'SubagentStart', agent_type: 'ux' },
        { AGENT_ACTIVITY_LOG: 'off' },
      ).status,
      0,
    );
    assert.equal(existsSync(join(dir, '.claude/logs/activity.jsonl')), false);
  });

  it('never keeps the prompt, and masks secrets in commands', () => {
    const prompt = toRecord(
      { hook_event_name: 'UserPromptSubmit', session_id: 's', prompt: 'my password is hunter2' },
      '/p',
    );
    assert.ok(!JSON.stringify(prompt).includes('hunter2'));
    const bash = summarizeTool(
      'Bash',
      {
        command:
          'API_KEY=abc123 curl -H "Authorization: Bearer abcdefghijkl" https://x && echo ghp_aaaaaaaaaaaaaaaaaaaaaaaa',
      },
      '/p',
    );
    assert.ok(bash);
    assert.ok(!bash.includes('abc123'), bash);
    assert.ok(!bash.includes('abcdefghijkl'), bash);
    assert.ok(!bash.includes('ghp_aaaa'), bash);
    assert.equal(redact('DB_PASSWORD="p4ss word"'), 'DB_PASSWORD=***');
    assert.equal(redact('pnpm test'), 'pnpm test');
  });

  it('keeps only the URL without its query, and only the plan text from TodoWrite', () => {
    assert.equal(
      summarizeTool('WebFetch', { url: 'https://example.com/a?token=x#y' }, '/p'),
      'https://example.com/a',
    );
    const rec = toRecord(
      {
        hook_event_name: 'PostToolUse',
        session_id: 's',
        tool_name: 'TodoWrite',
        tool_input: { todos: [{ content: 'Write the ADR', status: 'in_progress', id: '1' }] },
      },
      '/p',
    );
    assert.deepEqual(rec?.todos, [{ text: 'Write the ADR', status: 'in_progress' }]);
  });

  it('notes which agent a subagent call starts, and a closing excerpt and tokens at the finish', () => {
    const pre = toRecord(
      {
        hook_event_name: 'PreToolUse',
        session_id: 's',
        tool_name: 'Agent',
        tool_input: { subagent_type: 'ux', description: 'Map the flow', prompt: 'long brief' },
      },
      '/p',
    );
    assert.equal(pre?.child, 'ux');
    assert.equal(pre?.summary, 'ux: Map the flow');
    assert.ok(!JSON.stringify(pre).includes('long brief'), 'the brief itself is not kept');

    const dir = temp();
    const transcript = join(dir, 't.jsonl');
    const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100 };
    writeFileSync(
      transcript,
      [
        JSON.stringify({ type: 'assistant', message: { id: 'm1', usage } }),
        JSON.stringify({ type: 'assistant', message: { id: 'm1', usage } }), // same message twice
        JSON.stringify({ type: 'assistant', message: { id: 'm2', usage } }),
        '{"partial": ',
      ].join('\n'),
    );
    assert.equal(transcriptTokens(transcript), 230);
    const stop = toRecord(
      {
        hook_event_name: 'SubagentStop',
        session_id: 's',
        agent_id: 'a',
        agent_type: 'ux',
        agent_transcript_path: transcript,
        last_assistant_message: 'Done.\nAll good.',
      },
      '/p',
    );
    assert.equal(stop?.tokens, 230);
    assert.equal(stop?.message, 'Done. All good.');
  });
});

describe('activity-log hook under Devin CLI', () => {
  // Payloads as Devin CLI sends them (captured from a real session): same events as Claude
  // Code, but Devin's tool names, run_subagent instead of Agent, and no agent fields.
  const devin = (input: Record<string, unknown>) =>
    toRecord({ session_id: 's', prompt_id: 'p', ...input }, '/p', new Date(), 'devin');

  it('writes to the project Devin names, and tags every line as from Devin', () => {
    const dir = temp();
    const env: Record<string, string | undefined> = { ...process.env, DEVIN_PROJECT_DIR: dir };
    delete env.CLAUDE_PROJECT_DIR;
    const result = spawnSync(process.execPath, [hook], {
      input: JSON.stringify({
        hook_event_name: 'PreToolUse',
        session_id: 's',
        tool_name: 'read',
        tool_use_id: 't1',
        tool_input: { file_path: join(dir, 'README.md') },
      }),
      env,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0);
    const line = JSON.parse(readFileSync(join(dir, '.claude/logs/activity.jsonl'), 'utf8'));
    assert.equal(line.host, 'devin');
    assert.equal(line.kind, 'read');
    assert.equal(line.summary, 'README.md');
  });

  it("knows Devin's tool names", () => {
    const pre = (tool_name: string, tool_input: object) =>
      devin({ hook_event_name: 'PreToolUse', tool_name, tool_input });
    assert.equal(pre('exec', { command: 'pnpm test' })?.kind, 'run');
    assert.equal(pre('exec', { command: 'TOKEN=abc123 pnpm x' })?.summary, 'TOKEN=*** pnpm x');
    assert.deepEqual(
      [pre('edit', { file_path: '/p/a.ts' })?.kind, pre('edit', { file_path: '/p/a.ts' })?.summary],
      ['edit', 'a.ts'],
    );
    assert.equal(
      pre('grep', { pattern: 'x', path: '/p/src', glob_pattern: '*.ts' })?.summary,
      '"x" in src in *.ts',
    );
    assert.equal(pre('glob', { pattern: '**/*.md' })?.kind, 'read');
    assert.equal(pre('webfetch', { url: 'https://a.com/b?k=v' })?.summary, 'https://a.com/b');
    const todos = devin({
      hook_event_name: 'PostToolUse',
      tool_name: 'todo_write',
      tool_input: { todos: [{ content: 'Plan it', status: 'completed' }] },
      tool_response: { success: true, output: 'ok', error: null },
    });
    assert.deepEqual(todos?.todos, [{ text: 'Plan it', status: 'completed' }]);
  });

  it('notes the profile a run_subagent call starts, never its task', () => {
    const rec = devin({
      hook_event_name: 'PreToolUse',
      tool_name: 'run_subagent',
      tool_use_id: 'toolu_1',
      tool_input: { title: 'Map the flow', profile: 'ux', task: 'long brief', is_background: true },
    });
    assert.equal(rec?.kind, 'agent');
    assert.equal(rec?.child, 'ux');
    assert.equal(rec?.background, true);
    assert.equal(rec?.summary, 'ux: Map the flow');
    assert.ok(!JSON.stringify(rec).includes('long brief'));
  });

  it("reads the subagent's id, and how it finished, from run_subagent and read_subagent", () => {
    const post = (tool_name: string, output: string, success = true) =>
      devin({
        hook_event_name: 'PostToolUse',
        tool_name,
        tool_use_id: 't',
        tool_input: {},
        tool_response: { success, output, error: success ? null : output },
      });
    const fg = post(
      'run_subagent',
      'Subagent agent_id=4c6c353d completed successfully:\n\nAll\ndone.',
    );
    assert.deepEqual(
      [fg?.subId, fg?.finished, fg?.message, fg?.failed],
      ['4c6c353d', true, 'All done.', undefined],
    );
    const bg = post(
      'run_subagent',
      'Background subagent started with agent_id=40feccd6. You can wait for this agent to finish using the read_subagent tool.',
    );
    assert.deepEqual([bg?.subId, bg?.finished], ['40feccd6', undefined]);
    const read = post('read_subagent', 'Subagent 40feccd6 completed successfully:\n\n15');
    assert.deepEqual([read?.subId, read?.finished, read?.message], ['40feccd6', true, '15']);
    const failed = post('read_subagent', 'Subagent 40feccd6 failed: tool denied');
    assert.deepEqual([failed?.finished, failed?.failed], [true, true]);
    assert.equal(post('read_subagent', 'Subagent 40feccd6 is still running.')?.finished, undefined);
  });

  it('turns a failed tool call into a failure line, and a permission request into a prompt', () => {
    const failed = devin({
      hook_event_name: 'PostToolUse',
      tool_name: 'exec',
      tool_input: { command: 'pnpm lint' },
      tool_response: { success: false, output: '', error: 'exit 1\nlots of output' },
    });
    assert.deepEqual([failed?.event, failed?.error], ['PostToolUseFailure', 'exit 1']);
    const ask = devin({
      hook_event_name: 'PermissionRequest',
      tool_name: 'exec',
      tool_input: { command: 'git push' },
    });
    assert.deepEqual(
      [ask?.event, ask?.kind, ask?.message],
      ['Notification', 'permission_prompt', 'needs your permission: git push'],
    );
  });
});

describe('dashboard model', () => {
  const start = Date.parse('2026-12-17T10:00:00Z');
  const demo = demoRecords(start) as Parameters<typeof buildState>[0];
  const end = Date.parse(demo.at(-1)!.ts);

  it('shows every agent as done at the end of the demo run, with its counts', () => {
    const state = buildState(demo, [{ name: 'operations' }], { now: end + 1000 });
    assert.equal(state.running, false);
    const qa = state.agents.find((a) => a.name === 'qa')!;
    assert.equal(qa.status, 'done');
    assert.equal(qa.runs.length, 4, 'requirements, designs, verdict, re-check');
    assert.equal(qa.calls, 13);
    assert.equal(qa.failed, 1);
    assert.equal(qa.files.size, 5);
    assert.equal(qa.tokens, 1_470_000);
    const frontend = state.agents.find((a) => a.name === 'frontend-build')!;
    assert.equal(frontend.runs.length, 2, 'the M2 screens, then the QA fix');
    assert.equal(frontend.runs[1]!.parent, 'orchestrator');
    assert.equal(state.agents.find((a) => a.name === 'operations')!.status, 'idle');
    assert.deepEqual(state.progress, { done: 13, total: 13, of: 'steps' });
    assert.equal(state.planner, 'orchestrator');
  });

  it('runs the specialists in the documented order, pausing at your checkpoints', () => {
    const at = (event: string, id: string) => {
      const record = demo.find((r) => r.event === event && r.agentId === `demo-${id}`);
      assert.ok(record, `${event} for ${id}`);
      return Date.parse(record.ts);
    };
    const before = (first: string, then: string) =>
      assert.ok(at('SubagentStop', first) <= at('SubagentStart', then), `${first} before ${then}`);
    const overlap = (a: string, b: string) =>
      assert.ok(
        at('SubagentStart', a) < at('SubagentStop', b) &&
          at('SubagentStart', b) < at('SubagentStop', a),
        `${a} alongside ${b}`,
      );
    const flow: [string, string][] = [
      ['requirements', 'qa-requirements'],
      ['qa-requirements', 'ux'],
      ['qa-requirements', 'architect'],
      ['architect', 'code-reviewer-adr'],
      ['ux', 'design-systems-spec'],
      ['design-systems-spec', 'ui'],
      ['ui', 'design-systems-review'],
      ['design-systems-review', 'qa-designs'],
      ['code-reviewer-adr', 'backend-build'],
      ['qa-designs', 'backend-build'],
      ['backend-build', 'code-reviewer-m1'],
      ['code-reviewer-m1', 'frontend-build'],
      ['code-reviewer-m1', 'test-author'],
      ['frontend-build', 'housekeeping-merge'],
      ['test-author', 'housekeeping-merge'],
      ['housekeeping-merge', 'code-reviewer-code'],
      ['code-reviewer-code', 'qa-verdict'],
      ['qa-verdict', 'frontend-build-fix'],
      ['frontend-build-fix', 'code-reviewer-fix'],
      ['code-reviewer-fix', 'qa-recheck'],
    ];
    for (const [first, then] of flow) before(first, then);
    overlap('ux', 'architect');
    overlap('frontend-build', 'test-author');

    const mainStops = demo
      .filter((r) => r.event === 'Stop' && !r.agentId)
      .map((r) => Date.parse(r.ts));
    const prompts = demo
      .filter((r) => r.event === 'UserPromptSubmit' && !r.agentId)
      .map((r) => Date.parse(r.ts));
    const checkpoint = (after: string[], next: string) => {
      const ready = Math.max(...after.map((id) => at('SubagentStop', id)));
      const start = at('SubagentStart', next);
      const stop = mainStops.find((t) => t >= ready && t < start);
      assert.ok(stop, `checkpoint before ${next}`);
      assert.ok(
        prompts.some((t) => t > stop && t < start),
        `your answer before ${next}`,
      );
    };
    checkpoint(['qa-requirements'], 'ux');
    checkpoint(['code-reviewer-adr', 'qa-designs'], 'backend-build');
    checkpoint(['code-reviewer-m1'], 'frontend-build');
    const runs = demo
      .filter((r) => r.event === 'SubagentStart')
      .map((r) => [Date.parse(r.ts), at('SubagentStop', String(r.agentId).slice(5))] as const);
    for (const stop of mainStops) {
      assert.ok(
        !runs.some(([s, e]) => s < stop && e > stop),
        'no subagent runs through a checkpoint',
      );
    }
  });

  it('links each agent to the agent that started it, and back', () => {
    const state = buildState(demo, [], { now: end });
    const spawns = state.links.filter((l) => l.type === 'spawn');
    const returns = state.links.filter((l) => l.type === 'return');
    assert.equal(spawns.length, 19);
    assert.equal(returns.length, 19);
    assert.ok(spawns.every((l) => l.from === 'orchestrator' && l.t1 >= l.t0));
  });

  it('shows agents running, side by side, part way through', () => {
    const now = start + 1600 * 1000; // frontend-build and test-author both at work on M2
    const state = buildState(
      demo.filter((r) => Date.parse(r.ts) <= now),
      [],
      { now },
    );
    assert.equal(state.running, true);
    const running = state.agents
      .filter((a) => a.status === 'running')
      .map((a) => a.name)
      .sort();
    assert.deepEqual(running, ['frontend-build', 'orchestrator', 'test-author']);
    assert.ok(state.progress.done > 0 && state.progress.done < state.progress.total);
    const rows = activityAt(state, now);
    assert.ok(rows.find((r) => r.agent === 'frontend-build')?.active);
    assert.equal(rows.find((r) => r.agent === 'requirements')?.active, false);
  });

  it('marks an agent waiting at a permission prompt, quiet when nothing happens, and stopped when the session ends', () => {
    const t = (s: number) => new Date(start + s * 1000).toISOString();
    const base = [
      { ts: t(0), event: 'UserPromptSubmit', session: 's' },
      {
        ts: t(1),
        event: 'Notification',
        session: 's',
        kind: 'permission_prompt',
        message: 'needs permission',
      },
    ];
    assert.equal(buildState(base, [], { now: start + 2000 }).agents[0]!.status, 'waiting');
    assert.equal(
      buildState(base.slice(0, 1), [], { now: start + 10 * 60 * 1000 }).agents[0]!.status,
      'quiet',
    );
    const sub = [
      ...base.slice(0, 1),
      { ts: t(2), event: 'SubagentStart', session: 's', agent: 'ux', agentId: 'x' },
      { ts: t(3), event: 'SessionEnd', session: 's', reason: 'prompt_input_exit' },
    ];
    const state = buildState(sub, [], { now: start + 5000 });
    assert.equal(state.agents.find((a) => a.name === 'ux')!.status, 'stopped');
  });

  it('ignores a SubagentStop with no matching start, and splits the log by session', () => {
    const t = (s: number) => new Date(start + s * 1000).toISOString();
    const records = [
      { ts: t(0), event: 'SubagentStop', session: 'old', agent: 'ux', agentId: 'ghost' },
      { ts: t(5), event: 'SubagentStart', session: 'new', agent: 'qa', agentId: 'q' },
    ];
    assert.deepEqual(
      sessionsOf(records).map((s) => s.id),
      ['new', 'old'],
    );
    const latest = buildState(records, [], { now: start + 6000 });
    assert.equal(latest.session, 'new');
    assert.deepEqual(
      latest.agents.map((a) => a.name),
      ['qa'],
    );
    const old = buildState(records, [], { now: start + 6000, session: 'old' });
    assert.equal(old.agents.find((a) => a.name === 'ux')!.runs.length, 0);
  });

  it('freezes historical sessions without a finish event, even while another session is live', () => {
    const last = start + 60_000;
    const now = start + 2 * 86_400_000;
    const history = [
      { ts: new Date(start).toISOString(), event: 'UserPromptSubmit', session: 'old' },
      { ts: new Date(last).toISOString(), event: 'PreToolUse', session: 'old', tool: 'Read' },
    ];
    const records = [
      ...history,
      { ts: new Date(now).toISOString(), event: 'UserPromptSubmit', session: 'current' },
    ];
    for (const input of [history, records]) {
      for (const clock of [now, now + 5000]) {
        const state = buildState(input, [], { now: clock, session: 'old' });
        assert.equal(state.end, last);
        assert.equal(state.running, false);
        assert.equal(state.agents[0]!.status, 'quiet');
        assert.equal(state.agents[0]!.runs[0]!.end, undefined, 'do not invent a finish event');
      }
    }
    const current = buildState(records, [], { now: now + 5000, session: 'current' });
    assert.equal(current.running, true);
    assert.equal(current.end, now + 5000);
  });

  it('freezes at the live window boundary and resumes when new activity arrives', () => {
    const records = [
      { ts: new Date(start).toISOString(), event: 'UserPromptSubmit', session: 's' },
    ];
    const now = start + 10 * 60_000;
    assert.equal(buildState(records, [], { now: now - 1 }).end, now - 1);
    const frozen = buildState(records, [], { now });
    assert.equal(frozen.running, false);
    assert.equal(frozen.end, start);
    records.push({ ts: new Date(now).toISOString(), event: 'PostToolUse', session: 's' });
    const resumed = buildState(records, [], { now: now + 1000 });
    assert.equal(resumed.running, true);
    assert.equal(resumed.end, now + 1000);
  });

  it('gives each Devin subagent its own lane, from run_subagent and read_subagent', () => {
    // The order Devin's hooks fire in a real session: a foreground subagent's calls (and its
    // own Stop) come between the run_subagent call and its result; a background one returns
    // at once and its result comes from read_subagent.
    const t = (s: number) => new Date(start + s * 1000).toISOString();
    const d = { session: 'dv', host: 'devin' };
    const records = [
      { ts: t(0), event: 'SessionStart', ...d },
      { ts: t(1), event: 'UserPromptSubmit', ...d },
      { ts: t(2), event: 'PreToolUse', tool: 'todo_write', kind: 'plan', callId: 'c0', ...d },
      {
        ts: t(3),
        event: 'PreToolUse',
        tool: 'run_subagent',
        kind: 'agent',
        callId: 'c1',
        child: 'ux',
        summary: 'ux: Map the flow',
        ...d,
      },
      {
        ts: t(4),
        event: 'PostToolUse',
        tool: 'todo_write',
        kind: 'plan',
        callId: 'c0',
        todos: [{ text: 'Map it', status: 'in_progress' as const }],
        ...d,
      },
      {
        ts: t(5),
        event: 'PreToolUse',
        tool: 'edit',
        kind: 'edit',
        callId: 'r1',
        summary: 'docs/ux/x.md',
        ...d,
      },
      {
        ts: t(6),
        event: 'PostToolUse',
        tool: 'edit',
        kind: 'edit',
        callId: 'r1',
        summary: 'docs/ux/x.md',
        ...d,
      },
      { ts: t(7), event: 'Stop', ...d },
      {
        ts: t(8),
        event: 'PostToolUse',
        tool: 'run_subagent',
        kind: 'agent',
        callId: 'c1',
        subId: 'a1',
        finished: true,
        message: 'Mapped.',
        ...d,
      },
      {
        ts: t(9),
        event: 'PreToolUse',
        tool: 'run_subagent',
        kind: 'agent',
        callId: 'c2',
        child: 'qa',
        background: true,
        summary: 'qa: Check it',
        ...d,
      },
      {
        ts: t(10),
        event: 'PostToolUse',
        tool: 'run_subagent',
        kind: 'agent',
        callId: 'c2',
        subId: 'b1',
        ...d,
      },
      {
        ts: t(11),
        event: 'PreToolUse',
        tool: 'read_subagent',
        kind: 'agent',
        callId: 'c3',
        summary: 'b1',
        ...d,
      },
      {
        ts: t(12),
        event: 'PostToolUse',
        tool: 'read_subagent',
        kind: 'agent',
        callId: 'c3',
        subId: 'b1',
        finished: true,
        failed: true,
        message: 'tool denied',
        ...d,
      },
      { ts: t(13), event: 'Stop', ...d },
    ];
    const state = buildState(records, [], { now: start + 14_000 });
    const lane = (name: string) => state.agents.find((a) => a.name === name)!;
    assert.deepEqual(
      state.agents
        .filter((a) => a.runs.length)
        .map((a) => a.name)
        .sort(),
      ['main', 'qa', 'ux'],
    );
    const ux = lane('ux');
    assert.equal(ux.status, 'done');
    assert.deepEqual(
      [ux.calls, [...ux.files]],
      [1, ['docs/ux/x.md']],
      'the edit was the subagent’s',
    );
    assert.deepEqual(
      [ux.runs[0]!.parent, ux.runs[0]!.task, ux.runs[0]!.message, ux.runs[0]!.end],
      ['main', 'ux: Map the flow', 'Mapped.', start + 8000],
    );
    const qa = lane('qa');
    assert.deepEqual(
      [qa.status, qa.runs[0]!.error, qa.runs[0]!.end],
      ['error', 'tool denied', start + 12_000],
    );
    assert.equal(lane('main').calls, 4, 'todo_write, both run_subagent calls and read_subagent');
    assert.deepEqual(state.plan, [{ text: 'Map it', status: 'in_progress' }]);
    assert.deepEqual(
      state.links.map((l) => `${l.type} ${l.from}>${l.to} ${(l.t1 - start) / 1000}`),
      ['spawn main>ux 3', 'return ux>main 8', 'spawn main>qa 9', 'return qa>main 12'],
    );
    assert.equal(state.running, false);
  });

  it('parses the log, skipping partial lines, and formats times and tokens', () => {
    assert.equal(parseLog('{"ts":"x","event":"Stop"}\n{"ts":\n\n').length, 1);
    assert.equal(clock(65_000), '1:05');
    assert.equal(clock(3_725_000), '1:02:05');
    assert.equal(tokens(950), '950');
    assert.equal(tokens(12_400), '12k');
    assert.equal(tokens(1_320_000), '1.32M');
  });
});

describe('timeline zoom', () => {
  const hour = 3_600_000;

  it('keeps a fixed scale, so the timeline grows as the session does', () => {
    assert.deepEqual(timelineScale(hour, 900, 0.01), { plotW: 36_000, pxPerMs: 0.01 });
    assert.equal(timelineScale(11 * hour, 900, 0.01).plotW, 396_000);
    assert.deepEqual(timelineScale(10_000, 900, 0.01), { plotW: 900, pxPerMs: 0.01 });
  });

  it('squeezes the session into the panel only when asked to fit', () => {
    assert.deepEqual(timelineScale(hour, 900, 'fit'), { plotW: 900, pxPerMs: 900 / hour });
  });

  it('zooms in and out between the whole session and a limit', () => {
    assert.equal(zoomScale(hour, 900, 0.01, 2), 0.02);
    assert.equal(zoomScale(hour, 900, 0.01, 1e6), 0.1);
    assert.equal(zoomScale(hour, 900, 0.01, 1e-9), 900 / hour);
    assert.equal(zoomScale(10_000, 900, 0.01, 0.5), 0.01);
    assert.equal(zoomScale(hour, 900, 'fit', 2), 1800 / hour);
  });

  it('keeps the moment under the pointer in place while zooming', () => {
    assert.equal(anchoredScroll(0, 450, 0.01, 0.02), 450);
    assert.equal(anchoredScroll(450, 450, 0.02, 0.01), 0);
  });

  it('spaces the time labels at least 90px apart', () => {
    assert.equal(tickStep(900 / hour), 600_000);
    assert.equal(tickStep(0.09), 1_000);
    assert.equal(tickStep(900 / (1000 * hour)), 5 * 86_400_000);
  });
});

describe('dashboard server', () => {
  it('reads each agent name, model and first sentence from .claude/agents', () => {
    const agents = readAgents();
    assert.ok(agents.length >= 15);
    const qa = agents.find((a) => a.name === 'qa');
    assert.equal(qa?.model, 'sonnet');
    assert.equal(qa?.description, 'QA reviewer.');
    assert.equal(parseAgentFile('no frontmatter', 'x.md'), undefined);
  });

  it('names the project from package.json, or from the folder without one', () => {
    const dir = temp();
    assert.equal(projectName(dir), basename(dir));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'my-app' }));
    assert.equal(projectName(dir), 'my-app');
  });

  it('follows the log as it grows, holds back a partial line, and notices a rotated file', () => {
    const dir = temp();
    const file = join(dir, 'log.jsonl');
    const tail = follow(file);
    assert.deepEqual(tail.read(), { lines: [], reset: false });
    writeFileSync(file, 'a\nb\npar');
    assert.deepEqual(tail.read(), { lines: ['a', 'b'], reset: false });
    appendFileSync(file, 'tial\n');
    assert.deepEqual(tail.read(), { lines: ['partial'], reset: false });
    writeFileSync(file, 'new\n');
    assert.deepEqual(tail.read(), { lines: ['new'], reset: true });
  });

  it('starts on first viewer and replays for all viewers', async () => {
    const logFile = join(temp(), 'demo.jsonl');
    writeFileSync(logFile, 'previous demo\n');
    const server = createDashboardServer({ logFile, demo: true, pollMs: 20 });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];
    const connect = async () => {
      const res = await fetch(`${base}/api/stream`, { signal: AbortSignal.timeout(8000) });
      const reader = res.body!.getReader();
      readers.push(reader);
      let pending = '';
      const decoder = new TextDecoder();
      return async (needle: string) => {
        while (!pending.includes(needle)) {
          const result = await reader.read();
          assert.equal(result.done, false, `Stream ended before ${needle}`);
          pending += decoder.decode(result.value);
        }
        pending = pending.slice(pending.indexOf(needle) + needle.length);
      };
    };
    try {
      const html = await (await fetch(base)).text();
      assert.ok(html.includes('data-demo="true"'));
      await new Promise((done) => setTimeout(done, 250));
      assert.equal(readFileSync(logFile, 'utf8'), 'previous demo\n', 'no playback before a viewer');

      const first = await connect();
      await first('SessionStart');
      const started = parseLog(readFileSync(logFile, 'utf8'))[0]!.ts;
      const second = await connect();
      await second('SessionStart');
      assert.equal(
        parseLog(readFileSync(logFile, 'utf8'))[0]!.ts,
        started,
        'joining does not restart',
      );
      assert.equal((await fetch(`${base}/api/demo/replay`, { method: 'POST' })).status, 403);
      assert.equal(
        (
          await fetch(`${base}/api/demo/replay`, {
            method: 'POST',
            headers: { 'x-dashboard-demo': 'replay' },
          })
        ).status,
        204,
      );
      await first('event: reset\ndata: []');
      await second('event: reset\ndata: []');
      await first('SessionStart');
      await second('SessionStart');
      const restarted = parseLog(readFileSync(logFile, 'utf8'));
      assert.ok(Date.parse(restarted[0]!.ts) > Date.parse(started));
      assert.equal(restarted.filter((r) => r.event === 'SessionStart').length, 1);
      assert.ok(!readFileSync(logFile, 'utf8').includes('previous demo'));
    } finally {
      await Promise.all(readers.map((reader) => reader.cancel()));
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
    const stopped = readFileSync(logFile, 'utf8');
    await new Promise((done) => setTimeout(done, 250));
    assert.equal(readFileSync(logFile, 'utf8'), stopped, 'closing stops the demo timer');
  });

  it('serves the page, the agents and the stream on localhost, and nothing else', async () => {
    const dir = temp();
    mkdirSync(join(dir, 'agents'));
    writeFileSync(
      join(dir, 'agents/ux.md'),
      '---\nname: ux\nmodel: sonnet\ndescription: UX specialist. More.\n---\n',
    );
    const logFile = join(dir, 'activity.jsonl');
    writeFileSync(
      logFile,
      `${JSON.stringify({ ts: new Date().toISOString(), event: 'SessionStart', session: 's' })}\n`,
    );
    const server = createDashboardServer({ logFile, agentsDir: join(dir, 'agents'), pollMs: 50 });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const page = await fetch(`${base}/`);
      assert.equal(page.status, 200);
      const html = await page.text();
      assert.ok(html.includes(`<title>Agents · ${projectName()}</title>`));
      assert.ok(!html.includes('{{project}}'));
      assert.ok(html.includes('data-demo="false"'));
      assert.equal(
        (await fetch(`${base}/model.js`)).headers.get('content-type'),
        'text/javascript; charset=utf-8',
      );
      assert.equal((await fetch(`${base}/../package.json`)).status, 404);
      assert.equal((await fetch(`${base}/server.ts`)).status, 404);
      assert.equal((await fetch(`${base}/`, { method: 'POST' })).status, 405);
      assert.equal(
        (
          await fetch(`${base}/api/demo/replay`, {
            method: 'POST',
            headers: { 'x-dashboard-demo': 'replay' },
          })
        ).status,
        405,
      );
      assert.deepEqual(await (await fetch(`${base}/api/agents`)).json(), [
        {
          name: 'ux',
          model: 'sonnet',
          description: 'UX specialist.',
          file: '.claude/agents/ux.md',
        },
      ]);

      const controller = new AbortController();
      const res = await fetch(`${base}/api/stream`, { signal: controller.signal });
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let text = '';
      const readUntil = async (needle: string) => {
        while (!text.includes(needle)) text += decoder.decode((await reader.read()).value);
      };
      await readUntil('event: reset');
      await readUntil('SessionStart');
      appendFileSync(
        logFile,
        `${JSON.stringify({ ts: new Date().toISOString(), event: 'Stop', session: 's' })}\n`,
      );
      await readUntil('event: append');
      await readUntil('Stop');
      await reader.cancel();
      controller.abort();
    } finally {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
  });
});
