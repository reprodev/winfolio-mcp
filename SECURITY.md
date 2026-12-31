# Security Policy

## Supported versions

Only the latest release receives security fixes.

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub:
[Report a vulnerability](https://github.com/reprodev/winfolio-mcp/security/advisories/new).

Do not open a public issue for security problems. You can expect an initial response within 7 days.

## Security model

WinFolio runs PowerShell on the machine where it is installed and returns the results to an AI assistant or HTTP client. Keep these points in mind when deploying it.

- **Read-only by default.** The 73 diagnostic tools only read system state. The 12 write tools (`kill_process`, `restart_service`, `free_port`, `clear_temp_files`, `flush_dns`, `empty_recycle_bin`, `toggle_dark_mode`, `restart_computer`, `disable_startup_item`, `create_restore_point`, `set_power_plan`, `toast_notify`) are only registered when the server starts with `--allow-actions`.
- **Protected processes.** `kill_process` refuses to terminate critical Windows processes such as `csrss`, `lsass` and `winlogon`.
- **No encoded commands.** Scripts run from temporary `.ps1` files with `-File`. `-EncodedCommand` is never used.
- **HTTP mode has no authentication.** `--serve` listens on port 7890 and enables CORS for all origins. Do not expose it beyond localhost, and avoid combining `--serve` with `--allow-actions` on a shared or networked machine.
- **Diagnostic output is sensitive.** Tool results can include process names, network connections, installed software, user accounts and file paths. Treat them as sensitive when sending them to a hosted AI service.
