# claude-hud

A custom status bar for Claude Code that displays session context at a glance.

## Setup

Configure `status_bar.mjs` as the status bar script in your Claude Code settings:

```json
{
  "statusBar": {
    "script": "~/.claude/claude-hud/status_bar.mjs"
  }
}
```

## Status Bar Display

The status bar renders a single line with the following fields, separated by `|`:

| Field | Icon | Description |
|---|---|---|
| Model | — | Current model (e.g. `Sonnet 4.6`, `Opus 4.6`) |
| Directory | 📁 | Basename of the current working directory |
| Git branch | 🌿 | Current git branch (if in a git repo) |
| Output style | 🎨 | Active output style name |
| Context window | 📊 | Context usage as a percentage |
| Rate limit | ⚡ | 5-hour rate limit usage as a percentage |
| Lines changed | ✏️ | Lines added/removed in the session |
| Active agents | 🤖 | Count of currently running subagents |
| Todos | ☑️ | Completed/total todos (e.g. `2/5`) |
| CC version | — | Claude Code version, with update notice if outdated |

### Color coding

Context and rate limit percentages are color coded:
- **Green** — below 70%
- **Yellow** — 70–84%
- **Red** — 85%+

When the rate limit is at 70%+, a reset timer is shown (e.g. `↺42m`).

### Agent detail lines

When subagents are running, they expand below the main line in a tree view:

```
Sonnet 4.6 | 📁 my-project | 📊 14% | ⚡ 24% | ✏️ +12/-3 | 🤖 2
├─ s general-purpose    23s   Searching for auth middleware
└─ s Explore            8s    Exploring test directory
```

Each agent line shows:
- Model badge: `O` (Opus), `s` (Sonnet), `h` (Haiku)
- Agent type (up to 14 chars)
- Elapsed time
- Description (up to 45 chars)

## Requirements

- Node.js (the script uses ESM — `node:fs`, `node:os`, etc.)
- Git (optional, for branch display)
