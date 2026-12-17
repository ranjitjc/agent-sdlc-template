// A made-up run of the agent team, for `pnpm agents:dashboard --demo`: the Chief of Staff
// plans a small feature and runs the specialists, some of them side by side, with a
// failed check, a fix and a permission prompt along the way. The records have the same
// shape as the ones .claude/hooks/activity-log.mjs writes. None of it is real work.
import { appendFileSync } from 'node:fs';

type Rec = Record<string, unknown> & { ts: string; event: string };
type Step = [tool: string, summary: string, fail?: string];

const SESSION = 'demo-session';
const MAIN = 'chief-of-staff';

const KIND: Record<string, string> = {
  Read: 'read',
  Grep: 'read',
  Glob: 'read',
  Write: 'edit',
  Edit: 'edit',
  Bash: 'run',
  WebFetch: 'web',
  Agent: 'agent',
  TodoWrite: 'plan',
};

const PLAN = [
  'Write the requirements for resetting a forgotten password',
  'Map the password reset flow, states and copy',
  'Spec the components for the password reset screens',
  'Design the password reset screens',
  'Decide how reset links are made and stored (ADR)',
  'Build the server side of password reset',
  'Write the end-to-end tests',
  'Build the web screens',
  'Review the code',
  'QA verdict',
];

type Job = {
  agent: string;
  at: number; // seconds into the run
  secs: number;
  task: string;
  steps: Step[];
  tokens: number;
  message: string;
  done?: number; // plan step this run completes
};

const JOBS: Job[] = [
  {
    agent: 'requirements',
    at: 40,
    secs: 150,
    task: 'Requirements for password reset',
    tokens: 412_000,
    done: 0,
    message:
      'Wrote 6 functional and 3 non-functional requirements and 4 user stories for password reset.',
    steps: [
      ['Read', 'docs/briefs/password-reset.md'],
      ['Read', 'docs/requirements/sign-in/functional.md'],
      ['Grep', '"password-reset" in docs'],
      ['Write', 'docs/requirements/password-reset/functional.md'],
      ['Write', 'docs/requirements/password-reset/non-functional.md'],
      ['Write', 'docs/requirements/password-reset/user-stories.md'],
      ['Edit', 'docs/requirements/password-reset/traceability.md'],
    ],
  },
  {
    agent: 'ux',
    at: 200,
    secs: 170,
    task: 'Password reset flow, states and copy',
    tokens: 655_000,
    done: 1,
    message: 'Flow, 9 states and the copy deck for password reset are in docs/ux/password-reset/.',
    steps: [
      ['Read', 'docs/requirements/password-reset/user-stories.md'],
      ['Read', 'docs/ux/sign-in/flow.md'],
      ['Write', 'docs/ux/password-reset/flow.md'],
      ['Write', 'docs/ux/password-reset/states.md'],
      ['Write', 'docs/ux/password-reset/copy-deck.md'],
      ['Edit', 'docs/ux/password-reset/flow.md'],
    ],
  },
  {
    agent: 'architect',
    at: 210,
    secs: 140,
    task: 'ADR for reset links',
    tokens: 380_000,
    done: 4,
    message: 'ADR 0002: single-use reset tokens, hashed, valid for 30 minutes.',
    steps: [
      ['Read', 'docs/adr/0001-stack.md'],
      ['Read', 'apps/api/src/db/schema.ts'],
      ['Grep', '"retention" in docs/requirements'],
      ['Write', 'docs/adr/0002-password-reset-tokens.md'],
      ['Edit', 'docs/architecture/overview.md'],
    ],
  },
  {
    agent: 'design-systems',
    at: 385,
    secs: 110,
    task: 'Component spec for password reset',
    tokens: 298_000,
    done: 2,
    message: 'Password reset uses TextInput, Button and Banner; no new components.',
    steps: [
      ['Read', 'docs/ux/password-reset/states.md'],
      ['Read', 'docs/design-system/components.md'],
      ['Write', 'docs/design-system/features/password-reset.md'],
    ],
  },
  {
    agent: 'ui',
    at: 505,
    secs: 160,
    task: 'Password reset screens',
    tokens: 870_000,
    done: 3,
    message: 'Three HTML screens with every state are in docs/ui/password-reset/.',
    steps: [
      ['Read', 'docs/design-system/features/password-reset.md'],
      ['Read', 'docs/ux/password-reset/copy-deck.md'],
      ['Write', 'docs/ui/password-reset/request.html'],
      ['Write', 'docs/ui/password-reset/new-password.html'],
      ['Write', 'docs/ui/password-reset/states.html'],
    ],
  },
  {
    agent: 'backend-build',
    at: 680,
    secs: 260,
    task: 'Server side of password reset',
    tokens: 1_420_000,
    done: 5,
    message: 'Added the reset endpoints, the token store and 11 tests; all checks pass.',
    steps: [
      ['Read', 'docs/adr/0002-password-reset-tokens.md'],
      ['Read', 'packages/shared/src/api.ts'],
      ['Edit', 'packages/shared/src/api.ts'],
      ['Write', 'apps/api/src/password-reset.ts'],
      ['Write', 'apps/api/src/password-reset.test.ts'],
      ['Bash', 'Run API tests: pnpm --filter api test', 'Exit code 1'],
      ['Edit', 'apps/api/src/password-reset.ts'],
      ['Bash', 'Run API tests: pnpm --filter api test'],
      ['Bash', 'Typecheck: pnpm typecheck'],
    ],
  },
  {
    agent: 'test-author',
    at: 690,
    secs: 220,
    task: 'End-to-end tests for password reset',
    tokens: 760_000,
    done: 6,
    message: 'Four e2e scenarios for password reset, one per user story.',
    steps: [
      ['Read', 'docs/requirements/password-reset/user-stories.md'],
      ['Read', 'e2e/tests/sign-in.spec.ts'],
      ['Write', 'e2e/tests/password-reset.spec.ts'],
      ['Bash', 'pnpm typecheck'],
    ],
  },
  {
    agent: 'frontend-build',
    at: 955,
    secs: 300,
    task: 'Web screens for password reset',
    tokens: 2_050_000,
    done: 7,
    message: 'Password reset screens, built from the design-system components; 23 tests pass.',
    steps: [
      ['Read', 'docs/ui/password-reset/request.html'],
      ['Read', 'packages/design-system/src/TextInput.tsx'],
      ['Write', 'apps/web/src/screens/RequestReset.tsx'],
      ['Write', 'apps/web/src/screens/RequestReset.test.tsx'],
      ['Write', 'apps/web/src/screens/NewPassword.tsx'],
      ['Bash', 'Run web tests: pnpm --filter web test', 'Exit code 1'],
      ['Edit', 'apps/web/src/screens/NewPassword.tsx'],
      ['Bash', 'Run web tests: pnpm --filter web test'],
      ['Bash', 'Lint: pnpm lint'],
    ],
  },
  {
    agent: 'code-reviewer',
    at: 1270,
    secs: 150,
    task: 'Review the password reset code',
    tokens: 540_000,
    done: 8,
    message: 'APPROVED: matches ADR 0002 and the API change; two small notes for later.',
    steps: [
      ['Bash', 'git diff main...HEAD'],
      ['Bash', 'pnpm test'],
      ['Read', 'apps/api/src/password-reset.ts'],
      ['Write', 'docs/reviews/2026-12-17-password-reset-code.md'],
    ],
  },
  {
    agent: 'qa',
    at: 1435,
    secs: 180,
    task: 'QA verdict on password reset',
    tokens: 690_000,
    done: 9,
    message: 'PASS WITH FIXES: one contrast issue on the new-password screen, owner UI.',
    steps: [
      ['Read', 'docs/ux/password-reset/states.md'],
      ['Write', 'tests/qa/password-reset/password-reset.spec.ts'],
      ['Bash', 'npm --prefix tests/qa run qa -- password-reset', 'Exit code 1'],
      ['Bash', 'npm --prefix tests/qa run qa -- password-reset'],
      ['Write', 'docs/qa/password-reset/reviews/2026-12-17.md'],
    ],
  },
];

/** The whole made-up run, with times `speed` times faster than real. */
export function demoRecords(start: number, speed = 1): Rec[] {
  const out: Rec[] = [];
  let call = 0;
  const at = (sec: number) => new Date(start + (sec * 1000) / speed).toISOString();
  const push = (sec: number, rec: Record<string, unknown> & { event: string }) =>
    out.push({ ts: at(sec), session: SESSION, ...rec } as Rec);
  const tool = (
    sec: number,
    agent: string,
    agentId: string | undefined,
    [name, summary, fail]: Step,
    extra: Record<string, unknown> = {},
    secs = 4,
  ) => {
    const callId = `demo-call-${++call}`;
    const base = { agent, agentId, tool: name, kind: KIND[name] ?? 'other', callId, summary };
    push(sec, { event: 'PreToolUse', ...base, ...extra });
    if (fail)
      push(sec + secs, { event: 'PostToolUseFailure', ...base, error: fail, ms: secs * 1000 });
    else push(sec + secs, { event: 'PostToolUse', ...base, ms: secs * 1000, ...extra });
    return callId;
  };
  const todos = (done: Set<number>, current: Set<number>) =>
    PLAN.map((text, i) => ({
      text,
      status: done.has(i) ? 'completed' : current.has(i) ? 'in_progress' : 'pending',
    }));

  push(0, { event: 'SessionStart', agent: MAIN, source: 'startup' });
  push(3, { event: 'UserPromptSubmit', agent: MAIN });
  tool(6, MAIN, undefined, ['Read', 'docs/briefs/password-reset.md']);
  tool(14, MAIN, undefined, ['Read', 'docs/guides/agents.md']);
  const done = new Set<number>();
  const current = new Set<number>();
  tool(28, MAIN, undefined, ['TodoWrite', `${PLAN.length} steps`], {}, 1);
  out.at(-1)!.todos = todos(done, current);

  for (const [j, job] of JOBS.entries()) {
    const id = `demo-agent-${j + 1}`;
    if (job.done !== undefined) current.add(job.done);
    const spawnId = `demo-call-${++call}`;
    const spawn = {
      agent: MAIN,
      tool: 'Agent',
      kind: 'agent',
      callId: spawnId,
      summary: `${job.agent}: ${job.task}`,
    };
    push(job.at - 2, { event: 'PreToolUse', ...spawn, child: job.agent });
    push(job.at, { event: 'SubagentStart', agent: job.agent, agentId: id });
    const gap = job.secs / (job.steps.length + 1);
    job.steps.forEach((step, k) => {
      tool(
        job.at + gap * (k + 0.6),
        job.agent,
        id,
        step,
        {},
        Math.min(gap * 0.6, step[0] === 'Bash' ? 40 : 6),
      );
    });
    const end = job.at + job.secs;
    push(end, {
      event: 'SubagentStop',
      agent: job.agent,
      agentId: id,
      message: job.message,
      tokens: job.tokens,
    });
    push(end + 1, { event: 'PostToolUse', ...spawn, ms: (job.secs + 3) * 1000 });
    if (job.done !== undefined) {
      current.delete(job.done);
      done.add(job.done);
    }
    tool(end + 3, MAIN, undefined, ['TodoWrite', `${PLAN.length} steps`], {}, 1);
    out.at(-1)!.todos = todos(done, current);
  }

  // The fix QA asked for, after a permission prompt.
  push(1620, {
    event: 'Notification',
    agent: MAIN,
    kind: 'permission_prompt',
    message: 'Claude needs your permission to use Agent',
  });
  const fix: Job = {
    agent: 'ui',
    at: 1650,
    secs: 70,
    task: 'Fix contrast on the new-password screen',
    tokens: 140_000,
    message: 'New-password screen now uses color-text-strong; contrast 7.1:1.',
    steps: [
      ['Read', 'docs/qa/password-reset/reviews/2026-12-17.md'],
      ['Edit', 'docs/ui/password-reset/new-password.html'],
    ],
  };
  const spawnId = `demo-call-${++call}`;
  const spawn = {
    agent: MAIN,
    tool: 'Agent',
    kind: 'agent',
    callId: spawnId,
    summary: `ui: ${fix.task}`,
  };
  push(fix.at - 2, { event: 'PreToolUse', ...spawn, child: 'ui' });
  push(fix.at, { event: 'SubagentStart', agent: 'ui', agentId: 'demo-agent-fix' });
  fix.steps.forEach((step, k) => tool(fix.at + 15 + k * 25, 'ui', 'demo-agent-fix', step));
  push(fix.at + fix.secs, {
    event: 'SubagentStop',
    agent: 'ui',
    agentId: 'demo-agent-fix',
    message: fix.message,
    tokens: fix.tokens,
  });
  push(fix.at + fix.secs + 1, { event: 'PostToolUse', ...spawn, ms: (fix.secs + 3) * 1000 });
  push(1740, {
    event: 'Stop',
    agent: MAIN,
    message:
      'Password reset is built, reviewed and through QA; the one QA fix is done. Ready for your review.',
    tokens: 1_310_000,
  });

  for (const r of out) for (const k of Object.keys(r)) if (r[k] === undefined) delete r[k];
  return out.sort((a, b) => a.ts.localeCompare(b.ts));
}

/** Append the run to `file` as it "happens", 15 times faster than real. */
export function startDemo(file: string, speed = 15) {
  const start = Date.now();
  const records = demoRecords(start, speed);
  let next = 0;
  const timer = setInterval(() => {
    const now = Date.now();
    let chunk = '';
    while (next < records.length && Date.parse(records[next]!.ts) <= now) {
      chunk += `${JSON.stringify(records[next])}\n`;
      next += 1;
    }
    if (chunk) appendFileSync(file, chunk);
    if (next >= records.length) clearInterval(timer);
  }, 200);
  timer.unref();
  return timer;
}
