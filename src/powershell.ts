import { exec } from "node:child_process";

export interface PowerShellResult {
  success: boolean;
  data: unknown;
  error?: string;
}

export interface PowerShellOptions {
  /** Timeout in milliseconds (default: 10000) */
  timeout?: number;
  /** Whether to parse output as JSON (default: true) */
  parseJson?: boolean;
}

/**
 * Execute a PowerShell command and return parsed JSON output.
 * Uses -NoProfile for speed and ConvertTo-Json for structured data.
 * Handles encoding, timeouts, and error wrapping.
 */
export function runPowerShell(
  command: string,
  options: PowerShellOptions = {}
): Promise<PowerShellResult> {
  const { timeout = 10000, parseJson = true } = options;

  // Wrap command to output JSON and set UTF-8 encoding
  const wrappedCommand = parseJson
    ? `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${command} | ConvertTo-Json -Depth 5 -Compress`
    : `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${command}`;

  const fullCommand = `powershell.exe -NoProfile -NonInteractive -Command "${wrappedCommand.replace(/"/g, '\\"')}"`;

  return new Promise((resolve) => {
    exec(fullCommand, { timeout, maxBuffer: 1024 * 1024 * 5 }, (error, stdout, stderr) => {
      if (error) {
        // Check if it's a timeout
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
    });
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
