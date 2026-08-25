import { runPowerShell } from "../powershell.js";

interface RestartComputerResult {
  scheduled: boolean;
  delaySeconds: number;
  message: string;
  summary: string;
  recommendations: string[];
}

export async function restartComputer(params?: {
  delay?: number;
  reason?: string;
  cancel?: boolean;
}): Promise<RestartComputerResult> {
  const { delay = 60, reason = "WinFolio scheduled restart", cancel = false } = params || {};

  if (cancel) {
    const cancelCommand = `shutdown /a 2>&1; Write-Output "cancelled"`;
    const cancelResult = await runPowerShell(cancelCommand, { parseJson: false });

    if (!cancelResult.success) {
      throw new Error(`Failed to cancel restart: ${cancelResult.error}`);
    }

    return {
      scheduled: false,
      delaySeconds: 0,
      message: "Scheduled restart has been cancelled.",
      summary: "✓ Scheduled restart cancelled.",
      recommendations: ["Restart cancelled. System will continue running."],
    };
  }

  if (delay < 0 || delay > 86400) {
    throw new Error("Delay must be between 0 and 86400 seconds (24 hours).");
  }

  // Schedule the restart
  const safeReason = reason.replace(/"/g, "'");
  const command = `shutdown /r /t ${delay} /c "${safeReason}" /d p:4:1 2>&1; Write-Output "scheduled"`;

  const result = await runPowerShell(command, { parseJson: false });

  if (!result.success) {
    throw new Error(`Failed to schedule restart: ${result.error}`);
  }

  const minutes = Math.floor(delay / 60);
  const timeStr = delay === 0 ? "immediately" : delay < 60 ? `in ${delay} seconds` : `in ${minutes} minute(s)`;

  return {
    scheduled: true,
    delaySeconds: delay,
    message: `Restart scheduled ${timeStr}. Reason: ${reason}`,
    summary: `✓ Computer will restart ${timeStr}\n  Reason: ${reason}\n  Cancel with: shutdown /a (or run this tool with cancel=true)`,
    recommendations: [
      `Restart scheduled ${timeStr}. Save all work.`,
      "To cancel: run this tool with cancel=true, or execute 'shutdown /a' in terminal.",
    ],
  };
}
