# Contributing to WinFolio MCP

Thanks for your interest. Bug reports, new tools and documentation fixes are all welcome.

## Setup

Requirements: Windows 10/11, Node.js 20+, PowerShell 5.1+.

```bash
git clone https://github.com/reprodev/winfolio-mcp.git
cd winfolio-mcp
npm install
npm run build
node dist/index.js --list-tools
```

## Before you open a pull request

1. `npm run build` completes with zero errors.
2. `node dist/index.js --list-tools` shows your new or changed tool.
3. For HTTP mode, run `npm run serve` and POST to `http://localhost:7890/v1/tools/<tool_name>` to check the output.

There is no test framework yet, so these checks are what CI runs too (build, `--version`, `--list-tools` on Node 20 and 22).

## Adding a tool

1. Create `src/tools/<tool-name>.ts` (kebab-case). Export one async function named in camelCase.
2. Return `{ summary, recommendations, ... }`. Recommendations should say what to do, not just what is wrong.
3. Register the tool in `src/tools/registry.ts`. Use `category: "action"` only for write or destructive tools.
4. Add a keyword pattern in `detectToolFromMessage()` in `src/http-server.ts`.
5. Add the tool to the README table and update the tool count.

## Code conventions

- TypeScript strict mode. Imports use the `.js` extension (Node16 ESM).
- Tool names are `snake_case`, one tool per file.
- Handle missing features (Docker, WSL, Wi-Fi adapter) by returning a helpful message, not by throwing.
- Slice large arrays before returning them in `data`.
- Use `runPowerShellArray()` when a command can return zero, one or many objects.
- Never use `-EncodedCommand`. Scripts run from temp `.ps1` files to avoid antivirus false positives.
- Write tools must include safety checks and must only load with `--allow-actions`.

## Security issues

Do not open a public issue. See [SECURITY.md](SECURITY.md).
