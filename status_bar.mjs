#!/usr/bin/env node

import { existsSync, readFileSync, writeFileSync, statSync, openSync, readSync, closeSync, mkdirSync, createReadStream } from "node:fs";
import { homedir } from "node:os";
import { join, dirname, basename } from "node:path";
import { createInterface } from "node:readline";
import https from "node:https";
import { execSync } from "node:child_process";

// ── Constants ──────────────────────────────────────────────────────────────────
const MAX_TAIL_BYTES = 512 * 1024;    // 500KB tail read for large transcripts
const MAX_AGENT_MAP = 100;
const STALE_AGENT_MS = 30 * 60_000;   // 30 min = stale agent

const VERSION_CACHE_TTL_MS = 3_600_000; // 1hr cache for npm version check

const HOME = homedir();
const VERSION_CACHE_PATH = join(HOME, ".claude", "hud", ".version-cache.json");

// ── ANSI Colors ────────────────────────────────────────────────────────────────
const c = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  bold: "\x1b[1m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  cyan: "\x1b[36m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  white: "\x1b[37m",
  gray: "\x1b[90m",
};

// ── Stdin Parser ───────────────────────────────────────────────────────────────
async function readStdin() {
  if (process.stdin.isTTY) return null;
  const chunks = [];
  try {
    process.stdin.setEncoding("utf8");
    for await (const chunk of process.stdin) chunks.push(chunk);
    const raw = chunks.join("");
    return raw.trim() ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function getContextPercent(stdin) {
  const pct = stdin.context_window?.used_percentage;
  if (typeof pct === "number" && !Number.isNaN(pct)) {
    return Math.min(100, Math.max(0, Math.round(pct)));
  }
  const size = stdin.context_window?.context_window_size;
  if (!size || size <= 0) return 0;
  const usage = stdin.context_window?.current_usage;
  const total = (usage?.input_tokens ?? 0) + (usage?.cache_creation_input_tokens ?? 0) + (usage?.cache_read_input_tokens ?? 0);
  return Math.min(100, Math.round((total / size) * 100));
}

function getRateLimits(stdin) {
  const rl = stdin.rate_limits;
  if (!rl) return null;
  const fiveHour = rl.five_hour;
  if (!fiveHour || typeof fiveHour.used_percentage !== "number") return null;
  return {
    pct: Math.min(100, Math.max(0, Math.round(fiveHour.used_percentage))),
    resetsAt: fiveHour.resets_at ?? null,
  };
}

function formatResetsAt(epochSeconds) {
  if (!epochSeconds) return null;
  const ms = epochSeconds * 1000;
  const diffMin = Math.round((ms - Date.now()) / 60_000);
  if (diffMin <= 0) return null;
  if (diffMin < 60) return `${diffMin}m`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return m > 0 ? `${h}h${m}m` : `${h}h`;
}

function getModelId(stdin) {
  const raw = stdin.model?.id ?? stdin.model?.display_name ?? "unknown";
  // Strip PortKey workspace prefix "@<slug>/..." so any workspace slug works
  const id = raw.replace(/^@[^/]+\//, "");
  // "us.anthropic.claude-opus-4-6" → "Opus 4.6", "claude-sonnet-4-5-20250929" → "Sonnet 4.5"
  const m = id.match(/(?:claude-)?(opus|sonnet|haiku)-(\d+)-(\d+)/);
  if (m) {
    const name = m[1].charAt(0).toUpperCase() + m[1].slice(1);
    return `${name} ${m[2]}.${m[3]}`;
  }
  return id;
}

function getVersion(stdin) {
  return stdin.version ?? null;
}

function getCurrentDir(stdin) {
  const dir = stdin.workspace?.current_dir;
  if (!dir) return null;
  // Return just the basename (last path segment) — works on both / and \ separators
  return basename(dir) || dir;
}

function getOutputStyle(stdin) {
  return stdin.output_style?.name ?? null;
}

function getGitBranch() {
  try {
    return execSync("git branch --show-current", {
      timeout: 3000,
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim() || null;
  } catch {
    return null;
  }
}

// ── Version Check (npm registry) ─────────────────────────────────────────────
function readVersionCache() {
  try {
    if (!existsSync(VERSION_CACHE_PATH)) return null;
    const cache = JSON.parse(readFileSync(VERSION_CACHE_PATH, "utf-8"));
    if (Date.now() - cache.timestamp < VERSION_CACHE_TTL_MS) return cache.data;
    return null;
  } catch {
    return null;
  }
}

function writeVersionCache(data) {
  try {
    const dir = dirname(VERSION_CACHE_PATH);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(VERSION_CACHE_PATH, JSON.stringify({ timestamp: Date.now(), data }));
  } catch { /* ignore */ }
}

function fetchLatestVersion() {
  return new Promise((resolve) => {
    const req = https.request({
      hostname: "registry.npmjs.org",
      path: "/@anthropic-ai/claude-code/stable",
      method: "GET",
      headers: { Accept: "application/json" },
      timeout: 3000,
    }, (res) => {
      let data = "";
      res.on("data", (ch) => { data += ch; });
      res.on("end", () => {
        if (res.statusCode === 200) {
          try { resolve(JSON.parse(data).version || null); } catch { resolve(null); }
        } else resolve(null);
      });
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => { req.destroy(); resolve(null); });
    req.end();
  });
}

async function getLatestVersion() {
  const cached = readVersionCache();
  if (cached) return cached;
  const latest = await fetchLatestVersion();
  if (latest) writeVersionCache(latest);
  return latest;
}

// ── Transcript Parser ──────────────────────────────────────────────────────────
function readTailLines(filePath, fileSize, maxBytes) {
  const start = Math.max(0, fileSize - maxBytes);
  const len = fileSize - start;
  const fd = openSync(filePath, "r");
  const buf = Buffer.alloc(len);
  try { readSync(fd, buf, 0, len, start); } finally { closeSync(fd); }
  const lines = buf.toString("utf8").split("\n");
  if (start > 0 && lines.length > 0) lines.shift(); // discard partial first line
  return lines;
}

async function parseTranscript(transcriptPath) {
  const result = { sessionStart: null, agents: [], todos: [] };
  if (!transcriptPath || !existsSync(transcriptPath)) return result;

  const agentMap = new Map();
  const bgMap = new Map();
  let latestTodos = [];

  function processLine(line) {
    if (!line.trim()) return;
    let entry;
    try { entry = JSON.parse(line); } catch { return; }
    const ts = entry.timestamp ? new Date(entry.timestamp) : new Date();
    if (!result.sessionStart && entry.timestamp) result.sessionStart = ts;

    const content = entry.message?.content;
    if (!content || !Array.isArray(content)) return;

    for (const block of content) {
      if (block.type === "tool_use" && block.id && block.name) {
        if (block.name === "Task" || block.name === "proxy_Task") {
          const input = block.input;
          if (agentMap.size >= MAX_AGENT_MAP) {
            // Evict oldest completed
            let oldest = null, oldestT = Infinity;
            for (const [id, a] of agentMap) {
              if (a.status === "completed" && a.startTime.getTime() < oldestT) {
                oldestT = a.startTime.getTime();
                oldest = id;
              }
            }
            if (oldest) agentMap.delete(oldest);
          }
          agentMap.set(block.id, {
            id: block.id,
            type: input?.subagent_type ?? "unknown",
            model: input?.model,
            description: input?.description ?? "",
            status: "running",
            startTime: ts,
          });
        }
        if (block.name === "TaskCreate" || block.name === "TodoWrite") {
          const input = block.input;
          if (input?.todos && Array.isArray(input.todos)) {
            latestTodos = input.todos.map((t) => ({ content: t.content, status: t.status }));
          }
        }
      }

      if (block.type === "tool_result" && block.tool_use_id) {
        const agent = agentMap.get(block.tool_use_id);
        if (agent) {
          const text = typeof block.content === "string" ? block.content : (Array.isArray(block.content) ? block.content.map(c => c.text || "").join("") : "");
          if (text.includes("Async agent launched")) {
            const m = text.match(/agentId:\s*([a-zA-Z0-9]+)/);
            if (m) bgMap.set(m[1], block.tool_use_id);
          } else {
            agent.status = "completed";
            agent.endTime = ts;
          }
        }
        // Check TaskOutput completion
        if (block.content) {
          const text = typeof block.content === "string" ? block.content : (Array.isArray(block.content) ? block.content.map(c => c.text || "").join("") : "");
          const tidM = text.match(/<task_id>([^<]+)<\/task_id>/);
          const stM = text.match(/<status>([^<]+)<\/status>/);
          if (tidM && stM && stM[1] === "completed") {
            const origId = bgMap.get(tidM[1]);
            if (origId) {
              const bg = agentMap.get(origId);
              if (bg && bg.status === "running") { bg.status = "completed"; bg.endTime = ts; }
            }
          }
        }
      }
    }
  }

  try {
    const stat = statSync(transcriptPath);
    if (stat.size > MAX_TAIL_BYTES) {
      // For session start, read just the first line
      const fd = openSync(transcriptPath, "r");
      const firstBuf = Buffer.alloc(Math.min(4096, stat.size));
      try { readSync(fd, firstBuf, 0, firstBuf.length, 0); } finally { closeSync(fd); }
      const firstLine = firstBuf.toString("utf8").split("\n")[0];
      if (firstLine.trim()) {
        try {
          const e = JSON.parse(firstLine);
          if (e.timestamp) result.sessionStart = new Date(e.timestamp);
        } catch { /* */ }
      }
      // Then tail-read for agents
      for (const line of readTailLines(transcriptPath, stat.size, MAX_TAIL_BYTES)) processLine(line);
    } else {
      const stream = createReadStream(transcriptPath);
      const rl = createInterface({ input: stream, crlfDelay: Infinity });
      for await (const line of rl) processLine(line);
    }
  } catch { /* partial results */ }

  // Mark stale agents
  const now = Date.now();
  for (const a of agentMap.values()) {
    if (a.status === "running" && now - a.startTime.getTime() > STALE_AGENT_MS) {
      a.status = "completed";
    }
  }

  const running = [...agentMap.values()].filter((a) => a.status === "running");
  const completed = [...agentMap.values()].filter((a) => a.status === "completed");
  result.agents = [...running, ...completed.slice(-(10 - running.length))].slice(0, 10);
  result.todos = latestTodos;
  return result;
}

// ── Rendering ──────────────────────────────────────────────────────────────────
function formatDuration(ms) {
  if (ms < 0) ms = 0;
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h${m.toString().padStart(2, "0")}m`;
  if (m > 0) return `${m}m${s.toString().padStart(2, "0")}s`;
  return `${s}s`;
}

function colorForPercent(pct, warnAt = 70, critAt = 85) {
  if (pct >= critAt) return c.red;
  if (pct >= warnAt) return c.yellow;
  return c.green;
}

function render(transcript, contextPct, modelId, version, latestVersion, cost, currentDir, gitBranch, outputStyle, rateLimits) {
  const parts = [];

  // Model ID
  parts.push(`${c.bold}${c.white}${modelId}${c.reset}`);

  // Current directory
  if (currentDir) {
    parts.push(`📁 ${c.cyan}${currentDir}${c.reset}`);
  }

  // Git branch
  if (gitBranch) {
    parts.push(`🌿 ${c.green}${gitBranch}${c.reset}`);
  }

  // Output style
  if (outputStyle) {
    parts.push(`🎨 ${c.magenta}${outputStyle}${c.reset}`);
  }

  // Context window
  const ctxColor = colorForPercent(contextPct);
  parts.push(`📊 ${ctxColor}${contextPct}%${c.reset}`);

  // Rate limit (5-hour window)
  if (rateLimits !== null) {
    const rlColor = colorForPercent(rateLimits.pct);
    const resetStr = rateLimits.pct >= 70 ? formatResetsAt(rateLimits.resetsAt) : null;
    const resetSuffix = resetStr ? ` ${c.dim}↺${resetStr}${c.reset}` : "";
    parts.push(`⚡ ${rlColor}${rateLimits.pct}%${c.reset}${resetSuffix}`);
  }

  // Lines changed
  const added = cost?.total_lines_added ?? 0;
  const removed = cost?.total_lines_removed ?? 0;
  if (added || removed) {
    parts.push(`✏️  ${c.green}+${added}${c.reset}${c.dim}/${c.reset}${c.red}-${removed}${c.reset}`);
  } else {
    parts.push(`✏️  ${c.dim}+0/-0${c.reset}`);
  }

  // Agents
  const running = transcript.agents.filter((a) => a.status === "running");
  if (running.length > 0) {
    parts.push(`🤖 ${c.cyan}${running.length}${c.reset}`);
  }

  // Todos
  if (transcript.todos.length > 0) {
    const done = transcript.todos.filter((t) => t.status === "completed").length;
    const total = transcript.todos.length;
    const todoColor = done === total ? c.green : c.yellow;
    parts.push(`☑️  ${todoColor}${done}/${total}${c.reset}`);
  }

  // CC version + update status
  const displayVersion = version || latestVersion;
  if (displayVersion) {
    let versionStatus = "";
    if (version && latestVersion) {
      versionStatus = version === latestVersion
        ? ` ${c.dim}(latest)${c.reset}`
        : ` ${c.yellow}(update avail)${c.reset}`;
    } else if (!version && latestVersion) {
      versionStatus = ` ${c.dim}(latest)${c.reset}`;
    }
    parts.push(`${c.dim}CC v${displayVersion}${c.reset}${versionStatus}`);
  }

  // Main line
  const mainLine = parts.join(` ${c.dim}|${c.reset} `);

  // Agent detail lines
  const agentLines = [];
  if (running.length > 0) {
    for (let i = 0; i < running.length && i < 5; i++) {
      const a = running[i];
      const isLast = i === running.length - 1 || i === 4;
      const prefix = isLast ? "└─" : "├─";
      const elapsed = formatDuration(Date.now() - a.startTime.getTime());
      const type = (a.type || "agent").substring(0, 14).padEnd(14);
      const desc = (a.description || "").substring(0, 45);
      const modelBadge = a.model === "opus" ? `${c.magenta}O${c.reset}` : a.model === "haiku" ? `${c.green}h${c.reset}` : `${c.cyan}s${c.reset}`;
      agentLines.push(`${c.dim}${prefix}${c.reset} ${modelBadge} ${c.white}${type}${c.reset} ${c.dim}${elapsed.padStart(5)}${c.reset}   ${c.gray}${desc}${c.reset}`);
    }
  }

  const output = agentLines.length > 0 ? mainLine + "\n" + agentLines.join("\n") : mainLine;
  return output + "\n";
}

// ── Main ───────────────────────────────────────────────────────────────────────
async function main() {
  const stdin = await readStdin();
  if (!stdin) {
    console.log(`${c.dim}[HUD] waiting for data...${c.reset}`);
    return;
  }

  const contextPct = getContextPercent(stdin);
  const modelId = getModelId(stdin);
  const version = getVersion(stdin);
  const currentDir = getCurrentDir(stdin);
  const outputStyle = getOutputStyle(stdin);
  const gitBranch = getGitBranch();

  // Run transcript parsing and version check concurrently
  const [transcript, latestVersion] = await Promise.all([
    parseTranscript(stdin.transcript_path),
    getLatestVersion(),
  ]);

  const rateLimits = getRateLimits(stdin);
  console.log(render(transcript, contextPct, modelId, version, latestVersion, stdin.cost, currentDir, gitBranch, outputStyle, rateLimits));
}

main().catch((err) => {
  console.log(`[HUD] error: ${err.message}`);
});