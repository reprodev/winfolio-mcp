# WinFolio MCP — Project Overview

## What This Is

WinFolio is a Windows system health toolkit exposed as both an MCP server (for Claude, Kiro, Cursor) and an OpenAI-compatible HTTP server (for Ollama, LM Studio, Open WebUI). It provides 85 diagnostic and action tools that return actionable recommendations, not just raw data.

## Architecture

```
src/
  index.ts              — Entry point, CLI flags, MCP/HTTP transport selection
  powershell.ts         — AV-safe PowerShell executor (temp .ps1 files)
  http-server.ts        — Hono-based OpenAI-compatible HTTP server
  tools/
    registry.ts         — Unified tool registry, ToolDefinition interface, formatting
    *.ts                — Individual tool implementations (one file per tool)
```

## Key Design Decisions

- **AV-safe PowerShell execution**: Scripts are written to temp `.ps1` files and run with `-File` flag. Never use `-EncodedCommand` — it triggers antivirus heuristics.
- **Unified registry**: Both MCP and HTTP transports consume the same `toolRegistry` array from `registry.ts`.
- **Graceful degradation**: Tools detect when features aren't available (Docker not installed, no WiFi adapter, etc.) and return helpful messages instead of throwing.
- **Actionable output**: Every tool returns `{ summary, recommendations, data }`. Recommendations tell the user what to do, not just what's wrong.
- **Gated write actions**: Tools with `category: "action"` only load when `--allow-actions` is passed.

## Tech Stack

- TypeScript (strict mode, ES2022 target, Node16 module resolution)
- Node.js 20+
- `@modelcontextprotocol/sdk` for MCP stdio transport
- `hono` + `@hono/node-server` for HTTP server
- `zod` for parameter schemas
- PowerShell 5.1+ (ships with Windows) for all system queries

## Build & Run

```bash
npm run build          # tsc → dist/
npm start              # MCP stdio mode
npm run start:actions  # MCP with write actions
npm run serve          # HTTP mode on :7890
```

## Conventions

- Tool names use `snake_case` (e.g., `disk_usage`, `kill_process`)
- File names use `kebab-case` matching the tool name (e.g., `disk-usage.ts`)
- One tool per file in `src/tools/`
- All tools export a single async function matching the camelCase tool name
- Tools return a typed result interface, always including `summary` and `recommendations`
- PowerShell commands are inline strings passed to `runPowerShell()` — keep them as single-line when possible for readability
- Use `runPowerShellArray()` when expecting multiple objects back from PowerShell
