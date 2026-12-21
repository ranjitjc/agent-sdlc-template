// @ts-check
// Turns the activity log (.claude/logs/activity.jsonl, one record per line, written by
// .claude/hooks/activity-log.mjs) into what the dashboard shows: one entry per agent with
// its status, runs, counts, plan and log, the links between agents, and the overall
// progress. Plain JavaScript so the browser can load it as is; the tests import it too.

/** @typedef {{ ts: string, event: string, session?: string, agent?: string, agentId?: string, tool?: string, kind?: string, callId?: string, summary?: string, ms?: number, error?: string, interrupted?: boolean, child?: string, todos?: Todo[], message?: string, tokens?: number, reason?: string, source?: string, model?: string }} LogRecord */
/** @typedef {{ text: string, status: 'pending' | 'in_progress' | 'completed' }} Todo */
/** @typedef {{ name: string, model?: string, description?: string, file?: string }} AgentDef */
/** @typedef {{ id: string, start: number, end?: number, status: 'running' | 'done' | 'error' | 'stopped', task?: string, parent?: string, message?: string, tokens?: number, error?: string }} Run */
/** @typedef {{ t: number, kind: string, tool?: string, summary?: string, failed?: boolean, error?: string }} Mark */
/** @typedef {{ from: string, to: string, t0: number, t1: number, type: 'spawn' | 'return' }} Link */

/** The SDLC phases, in order, and which phase each agent in .claude/agents works in. */
export const PHASES = ['Coordinate', 'Define', 'Design', 'Develop', 'Verify', 'Release', 'Operate'];
export const AGENT_PHASE = {
  main: 'Coordinate',
  'chief-of-staff': 'Coordinate',
  housekeeping: 'Coordinate',
  requirements: 'Define',
  ux: 'Design',
  'design-systems': 'Design',
  ui: 'Design',
  architect: 'Design',
  'backend-build': 'Develop',
  'frontend-build': 'Develop',
  'test-author': 'Develop',
  'code-reviewer': 'Develop',
  qa: 'Verify',
  release: 'Release',
  'release-reviewer': 'Release',
  operations: 'Operate',
};

/** A running agent with no new log line for this long is shown as quiet. */
export const QUIET_MS = 5 * 60 * 1000;
/** How long after an Agent tool call its subagent may start and still count as its child. */
const SPAWN_WINDOW_MS = 2 * 60 * 1000;

/** Main-session records have no agentId; their agent is the one set with --agent, if any. */
export function agentKey(/** @type {LogRecord} */ record) {
  return record.agent || 'main';
}

/** Parse the log file's text. Bad or partial lines are skipped. */
export function parseLog(/** @type {string} */ text) {
  /** @type {LogRecord[]} */
  const records = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line);
      if (record && typeof record.ts === 'string' && typeof record.event === 'string') {
        records.push(record);
      }
    } catch {
      // a line that is still being written
    }
  }
  return records;
}

/** The sessions in the log, most recently active first. */
export function sessionsOf(/** @type {LogRecord[]} */ records) {
  /** @type {Map<string, { id: string, start: number, last: number, agent: string, ended: boolean, events: number }>} */
  const sessions = new Map();
  for (const r of records) {
    if (!r.session) continue;
    const t = Date.parse(r.ts);
    let s = sessions.get(r.session);
    if (!s) {
      s = { id: r.session, start: t, last: t, agent: 'main', ended: false, events: 0 };
      sessions.set(r.session, s);
    }
    s.events += 1;
    s.start = Math.min(s.start, t);
    s.last = Math.max(s.last, t);
    if (!r.agentId && r.agent) s.agent = r.agent;
    if (r.event === 'SessionEnd') s.ended = true;
  }
  return [...sessions.values()].sort((a, b) => b.last - a.last);
}

function phaseOf(/** @type {string} */ name) {
  return /** @type {Record<string, string>} */ (AGENT_PHASE)[name] ?? 'Other';
}

function newAgent(/** @type {string} */ name, /** @type {AgentDef | undefined} */ def) {
  return {
    name,
    model: def?.model,
    description: def?.description,
    defined: Boolean(def),
    phase: phaseOf(name),
    /** @type {Run[]} */ runs: [],
    /** @type {Mark[]} */ marks: [],
    /** @type {LogRecord[]} */ log: [],
    calls: 0,
    failed: 0,
    /** @type {Set<string>} */ files: new Set(),
    /** @type {Todo[] | undefined} */ todos: undefined,
    /** @type {Map<string, LogRecord>} */ pending: new Map(),
    /** @type {LogRecord | undefined} */ current: undefined,
    /** @type {{ t: number, message?: string } | undefined} */ waiting: undefined,
    /** @type {number | undefined} */ firstTs: undefined,
    /** @type {number | undefined} */ lastTs: undefined,
    /** @type {number | undefined} */ tokens: undefined,
    /** @type {string | undefined} */ lastMessage: undefined,
    /** @type {string} */ status: 'idle',
    /** @type {number | null} */ progress: null,
  };
}

/** @typedef {ReturnType<typeof newAgent>} AgentState */

/**
 * Build the dashboard's state from the log.
 * @param {LogRecord[]} records
 * @param {AgentDef[]} defs the agents in .claude/agents, so idle ones show too
 * @param {{ now?: number, session?: string }} [options] session: an id, or 'all'
 */
export function buildState(records, defs = [], options = {}) {
  const now = options.now ?? Date.now();
  const session = options.session ?? sessionsOf(records)[0]?.id ?? 'all';
  const events = (session === 'all' ? records : records.filter((r) => r.session === session))
    .map((r, i) => ({ r, i, t: Date.parse(r.ts) }))
    .filter((x) => !Number.isNaN(x.t))
    .sort((a, b) => a.t - b.t || a.i - b.i);

  /** @type {Map<string, AgentState>} */
  const agents = new Map();
  for (const def of defs) agents.set(def.name, newAgent(def.name, def));
  const ensure = (/** @type {string} */ name) => {
    let a = agents.get(name);
    if (!a) {
      a = newAgent(name, undefined);
      agents.set(name, a);
    }
    return a;
  };

  /** @type {{ parent: string, child: string, t: number, callId?: string, task?: string, agentId?: string, used: boolean }[]} */
  const spawns = [];
  /** @type {Link[]} */
  const links = [];
  /** @type {Map<string, { agent: AgentState, run: Run }>} subagent runs by agent id */
  const subRuns = new Map();

  const openRun = (
    /** @type {AgentState} */ a,
    /** @type {string} */ id,
    /** @type {number} */ t,
  ) => {
    /** @type {Run} */
    const run = { id, start: t, status: 'running' };
    a.runs.push(run);
    return run;
  };
  const lastOpen = (/** @type {AgentState} */ a) => [...a.runs].reverse().find((run) => !run.end);

  for (const { r, t } of events) {
    const a = ensure(agentKey(r));
    a.firstTs ??= t;
    a.lastTs = t;
    a.log.push(r);
    if (r.event !== 'Notification') a.waiting = undefined;

    switch (r.event) {
      case 'UserPromptSubmit': {
        if (!lastOpen(a)) openRun(a, `turn-${a.runs.length + 1}`, t);
        break;
      }
      case 'SubagentStart': {
        const run = openRun(a, r.agentId ?? `run-${a.runs.length + 1}`, t);
        if (r.agentId) subRuns.set(r.agentId, { agent: a, run });
        const spawn = spawns.find(
          (s) => !s.used && s.child === a.name && t - s.t <= SPAWN_WINDOW_MS && t >= s.t,
        );
        if (spawn) {
          spawn.used = true;
          spawn.agentId = r.agentId;
          run.task = spawn.task;
          run.parent = spawn.parent;
          links.push({ from: spawn.parent, to: a.name, t0: spawn.t, t1: t, type: 'spawn' });
        }
        break;
      }
      case 'SubagentStop': {
        const found = r.agentId ? subRuns.get(r.agentId) : undefined;
        if (!found || found.run.end) break; // an internal agent, or a stop already counted
        found.run.end = t;
        found.run.status = 'done';
        found.run.message = r.message;
        found.run.tokens = r.tokens;
        a.lastMessage = r.message ?? a.lastMessage;
        a.tokens = (a.tokens ?? 0) + (r.tokens ?? 0);
        a.pending.clear();
        break;
      }
      case 'Stop': {
        const run = lastOpen(a);
        if (run) {
          run.end = t;
          run.status = 'done';
          run.message = r.message;
        }
        a.lastMessage = r.message ?? a.lastMessage;
        if (typeof r.tokens === 'number') a.tokens = r.tokens; // the whole session's transcript
        a.pending.clear();
        break;
      }
      case 'StopFailure': {
        const run = lastOpen(a);
        if (run) {
          run.end = t;
          run.status = 'error';
          run.error = r.error;
        }
        a.pending.clear();
        break;
      }
      case 'SessionEnd': {
        for (const agent of agents.values()) {
          for (const run of agent.runs) {
            if (!run.end) {
              run.end = t;
              run.status = 'stopped';
            }
          }
          agent.pending.clear();
        }
        break;
      }
      case 'Notification': {
        if (r.kind === 'permission_prompt' || r.kind === 'elicitation_dialog') {
          a.waiting = { t, message: r.message };
        }
        break;
      }
      case 'PreToolUse': {
        if (!lastOpen(a)) openRun(a, r.agentId ?? `turn-${a.runs.length + 1}`, t);
        a.calls += 1;
        if (r.callId) a.pending.set(r.callId, r);
        a.current = r;
        a.marks.push({ t, kind: r.kind ?? 'other', tool: r.tool, summary: r.summary });
        if (r.child) {
          spawns.push({
            parent: a.name,
            child: r.child,
            t,
            callId: r.callId,
            task: r.summary,
            used: false,
          });
        }
        break;
      }
      case 'PostToolUse': {
        if (r.callId) a.pending.delete(r.callId);
        if (r.kind === 'edit' && r.summary) a.files.add(r.summary);
        if (r.todos) a.todos = r.todos;
        if (r.tool === 'Agent' || r.tool === 'Task') {
          const spawn = spawns.find((s) => s.callId && s.callId === r.callId);
          const child = spawn?.agentId ? subRuns.get(spawn.agentId) : undefined;
          if (spawn && child) {
            links.push({
              from: child.agent.name,
              to: a.name,
              t0: child.run.end ?? t,
              t1: t,
              type: 'return',
            });
          }
        }
        break;
      }
      case 'PostToolUseFailure': {
        if (r.callId) a.pending.delete(r.callId);
        a.failed += 1;
        a.marks.push({
          t,
          kind: r.kind ?? 'other',
          tool: r.tool,
          summary: r.summary,
          failed: true,
          error: r.error,
        });
        break;
      }
      default:
        break;
    }
  }

  // Status and progress for each agent.
  for (const a of agents.values()) {
    const open = lastOpen(a);
    const last = a.runs.at(-1);
    if (open) {
      if (a.waiting) a.status = 'waiting';
      else if (a.lastTs !== undefined && now - a.lastTs > QUIET_MS) a.status = 'quiet';
      else a.status = 'running';
    } else if (last) {
      a.status = last.status;
    } else {
      a.status = 'idle';
    }
    if (a.todos && a.todos.length > 0) {
      a.progress = a.todos.filter((t) => t.status === 'completed').length / a.todos.length;
    } else if (last && !open) {
      a.progress = 1;
    } else {
      a.progress = open ? null : 0;
    }
  }

  const phaseIndex = (/** @type {string} */ phase) => {
    const i = PHASES.indexOf(phase);
    return i === -1 ? PHASES.length : i;
  };
  const list = [...agents.values()].sort(
    (x, y) =>
      phaseIndex(x.phase) - phaseIndex(y.phase) ||
      (x.firstTs ?? Infinity) - (y.firstTs ?? Infinity) ||
      x.name.localeCompare(y.name),
  );
  const active = list.filter((a) => a.runs.length > 0);
  const running = active.some((a) => a.runs.some((run) => !run.end));

  // The plan: the newest todo list kept by the main session, or by any agent if it has none.
  const main = active.filter((a) => a.log.some((r) => !r.agentId));
  const planner = [...main, ...active].find((a) => a.todos && a.todos.length > 0);
  const plan = planner?.todos ?? [];
  const progress =
    plan.length > 0
      ? {
          done: plan.filter((t) => t.status === 'completed').length,
          total: plan.length,
          of: 'steps',
        }
      : {
          done: active.filter((a) => a.status === 'done').length,
          total: active.length,
          of: 'agents',
        };

  const times = events.map((x) => x.t);
  const start = times.length ? Math.min(...times) : now;
  const end = running ? Math.max(now, times.at(-1) ?? now) : (times.at(-1) ?? now);

  return {
    session,
    agents: list,
    links,
    plan,
    planner: planner?.name,
    progress,
    start,
    end,
    running,
    totals: {
      agents: active.length,
      calls: active.reduce((n, a) => n + a.calls, 0),
      failed: active.reduce((n, a) => n + a.failed, 0),
      tokens: active.reduce((n, a) => n + (a.tokens ?? 0), 0),
    },
  };
}

/** What each active agent was doing at time t: its newest log line at or before t. */
export function activityAt(
  /** @type {ReturnType<typeof buildState>} */ state,
  /** @type {number} */ t,
) {
  return state.agents
    .filter((a) => a.runs.length > 0)
    .map((a) => {
      let line;
      for (const r of a.log) {
        if (Date.parse(r.ts) > t) break;
        line = r;
      }
      const inRun = a.runs.some((run) => run.start <= t && (run.end === undefined || run.end >= t));
      return { agent: a.name, record: line, active: inRun };
    });
}

/** A short label for a log record, for the log view and the timeline's tooltip. */
export function describe(/** @type {LogRecord | undefined} */ r) {
  if (!r) return '';
  switch (r.event) {
    case 'SessionStart':
      return `session started${r.source ? ` (${r.source})` : ''}`;
    case 'SessionEnd':
      return `session ended${r.reason ? ` (${r.reason})` : ''}`;
    case 'UserPromptSubmit':
      return 'new request from you';
    case 'SubagentStart':
      return 'started';
    case 'SubagentStop':
      return `finished${r.message ? `: ${r.message}` : ''}`;
    case 'Stop':
      return `turn ended${r.message ? `: ${r.message}` : ''}`;
    case 'StopFailure':
      return `stopped on an error: ${r.error ?? 'unknown'}`;
    case 'Notification':
      return r.message ?? r.kind ?? 'notification';
    case 'PreToolUse':
      return `${verb(r)} ${r.summary ?? ''}`.trim();
    case 'PostToolUse':
      return `done: ${r.tool}${r.summary ? ` ${r.summary}` : ''}`;
    case 'PostToolUseFailure':
      return `✗ ${r.tool} failed${r.error ? `: ${r.error}` : ''}`;
    default:
      return r.event;
  }
}

function verb(/** @type {LogRecord} */ r) {
  switch (r.kind) {
    case 'read':
      return r.tool === 'Grep' ? 'search' : r.tool === 'Glob' ? 'list' : 'read';
    case 'edit':
      return r.tool === 'Write' ? 'write' : 'edit';
    case 'run':
      return 'run';
    case 'web':
      return r.tool === 'WebSearch' ? 'search the web for' : 'fetch';
    case 'agent':
      return 'start agent';
    case 'plan':
      return 'update plan:';
    case 'ask':
      return 'ask you';
    default:
      return r.tool ?? 'use';
  }
}

/** 0:42, 12:05, 1:02:13 */
export function clock(/** @type {number} */ ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/* ---------- timeline zoom ---------- */

// The timeline has a fixed scale, in pixels per millisecond, so it gets longer as the session
// goes on. It is squeezed to fit the panel ('fit') only when the reader asks for that.
/** @typedef {number | 'fit'} Scale */
export const DEFAULT_PX_PER_MS = 0.01; // 10px a second
const MAX_PX_PER_MS = 0.1;

/** The plot's width and scale. The plot is never narrower than the room there is for it. */
export function timelineScale(
  /** @type {number} */ span,
  /** @type {number} */ fitW,
  /** @type {Scale} */ scale,
) {
  const pxPerMs = scale === 'fit' ? fitW / span : scale;
  return { plotW: Math.max(fitW, span * pxPerMs), pxPerMs };
}

/** The scale after zooming by `factor`, no further out than the whole session. */
export function zoomScale(
  /** @type {number} */ span,
  /** @type {number} */ fitW,
  /** @type {Scale} */ scale,
  /** @type {number} */ factor,
) {
  const min = Math.min(fitW / span, DEFAULT_PX_PER_MS);
  const next = timelineScale(span, fitW, scale).pxPerMs * factor;
  return Math.max(min, Math.min(MAX_PX_PER_MS, next));
}

/** The scroll position that keeps the moment `anchorX` pixels into the view where it is. */
export function anchoredScroll(
  /** @type {number} */ scroll,
  /** @type {number} */ anchorX,
  /** @type {number} */ oldScale,
  /** @type {number} */ newScale,
) {
  return Math.max(0, ((scroll + anchorX) / oldScale) * newScale - anchorX);
}

const DAY_S = 86_400;
const TICK_STEPS = [
  1,
  2,
  5,
  10,
  30,
  60,
  120,
  300,
  600,
  900,
  1800,
  3600,
  7200,
  14400,
  28800,
  43200,
  DAY_S,
  2 * DAY_S,
  5 * DAY_S,
  10 * DAY_S,
  30 * DAY_S,
].map((s) => s * 1000);

/** The time between axis labels, so they're at least `minGap` pixels apart. */
export function tickStep(/** @type {number} */ pxPerMs, minGap = 90) {
  return TICK_STEPS.find((step) => step * pxPerMs >= minGap) ?? 30 * DAY_S * 1000;
}

/** 950, 12.4k, 1.32M */
export function tokens(/** @type {number | undefined} */ n) {
  if (n === undefined || n === null) return '–';
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}
