#!/usr/bin/env node
// Activity log for the agent dashboard (docs/guides/agent-dashboard.md).
//
// .claude/settings.json runs this hook, in the background, on every agent's session and
// subagent events: start and finish, each tool call before and after it runs, failed
// tool calls, permission prompts and the end of each turn. Claude Code passes the event
// as JSON on stdin (https://code.claude.com/docs/en/hooks). Inside a subagent the input
// carries `agent_id` and `agent_type`; in the main session `agent_type` is the agent you
// started with `claude --agent`, or missing for a plain session.
//
// It appends one short JSON line per event to .claude/logs/activity.jsonl, which is
// gitignored. What it keeps is deliberately small: which agent, which tool, and a short
// summary of the call (a file path, the first line of a command, a search pattern). It
// never keeps prompts, file contents, tool output or environment variables, and it masks
// anything in a command that looks like a secret. A subagent's closing message is kept
// as a short excerpt, so the dashboard can show where the agent ended up.
//
// It never blocks or changes anything: it always exits 0, and any error is swallowed.
// Set AGENT_ACTIVITY_LOG=off to turn it off for a session.
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export const LOG_DIR = '.claude/logs';
export const LOG_FILE = 'activity.jsonl';
// Past this size the log is renamed to activity-<time>.jsonl and a new one is started.
const ROTATE_BYTES = 20 * 1024 * 1024;
const TEXT_MAX = 240;

// Applied in order: "Bearer xxx" first, so "Authorization: Bearer xxx" loses the token too.
const SECRET_PATTERNS = [
  /\b(bearer|basic)(\s+)([A-Za-z0-9._~+/=-]{8,})/gi,
  // KEY=value, TOKEN: value, password=value and the like
  /\b([A-Za-z0-9_]*(?:secret|token|passw(?:or)?d|passcode|api[_-]?key|private[_-]?key|auth|credential)[A-Za-z0-9_]*)(\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi,
];
const TOKEN_SHAPES = [
  /\bsk-[A-Za-z0-9_-]{16,}/g, // Anthropic, OpenAI style keys
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /\bAKIA[0-9A-Z]{16}\b/g, // AWS access key id
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // JWT
];

/** Mask anything in a piece of text that looks like a secret. */
export function redact(text) {
  let out = String(text);
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, '$1$2***');
  for (const pattern of TOKEN_SHAPES) out = out.replace(pattern, '***');
  return out;
}

/** One line, at most `max` characters, secrets masked. */
export function short(text, max = TEXT_MAX) {
  if (text === undefined || text === null) return undefined;
  const line = redact(String(text)).replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** A path relative to the project, so the log doesn't carry the user's home folder. */
export function relPath(path, root) {
  if (typeof path !== 'string' || path === '') return undefined;
  if (!root || !isAbsolute(path)) return path;
  const rel = relative(root, path);
  if (rel === '') return '.';
  if (rel.startsWith('..') || isAbsolute(rel)) return `…${sep}${path.split(sep).slice(-2).join(sep)}`;
  return rel.split(sep).join('/');
}

// What kind of action a tool call is, for the dashboard's colours and counts.
const KINDS = {
  Read: 'read',
  Glob: 'read',
  Grep: 'read',
  LS: 'read',
  NotebookRead: 'read',
  WebFetch: 'web',
  WebSearch: 'web',
  Write: 'edit',
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  Bash: 'run',
  Agent: 'agent',
  Task: 'agent',
  TodoWrite: 'plan',
  TaskCreate: 'plan',
  TaskUpdate: 'plan',
  AskUserQuestion: 'ask',
};
export function toolKind(tool) {
  if (!tool) return 'other';
  if (KINDS[tool]) return KINDS[tool];
  if (tool.startsWith('mcp__')) return 'mcp';
  return 'other';
}

/** A one-line, secret-free description of a tool call, never its full input. */
export function summarizeTool(tool, input, root) {
  const i = input && typeof input === 'object' ? input : {};
  switch (tool) {
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
    case 'NotebookRead':
      return relPath(i.file_path ?? i.notebook_path, root);
    case 'Glob':
      return short([i.pattern, relPath(i.path, root)].filter(Boolean).join(' in '));
    case 'Grep':
      return short([`"${i.pattern ?? ''}"`, relPath(i.path, root), i.glob].filter(Boolean).join(' in '));
    case 'LS':
      return relPath(i.path, root);
    case 'Bash':
      return short(i.description ? `${i.description}: ${i.command ?? ''}` : i.command);
    case 'WebFetch':
      return short(typeof i.url === 'string' ? i.url.split(/[?#]/)[0] : undefined);
    case 'WebSearch':
      return short(i.query);
    case 'Agent':
    case 'Task':
      return short([i.subagent_type, i.description].filter(Boolean).join(': '));
    case 'TodoWrite':
      return Array.isArray(i.todos) ? `${i.todos.length} steps` : undefined;
    case 'TaskCreate':
      return short(i.subject ?? i.title);
    case 'TaskUpdate':
      return short([i.taskId ?? i.id, i.status].filter(Boolean).join(' → '));
    case 'AskUserQuestion':
      return 'asked the user';
    default:
      return undefined;
  }
}

/** The plan an agent keeps with TodoWrite: step text and status only. */
export function summarizeTodos(input) {
  if (!input || !Array.isArray(input.todos)) return undefined;
  return input.todos.slice(0, 50).map((t) => ({
    text: short(t.content ?? t.activeForm ?? '', 120),
    status: ['pending', 'in_progress', 'completed'].includes(t.status) ? t.status : 'pending',
  }));
}

/** Total tokens in a transcript (input, output and cache), from its usage records. */
export function transcriptTokens(path) {
  if (typeof path !== 'string' || path === '') return undefined;
  let text;
  try {
    text = readFileSync(path.replace(/^~(?=$|\/)/, process.env.HOME ?? '~'), 'utf8');
  } catch {
    return undefined;
  }
  let total = 0;
  const seen = new Set();
  for (const line of text.split('\n')) {
    if (!line.includes('"usage"')) continue;
    try {
      const entry = JSON.parse(line);
      const message = entry.message;
      const usage = message?.usage;
      if (!usage) continue;
      // Streaming can write one message more than once; count each message id once.
      if (message.id) {
        if (seen.has(message.id)) continue;
        seen.add(message.id);
      }
      total +=
        (usage.input_tokens ?? 0) +
        (usage.output_tokens ?? 0) +
        (usage.cache_creation_input_tokens ?? 0) +
        (usage.cache_read_input_tokens ?? 0);
    } catch {
      // a partial line at the end of a file that is still being written
    }
  }
  return total;
}

/**
 * Turn one hook input into one log record. Returns undefined for events it skips.
 * @returns {Record<string, any> | undefined}
 */
export function toRecord(input, root, now = new Date()) {
  if (!input || typeof input !== 'object' || !input.hook_event_name) return undefined;
  const event = input.hook_event_name;
  const record = {
    ts: now.toISOString(),
    event,
    session: input.session_id,
    agent: input.agent_type || undefined,
    agentId: input.agent_id || undefined,
  };
  const tool = input.tool_name;
  switch (event) {
    case 'SessionStart':
      record.source = input.source;
      record.model = input.model;
      break;
    case 'SessionEnd':
      record.reason = input.reason;
      break;
    case 'UserPromptSubmit':
      // The prompt itself is not kept.
      break;
    case 'SubagentStart':
      break;
    case 'SubagentStop':
      record.message = short(input.last_assistant_message, 400);
      record.tokens = transcriptTokens(input.agent_transcript_path);
      break;
    case 'Stop':
      record.message = short(input.last_assistant_message, 400);
      record.tokens = transcriptTokens(input.transcript_path);
      break;
    case 'StopFailure':
      record.error = short(input.error ?? input.reason);
      break;
    case 'Notification':
      record.kind = input.notification_type;
      record.message = short(input.message, 160);
      break;
    case 'PreToolUse':
    case 'PostToolUse':
    case 'PostToolUseFailure':
      record.tool = tool;
      record.kind = toolKind(tool);
      record.callId = input.tool_use_id;
      record.summary = summarizeTool(tool, input.tool_input, root);
      if (typeof input.duration_ms === 'number') record.ms = input.duration_ms;
      if (event === 'PostToolUseFailure') {
        record.error = short(String(input.error ?? '').split('\n')[0], 160);
        if (input.is_interrupt) record.interrupted = true;
      }
      if (event === 'PreToolUse' && (tool === 'Agent' || tool === 'Task')) {
        record.child = input.tool_input?.subagent_type;
      }
      if (event === 'PostToolUse' && tool === 'TodoWrite') {
        record.todos = summarizeTodos(input.tool_input);
      }
      break;
    default:
      return undefined;
  }
  for (const key of Object.keys(record)) if (record[key] === undefined) delete record[key];
  return record;
}

export function logPath(root) {
  return join(root, LOG_DIR, LOG_FILE);
}

function rotateIfLarge(file) {
  try {
    if (statSync(file).size < ROTATE_BYTES) return;
    renameSync(file, file.replace(/\.jsonl$/, `-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`));
  } catch {
    // no log yet
  }
}

/** Append one record. Lines are short, so each append lands whole. */
export function append(root, record) {
  const file = logPath(root);
  mkdirSync(join(root, LOG_DIR), { recursive: true });
  rotateIfLarge(file);
  appendFileSync(file, `${JSON.stringify(record)}\n`);
}

function main() {
  if ((process.env.AGENT_ACTIVITY_LOG ?? '').toLowerCase() === 'off') return;
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    return;
  }
  const root = resolve(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd());
  const record = toRecord(input, root);
  if (record) append(root, record);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch {
    // never get in an agent's way
  }
  process.exit(0);
}
