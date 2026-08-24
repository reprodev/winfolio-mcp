import { execFile } from "node:child_process";

export interface PowerShellResult {
  success: boolean;
  data: unknown;
  error?: string;
}

export interface PowerShellOptions {
  /** Timeout in milliseconds (default: 15000) */
  timeout?: number;
  /** Whether to parse output as JSON (default: true) */
  parseJson?: boolean;
}

/**
 * Execute a PowerShell command and return parsed JSON output.
 * Uses -NoProfile for speed and ConvertTo-Json for structured data.
 * Uses -EncodedCommand (base64 UTF-16LE) to avoid all shell escaping issues.
 */
export function runPowerShell(
  command: string,
  options: PowerShellOptions = {}
): Promise<PowerShellResult> {
  const { timeout = 15000, parseJson = true } = options;

  // Build the full script
  // Trim the command. For JSON mode, the command must produce output on the pipeline.
  const trimmedCommand = command.trim();
  const script = parseJson
    ? `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${trimmedCommand} | ConvertTo-Json -Depth 5 -Compress`
    : `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${trimmedCommand}`;

  // Encode as base64 UTF-16LE for -EncodedCommand
  const encoded = Buffer.from(script, "utf16le").toString("base64");

  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      { timeout, maxBuffer: 1024 * 1024 * 10 },
      (error, stdout, stderr) => {
        if (error) {
          if (error.killed) {
            resolve({
              success: false,
              data: null,
              error: `Command timed out after ${timeout}ms`,
            });
            return;
          }

          resolve({
            success: false,
            data: null,
            error: stderr.trim() || error.message,
          });
          return;
        }

        const output = stdout.trim();

        if (!output) {
          resolve({ success: true, data: null });
          return;
        }

        if (!parseJson) {
          resolve({ success: true, data: output });
          return;
        }

        try {
          const parsed = JSON.parse(output);
          resolve({ success: true, data: parsed });
        } catch {
          // If JSON parse fails, return raw output
          resolve({ success: true, data: output });
        }
      }
    );
  });
}

/**
 * Execute a PowerShell command that returns multiple objects.
 * Ensures the result is always an array (PowerShell returns a single object
 * without wrapping when there's only one result).
 */
export async function runPowerShellArray(
  command: string,
  options: PowerShellOptions = {}
): Promise<PowerShellResult> {
  // Wrap in @() to force array output
  const arrayCommand = `@(${command})`;
  const result = await runPowerShell(arrayCommand, options);

  if (result.success && result.data !== null && !Array.isArray(result.data)) {
    result.data = [result.data];
  }

  return result;
}
