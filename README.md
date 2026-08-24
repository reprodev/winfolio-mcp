# WinPulse MCP

**Windows System Health for AI Assistants**

A read-only Windows system diagnostics MCP server that gives AI assistants (Claude, Kiro, Cursor, Ollama, LM Studio) real-time visibility into your system's health — with actionable recommendations.

No other MCP server does Windows-specific system introspection at this depth. If you're on Windows and use AI tools, this fills a real gap.

## Features

- **7 diagnostic tools** covering CPU, RAM, disk, ports, services, event logs, and startup programs
- **Actionable recommendations** — not just raw data, but "here's what you should do"
- **Dual transport** — MCP stdio for Claude/Kiro/Cursor + OpenAI-compatible HTTP for local LLMs
- **AV-safe** — uses temp `.ps1` files instead of encoded commands (won't trigger AVG/Norton/Defender)
- **Read-only** — no destructive actions, safe to run
- **Zero config** — works out of the box on any Windows 10/11 machine

## Tools

| Tool | Description |
|------|-------------|
| `system_overview` | CPU, RAM, uptime, OS version at a glance |
| `top_processes` | Highest CPU/RAM consumers with "what to close" advice |
| `port_check` | What's listening on which port, dev conflict detection |
| `services_status` | Windows services health, flags critical stopped services |
| `event_log_errors` | Recent errors from Event Viewer with plain-English explanations |
| `disk_usage` | Drive space analysis with cleanup suggestions |
| `startup_programs` | Boot programs with "safe to disable" recommendations |

## Installation

### MCP Mode (Claude Desktop / Kiro / Cursor)

Add to your MCP configuration:

**Claude Desktop** (`claude_desktop_config.json`):
```json
{
  "mcpServers": {
    "winpulse": {
      "command": "node",
      "args": ["C:/path/to/winpulse-mcp/dist/index.js"]
    }
  }
}
```

**Kiro** (`.kiro/settings/mcp.json`):
```json
{
  "mcpServers": {
    "winpulse": {
      "command": "node",
      "args": ["C:/path/to/winpulse-mcp/dist/index.js"],
      "disabled": false
    }
  }
}
```

### HTTP Mode (Ollama / LM Studio / Open WebUI)

Start the server:
```bash
node dist/index.js --serve
```

Or with a custom port:
```bash
node dist/index.js --serve --port=8080
```

The server starts on `http://localhost:7890` with these endpoints:

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/` | GET | Server info and available tools |
| `/v1/tools` | GET | Tools in OpenAI function-calling format |
| `/v1/tools/:name` | POST | Directly invoke a tool |
| `/v1/chat/completions` | POST | OpenAI-compatible chat with auto-routing |

**Example — direct tool call:**
```bash
curl -X POST http://localhost:7890/v1/tools/disk_usage -H "Content-Type: application/json" -d "{}"
```

**Example — chat completions:**
```bash
curl -X POST http://localhost:7890/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"What is using all my RAM?"}]}'
```

## Example Queries

Ask your AI assistant:

- "How is my system doing right now?"
- "What's using all my RAM?"
- "Is anything listening on port 3000?"
- "Are all my important services running?"
- "Any errors on my machine today?"
- "How's my disk space?"
- "What's slowing my boot time?"

## Building from Source

```bash
npm install
npm run build
```

## Requirements

- Windows 10 or Windows 11
- Node.js 20+
- PowerShell 5.1+ (included with Windows)

## Architecture

```
┌─────────────────────┐     ┌──────────────────────────────┐
│ Claude / Kiro       │     │ Ollama / LM Studio           │
│ Cursor              │     │ Open WebUI / curl            │
└──────────┬──────────┘     └──────────────┬───────────────┘
           │ MCP stdio                     │ HTTP :7890
           ▼                               ▼
┌──────────────────────────────────────────────────────────┐
│                   winpulse-mcp                            │
│  ┌─────────────────────────────────────────────────────┐ │
│  │              Tool Registry (7 tools)                 │ │
│  └─────────────────────┬───────────────────────────────┘ │
│                        │                                  │
│  ┌─────────────────────▼───────────────────────────────┐ │
│  │         PowerShell Executor (AV-safe)               │ │
│  │     Temp .ps1 files + -File execution               │ │
│  └─────────────────────┬───────────────────────────────┘ │
└────────────────────────┼─────────────────────────────────┘
                         │
        ┌────────────────┼────────────────┐
        ▼                ▼                ▼
  Get-Process    Get-Volume     Get-WinEvent
  Get-Service    Get-NetTCP     Registry keys
  Get-CimInstance              Task Scheduler
```

## How It Works

1. Your AI assistant calls a WinPulse tool (e.g., `system_overview`)
2. WinPulse writes a diagnostic PowerShell script to a temp file
3. Executes it with `powershell.exe -File` (AV-safe, no encoded commands)
4. Parses the JSON output and adds intelligent recommendations
5. Returns structured data + human-readable summary + actionable advice

## Security Notes

- **Read-only**: No tool modifies system state. All queries are diagnostic.
- **AV-safe**: Uses `-File` execution of named `.ps1` scripts (not `-EncodedCommand` which AV flags as malware)
- **No network**: Tools only query local system state. No data leaves your machine.
- **Temp cleanup**: Script files are deleted immediately after execution.
- **No elevation**: Runs with your current user permissions. No admin required (though some data may be limited without admin).

## License

MIT
