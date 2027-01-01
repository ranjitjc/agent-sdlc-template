// A made-up run of the agent team, for `pnpm agents:dashboard --demo`: the Orchestrator
// plans a small feature and runs the specialists in the order docs/guides/how-the-agents-work.md
// and docs/guides/checkpoints.md set, some of them side by side, stopping at your checkpoints,
// with failed checks, a QA fix and a permission prompt along the way. The records have the
// same shape as the ones .claude/hooks/activity-log.mjs writes. None of it is real work.
import { appendFileSync } from 'node:fs';

type Rec = Record<string, unknown> & { ts: string; event: string };
type Step = [tool: string, summary: string, fail?: string];

const SESSION = 'demo-session';
const MAIN = 'orchestrator';
const BRIEFS = 'docs/briefs/password-reset/agents';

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
  'QA check of the requirements',
  'Map the password reset flow, states and copy',
  'Spec the components for the password reset screens',
  'Design the password reset screens',
  'Review the designs (Design Systems, then QA)',
  'Decide how reset links are made and stored (ADR and milestones)',
  'Code Reviewer check of the ADR',
  'M1: build the server side of password reset',
  'M2: build the web screens',
  'M2: write the end-to-end tests',
  'Review the code',
  'QA verdict, with any fixes re-checked',
];

type Job = {
  id: string; // the subagent's id is `demo-<id>`
  agent: string;
  after: string[]; // the runs and checkpoints that must finish first
  secs: number;
  task: string;
  steps: Step[];
  tokens: number;
  message: string;
  step?: number; // the plan step this run works on
  finishes?: false; // a later run completes the step
  permission?: string; // a permission prompt before the Orchestrator starts it
};

/** One of your sign-offs: the Orchestrator ends its turn and waits for your answer. */
type Checkpoint = { checkpoint: string; after: string[]; message: string; wait: number };

// In dependency order. Reviewers never review their own work, Backend Build settles the
// API before Frontend Build and Test Author run side by side, and no code starts before
// you approve the ADRs, the milestones and the designs.
const FLOW: (Job | Checkpoint)[] = [
  {
    checkpoint: 'plan',
    after: [],
    wait: 28,
    message:
      'Checkpoint 1: Risky tier (password reset is sign-in security), 13 steps, two milestones. Approve the plan?',
  },
  {
    id: 'requirements',
    agent: 'requirements',
    after: ['plan'],
    secs: 150,
    task: 'Requirements for password reset',
    tokens: 412_000,
    step: 0,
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
    id: 'qa-requirements',
    agent: 'qa',
    after: ['requirements'],
    secs: 90,
    task: 'Check the password reset requirements',
    tokens: 210_000,
    step: 1,
    message: 'PASS: every requirement is testable and traced to a user story.',
    steps: [
      ['Read', 'docs/requirements/password-reset/functional.md'],
      ['Read', 'docs/requirements/password-reset/user-stories.md'],
      ['Write', 'docs/qa/password-reset/reviews/requirements.md'],
    ],
  },
  {
    checkpoint: 'requirements-approved',
    after: ['qa-requirements'],
    wait: 40,
    message:
      'Checkpoint 2: QA passed the requirements. Do you approve the acceptance criteria and edge cases?',
  },
  {
    id: 'ux',
    agent: 'ux',
    after: ['requirements-approved'],
    secs: 170,
    task: 'Password reset flow, states and copy',
    tokens: 655_000,
    step: 2,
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
    id: 'architect',
    agent: 'architect',
    after: ['requirements-approved'],
    secs: 140,
    task: 'ADR and milestones for reset links',
    tokens: 380_000,
    step: 6,
    message:
      'ADR 0002: single-use reset tokens, hashed, valid for 30 minutes. Milestones: M1 server, M2 screens and e2e tests.',
    steps: [
      ['Read', 'docs/adr/0001-stack.md'],
      ['Read', 'apps/api/src/db/schema.ts'],
      ['Grep', '"retention" in docs/requirements'],
      ['Write', 'docs/adr/0002-password-reset-tokens.md'],
      ['Write', 'docs/architecture/password-reset/milestones.md'],
      ['Edit', 'docs/architecture/overview.md'],
    ],
  },
  {
    id: 'code-reviewer-adr',
    agent: 'code-reviewer',
    after: ['architect'],
    secs: 80,
    task: 'Review ADR 0002 and the milestones',
    tokens: 160_000,
    step: 7,
    message: 'APPROVED: ADR 0002 meets NFR-2 (expiry) and NFR-3 (no account enumeration).',
    steps: [
      ['Read', 'docs/adr/0002-password-reset-tokens.md'],
      ['Read', 'docs/requirements/password-reset/non-functional.md'],
      ['Write', 'docs/reviews/design/06-code-reviewer-adr-0002.md'],
    ],
  },
  {
    id: 'design-systems-spec',
    agent: 'design-systems',
    after: ['ux'],
    secs: 110,
    task: 'Component spec for password reset',
    tokens: 298_000,
    step: 3,
    message: 'Password reset uses TextInput, Button and Banner; no new components.',
    steps: [
      ['Read', 'docs/ux/password-reset/states.md'],
      ['Read', 'docs/design-system/components.md'],
      ['Write', 'docs/design-system/features/password-reset.md'],
    ],
  },
  {
    id: 'ui',
    agent: 'ui',
    after: ['design-systems-spec'],
    secs: 160,
    task: 'Password reset screens',
    tokens: 870_000,
    step: 4,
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
    id: 'design-systems-review',
    agent: 'design-systems',
    after: ['ui'],
    secs: 60,
    task: 'Review the password reset screens against the system',
    tokens: 120_000,
    step: 5,
    finishes: false,
    message: 'The screens use TextInput, Button and Banner as specified; nothing new to add.',
    steps: [
      ['Read', 'docs/ui/password-reset/new-password.html'],
      ['Read', 'docs/design-system/features/password-reset.md'],
      ['Write', 'docs/reviews/design/09-design-systems-screens.md'],
    ],
  },
  {
    id: 'qa-designs',
    agent: 'qa',
    after: ['design-systems-review'],
    secs: 100,
    task: 'Check the password reset designs',
    tokens: 330_000,
    step: 5,
    message: 'PASS: every state and the copy deck match; the axe scan is clean on all 3 screens.',
    steps: [
      ['Read', 'docs/ux/password-reset/states.md'],
      ['Write', 'tests/qa/password-reset/password-reset.spec.ts'],
      ['Bash', 'npm --prefix tests/qa run qa -- password-reset --designs'],
      ['Write', 'docs/qa/password-reset/reviews/designs.md'],
    ],
  },
  {
    checkpoint: 'build-approved',
    after: ['code-reviewer-adr', 'qa-designs'],
    wait: 45,
    message:
      'Checkpoint 3: the Code Reviewer approved ADR 0002 and the milestones, and QA passed the designs. May M1 start?',
  },
  {
    id: 'backend-build',
    agent: 'backend-build',
    after: ['build-approved'],
    secs: 260,
    task: 'M1: server side of password reset',
    tokens: 1_420_000,
    step: 8,
    message: 'M1: added the reset endpoints, the token store and 11 tests; all checks pass.',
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
    id: 'code-reviewer-m1',
    agent: 'code-reviewer',
    after: ['backend-build'],
    secs: 90,
    task: 'Review M1',
    tokens: 220_000,
    message:
      'APPROVED: M1 follows ADR 0002; reset tokens are hashed and compared in constant time.',
    steps: [
      ['Bash', 'git diff main...HEAD'],
      ['Bash', 'pnpm test'],
      ['Write', 'docs/reviews/develop/12-code-reviewer-m1.md'],
    ],
  },
  {
    checkpoint: 'm1-approved',
    after: ['code-reviewer-m1'],
    wait: 35,
    message:
      'Checkpoint 4 (M1): the server side is built, reviewed and every check passes. Continue with M2?',
  },
  {
    id: 'frontend-build',
    agent: 'frontend-build',
    after: ['m1-approved'],
    secs: 300,
    task: 'M2: web screens for password reset',
    tokens: 2_050_000,
    step: 9,
    message: 'M2: password reset screens, built from the design-system components; 23 tests pass.',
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
    id: 'test-author',
    agent: 'test-author',
    after: ['m1-approved'],
    secs: 220,
    task: 'M2: end-to-end tests for password reset',
    tokens: 760_000,
    step: 10,
    message: 'Four e2e scenarios for password reset, one per user story, in its own worktree.',
    steps: [
      ['Read', 'docs/requirements/password-reset/user-stories.md'],
      ['Read', 'e2e/tests/sign-in.spec.ts'],
      ['Write', 'e2e/tests/password-reset.spec.ts'],
      ['Bash', 'pnpm typecheck'],
    ],
  },
  {
    id: 'housekeeping-merge',
    agent: 'housekeeping',
    after: ['frontend-build', 'test-author'],
    secs: 40,
    task: 'Merge the Test Author worktree',
    tokens: 60_000,
    message:
      'Merged worktree-test-author-password-reset into feature/password-reset; no conflicts.',
    steps: [['Bash', 'git merge --no-ff worktree-test-author-password-reset']],
  },
  {
    id: 'code-reviewer-code',
    agent: 'code-reviewer',
    after: ['housekeeping-merge'],
    secs: 150,
    task: 'Review M2 and the whole branch',
    tokens: 540_000,
    step: 11,
    message:
      'APPROVED: M2 matches the designs and the API; the e2e tests cover all 4 user stories.',
    steps: [
      ['Bash', 'git diff main...HEAD'],
      ['Bash', 'pnpm test'],
      ['Read', 'apps/web/src/screens/NewPassword.tsx'],
      ['Write', 'docs/reviews/develop/16-code-reviewer-m2.md'],
    ],
  },
  {
    id: 'qa-verdict',
    agent: 'qa',
    after: ['code-reviewer-code'],
    secs: 180,
    task: 'QA verdict on password reset',
    tokens: 690_000,
    step: 12,
    finishes: false,
    message:
      'PASS WITH FIXES: the new-password error text is 3.9:1, not color-text-strong as designed. Owner: Frontend Build.',
    steps: [
      ['Read', 'docs/requirements/password-reset/user-stories.md'],
      ['Bash', 'npm --prefix tests/qa run qa -- password-reset', 'Exit code 1'],
      ['Bash', 'pnpm test:e2e -- password-reset'],
      ['Write', 'docs/qa/password-reset/reviews/2026-12-17.md'],
    ],
  },
  {
    id: 'frontend-build-fix',
    agent: 'frontend-build',
    after: ['qa-verdict'],
    permission: 'Claude needs your permission to use Agent',
    secs: 80,
    task: 'Fix the QA finding on the new-password screen',
    tokens: 180_000,
    step: 12,
    finishes: false,
    message: 'The error text now uses color-text-strong (7.1:1); web tests pass.',
    steps: [
      ['Read', 'docs/qa/password-reset/reviews/2026-12-17.md'],
      ['Edit', 'apps/web/src/screens/NewPassword.tsx'],
      ['Bash', 'Run web tests: pnpm --filter web test'],
    ],
  },
  {
    id: 'code-reviewer-fix',
    agent: 'code-reviewer',
    after: ['frontend-build-fix'],
    secs: 60,
    task: 'Re-check the QA fix',
    tokens: 90_000,
    step: 12,
    finishes: false,
    message: 'APPROVED: the fix changes one token in NewPassword.tsx; all checks pass.',
    steps: [
      ['Bash', 'git diff HEAD~1'],
      ['Bash', 'pnpm test'],
      ['Write', 'docs/reviews/develop/19-code-reviewer-fix.md'],
    ],
  },
  {
    id: 'qa-recheck',
    agent: 'qa',
    after: ['code-reviewer-fix'],
    secs: 90,
    task: 'Re-check password reset',
    tokens: 240_000,
    step: 12,
    message: 'PASS: the error text is 7.1:1 and every check passes.',
    steps: [
      ['Bash', 'npm --prefix tests/qa run qa -- password-reset'],
      ['Write', 'docs/qa/password-reset/reviews/2026-12-17-recheck.md'],
    ],
  },
];

/** When the Orchestrator has taken in a run's report and can brief the next one. */
const HANDOFF = 10;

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

  // Schedule every run after what it depends on, and every checkpoint after its work.
  const ready = new Map<string, number>();
  const runs: (Job & { start: number; end: number })[] = [];
  const stops: { sec: number; resume: number; message: string }[] = [];
  for (const item of FLOW) {
    const after = Math.max(30, ...item.after.map((id) => ready.get(id) ?? Infinity));
    if (!Number.isFinite(after)) throw new Error(`Demo step runs before what it needs`);
    if ('checkpoint' in item) {
      const sec = after + 2;
      stops.push({ sec, resume: sec + item.wait, message: item.message });
      ready.set(item.checkpoint, sec + item.wait);
    } else {
      const start = after + HANDOFF + (item.permission ? 25 : 0);
      runs.push({ ...item, start, end: start + item.secs });
      ready.set(item.id, start + item.secs + 2);
    }
  }
  const todos = (sec: number) =>
    PLAN.map((text, i) => {
      const work = runs.filter((r) => r.step === i);
      const status = work.some((r) => r.finishes !== false && r.end <= sec)
        ? 'completed'
        : work.some((r) => r.start - 3 <= sec)
          ? 'in_progress'
          : 'pending';
      return { text, status };
    });
  const planned = new Set<number>();
  const plan = (sec: number) => {
    if (planned.has(sec)) return;
    planned.add(sec);
    tool(sec, MAIN, undefined, ['TodoWrite', `${PLAN.length} steps`], {}, 1);
    out.at(-1)!.todos = todos(sec);
  };

  push(0, { event: 'SessionStart', agent: MAIN, source: 'startup' });
  push(3, { event: 'UserPromptSubmit', agent: MAIN });
  tool(6, MAIN, undefined, ['Read', 'docs/briefs/password-reset.md']);
  tool(14, MAIN, undefined, ['Read', 'docs/guides/agents.md']);
  plan(28);

  for (const { sec, resume, message } of stops) {
    push(sec, { event: 'Stop', agent: MAIN, message });
    push(resume, { event: 'UserPromptSubmit', agent: MAIN });
  }

  for (const [n, job] of runs.entries()) {
    const id = `demo-${job.id}`;
    if (job.permission) {
      push(job.start - 21, {
        event: 'Notification',
        agent: MAIN,
        kind: 'permission_prompt',
        message: job.permission,
      });
    }
    tool(job.start - 6, MAIN, undefined, [
      'Write',
      `${BRIEFS}/${String(n + 1).padStart(2, '0')}-${job.id}.md`,
    ]);
    plan(job.start - 3);
    const spawnId = `demo-call-${++call}`;
    const spawn = {
      agent: MAIN,
      tool: 'Agent',
      kind: 'agent',
      callId: spawnId,
      summary: `${job.agent}: ${job.task}`,
    };
    push(job.start - 1, { event: 'PreToolUse', ...spawn, child: job.agent });
    push(job.start, { event: 'SubagentStart', agent: job.agent, agentId: id });
    const gap = job.secs / (job.steps.length + 1);
    job.steps.forEach((step, k) => {
      tool(
        job.start + gap * (k + 0.6),
        job.agent,
        id,
        step,
        {},
        Math.min(gap * 0.6, step[0] === 'Bash' ? 40 : 6),
      );
    });
    push(job.end, {
      event: 'SubagentStop',
      agent: job.agent,
      agentId: id,
      message: job.message,
      tokens: job.tokens,
    });
    push(job.end + 1, { event: 'PostToolUse', ...spawn, ms: (job.secs + 2) * 1000 });
    if (job.step !== undefined) plan(job.end + 2);
  }

  const last = Math.max(...runs.map((r) => r.end));
  push(last + 6, {
    event: 'Stop',
    agent: MAIN,
    message:
      'Checkpoint 4 (M2): password reset is built, reviewed and through QA, and the QA fix is re-checked. Ready for your review.',
    tokens: 1_310_000,
  });

  for (const r of out) for (const k of Object.keys(r)) if (r[k] === undefined) delete r[k];
  return out.sort((a, b) => a.ts.localeCompare(b.ts));
}

/** Append the run to `file` as it "happens", 20 times faster than real. */
export function startDemo(file: string, speed = 20) {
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
