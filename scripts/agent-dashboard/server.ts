// Local server for the agent dashboard (docs/guides/agent-dashboard.md).
//
//   pnpm agents:dashboard            reads .claude/logs/activity.jsonl
//   pnpm agents:dashboard --demo     replays a made-up run, to see the page without agents
//   options: --port 4317, --log <file>
//
// It serves the page in public/, the agent list from .claude/agents/*.md, and the log as
// a stream of server-sent events: the whole log first, then each new line as the hook
// appends it. It listens on 127.0.0.1 only and serves nothing else from disk.
import {
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  closeSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { startDemo } from './demo.ts';

export const root = resolve(import.meta.dirname, '../..');
const publicDir = join(import.meta.dirname, 'public');

const STATIC: Record<string, [file: string, type: string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/model.js': ['model.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
};

/** The project's name for the page title: the root package.json "name", or the folder's name. */
export function projectName(dir = root): string {
  try {
    const name = (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: unknown })
      .name;
    if (typeof name === 'string' && name.trim()) return name.trim();
  } catch {
    // No readable package.json: fall back to the folder name.
  }
  return basename(dir);
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export type AgentDef = { name: string; model?: string; description?: string; file: string };

/** Name, model and the first sentence of the description from an agent file's frontmatter. */
export function parseAgentFile(text: string, file: string): AgentDef | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match?.[1]) return undefined;
  const fields: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^([a-zA-Z_-]+):\s*(.*)$/.exec(line);
    if (field?.[1] && field[2] !== undefined)
      fields[field[1]] = field[2].trim().replace(/^["']|["']$/g, '');
  }
  if (!fields.name) return undefined;
  const description = fields.description
    ? (/^(.*?[.!?])(\s|$)/.exec(fields.description)?.[1] ?? fields.description).slice(0, 200)
    : undefined;
  return { name: fields.name, model: fields.model, description, file };
}

export function readAgents(dir = join(root, '.claude/agents')): AgentDef[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => parseAgentFile(readFileSync(join(dir, f), 'utf8'), `.claude/agents/${f}`))
    .filter((d): d is AgentDef => d !== undefined);
}

/**
 * Follows a growing file. `read()` returns the complete lines added since the last call,
 * and `reset: true` when the file was replaced or truncated (the hook rotates it).
 */
export function follow(file: string) {
  let offset = 0;
  let rest = '';
  return {
    read(): { lines: string[]; reset: boolean } {
      let size: number;
      try {
        size = statSync(file).size;
      } catch {
        const reset = offset > 0;
        offset = 0;
        rest = '';
        return { lines: [], reset };
      }
      let reset = false;
      if (size < offset) {
        offset = 0;
        rest = '';
        reset = true;
      }
      if (size === offset) return { lines: [], reset };
      const fd = openSync(file, 'r');
      const buffer = Buffer.alloc(size - offset);
      try {
        readSync(fd, buffer, 0, buffer.length, offset);
      } finally {
        closeSync(fd);
      }
      offset = size;
      const text = rest + buffer.toString('utf8');
      const parts = text.split('\n');
      rest = parts.pop() ?? '';
      return { lines: parts.filter((l) => l.trim() !== ''), reset };
    },
  };
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer) {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

export function createDashboardServer(options: {
  logFile: string;
  agentsDir?: string;
  pollMs?: number;
  demo?: boolean;
}) {
  const clients = new Map<ServerResponse, () => void>();
  let demoTimer: ReturnType<typeof startDemo> | undefined;

  const replayDemo = () => {
    clearInterval(demoTimer);
    writeFileSync(options.logFile, '');
    // Reset each cursor explicitly: a replay may grow past its old size between polls.
    for (const reset of clients.values()) reset();
    demoTimer = startDemo(options.logFile);
  };

  const stream = (req: IncomingMessage, res: ServerResponse) => {
    if (options.demo && !demoTimer) replayDemo();
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    });
    // Each client follows the file on its own, so it gets the whole log first.
    let tail = follow(options.logFile);
    const push = (initial: boolean) => {
      const { lines, reset } = tail.read();
      if (initial || reset) {
        res.write(`event: reset\ndata: ${JSON.stringify(lines)}\n\n`);
      } else if (lines.length > 0) {
        res.write(`event: append\ndata: ${JSON.stringify(lines)}\n\n`);
      }
    };
    push(true);
    const timer = setInterval(() => push(false), options.pollMs ?? 500);
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    clients.set(res, () => {
      tail = follow(options.logFile);
      push(true);
    });
    req.on('close', () => {
      clearInterval(timer);
      clearInterval(ping);
      clients.delete(res);
    });
  };

  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (options.demo && path === '/api/demo/replay' && req.method === 'POST') {
      // A custom header prevents cross-origin browser forms from restarting the demo.
      if (req.headers['x-dashboard-demo'] !== 'replay') {
        return send(res, 403, 'text/plain', 'Replay requires the dashboard request header');
      }
      replayDemo();
      return send(res, 204, 'text/plain', '');
    }
    if (req.method !== 'GET') return send(res, 405, 'text/plain', 'Method not allowed');
    if (path === '/api/agents') {
      return send(res, 200, 'application/json', JSON.stringify(readAgents(options.agentsDir)));
    }
    if (path === '/api/stream') return stream(req, res);
    const entry = STATIC[path];
    if (!entry) return send(res, 404, 'text/plain', 'Not found');
    if (entry[0] === 'index.html') {
      const page = readFileSync(join(publicDir, entry[0]), 'utf8');
      return send(
        res,
        200,
        entry[1],
        page
          .replaceAll('{{project}}', escapeHtml(projectName()))
          .replaceAll('{{demo}}', String(Boolean(options.demo))),
      );
    }
    return send(res, 200, entry[1], readFileSync(join(publicDir, entry[0])));
  });
  server.on('close', () => {
    clearInterval(demoTimer);
    for (const res of clients.keys()) res.end();
  });
  return server;
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

function main() {
  const port = Number(arg('port') ?? process.env.AGENT_DASHBOARD_PORT ?? 4317);
  const demo = process.argv.includes('--demo');
  let logFile = resolve(arg('log') ?? join(root, '.claude/logs/activity.jsonl'));
  if (demo) {
    logFile = join(tmpdir(), 'agent-dashboard-demo.jsonl');
    mkdirSync(dirname(logFile), { recursive: true });
  }
  const server = createDashboardServer({ logFile, demo });
  server.listen(port, '127.0.0.1', () => {
    console.log(`Agent dashboard: http://localhost:${port}`);
    console.log(
      demo
        ? 'Demo starts when you open the page; use Replay demo to restart.'
        : `Reading ${logFile}`,
    );
    if (!demo && !existsSync(logFile)) {
      console.log('No activity yet: the log starts with the next agent session in this repo.');
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
