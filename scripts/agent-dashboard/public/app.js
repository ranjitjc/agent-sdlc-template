// @ts-check
// The agent dashboard page: an overview (plan, timeline, one card per agent) and, for the
// agent you pick, its runs and its live log. Data comes from the server as a stream of
// log lines (see server.ts); model.js turns them into what is shown.
import { activityAt, buildState, clock, describe, parseLog, sessionsOf, tokens } from './model.js';

/** @typedef {import('./model.js').LogRecord} LogRecord */
/** @typedef {import('./model.js').AgentDef} AgentDef */
/** @typedef {ReturnType<typeof buildState>} State */
/** @typedef {State['agents'][number]} Agent */

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const main = $('main');
const tooltip = $('tooltip');
const sessionSelect = /** @type {HTMLSelectElement} */ ($('session'));

/** @type {LogRecord[]} */
let records = [];
/** @type {AgentDef[]} */
let defs = [];
/** @type {string | undefined} undefined follows the newest session */
let chosenSession;
let connected = false;
let dirty = true;
/** @type {State | undefined} */
let state;
/** @type {string | undefined} the agent view on screen, or undefined for the overview */
let shown;
/** @type {{ x: number, y: number } | undefined} */
let pointer;
let lastTimeline = 0;

const esc = (/** @type {unknown} */ s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) =>
      /** @type {Record<string, string>} */ ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c] ?? c,
  );
const timeOf = (/** @type {number} */ t) =>
  new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const initials = (/** @type {string} */ name) => {
  const parts = name.split(/[-_:\s]+/).filter(Boolean);
  return (parts.length > 1 ? parts.map((p) => p[0]).join('') : name.slice(0, 2))
    .slice(0, 2)
    .toUpperCase();
};
const route = () => {
  const m = /^#\/agent\/(.+)$/.exec(location.hash);
  return m?.[1] ? decodeURIComponent(m[1]) : undefined;
};

function statusLabel(/** @type {Agent} */ a, /** @type {number} */ now) {
  switch (a.status) {
    case 'running':
      return a.current ? 'running' : 'thinking';
    case 'waiting':
      return 'waiting for your permission';
    case 'quiet':
      return `no activity for ${clock(now - (a.lastTs ?? now))}`;
    case 'done':
      return a.runs.at(-1)?.id.startsWith('turn-') ? 'turn ended' : 'done';
    case 'error':
      return 'stopped on an error';
    case 'stopped':
      return 'stopped';
    default:
      return a.defined ? 'not used yet' : 'idle';
  }
}
const statusHtml = (/** @type {Agent} */ a, /** @type {number} */ now) =>
  `<span class="status s-${a.status}"><span class="dot"></span>${esc(statusLabel(a, now))}</span>`;

function progressBar(/** @type {number | null} */ p, wide = false) {
  if (p === null)
    return `<span class="bar busy${wide ? ' wide' : ''}" aria-label="in progress"><span></span></span>`;
  const pct = Math.round(p * 100);
  return `<span class="bar${wide ? ' wide' : ''}" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></span>`;
}

function activeMs(/** @type {Agent} */ a, /** @type {number} */ now) {
  return a.runs.reduce((ms, run) => ms + ((run.end ?? now) - run.start), 0);
}

/* ---------- top bar and navigation ---------- */

let sessionKey = '';
function renderSessions() {
  const sessions = sessionsOf(records);
  const key = sessions.map((x) => `${x.id}:${x.ended}`).join('|');
  if (key === sessionKey) return;
  sessionKey = key;
  const options = sessions.map((s) => {
    const live = !s.ended && Date.now() - s.last < 10 * 60 * 1000;
    const day = new Date(s.start).toLocaleDateString([], { month: 'short', day: 'numeric' });
    return `<option value="${esc(s.id)}">${esc(`${day} ${timeOf(s.start)} · ${s.agent}${live ? ' · live' : ''}`)}</option>`;
  });
  sessionSelect.innerHTML =
    (sessions.length ? '' : '<option value="">No sessions yet</option>') +
    options.join('') +
    (sessions.length > 1 ? '<option value="all">All sessions</option>' : '');
  sessionSelect.value = chosenSession ?? sessions[0]?.id ?? '';
}

function renderTop(/** @type {State} */ s) {
  const live = connected ? (s.running ? 'running' : 'idle') : 'reconnecting';
  const cls = connected ? (s.running ? 's-running' : 's-done') : 's-quiet';
  const p = s.progress;
  $('top-stats').innerHTML = `
    <span class="status ${cls}"><span class="dot"></span>${live}</span>
    <span title="Time since the session's first event">${clock(s.end - s.start)}</span>
    <span>${s.totals.agents} agent${s.totals.agents === 1 ? '' : 's'}</span>
    <span title="Tokens counted at each agent's finish">${tokens(s.totals.tokens)} tokens</span>
    <span class="meter" title="Progress: ${p.done} of ${p.total} ${p.of} done">${progressBar(p.total ? p.done / p.total : 0)}<span class="muted">${p.done}/${p.total} ${p.of}</span></span>`;
}

function renderNav(/** @type {State} */ s, /** @type {number} */ now) {
  let html = '';
  let phase = '';
  for (const a of s.agents) {
    if (a.phase !== phase) {
      phase = a.phase;
      html += `<div class="phase">${esc(phase)}</div>`;
    }
    const sub = a.runs.length
      ? statusLabel(a, now)
      : (a.model ?? (a.defined ? '' : 'not in .claude/agents'));
    html += `<a class="agent-link${a.runs.length ? '' : ' unused'}" href="#/agent/${encodeURIComponent(a.name)}"${shown === a.name ? ' aria-current="page"' : ''}>
      <span class="avatar" aria-hidden="true">${esc(initials(a.name))}</span>
      <span><span class="name">${esc(a.name)}</span><span class="sub">${esc(sub)}</span></span>
      <span class="status s-${a.status}" title="${esc(statusLabel(a, now))}"><span class="dot"></span></span>
    </a>`;
  }
  $('agent-nav').innerHTML = html;
  if (shown) $('nav-overview').removeAttribute('aria-current');
  else $('nav-overview').setAttribute('aria-current', 'page');
}

/* ---------- overview ---------- */

function renderOverview(/** @type {State} */ s, /** @type {number} */ now) {
  if (!document.getElementById('ov')) {
    main.innerHTML = `<div id="ov">
      <section class="panel" id="plan-panel"></section>
      <section class="panel"><h2 class="panel-title">timeline <span class="muted">hover to see what each agent was doing · click a lane to open its log</span></h2>
        <div class="timeline-wrap" id="timeline"></div>
        <div class="legend">
          <span><i class="sw k-read"></i>read or search</span>
          <span><i class="sw k-edit"></i>write or edit</span>
          <span><i class="sw k-run"></i>run a command</span>
          <span><i class="sw k-other"></i>other tool</span>
          <span><span class="x">×</span>failed</span>
          <span><span class="ln"></span>started an agent</span>
          <span><span class="ln dash"></span>agent reported back</span>
        </div>
      </section>
      <section class="panel"><h2 class="panel-title">agents <span class="muted">pick one to see its log</span></h2><div id="cards"></div></section>
    </div>`;
    lastTimeline = 0;
  }
  const active = s.agents.filter((a) => a.runs.length > 0);

  if (records.length === 0) {
    $('plan-panel').innerHTML = `<h2 class="panel-title">no activity yet</h2>
      <p class="empty">Nothing is in the activity log yet. Start Claude Code in this repo, for example
      <code>claude --agent chief-of-staff</code>, and accept the workspace trust dialog. The hook in
      <code>.claude/settings.json</code> writes every agent's start, tool calls and finish to
      <code>.claude/logs/activity.jsonl</code>, and this page shows them as they happen.
      To see the page with made-up data, run <code>pnpm agents:dashboard --demo</code>.</p>`;
  } else if (s.plan.length) {
    const marks = { completed: '✓', in_progress: '›', pending: '○' };
    $('plan-panel').innerHTML =
      `<h2 class="panel-title">plan <span class="muted">${s.progress.done} of ${s.progress.total} steps done · kept by ${esc(s.planner)}</span></h2>
      <div style="margin-bottom:12px">${progressBar(s.progress.done / s.progress.total, true)}</div>
      <ol class="plan">${s.plan
        .map(
          (t) =>
            `<li class="${t.status}"><span class="mark" aria-hidden="true">${marks[t.status]}</span><span>${esc(t.text)}<span class="visually-hidden"> (${t.status.replace('_', ' ')})</span></span></li>`,
        )
        .join('')}</ol>`;
  } else {
    $('plan-panel').innerHTML =
      `<h2 class="panel-title">progress <span class="muted">${s.progress.done} of ${s.progress.total} agents done · no plan written yet</span></h2>
      ${progressBar(s.progress.total ? s.progress.done / s.progress.total : 0, true)}`;
  }

  // The timeline is redrawn when the log changes, and every few seconds while agents run.
  if (dirty || (s.running && now - lastTimeline > 3000) || lastTimeline === 0) {
    renderTimeline(s, now);
    lastTimeline = now;
  }

  const idle = s.agents.filter((a) => a.runs.length === 0);
  $('cards').innerHTML =
    `<div class="cards">${active.map((a) => card(a, now)).join('')}</div>` +
    (idle.length
      ? `<p class="idle-list">Not used in this session: ${idle.map((a) => `<a href="#/agent/${encodeURIComponent(a.name)}">${esc(a.name)}</a>`).join(', ')}</p>`
      : '');
}

function card(/** @type {Agent} */ a, /** @type {number} */ now) {
  const run = a.runs.at(-1);
  const open = run && !run.end;
  const task = run?.task?.replace(/^[^:]+:\s*/, '') ?? a.description ?? '';
  const latest = open
    ? a.waiting
      ? (a.waiting.message ?? 'waiting for your permission')
      : describe(a.current)
    : (run?.message ?? run?.error ?? describe(a.log.at(-1)));
  return `<button type="button" class="card" data-agent="${esc(a.name)}">
    <span class="card-head"><strong>${esc(a.name)}</strong>${statusHtml(a, now)}</span>
    <span class="task">${esc(task)}</span>
    <span>${progressBar(a.progress, true)}</span>
    <span class="stats">
      <span><b>${a.calls}</b><span>tool calls</span></span>
      <span><b>${a.failed}</b><span>failed</span></span>
      <span><b>${a.files.size}</b><span>files</span></span>
      <span><b>${clock(activeMs(a, now))}</b><span>${a.runs.length} run${a.runs.length === 1 ? '' : 's'}</span></span>
    </span>
    <span class="now">› ${esc(latest)}</span>
  </button>`;
}

/* ---------- timeline ---------- */

const LABEL_W = 160;
const LANE_H = 36;
const TOP = 10;
const AXIS_H = 26;

function niceStep(/** @type {number} */ span) {
  const steps = [10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400].map((s) => s * 1000);
  return steps.find((s) => span / s <= 8) ?? 28800000;
}

function renderTimeline(/** @type {State} */ s, /** @type {number} */ now) {
  const box = $('timeline');
  const lanes = s.agents.filter((a) => a.runs.length > 0);
  if (lanes.length === 0) {
    box.innerHTML = '<p class="empty">No agent has started in this session yet.</p>';
    return;
  }
  const width = Math.max(box.clientWidth, 500);
  const plotW = width - LABEL_W - 14;
  const height = TOP + lanes.length * LANE_H + AXIS_H;
  const span = Math.max(s.end - s.start, 1000);
  const x = (/** @type {number} */ t) => LABEL_W + ((t - s.start) / span) * plotW;
  const laneOf = new Map(lanes.map((a, i) => [a.name, i]));
  const y = (/** @type {number} */ i) => TOP + i * LANE_H + LANE_H / 2;

  let svg = '';
  const step = niceStep(span);
  for (let t = 0; t <= span; t += step) {
    const xt = x(s.start + t);
    svg += `<line class="grid" x1="${xt}" x2="${xt}" y1="${TOP}" y2="${height - AXIS_H}"/>`;
    svg += `<text x="${xt}" y="${height - 8}" text-anchor="middle">${clock(t)}</text>`;
  }
  svg += `<line class="axis" x1="${LABEL_W}" x2="${width - 14}" y1="${height - AXIS_H}" y2="${height - AXIS_H}"/>`;

  lanes.forEach((a, i) => {
    const yy = y(i);
    svg += `<text class="lane-name" data-agent="${esc(a.name)}" x="0" y="${yy - 2}">${esc(a.name)}</text>`;
    svg += `<text x="0" y="${yy + 12}">${esc(`${a.calls} calls · ${tokens(a.tokens)} tok`)}</text>`;
    const first = a.runs[0];
    const last = a.runs.at(-1);
    if (first && last) {
      svg += `<line class="lane-line" x1="${x(first.start)}" x2="${x(last.end ?? s.end)}" y1="${yy}" y2="${yy}"/>`;
    }
    for (const run of a.runs) {
      const x0 = x(run.start);
      const x1 = Math.max(x(run.end ?? s.end), x0 + 3);
      svg += `<rect class="run ${run.status}" x="${x0}" y="${yy - 7}" width="${x1 - x0}" height="14" rx="4"><title>${esc(`${run.task ?? a.name} · ${run.status} · ${clock((run.end ?? now) - run.start)}`)}</title></rect>`;
      if (!run.end) svg += `<circle class="end-dot" cx="${x1}" cy="${yy}" r="4"/>`;
    }
    for (const m of a.marks) {
      const xm = x(m.t);
      if (m.failed) {
        svg += `<path class="fail" d="M${xm - 4} ${yy - 15}l8 8m0 -8l-8 8"/>`;
      } else {
        svg += `<line class="tick k-${m.kind}" x1="${xm}" x2="${xm}" y1="${yy - 5}" y2="${yy + 5}"/>`;
      }
    }
  });

  for (const link of s.links) {
    const from = laneOf.get(link.from);
    const to = laneOf.get(link.to);
    if (from === undefined || to === undefined || from === to) continue;
    const x0 = x(link.t0);
    const x1 = x(link.t1);
    const y0 = y(from);
    const y1 = y(to);
    const my = (y0 + y1) / 2;
    svg += `<path class="link ${link.type}" d="M${x0} ${y0} C${x0} ${my} ${x1} ${my} ${x1} ${y1}"/>`;
  }

  svg += `<line class="scrub" id="scrub" x1="0" x2="0" y1="${TOP}" y2="${height - AXIS_H}" visibility="hidden"/>`;
  svg += `<rect class="hit" id="hit" x="${LABEL_W}" y="0" width="${plotW}" height="${height - AXIS_H}"/>`;

  const label = `Timeline of ${lanes.length} agents over ${clock(span)}. ${lanes
    .map((a) => `${a.name}: ${a.runs.length} runs, ${a.calls} tool calls, ${a.failed} failed`)
    .join('; ')}.`;
  box.innerHTML = `<svg class="timeline" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(label)}">${svg}</svg>`;

  const hit = /** @type {SVGRectElement} */ (
    /** @type {unknown} */ (document.getElementById('hit'))
  );
  const scrub = /** @type {SVGLineElement} */ (
    /** @type {unknown} */ (document.getElementById('scrub'))
  );
  const tAt = (/** @type {number} */ clientX) => {
    const r = hit.getBoundingClientRect();
    return s.start + ((clientX - r.left) / r.width) * span;
  };
  const show = (/** @type {number} */ clientX, /** @type {number} */ clientY) => {
    const t = tAt(clientX);
    const xt = x(t);
    scrub.setAttribute('x1', String(xt));
    scrub.setAttribute('x2', String(xt));
    scrub.setAttribute('visibility', 'visible');
    const rows = activityAt(s, t)
      .map(
        (row) =>
          `<div class="row${row.active ? '' : ' off'}"><b>${esc(row.agent)}</b><span>${esc(row.active ? describe(row.record) : row.record ? `idle · last: ${describe(row.record)}` : 'not started')}</span></div>`,
      )
      .join('');
    tooltip.innerHTML = `<div class="t">${clock(t - s.start)} <span class="muted">(${timeOf(t)})</span></div>${rows}`;
    tooltip.hidden = false;
    const tw = tooltip.offsetWidth;
    const th = tooltip.offsetHeight;
    const left = clientX + 16 + tw > window.innerWidth ? clientX - tw - 16 : clientX + 16;
    tooltip.style.left = `${Math.max(8, left)}px`;
    tooltip.style.top = `${Math.max(56, Math.min(clientY - 20, window.innerHeight - th - 8))}px`;
  };
  hit.addEventListener('mousemove', (e) => {
    pointer = { x: e.clientX, y: e.clientY };
    show(e.clientX, e.clientY);
  });
  hit.addEventListener('mouseleave', () => {
    pointer = undefined;
    tooltip.hidden = true;
    scrub.setAttribute('visibility', 'hidden');
  });
  hit.addEventListener('click', (e) => {
    const r = hit.getBoundingClientRect();
    const yy = ((e.clientY - r.top) / r.height) * (height - AXIS_H);
    const i = Math.floor((yy - TOP) / LANE_H);
    const lane = lanes[Math.max(0, Math.min(lanes.length - 1, i))];
    if (lane) openAgent(lane.name);
  });
  if (pointer) show(pointer.x, pointer.y);
}

/* ---------- agent view ---------- */

function renderAgent(/** @type {State} */ s, /** @type {Agent} */ a, /** @type {number} */ now) {
  if (!document.getElementById('av') || main.dataset.agent !== a.name) {
    main.dataset.agent = a.name;
    main.innerHTML = `<div id="av">
      <section class="panel" id="agent-head"></section>
      <section class="panel" id="agent-plan" hidden></section>
      <section class="panel"><h2 class="panel-title">runs</h2><ul class="runs" id="agent-runs"></ul></section>
      <section class="panel"><h2 class="panel-title">log <span class="muted" id="log-count"></span></h2>
        <div class="log-tools">
          <label><span class="visually-hidden">Filter the log</span><input type="search" id="log-filter" placeholder="filter: a file, a command, failed…" /></label>
          <label><input type="checkbox" id="log-follow" checked /> follow new lines</label>
        </div>
        <div class="log" id="log"><table><thead><tr><th>time</th><th>what</th><th>took</th></tr></thead><tbody id="log-body"></tbody></table></div>
      </section>
    </div>`;
    $('log-filter').addEventListener('input', () => fillLog(a.name, true));
    main.focus();
  }
  const run = a.runs.at(-1);
  const p = a.progress;
  $('agent-head').innerHTML = `<div class="agent-head">
      <div><h1>${esc(a.name)}</h1>
        <div class="muted">${esc(a.phase)}${a.model ? ` · model: ${esc(a.model)}` : ''}${a.defined ? '' : ' · not defined in .claude/agents'}</div>
        ${a.description ? `<p>${esc(a.description)}</p>` : ''}</div>
      ${statusHtml(a, now)}
    </div>
    <div class="big-stats">
      <span><b>${a.runs.length}</b><span>runs</span></span>
      <span><b>${a.calls}</b><span>tool calls</span></span>
      <span><b>${a.failed}</b><span>failed</span></span>
      <span><b>${a.files.size}</b><span>files changed</span></span>
      <span><b>${tokens(a.tokens)}</b><span>tokens</span></span>
      <span><b>${clock(activeMs(a, now))}</b><span>time active</span></span>
      <span><b>${p === null ? '…' : `${Math.round(p * 100)}%`}</b><span>${a.todos ? 'of its plan' : 'progress'}</span></span>
    </div>
    ${run && !run.end && a.current ? `<p class="muted" style="margin-top:12px">› now: ${esc(describe(a.current))}</p>` : ''}
    ${a.files.size ? `<details style="margin-top:12px"><summary class="muted">files changed</summary><p>${[...a.files].map(esc).join('<br/>')}</p></details>` : ''}`;

  const planBox = $('agent-plan');
  planBox.hidden = !a.todos?.length;
  if (a.todos?.length) {
    const marks = { completed: '✓', in_progress: '›', pending: '○' };
    planBox.innerHTML = `<h2 class="panel-title">its plan</h2><ol class="plan">${a.todos
      .map(
        (t) =>
          `<li class="${t.status}"><span class="mark" aria-hidden="true">${marks[t.status]}</span><span>${esc(t.text)}</span></li>`,
      )
      .join('')}</ol>`;
  }

  $('agent-runs').innerHTML = a.runs.length
    ? a.runs
        .slice()
        .reverse()
        .map(
          (
            r,
          ) => `<li><span class="muted">${timeOf(r.start)}<br/>${clock((r.end ?? now) - r.start)}</span>
            <span>${esc(r.task?.replace(/^[^:]+:\s*/, '') ?? (r.id.startsWith('turn-') ? 'a turn of the main session' : 'run'))}
              ${r.parent ? `<span class="muted"> · started by ${esc(r.parent)}</span>` : ''}
              ${r.message || r.error ? `<div class="msg">› ${esc(r.message ?? r.error)}</div>` : ''}</span>
            <span class="status s-${r.status === 'running' ? 'running' : r.status}"><span class="dot"></span>${esc(r.status)}${r.tokens ? ` · ${tokens(r.tokens)} tok` : ''}</span></li>`,
        )
        .join('')
    : '<li class="empty">This agent hasn\'t run in this session.</li>';
  fillLog(a.name, false);
}

/** One row per tool call (with how long it took and whether it failed), plus the other events. */
function logRows(/** @type {Agent} */ a) {
  /** @type {Map<string, { r: LogRecord, ms?: number, failed?: boolean, error?: string }>} */
  const calls = new Map();
  /** @type {{ r: LogRecord, ms?: number, failed?: boolean, error?: string }[]} */
  const rows = [];
  for (const r of a.log) {
    if (
      (r.event === 'PostToolUse' || r.event === 'PostToolUseFailure') &&
      r.callId &&
      calls.has(r.callId)
    ) {
      const row = /** @type {{ r: LogRecord, ms?: number, failed?: boolean, error?: string }} */ (
        calls.get(r.callId)
      );
      row.ms = r.ms;
      if (r.event === 'PostToolUseFailure') {
        row.failed = true;
        row.error = r.error;
      }
      continue;
    }
    const row = { r };
    if (r.event === 'PreToolUse' && r.callId) calls.set(r.callId, row);
    rows.push(row);
  }
  return rows;
}

function fillLog(/** @type {string} */ name, /** @type {boolean} */ force) {
  const a = state?.agents.find((x) => x.name === name);
  if (!a) return;
  const body = $('log-body');
  const box = $('log');
  const filter = /** @type {HTMLInputElement} */ ($('log-filter')).value.trim().toLowerCase();
  const rows = logRows(a);
  const key = `${a.log.length}|${filter}|${rows.filter((r) => r.ms !== undefined).length}`;
  if (!force && body.dataset.key === key) return;
  body.dataset.key = key;
  const shownRows = rows.filter((row) => {
    if (!filter) return true;
    const text =
      `${describe(row.r)} ${row.error ?? ''} ${row.failed ? 'failed' : ''} ${row.r.tool ?? ''}`.toLowerCase();
    return text.includes(filter);
  });
  $('log-count').textContent = `${shownRows.length} of ${rows.length} lines`;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  body.innerHTML = shownRows
    .slice(-2000)
    .map((row) => {
      const r = row.r;
      const what = row.failed ? `${describe(r)}  ✗ ${row.error ?? 'failed'}` : describe(r);
      return `<tr class="${row.failed ? 'failed' : ''}"><td class="time">${timeOf(Date.parse(r.ts))}</td>
        <td class="what">${r.kind ? `<span class="kind k-${esc(r.kind)}" aria-hidden="true"></span>` : ''}${esc(what)}</td>
        <td class="ms">${row.ms !== undefined ? clock(row.ms) : r.event === 'PreToolUse' ? '…' : ''}</td></tr>`;
    })
    .join('');
  const follow = /** @type {HTMLInputElement} */ ($('log-follow')).checked;
  if (follow && (atBottom || force || !body.dataset.scrolled)) {
    box.scrollTop = box.scrollHeight;
    body.dataset.scrolled = '1';
  }
}

/* ---------- wiring ---------- */

function openAgent(/** @type {string} */ name) {
  location.hash = `#/agent/${encodeURIComponent(name)}`;
}

function render() {
  const now = Date.now();
  if (dirty) renderSessions();
  state = buildState(records, defs, {
    now,
    session: chosenSession ?? (sessionSelect.value || undefined),
  });
  shown = route();
  renderTop(state);
  renderNav(state, now);
  const agent = shown ? state.agents.find((a) => a.name === shown) : undefined;
  if (agent) {
    renderAgent(state, agent, now);
  } else {
    if (document.getElementById('av')) {
      main.innerHTML = '';
      delete main.dataset.agent;
    }
    renderOverview(state, now);
  }
  dirty = false;
}

document.addEventListener('click', (e) => {
  const target = /** @type {Element} */ (e.target);
  const el = target.closest('[data-agent]');
  const name = el?.getAttribute('data-agent');
  if (el && name && !(el instanceof HTMLAnchorElement)) openAgent(name);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && route()) location.hash = '#/';
});
window.addEventListener('hashchange', () => {
  tooltip.hidden = true;
  pointer = undefined;
  dirty = true;
  render();
  window.scrollTo(0, 0);
});
window.addEventListener('resize', () => {
  dirty = true;
});
sessionSelect.addEventListener('change', () => {
  chosenSession = sessionSelect.value || undefined;
  dirty = true;
  main.innerHTML = '';
  render();
});

async function start() {
  try {
    defs = await (await fetch('/api/agents')).json();
  } catch {
    defs = [];
  }
  const source = new EventSource('/api/stream');
  source.addEventListener('reset', (e) => {
    connected = true;
    records = parseLog(JSON.parse(/** @type {MessageEvent} */ (e).data).join('\n'));
    dirty = true;
  });
  source.addEventListener('append', (e) => {
    connected = true;
    records.push(...parseLog(JSON.parse(/** @type {MessageEvent} */ (e).data).join('\n')));
    dirty = true;
  });
  source.addEventListener('error', () => {
    connected = false;
  });
  render();
  // Redraw when new lines arrive, and once a second for the clocks.
  let last = 0;
  const tick = () => {
    const now = Date.now();
    if (dirty || now - last > 1000) {
      render();
      last = now;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

start();
