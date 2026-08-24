import { runPowerShell } from "../powershell.js";

interface VolumeInfo {
  driveLetter: string;
  label: string;
  fileSystem: string;
  totalGB: number;
  freeGB: number;
  usedGB: number;
  usagePercent: number;
  healthStatus: string;
}

interface DiskUsageResult {
  volumes: VolumeInfo[];
  summary: string;
  recommendations: string[];
}

export async function diskUsage(): Promise<DiskUsageResult> {
  const command = `Get-Volume | Where-Object { $_.DriveLetter -and $_.Size -gt 0 } | Sort-Object DriveLetter | ForEach-Object { [PSCustomObject]@{ DriveLetter = $_.DriveLetter; Label = $_.FileSystemLabel; FileSystem = $_.FileSystem; TotalGB = [math]::Round($_.Size / 1GB, 2); FreeGB = [math]::Round($_.SizeRemaining / 1GB, 2); HealthStatus = $_.HealthStatus } }`;

  const result = await runPowerShell(command);

  if (!result.success) {
    throw new Error(`Failed to get disk usage data: ${result.error}`);
  }

  let volumes: VolumeInfo[] = [];
  if (result.data) {
    const raw = Array.isArray(result.data) ? result.data : [result.data];
    volumes = raw.map((v: Record<string, unknown>) => {
      const totalGB = Number(v.TotalGB) || 0;
      const freeGB = Number(v.FreeGB) || 0;
      const usedGB = Math.round((totalGB - freeGB) * 100) / 100;
      const usagePercent = totalGB > 0 ? Math.round(((totalGB - freeGB) / totalGB) * 100) : 0;

      return {
        driveLetter: String(v.DriveLetter || "?"),
        label: String(v.Label || "").trim() || "(No label)",
        fileSystem: String(v.FileSystem || "Unknown"),
        totalGB,
        freeGB,
        usedGB,
        usagePercent,
        healthStatus: String(v.HealthStatus || "Unknown"),
      };
    });
  }

  // Build recommendations
  const recommendations: string[] = [];

  for (const vol of volumes) {
    if (vol.usagePercent >= 95) {
      recommendations.push(
        `CRITICAL: Drive ${vol.driveLetter}: is ${vol.usagePercent}% full (only ${vol.freeGB}GB free). Immediately free space to prevent system instability. Run Disk Cleanup (cleanmgr), empty Recycle Bin, or move large files.`
      );
    } else if (vol.usagePercent >= 85) {
      recommendations.push(
        `WARNING: Drive ${vol.driveLetter}: is ${vol.usagePercent}% full (${vol.freeGB}GB free of ${vol.totalGB}GB). Consider cleaning up soon.`
      );
    }

    if (vol.healthStatus !== "Healthy" && vol.healthStatus !== "Unknown") {
      recommendations.push(
        `URGENT: Drive ${vol.driveLetter}: reports health status "${vol.healthStatus}". Back up data immediately and check the drive with 'chkdsk ${vol.driveLetter}: /f'.`
      );
    }
  }

  // General cleanup suggestions if any drive is over 75%
  const anyHighUsage = volumes.some((v) => v.usagePercent >= 75);
  if (anyHighUsage) {
    recommendations.push(
      "Cleanup suggestions: Run 'cleanmgr' (Disk Cleanup), clear browser caches, delete files in Downloads folder, remove unused programs via Settings > Apps, and empty the Recycle Bin."
    );

    // Check for common large temp locations
    recommendations.push(
      "Check these common space hogs: %TEMP% folder, Windows Update cache (C:\\Windows\\SoftwareDistribution), Docker images, node_modules folders, and WSL virtual disks."
    );
  }

  if (recommendations.length === 0) {
    recommendations.push("All drives have healthy space levels. No cleanup needed.");
  }

  // Build summary
  const summaryLines = ["Drive Usage Summary:", ""];

  for (const vol of volumes) {
    const bar = generateBar(vol.usagePercent);
    const status = vol.usagePercent >= 95 ? "CRITICAL" : vol.usagePercent >= 85 ? "WARNING" : "OK";
    summaryLines.push(
      `  ${vol.driveLetter}: [${bar}] ${vol.usagePercent}% — ${vol.usedGB}GB / ${vol.totalGB}GB used (${vol.freeGB}GB free) [${status}]`
    );
    if (vol.label !== "(No label)") {
      summaryLines.push(`     Label: ${vol.label} | FileSystem: ${vol.fileSystem} | Health: ${vol.healthStatus}`);
    }
  }

  const totalSpace = volumes.reduce((sum, v) => sum + v.totalGB, 0);
  const totalFree = volumes.reduce((sum, v) => sum + v.freeGB, 0);
  summaryLines.push("");
  summaryLines.push(`Total across all drives: ${Math.round(totalSpace)}GB total, ${Math.round(totalFree)}GB free`);

  return {
    volumes,
    summary: summaryLines.join("\n"),
    recommendations,
  };
}

/** Generate a simple ASCII progress bar */
function generateBar(percent: number): string {
  const width = 20;
  const filled = Math.round((percent / 100) * width);
  const empty = width - filled;
  return "=".repeat(filled) + "-".repeat(empty);
}
