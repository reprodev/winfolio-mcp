# Build, Run & Test

## Commands

| Command | Purpose |
|---------|---------|
| `npm run build` | Compile TypeScript → `dist/` |
| `npm start` | Run MCP server (stdio transport) |
| `npm run start:actions` | Run MCP server with write actions enabled |
| `npm run serve` | Run HTTP server on port 7890 |
| `npm run serve:actions` | HTTP server with write actions |
| `npm run dev` | Watch mode (`tsc --watch`) |

## Verification After Changes

1. **Always build first**: `npm run build` — must complete with zero errors.
2. **Check tool listing**: `node dist/index.js --list-tools` — confirm new/modified tools appear.
3. **Quick smoke test** (HTTP mode): Start with `npm run serve`, then `curl http://localhost:7890/v1/tools/<tool_name>` with POST to verify output.

## CLI Flags

| Flag | Description |
|------|-------------|
| `--serve` | Start HTTP server instead of MCP stdio |
| `--port=N` | HTTP server port (default: 7890) |
| `--allow-actions` | Enable write action tools |
| `--version`, `-v` | Print version and tool count |
| `--list-tools` | Print all tools with descriptions |

## Common Issues

- **"Cannot find module"**: Make sure imports use `.js` extension (Node16 ESM resolution requires it even for `.ts` source files).
- **PowerShell timeout**: Increase the timeout option if a command legitimately takes longer than 15s. Don't raise the global default.
- **AV false positives**: Never use `-EncodedCommand`. The temp `.ps1` file approach in `powershell.ts` exists specifically to avoid AV heuristic triggers.
- **Single-object array bug**: PowerShell returns bare objects (not arrays) when only one result is found. Use `runPowerShellArray()` or wrap in `@(...)` to force array output.

## Project Structure Notes

- No test framework is currently configured. Manual verification via `--list-tools` and HTTP mode smoke tests.
- The `dist/` folder is gitignored and regenerated on every build.
- `package.json` `"files"` restricts npm publish to `dist/`, `README.md`, and `LICENSE` only.
