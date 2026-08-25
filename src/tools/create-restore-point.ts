import { runPowerShell } from "../powershell.js";

interface CreateRestorePointResult {
  created: boolean;
  description: string;
  summary: string;
  recommendations: string[];
}

export async function createRestorePoint(params?: {
  description?: string;
}): Promise<CreateRestorePointResult> {
  const { description = "WinFolio - Manual restore point" } = params || {};

  const safeDesc = description.replace(/"/g, "'").substring(0, 200);

  // Check if System Restore is enabled first
  const checkCommand = `$config = Get-ComputerRestorePoint -ErrorAction SilentlyContinue; if ($? -or (Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\SystemRestore" -ErrorAction SilentlyContinue).DisableSR -ne 1) { "enabled" } else { "disabled" }`;
  const checkResult = await runPowerShell(checkCommand, { parseJson: false });

  if (checkResult.success && String(checkResult.data).trim() === "disabled") {
    throw new Error("System Restore is disabled. Enable it in System Properties > System Protection before creating restore points.");
  }

  // Create the restore point (requires elevation)
  const command = `Checkpoint-Computer -Description "${safeDesc}" -RestorePointType "MODIFY_SETTINGS" -ErrorAction Stop; Write-Output "created"`;

  const result = await runPowerShell(command, { parseJson: false, timeout: 60000 });

  if (!result.success) {
    // Common error: frequency limit (only one restore point per 24h unless registry override)
    if (result.error?.includes("1058") || result.error?.includes("frequency")) {
      throw new Error("Windows limits restore point creation to once per 24 hours. A restore point was likely created recently.");
    }
    throw new Error(`Failed to create restore point: ${result.error}. This requires Administrator privileges.`);
  }

  return {
    created: true,
    description: safeDesc,
    summary: `✓ System Restore point created: "${safeDesc}"`,
    recommendations: [
      "Restore point created successfully. You can now safely make system changes.",
      "To roll back: Settings > System > Recovery > Advanced startup > System Restore.",
      "Note: Windows limits creation to once per 24 hours by default.",
    ],
  };
}
