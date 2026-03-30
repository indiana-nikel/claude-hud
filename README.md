# claude-hud

A custom status bar for Claude Code that displays session context at a glance — model, working directory, git branch, context usage, rate limits, active agents, todos, and more.

---

## Setup

### 1. Install Claude Code

If you haven't already, install Claude Code globally via npm:

```sh
npm install -g @anthropic-ai/claude-code
```

Then launch it in any directory:

```sh
claude
```

On first launch you'll be prompted to sign in with your Anthropic account.

### 2. Install Node.js (if needed)

The status bar script requires Node.js 18 or later. Check if you have it:

```sh
node --version
```

If the command isn't found or the version is below 18, download Node.js from [nodejs.org](https://nodejs.org) and install it. No additional npm packages are needed — the script uses only Node built-ins.

### 3. Clone this repo into your Claude config directory

The script needs to live inside `~/.claude/` so Claude Code can find it. Clone directly into a `claude-hud` subdirectory:

```sh
git clone https://github.com/indiana-nikel/claude-hud.git ~/.claude/claude-hud
```

After cloning, verify the script is in place:

```sh
ls ~/.claude/claude-hud/
# status_bar.mjs  README.md
```

### 4. Configure Claude Code

Open (or create) your Claude Code user settings file at `~/.claude/settings.json` and add the `statusBar` block:

```json
{
  "statusBar": {
    "script": "~/.claude/claude-hud/status_bar.mjs"
  }
}
```

If you already have other settings in `settings.json`, add the `"statusBar"` key alongside them rather than replacing the file. For example:

```json
{
  "theme": "dark",
  "statusBar": {
    "script": "~/.claude/claude-hud/status_bar.mjs"
  }
}
```

### 5. Restart Claude Code

The status bar script is loaded at startup. Quit and relaunch Claude Code for the change to take effect:

```sh
claude
```

The HUD will appear at the bottom of the terminal. If it doesn't show up, double-check the path in `settings.json` matches the clone location exactly.

### Git (optional)

If you're working inside a git repository, the current branch will be shown automatically. No extra setup required — the script calls `git branch --show-current` internally. On machines without Git installed, the branch field is simply omitted.

---

## What is displayed

The status bar renders as a single line with fields separated by `|`. Fields that have no data (e.g. no git branch, no active agents) are hidden automatically.

### Field reference

| Field | Icon | Color | Description |
|---|---|---|---|
| Model | _(none)_ | Bold white | Active Claude model, normalized to a short name (e.g. `Sonnet 4.6`, `Opus 4.6`, `Haiku 4.5`) |
| Directory | 📁 | Cyan | Basename of the current working directory |
| Git branch | 🌿 | Green | Current branch name; hidden when not in a git repo |
| Output style | 🎨 | Magenta | Active output style name; hidden when not set |
| Context window | 📊 | Color-coded | Percentage of the context window currently used |
| Rate limit | ⚡ | Color-coded | 5-hour usage window as a percentage |
| Lines changed | ✏️ | Green/Red | Lines added (green) and removed (red) during the session |
| Active agents | 🤖 | Cyan | Number of subagents currently running; hidden when none |
| Todos | ☑️ | Yellow/Green | Completed vs. total todos (e.g. `2/5`); hidden when no todos exist |
| CC version | _(none)_ | Dim | Claude Code version; shows `(latest)` or `(update avail)` after checking npm |

### Color coding

Context window and rate limit percentages are color-coded based on usage:

| Usage | Color | Meaning |
|---|---|---|
| Below 70% | Green | Comfortable headroom |
| 70–84% | Yellow | Getting full — worth noting |
| 85%+ | Red | Critical — consider compacting or starting a new session |

When the rate limit reaches 70% or higher, a reset countdown is appended (e.g. `↺42m` or `↺1h5m`).

### Model name normalization

The model field parses the raw model ID from Claude Code and shortens it to a readable name:

| Raw model ID | Displayed as |
|---|---|
| `claude-sonnet-4-6` | `Sonnet 4.6` |
| `claude-opus-4-6` | `Opus 4.6` |
| `claude-haiku-4-5-20251001` | `Haiku 4.5` |
| `us.anthropic.claude-sonnet-4-6` | `Sonnet 4.6` |
| `@workspace/claude-sonnet-4-6` | `Sonnet 4.6` |

PortKey workspace prefixes (`@<slug>/...`) are stripped automatically.

### Version checking

The script checks the npm registry (`@anthropic-ai/claude-code`) for the latest version once per hour, caching the result to `~/.claude/hud/.version-cache.json`. The version field shows:

- `CC v0.2.x (latest)` — you're on the current version
- `CC v0.2.x (update avail)` — a newer version exists on npm

By default the script tracks the **stable** dist-tag, which only reflects versions that Anthropic has promoted to stable. If you prefer to track the **latest** dist-tag (the most recently published release, which may include pre-release or rc versions), edit the `fetchLatestVersion` function in `status_bar.mjs` and change the `path` from:

```js
path: "/@anthropic-ai/claude-code/stable",
```

to:

```js
path: "/@anthropic-ai/claude-code/latest",
```

| Dist-tag | Behavior |
|---|---|
| `stable` _(default)_ | Tracks versions explicitly promoted to stable by Anthropic — fewer, more conservative updates |
| `latest` | Tracks the most recently published version on npm — updates sooner, may include release candidates |


---

## Agent detail lines

When one or more subagents are running, they expand below the main line in a tree view. Up to 5 running agents are shown at a time.

Each agent line shows:
- A **model badge**: `O` (Opus, magenta), `s` (Sonnet, cyan), `h` (Haiku, green)
- **Agent type** — the `subagent_type` passed to the Task tool, truncated to 14 characters
- **Elapsed time** — how long the agent has been running (e.g. `23s`, `1m04s`, `1h02m`)
- **Description** — the description passed to the Task tool, truncated to 45 characters

Agents that have been running for more than 30 minutes without completing are considered stale and removed from the display.

---

## Terminal examples

### Idle session, no agents

```
Sonnet 4.6 | 📁 my-project | 🌿 main | 📊 12% | ⚡ 8% | ✏️  +0/-0 | CC v0.2.112 (latest)
```

### Mid-session with todos and lines changed

```
Sonnet 4.6 | 📁 my-project | 🌿 feature/auth | 📊 41% | ⚡ 33% | ✏️  +87/-23 | ☑️  3/5 | CC v0.2.112 (latest)
```

### High context usage with rate limit warning and reset timer

```
Opus 4.6 | 📁 large-repo | 🌿 main | 📊 88% | ⚡ 74% ↺38m | ✏️  +204/-61 | CC v0.2.112 (latest)
```

_Context at 88% shows in red; rate limit at 74% shows in yellow with a 38-minute reset countdown._

### Active subagents (tree view)

```
Sonnet 4.6 | 📁 my-project | 🌿 main | 📊 29% | ⚡ 21% | ✏️  +34/-5 | 🤖 2 | ☑️  1/3 | CC v0.2.112 (latest)
├─ s general-purpose    1m12s   Refactoring authentication module
└─ s Explore              8s   Exploring test directory structure
```

### All todos complete

```
Sonnet 4.6 | 📁 my-project | 🌿 main | 📊 55% | ⚡ 44% | ✏️  +120/-40 | ☑️  5/5 | CC v0.2.112 (latest)
```

_Todos show in green when all are completed._

### Update available

```
Sonnet 4.6 | 📁 my-project | 📊 18% | ⚡ 5% | ✏️  +0/-0 | CC v0.2.100 (update avail)
```

---

## Customization

All customization is done by editing constants and values directly in `status_bar.mjs`. There is no config file — the script is the config.

### Color thresholds

The warning and critical thresholds for context window and rate limit percentages are controlled by the `colorForPercent` function:

```js
function colorForPercent(pct, warnAt = 70, critAt = 85) {
```

| Parameter | Default | Effect |
|---|---|---|
| `warnAt` | `70` | Percentage at which the value turns yellow |
| `critAt` | `85` | Percentage at which the value turns red |

These defaults apply to both the context window and rate limit fields. To change them, edit the default values in the function signature. For example, to warn earlier at 60% and go critical at 80%:

```js
function colorForPercent(pct, warnAt = 60, critAt = 80) {
```

The rate limit reset countdown also uses 70% as its threshold. To change when the countdown appears, find this line in `render` and update the value to match your preferred `warnAt`:

```js
const resetStr = rateLimits.pct >= 70 ? formatResetsAt(rateLimits.resetsAt) : null;
```

### Stale agent timeout

Agents that are still marked as running after a set period are considered stale and dropped from the display. The default is 30 minutes:

```js
const STALE_AGENT_MS = 30 * 60_000;   // 30 min = stale agent
```

Increase this if you regularly run long-running agents that should stay visible. Decrease it to clean up the display sooner after abandoned or crashed agents.

### Version check interval

The npm version check is cached to avoid hitting the registry on every invocation. By default it re-checks once per hour:

```js
const VERSION_CACHE_TTL_MS = 3_600_000; // 1hr cache for npm version check
```

Increase this to check less frequently (e.g. `86_400_000` for once per day). Set it to `0` to disable caching and check on every invocation, though this will add a small network delay to every status bar render.

### Version dist-tag

By default the script tracks the **stable** dist-tag on npm. To track **latest** instead, edit the `path` in `fetchLatestVersion`:

```js
// default — stable releases only
path: "/@anthropic-ai/claude-code/stable",

// alternative — most recently published version
path: "/@anthropic-ai/claude-code/latest",
```

| Dist-tag | Behavior |
|---|---|
| `stable` _(default)_ | Versions explicitly promoted to stable by Anthropic — fewer, more conservative updates |
| `latest` | Most recently published version — updates sooner, may include release candidates |

### Agent display limits

The tree view shown when agents are running has several hardcoded limits in the `render` function:

| Value | Default | Location in code | Effect |
|---|---|---|---|
| Max agents shown | `5` | `i < 5` | How many running agents appear in the tree |
| Agent type length | `14` chars | `substring(0, 14)` | Truncation of the agent type label |
| Description length | `45` chars | `substring(0, 45)` | Truncation of the agent description |

---

## Requirements

- **Node.js 18+** — the script uses ESM (`node:fs`, `node:os`, `node:path`, etc.)
- **Git** (optional) — for branch display; gracefully omitted if not available or not in a repo
